"""Exportar um relatorio do Power BI e enviar por e-mail, em segundo plano.

A exportacao leva de segundos a minutos, mais do que o proxy aceita esperar numa unica requisicao,
entao o envio roda numa thread e a tela acompanha pelo id do trabalho. A mesma funcao serve depois
para as assinaturas agendadas.

Os trabalhos ficam so na memoria do processo (o backend roda com um unico worker): sao um
acompanhamento de curta duracao, nao um historico. O historico de verdade vai pra auditoria."""

import io
import logging
import re
import threading
import time
import uuid
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional, Sequence

from app.core import email_templates, powerbi
from app.core.email_sender import Attachment, EmailError, SmtpConfig, send_email

logger = logging.getLogger(__name__)

# No maximo duas exportacoes ao mesmo tempo: a capacidade do Power BI limita as exportacoes e
# disparar muitas de uma vez so faz as proximas serem recusadas.
_export_slots = threading.BoundedSemaphore(2)
_JOB_TTL_SECONDS = 3600
_MAX_JOBS = 100


@dataclass
class DeliveryJob:
    id: str
    user_id: int
    status: str = "queued"  # queued, exporting, sending, done, error
    message: str = "Na fila."
    progress: int = 0
    created_at: float = field(default_factory=time.monotonic)
    # Exportacao para baixar (sem e-mail): o arquivo pronto fica aqui ate a pessoa baixar ou o trabalho vencer
    file_data: Optional[bytes] = None
    file_name: Optional[str] = None
    file_mimetype: Optional[str] = None

    @property
    def finished(self) -> bool:
        return self.status in ("done", "error")


_jobs: dict[str, DeliveryJob] = {}
_jobs_lock = threading.Lock()


def _prune_jobs() -> None:
    now = time.monotonic()
    for job_id in [j for j, job in _jobs.items() if job.finished and now - job.created_at > _JOB_TTL_SECONDS]:
        _jobs.pop(job_id, None)
    # Teto de seguranca: descarta os mais antigos ja terminados
    while len(_jobs) > _MAX_JOBS:
        finished = sorted((j for j in _jobs.values() if j.finished), key=lambda j: j.created_at)
        if not finished:
            break
        _jobs.pop(finished[0].id, None)


def create_job(user_id: int) -> DeliveryJob:
    job = DeliveryJob(id=uuid.uuid4().hex, user_id=user_id)
    with _jobs_lock:
        _jobs[job.id] = job
        _prune_jobs()  # depois de inserir: o teto vale tambem com o trabalho novo
    return job


def get_job(job_id: str, user_id: int) -> Optional[DeliveryJob]:
    """O trabalho so e visivel a quem o criou."""
    with _jobs_lock:
        job = _jobs.get(job_id)
    return job if job is not None and job.user_id == user_id else None


def safe_filename(name: str, extension: str) -> str:
    """Nome de arquivo sem caracteres que atrapalham (barras, aspas, quebras de linha)."""
    spaced = re.sub(r"\s+", " ", name)  # quebras de linha e tabs viram espaco, nao somem
    cleaned = re.sub(r"[^\w\- ]+", "", spaced, flags=re.UNICODE).strip()
    return f"{(cleaned or 'relatorio')[:80]}{extension}"


def _rename_zip_pages(data: bytes, display_names: dict[str, str]) -> bytes:
    """Renomeia as imagens dentro do ZIP usando os nomes de exibicao das paginas.

    O Power BI nomeia cada arquivo com o nome interno da pagina (ex: ReportSection1a2b).
    Se houver mapeamento disponivel, troca pelo nome de exibicao legivel."""
    if not display_names:
        return data
    src = io.BytesIO(data)
    dst = io.BytesIO()
    with zipfile.ZipFile(src, "r") as zin, zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zout:
        for entry in zin.infolist():
            content = zin.read(entry.filename)
            if "." in entry.filename:
                stem, ext = entry.filename.rsplit(".", 1)
                display = display_names.get(stem)
                new_name = safe_filename(display, f".{ext}") if display else entry.filename
            else:
                new_name = entry.filename
            zout.writestr(new_name, content)
    return dst.getvalue()


PREVIEW_CID = "previa-pagina"


