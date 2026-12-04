"""Paginas de relatorio da TV como imagem (v1.57.1).

Em vez de abrir o relatorio ao vivo na TV (pesado e sujeito a fonte e layout trocados), um item de relatorio no modo
"image" mostra o PNG da pagina, baixado do Power BI (API ExportTo) sempre que o modelo do relatorio termina uma
atualizacao nova. Quem decide quando baixar e a rotina `tv_image_runner`, que chama `run_scheduled_once`.

Regras:
- A imagem fica em DATA_DIR/tv-shots, nunca em /static (que e publico): a pagina pode ter dado de beneficiario. A TV a
  le por /tv-player/items/{id}/image, que exige o token do aparelho.
- So existe UMA imagem por item. Se uma exportacao falha, a imagem anterior continua valendo e o motivo fica em
  `image_error`; a nova tentativa so acontece depois de RETRY_AFTER_FAILURE.
- "Atualizacao nova" = o fim da ultima atualizacao concluida do modelo mudou desde a imagem. Modelo sem historico de
  atualizacao (DirectQuery, por exemplo) e refeito a cada FALLBACK_REEXPORT, porque nao ha como saber.
- A mesma pagina do mesmo relatorio com a mesma funcao de RLS e exportada UMA vez, mesmo estando em varias TVs.
- Relatorio com RLS: so com a chave geral ligada e quem escolheu a funcao ainda a tendo (mesmas regras da TV ao vivo);
  o pedido leva um nome neutro (nunca o e-mail de ninguem) e a funcao escolhida. Falha fechada: sem isso, nada e baixado.
- As exportacoes dividem as vagas com as do e-mail e do download (report_delivery._export_slots), para nao estourar a
  capacidade do Power BI."""

import io
import logging
import os
import threading
import time
import uuid
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterable, Optional

from sqlalchemy.orm import Session

from app.core import dataset_security, powerbi, rls_output
from app.core.audit import log_action
from app.core.report_delivery import _export_slots
from app.models.powerbi_connection import PowerBIConnection
from app.models.report import Report
from app.models.settings import AppSettings
from app.models.tv import TvItem
from app.models.user import User

logger = logging.getLogger(__name__)

DEFAULT_CHECK_MINUTES = 5
MIN_CHECK_MINUTES = 1
MAX_CHECK_MINUTES = 240
FALLBACK_REEXPORT = timedelta(minutes=60)
RETRY_AFTER_FAILURE = timedelta(minutes=15)
PNG_MAGIC = b"\x89PNG"

# Arquivo solto mais novo que isso nao e apagado: pode ser uma imagem que acabou de ser escrita e ainda nao foi gravada no banco
ORPHAN_MIN_AGE_SECONDS = 600

MODE_IMAGE = "image"
MODE_LIVE = "live"


class TvImageError(Exception):
    """A imagem nao pode ser baixada agora. A mensagem e curta e vai para a tela do editor."""


# --- Apoio -----------------------------------------------------------------------------------------------------------


def shots_dir() -> Path:
    base = os.environ.get("DATA_DIR")
    root = Path(base) if base else Path(__file__).resolve().parent.parent.parent / "data"
    folder = root / "tv-shots"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def item_mode(item: TvItem) -> str:
    """O modo do item. Itens de antes da v1.57.1 (campo nulo) seguem ao vivo."""
    return MODE_IMAGE if item.kind == "report_page" and item.display_mode == MODE_IMAGE else MODE_LIVE


def image_path(item: TvItem) -> Optional[Path]:
    """O arquivo da imagem do item, se existir. O nome vem do banco, mas e conferido para nunca sair da pasta."""
    name = item.image_file or ""
    if not name or "/" in name or "\\" in name or ".." in name:
        return None
    path = shots_dir() / name
    return path if path.is_file() else None


def remove_files(names: Iterable[Optional[str]]) -> None:
    for name in names:
        if not name or "/" in name or "\\" in name or ".." in name:
            continue
        try:
            (shots_dir() / name).unlink(missing_ok=True)
        except OSError:
            logger.warning("nao foi possivel apagar a imagem da TV %s", name)


def _utc(value: Optional[datetime]) -> Optional[datetime]:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def check_minutes(db: Session) -> int:
    row = db.query(AppSettings).filter(AppSettings.id == 1).first()
    value = row.tv_image_check_minutes if row else None
    if not value:
        return DEFAULT_CHECK_MINUTES
    return max(MIN_CHECK_MINUTES, min(MAX_CHECK_MINUTES, int(value)))


# --- Baixar a imagem -------------------------------------------------------------------------------------------------