def _first_png(data: bytes) -> Optional[bytes]:
    """A imagem exportada: o Power BI entrega um zip quando a exportacao tem varias paginas; fica a primeira."""
    if data[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            names = [n for n in zf.namelist() if n.lower().endswith(".png")]
            return zf.read(names[0]) if names else None
    return data


def _without_preview(html_text: str) -> str:
    """Tira do HTML o bloco da previa (os marcadores de email_templates), quando a imagem nao saiu."""
    start = html_text.find(email_templates.PREVIEW_START)
    end = html_text.find(email_templates.PREVIEW_END)
    if start == -1 or end == -1:
        return html_text
    return html_text[:start] + html_text[end + len(email_templates.PREVIEW_END):]


def prepare_export_file(
    fmt: str,
    data: bytes,
    page_names: Sequence[str],
    display: dict[str, str],
    report_name: str,
) -> tuple[bytes, str, str]:
    """Nome e tipo do arquivo exportado. Imagem de varias paginas chega em zip, com uma imagem por pagina."""
    mimetype, extension = powerbi.EXPORT_FORMATS[fmt]
    if fmt == "PNG" and data[:2] == b"PK":
        return _rename_zip_pages(data, display), "application/zip", safe_filename(report_name, ".zip")
    if fmt == "PNG" and len(page_names) == 1 and page_names[0] in display:
        return data, mimetype, safe_filename(display[page_names[0]], ".png")
    return data, mimetype, safe_filename(report_name, extension)


def run_download(
    job: DeliveryJob,
    *,
    connection,
    pbi_workspace_id: str,
    pbi_report_id: str,
    page_names: Sequence[str],
    fmt: str,
    report_name: str,
    page_display_names: Optional[dict[str, str]] = None,
    on_finish: Optional[Callable[[bool, str], None]] = None,
    bookmark_state: Optional[str] = None,
    identities: Optional[list[dict]] = None,
) -> None:
    """Exporta o relatorio e guarda o arquivo no trabalho, para a tela baixar. Nunca levanta. `identities` (RLS) so vem de
    core/rls_output.py, com as funcoes de quem exporta."""
    ok = False
    try:
        job.status, job.message = "queued", "Esperando vaga para exportar."
        with _export_slots:
            job.status, job.message = "exporting", "Exportando o relatorio no Power BI..."

            def progress(percent: int) -> None:
                job.progress = percent

            data = powerbi.export_report(
                connection,
                pbi_workspace_id,
                pbi_report_id,
                fmt,
                list(page_names) or None,
                on_progress=progress,
                bookmark_state=bookmark_state,
                identities=identities,
            )
        job.file_data, job.file_mimetype, job.file_name = prepare_export_file(
            fmt, data, page_names, page_display_names or {}, report_name
        )
        job.status, job.message, job.progress = "done", "Arquivo pronto.", 100
        ok = True
    except powerbi.PowerBIError as exc:
        job.status, job.message = "error", str(exc)
    except Exception:  # noqa: BLE001 -- a thread nunca pode morrer sem registrar o resultado
        logger.exception("falha inesperada ao exportar relatorio para baixar")
        job.status, job.message = "error", "Erro inesperado ao exportar o relatorio."
    finally:
        if on_finish is not None:
            try:
                on_finish(ok, job.message)
            except Exception:  # noqa: BLE001
                logger.exception("falha ao registrar o resultado da exportacao")


def start_download_in_background(**kwargs) -> threading.Thread:
    thread = threading.Thread(target=run_download, kwargs=kwargs, name="report-download", daemon=True)
    thread.start()
    return thread


def run_delivery(
    job: DeliveryJob,
    *,
    connection,
    pbi_workspace_id: str,
    pbi_report_id: str,
    page_names: Sequence[str],
    fmt: str,
    report_name: str,
    smtp: SmtpConfig,
    recipients: Sequence[str],
    subject: str,
    body: str,
    html: Optional[str] = None,
    page_display_names: Optional[dict[str, str]] = None,
    on_finish: Optional[Callable[[bool, str], None]] = None,
    identities: Optional[list[dict]] = None,
    preview: bool = False,
) -> None:
    """Exporta e envia. Nunca levanta: o resultado vai para o trabalho (e para `on_finish`). `identities` (RLS) so vem de
    core/rls_output.py e e a do destinatario.

    `page_display_names` mapeia nome interno -> nome de exibicao para nomear os arquivos gerados. Com fmt "NONE" o e-mail
    vai sem anexo; com `preview`, a primeira pagina vai como imagem no corpo do e-mail (se a imagem falhar, o e-mail sai sem
    ela: a previa e um extra)."""
    ok = False
    display = page_display_names or {}
    try:
        job.status, job.message = "queued", "Esperando vaga para exportar."
        data = None
        preview_png: Optional[bytes] = None
        with _export_slots:
            job.status, job.message = "exporting", "Exportando o relatorio no Power BI..."

            def progress(percent: int) -> None:
                job.progress = percent

            if fmt != "NONE":
                data = powerbi.export_report(
                    connection, pbi_workspace_id, pbi_report_id, fmt, list(page_names) or None, on_progress=progress,
                    identities=identities,
                )
            if preview:
                try:
                    preview_png = _first_png(
                        powerbi.export_report(
                            connection, pbi_workspace_id, pbi_report_id, "PNG", list(page_names)[:1] or None,
                            identities=identities,
                        )
                    )
                except powerbi.PowerBIError:
                    logger.warning("nao foi possivel gerar a previa da pagina para o e-mail")
        job.status, job.message = "sending", "Enviando o e-mail..."
        attachments: list[Attachment] = []
        if data is not None:
            data, mimetype, attachment_name = prepare_export_file(fmt, data, page_names, display, report_name)
            attachments.append(Attachment(attachment_name, data, mimetype))
        if preview_png is not None:
            attachments.append(Attachment("previa.png", preview_png, "image/png", inline_cid=PREVIEW_CID))
        elif html and preview:
            html = _without_preview(html)
        send_email(smtp, list(recipients), subject, body, attachments, html=html)
        job.status, job.message, job.progress = "done", "E-mail enviado.", 100
        ok = True
    except (powerbi.PowerBIError, EmailError) as exc:
        job.status, job.message = "error", str(exc)
    except Exception:  # noqa: BLE001 -- a thread nunca pode morrer sem registrar o resultado
        logger.exception("falha inesperada ao enviar relatorio por e-mail")
        job.status, job.message = "error", "Erro inesperado ao enviar o relatorio."
    finally:
        if on_finish is not None:
            try:
                on_finish(ok, job.message)
            except Exception:  # noqa: BLE001
                logger.exception("falha ao registrar o resultado do envio")


def start_in_background(**kwargs) -> threading.Thread:
    thread = threading.Thread(target=run_delivery, kwargs=kwargs, name="report-delivery", daemon=True)
    thread.start()
    return thread


def run_thumbnail_save(
    job: DeliveryJob,
    *,
    connection,
    pbi_workspace_id: str,
    pbi_report_id: str,
    page_name: Optional[str],
    report_id: int,
    upload_dir: Path,
    old_thumbnail_url: Optional[str],
) -> None:
    """Exporta uma pagina do relatorio como PNG e salva como thumbnail estatico.
    Roda em thread separada -- nunca levanta, o resultado vai para o job."""
    try:
        job.status, job.message = "queued", "Esperando vaga para exportar."
        with _export_slots:
            job.status, job.message = "exporting", "Exportando imagem no Power BI..."

            def progress(percent: int) -> None:
                job.progress = percent

            page_names = [page_name] if page_name else None
            data = powerbi.export_report(
                connection, pbi_workspace_id, pbi_report_id, "PNG", page_names, on_progress=progress
            )

        # PBI retorna ZIP quando exporta multiplas paginas; para pagina unica extrai o primeiro PNG
        if data[:2] == b"PK":
            with zipfile.ZipFile(io.BytesIO(data)) as zf:
                png_names = [n for n in zf.namelist() if n.lower().endswith(".png")]
                if png_names:
                    data = zf.read(png_names[0])

        job.status, job.message = "saving", "Salvando miniatura..."
        filename = f"{uuid.uuid4()}.png"
        (upload_dir / filename).write_bytes(data)

        # Abre sessao propria -- a da requisicao ja fechou quando a thread chega aqui
        from app.core.database import SessionLocal
        from app.models.report import Report as ReportModel

        db = SessionLocal()
        try:
            report = db.query(ReportModel).filter(ReportModel.id == report_id).first()
            if report:
                if old_thumbnail_url:
                    old_filename = old_thumbnail_url.rsplit("/", 1)[-1]
                    (upload_dir / old_filename).unlink(missing_ok=True)
                report.thumbnail_url = f"/static/uploads/{filename}"
                db.commit()
        finally:
            db.close()

        job.status, job.message, job.progress = "done", "Miniatura salva.", 100
    except powerbi.PowerBIError as exc:
        job.status, job.message = "error", str(exc)
    except Exception:  # noqa: BLE001
        logger.exception("falha inesperada ao gerar thumbnail")
        job.status, job.message = "error", "Erro inesperado ao gerar a miniatura."


def start_thumbnail_in_background(**kwargs) -> threading.Thread:
    thread = threading.Thread(target=run_thumbnail_save, kwargs=kwargs, name="thumbnail-export", daemon=True)
    thread.start()
    return thread