def _identities(db: Session, item: TvItem, report: Report) -> list[dict]:
    """A identidade de RLS do item: funcao escolhida por quem monta, conferida de novo. Levanta TvImageError."""
    if not rls_output.switch_on(db):
        raise TvImageError("Relatorio com seguranca por linha so vira imagem com a chave de saida com RLS ligada em Administracao.")
    builder = db.get(User, item.rls_role_user_id) if item.rls_role_user_id else None
    if builder is None or item.rls_role not in rls_output.roles_held_by(db, builder, report):
        raise TvImageError("Quem escolheu a funcao deste item nao a tem mais, entao a imagem nao pode ser baixada.")
    if not report.pbi_dataset_id:
        raise TvImageError("O relatorio nao tem modelo semantico conhecido, entao a seguranca por linha nao pode ser aplicada.")
    return [{"username": dataset_security.SHARED_USERNAME, "roles": [item.rls_role], "datasets": [report.pbi_dataset_id]}]


def _export_png(db: Session, item: TvItem, report: Report) -> bytes:
    connection = db.get(PowerBIConnection, report.powerbi_connection_id) if report.powerbi_connection_id else None
    if connection is None:
        raise TvImageError("O relatorio nao tem uma conta do Power BI configurada.")
    if not item.page_name:
        raise TvImageError("O item nao tem pagina escolhida.")
    identities = _identities(db, item, report) if item.rls_role else None
    try:
        with _export_slots:
            data = powerbi.export_report(
                connection, report.pbi_workspace_id, report.pbi_report_id, "PNG", [item.page_name], identities=identities
            )
    except powerbi.PowerBIError as exc:
        raise TvImageError(str(exc)) from None
    if data[:2] == b"PK":  # o Power BI devolve ZIP em alguns casos: pega o primeiro PNG
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            names = [n for n in zf.namelist() if n.lower().endswith(".png")]
            if names:
                data = zf.read(names[0])
    if data[:4] != PNG_MAGIC:
        raise TvImageError("O Power BI devolveu um arquivo que nao e uma imagem.")
    if item.rls_role:
        log_action(
            db, action="rls_output_tv_image", entity="tv", user_id=None, entity_id=str(item.tv_id),
            details=f"item {item.id}: funcao {item.rls_role}, escolhida pelo usuario {item.rls_role_user_id}",
        )
    return data


def _store(db: Session, item: TvItem, data: bytes, source_refresh: Optional[str]) -> None:
    name = f"{item.id}-{uuid.uuid4().hex}.png"
    (shots_dir() / name).write_bytes(data)
    old = item.image_file
    item.image_file = name
    item.image_updated_at = datetime.now(timezone.utc)
    item.image_source_refresh = source_refresh
    item.image_error = None
    item.image_checked_at = item.image_updated_at
    db.commit()
    if old and old != name:
        remove_files([old])


def _fail(db: Session, item: TvItem, message: str) -> None:
    item.image_error = (message or "Falha ao baixar a imagem.")[:300]
    item.image_checked_at = datetime.now(timezone.utc)
    db.commit()


def _group_key(item: TvItem) -> tuple:
    return (item.report_id, item.page_name, item.rls_role or "")


def refresh_items(db: Session, items: list[TvItem], source_refresh: Optional[str] = None) -> int:
    """Baixa a imagem de cada grupo de itens iguais (mesmo relatorio, pagina e funcao) e grava em todos. Nunca levanta:
    falha vira `image_error` e a imagem anterior fica. Devolve quantas exportacoes foram feitas."""
    groups: dict[tuple, list[TvItem]] = {}
    for item in items:
        if item_mode(item) == MODE_IMAGE:
            groups.setdefault(_group_key(item), []).append(item)
    done = 0
    for members in groups.values():
        report = db.get(Report, members[0].report_id) if members[0].report_id else None
        if report is None:
            continue
        try:
            data = _export_png(db, members[0], report)
        except TvImageError as exc:
            for item in members:
                _fail(db, item, str(exc))
            continue
        except Exception:  # noqa: BLE001 -- a rotina nao pode morrer por um item
            logger.exception("falha inesperada ao baixar a imagem da TV")
            for item in members:
                _fail(db, item, "Erro inesperado ao baixar a imagem.")
            continue
        for item in members:
            _store(db, item, data, source_refresh)
        done += 1
    return done


# --- Quando baixar ---------------------------------------------------------------------------------------------------


def latest_model_refresh(connection: PowerBIConnection, report: Report) -> Optional[str]:
    """O fim da ultima atualizacao CONCLUIDA do modelo do relatorio, ou None se nao ha historico. Levanta PowerBIError."""
    if not report.pbi_dataset_id:
        return None
    history = powerbi.get_refresh_history(connection, report.pbi_workspace_id, report.pbi_dataset_id, top=5)
    for entry in history:
        if entry.get("status") == "Completed" and entry.get("endTime"):
            return str(entry["endTime"])
    return None


def needs_image(item: TvItem, latest: Optional[str], now: datetime) -> bool:
    """O item precisa de imagem nova agora? (sem imagem, atualizacao nova do modelo, ou o prazo de seguranca)."""
    checked = _utc(item.image_checked_at)
    if item.image_error and checked and now - checked < RETRY_AFTER_FAILURE:
        return False  # falhou ha pouco: espera para nao martelar o Power BI
    if image_path(item) is None:
        return True
    if latest is not None:
        return item.image_source_refresh != latest
    updated = _utc(item.image_updated_at)
    return updated is None or now - updated >= FALLBACK_REEXPORT


def run_scheduled_once(now: Optional[datetime] = None, db: Optional[Session] = None) -> int:
    """Uma rodada: para cada relatorio com item em modo imagem, pergunta ao Power BI se o modelo atualizou e baixa o que
    estiver defasado. Devolve quantas exportacoes foram feitas. `db` so serve aos testes; a rotina abre a propria sessao."""
    from app.core.database import SessionLocal

    now = now or datetime.now(timezone.utc)
    own_session = db is None
    db = db or SessionLocal()
    try:
        items = [i for i in db.query(TvItem).filter(TvItem.kind == "report_page").all() if item_mode(i) == MODE_IMAGE]
        by_report: dict[int, list[TvItem]] = {}
        for item in items:
            if item.report_id:
                by_report.setdefault(item.report_id, []).append(item)
        exported = 0
        for report_id, members in by_report.items():
            report = db.get(Report, report_id)
            connection = db.get(PowerBIConnection, report.powerbi_connection_id) if report and report.powerbi_connection_id else None
            if report is None or connection is None:
                continue
            try:
                latest = latest_model_refresh(connection, report)
            except powerbi.PowerBIError as exc:
                logger.warning("nao foi possivel consultar a atualizacao do modelo do relatorio %s: %s", report_id, exc)
                members = [m for m in members if image_path(m) is None and not m.image_error]  # so quem ainda nao tem imagem
                latest = None
            stale = [m for m in members if needs_image(m, latest, now)]
            if stale:
                exported += refresh_items(db, stale, latest)
        prune_orphans(db)
        return exported
    finally:
        if own_session:
            db.close()


def prune_orphans(db: Session) -> None:
    """Apaga arquivos de imagem que nenhum item usa mais (TV, item ou relatorio apagado). Pula os muito novos (ORPHAN_MIN_AGE_SECONDS)."""
    used = {name for (name,) in db.query(TvItem.image_file).filter(TvItem.image_file.isnot(None)).all()}
    for path in shots_dir().glob("*.png"):
        if path.name not in used:
            try:
                if time.time() - path.stat().st_mtime < ORPHAN_MIN_AGE_SECONDS:
                    continue
                path.unlink()
            except OSError:
                logger.warning("nao foi possivel apagar a imagem solta %s", path.name)


# --- Pedido avulso (salvar a lista, botao "Atualizar agora") ---------------------------------------------------------


def _refresh_by_ids(item_ids: list[int]) -> None:
    from app.core.database import SessionLocal

    db = SessionLocal()
    try:
        items = db.query(TvItem).filter(TvItem.id.in_(item_ids)).all()
        by_report: dict[int, list[TvItem]] = {}
        for item in items:
            if item.report_id:
                by_report.setdefault(item.report_id, []).append(item)
        for report_id, members in by_report.items():
            report = db.get(Report, report_id)
            connection = db.get(PowerBIConnection, report.powerbi_connection_id) if report and report.powerbi_connection_id else None
            latest = None
            if report is not None and connection is not None:
                try:
                    latest = latest_model_refresh(connection, report)
                except powerbi.PowerBIError:
                    latest = None
            refresh_items(db, members, latest)
    except Exception:  # noqa: BLE001
        logger.exception("falha ao atualizar as imagens da TV")
    finally:
        db.close()


def start_refresh_in_background(item_ids: list[int]) -> Optional[threading.Thread]:
    """Baixa agora, em segundo plano, a imagem dos itens (a requisicao nao espera o Power BI)."""
    if not item_ids:
        return None
    thread = threading.Thread(target=_refresh_by_ids, args=(list(item_ids),), name="tv-image-refresh", daemon=True)
    thread.start()
    return thread
