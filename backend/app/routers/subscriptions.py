from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from sqlalchemy import func

from app.core import report_access, report_delivery, rls_output, subscription_runner
from app.core import subscription_schedule as sched
from app.core.access_catalog import REPORT_VIEW
from app.core.ai_access import AI_USE
from app.core.audit import log_action
from app.core.database import get_db
from app.core.email_sender import allowed_domains, disallowed_recipients, load_smtp_config
from app.core.rate_limit import limiter
from app.core.access_deps import DENIED_WORKSPACE, require_global_permission, require_report_permission, require_workspace_permission
from app.core.access_engine import can_in_workspace, effective_access, folders_of_report
from app.core.access_ownership import can_act, can_in_report, require_can_act
from app.models.report import Report
from app.models.settings import AppSettings
from app.models.subscription import ReportSubscription, SubscriptionRun
from app.models.user import User
from app.models.workspace import Workspace
from app.routers import powerbi as embed_router
from app.routers.auth import get_current_user
from app.schemas.subscription import (
    RunNowOut,
    SubscriptionCreate,
    SubscriptionOut,
    SubscriptionRunOut,
    SubscriptionUpdate,
)

# Cada acao tem o seu item de permissao na colecao (assinatura.ver, criar, editar, excluir, executar). Os atalhos Editor e
# Administrador ligam todos; Leitor nao tem nenhum. Sem o item "qualquer dominio", so da para assinar se a lista de
# dominios permitidos existir.
router = APIRouter(prefix="/workspaces/{workspace_id}", tags=["subscriptions"])
admin_router = APIRouter(prefix="/subscriptions", tags=["subscriptions"])

MAX_PER_REPORT = 10
RUNS_SHOWN = 30


def _settings(db: Session) -> Optional[AppSettings]:
    return db.query(AppSettings).filter(AppSettings.id == 1).first()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _out(db: Session, sub: ReportSubscription, viewer: Optional[User] = None) -> SubscriptionOut:
    report = db.get(Report, sub.report_id)
    workspace = db.get(Workspace, report.collection_id) if report else None
    flags = {}
    if viewer is not None and report is not None:
        ws = report.collection_id
        flags = {
            "can_edit": can_act(db, viewer, ws, sub.created_by_id, "assinatura.editar", report),
            "can_delete": can_act(db, viewer, ws, sub.created_by_id, "assinatura.excluir", report),
            "can_run": can_act(db, viewer, ws, sub.created_by_id, "assinatura.executar", report),
        }
    return SubscriptionOut(
        **flags,
        created_by_id=sub.created_by_id,
        id=sub.id,
        report_id=sub.report_id,
        report_name=report.name if report else "(relatorio removido)",
        collection_id=report.collection_id if report else 0,
        collection_name=workspace.name if workspace else None,
        name=sub.name,
        recipients=sub.recipients,
        format=sub.fmt,
        frequency=sub.frequency or sched.WEEKLY,
        days=sub.days,
        times=sub.times,
        month_day=sub.month_day,
        schedule_text=sched.describe_frequency(sub.frequency, sub.days, sub.times, sub.month_day),
        timezone=sub.timezone,
        start_date=sub.start_date,
        end_date=sub.end_date,
        subject=sub.subject,
        message=sub.message,
        page_names=sub.page_names,
        include_link=bool(sub.include_link),
        include_preview=bool(sub.include_preview),
        include_ai_summary=bool(sub.include_ai_summary),
        grant_view_access=bool(sub.grant_view_access),
        enabled=bool(sub.enabled),
        next_run_at=sub.next_run_at,
        last_run_at=sub.last_run_at,
        last_status=sub.last_status,
        last_message=sub.last_message,
        consecutive_failures=sub.consecutive_failures or 0,
        created_by_name=sub.created_by_name,
        created_at=sub.created_at,
    )


def _get_subscription(db: Session, workspace_id: int, subscription_id: int, user: Optional[User] = None, key: Optional[str] = None) -> ReportSubscription:
    """A assinatura precisa ser de um relatorio DESTA colecao: senao quem edita uma colecao poderia
    mexer na de outra so trocando o numero no endereco. Com `user` e `key`, confere tambem que a pessoa tem o item NESSE
    relatorio (dado nele, na coleção ou herdado); quem nao tem recebe 403, igual a quem nao tem em nenhum lugar."""
    sub = db.get(ReportSubscription, subscription_id)
    report = db.get(Report, sub.report_id) if sub else None
    if user is not None and key is not None:
        allowed = can_in_workspace(db, user.id, key, workspace_id) or (report is not None and can_in_report(db, user, report, key))
        if not allowed:
            raise HTTPException(status_code=403, detail=DENIED_WORKSPACE)
    if sub is None or report is None or report.collection_id != workspace_id:
        raise HTTPException(status_code=404, detail="Assinatura nao encontrada")
    return sub


def _check_recipients(
    db: Session, user: User, workspace_id: int, recipients: list[str], row: Optional[AppSettings], report: Optional[Report] = None
) -> None:
    any_domain = can_in_report(db, user, report, "assinatura.qualquer-dominio") if report is not None else can_in_workspace(db, user.id, "assinatura.qualquer-dominio", workspace_id)
    if not any_domain and not allowed_domains(row):
        raise HTTPException(
            status_code=403,
            detail=(
                "Enquanto a lista de dominios permitidos estiver vazia (Configuracoes > E-mail), "
                "so quem tem a permissao de enviar para qualquer dominio pode criar ou alterar assinaturas."
            ),
        )
    outside = disallowed_recipients(row, recipients)
    if outside:
        raise HTTPException(status_code=400, detail="Destinatario(s) fora dos dominios permitidos: " + ", ".join(outside))


def _check_report_ready(db: Session, workspace_id: int, report: Report, row: Optional[AppSettings]) -> None:
    if load_smtp_config(row) is None:
        raise HTTPException(status_code=400, detail="Configure o servidor de e-mail antes de criar assinaturas.")
    connection = embed_router._get_connection_or_error(db, report)
    static = embed_router.get_report_static_fresh(embed_router._connection_snapshot(connection), workspace_id, report)
    if static["needs_identity"] and not rls_output.switch_on(db):
        raise HTTPException(
            status_code=400,
            detail="Relatorios com seguranca por linha (RLS) ainda nao podem ser enviados por e-mail. " + rls_output.SWITCH_OFF_MESSAGE,
        )


def _check_frequency(report: Report, frequency: str) -> None:
    """"Apos atualizacao" precisa saber qual e o modelo do relatorio para perguntar ao Power BI quando ele atualizou."""
    if frequency == sched.AFTER_REFRESH and not report.pbi_dataset_id:
        raise HTTPException(status_code=400, detail="Este relatorio nao tem um modelo conhecido: nao da para enviar apos a atualizacao dos dados.")


def _check_ai_summary(db: Session, user: User) -> None:
    """O resumo e escrito pela IA do portal: so quem pode usar a IA liga (e o envio confere de novo a cada vez)."""
    if not effective_access(db, user.id).has_global(AI_USE):
        raise HTTPException(status_code=403, detail="Voce nao tem a permissao de usar a IA, entao nao pode incluir o resumo por IA.")


def _grant_view_access(db: Session, actor: User, report: Report, recipients: list[str]) -> int:
    """Da "ver o relatorio" (so isso, so NESTE relatorio) aos destinatarios que ja tem conta no portal. Mesmas defesas do painel
    de acesso: quem faz precisa poder compartilhar o relatorio e ter o item. Quem ja ve o relatorio (pela colecao, por grupo
    ou por concessao) nao ganha linha nova. Sem conta, nada e dado: a pessoa continua recebendo o anexo, nao o acesso.
    O acesso dado NAO e retirado ao desligar a opcao nem ao tirar o destinatario (so no painel de acesso do relatorio).
    Devolve quantas pessoas ganharam acesso; quem chama faz o commit."""
    access = report_access.require_can_manage(db, actor, report)
    folders = folders_of_report(db, report.id)
    report_access.check_can_change(access, report, {REPORT_VIEW}, folders)
    users = db.query(User).filter(func.lower(User.email).in_([r.lower() for r in recipients])).all()
    granted = 0
    for user in users:
        if effective_access(db, user.id).has_in_report(REPORT_VIEW, report.id, report.collection_id, folders):
            continue
        before = report_access.subject_keys(db, report.id, report_access.USER, user.id)
        report_access.set_subject_keys(db, report.id, report_access.USER, user.id, before | {REPORT_VIEW})
        granted += 1
    return granted


def _normalize_frequency(sub: ReportSubscription) -> None:
    """Depois de uma edicao, deixa dias, horarios e dia do mes coerentes com a frequencia. Levanta ScheduleError se faltar
    o que a frequencia pede. Em "apos atualizacao" a conferencia recomeca (o ponto de partida e o modelo de agora)."""
    frequency = sub.frequency or sched.WEEKLY
    if frequency == sched.WEEKLY:
        sub.days, sub.times, sub.month_day = sched.normalize_days(sub.days), sched.normalize_times(sub.times), None
    elif frequency == sched.MONTHLY:
        if sub.month_day is None:
            raise sched.ScheduleError("Informe o dia do mes.")
        sub.days, sub.times = [], sched.normalize_times(sub.times)
    else:
        sub.days, sub.times, sub.month_day = [], [], None
        sub.last_refresh_seen = None


def _apply_schedule(sub: ReportSubscription) -> None:
    """Recalcula o proximo envio (ou limpa, se a assinatura esta pausada)."""
    if not sub.enabled:
        sub.next_run_at = None
        return
    subscription_runner.schedule_next(sub, _now())
    if sub.next_run_at is None:
        raise HTTPException(status_code=400, detail="O periodo informado ja terminou: nao ha nenhum horario futuro de envio.")


def _visible(db: Session, user: User, workspace_id: int, subs: list[ReportSubscription]) -> list[ReportSubscription]:
    """Sem a permissao de ver as de outras pessoas NAQUELE relatorio, so as que a propria pessoa criou."""
    reports: dict[int, Optional[Report]] = {}
    result = []
    for sub in subs:
        if sub.report_id not in reports:
            reports[sub.report_id] = db.get(Report, sub.report_id)
        report = reports[sub.report_id]
        if sub.created_by_id == user.id or (report is not None and can_in_report(db, user, report, "assinatura.ver-outras")):
            result.append(sub)
    return result


@router.get("/subscriptions", response_model=list[SubscriptionOut])
def list_workspace_subscriptions(workspace_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_workspace_permission("assinatura.ver"))):
    # Lista da colecao inteira: continua exigindo a colecao (quem so recebeu um relatorio nao enxerga os outros)
    subs = (
        db.query(ReportSubscription)
        .join(Report, Report.id == ReportSubscription.report_id)
        .filter(Report.collection_id == workspace_id)
        .order_by(ReportSubscription.id)
        .all()
    )
    return [_out(db, s, current_user) for s in _visible(db, current_user, workspace_id, subs)]


@router.get("/reports/{report_id}/subscriptions", response_model=list[SubscriptionOut])
def list_report_subscriptions(
    workspace_id: int, report_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_report_permission("assinatura.ver"))
):
    report = embed_router._get_report_or_404(db, workspace_id, report_id)
    subs = db.query(ReportSubscription).filter(ReportSubscription.report_id == report.id).order_by(ReportSubscription.id).all()
    return [_out(db, s, current_user) for s in _visible(db, current_user, workspace_id, subs)]


@router.post("/reports/{report_id}/subscriptions", response_model=SubscriptionOut, status_code=201)
def create_subscription(
    workspace_id: int,
    report_id: int,
    data: SubscriptionCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_report_permission("assinatura.criar")),
):
    report = embed_router._get_report_or_404(db, workspace_id, report_id)
    row = _settings(db)
    _check_recipients(db, current_user, workspace_id, data.recipients, row, report)
    _check_report_ready(db, workspace_id, report, row)
    _check_frequency(report, data.frequency)
    if data.include_ai_summary:
        _check_ai_summary(db, current_user)
    if db.query(ReportSubscription).filter(ReportSubscription.report_id == report.id).count() >= MAX_PER_REPORT:
        raise HTTPException(status_code=400, detail=f"Cada relatorio pode ter no maximo {MAX_PER_REPORT} assinaturas.")

    sub = ReportSubscription(
        report_id=report.id,
        created_by_id=current_user.id,
        created_by_name=current_user.name,
        name=data.name,
        fmt=data.format,
        timezone=data.timezone or (row.timezone if row else None) or "America/Sao_Paulo",
        start_date=data.start_date,
        end_date=data.end_date,
        subject=data.subject,
        message=data.message,
        include_link=data.include_link,
        include_preview=data.include_preview,
        include_ai_summary=data.include_ai_summary,
        grant_view_access=data.grant_view_access,
        frequency=data.frequency,
        month_day=data.month_day if data.frequency == sched.MONTHLY else None,
        enabled=data.enabled,
        consecutive_failures=0,
    )
    # Dias e horarios so valem na frequencia que os usa; nas outras ficam vazios (as colunas nao aceitam nulo)
    sub.recipients = data.recipients
    sub.days = data.days or [] if data.frequency == sched.WEEKLY else []
    sub.times = data.times or [] if data.frequency != sched.AFTER_REFRESH else []
    if data.page_names is not None:
        sub.page_names = data.page_names
    _apply_schedule(sub)
    db.add(sub)
    granted = _grant_view_access(db, current_user, report, sub.recipients) if sub.grant_view_access else 0
    db.commit()
    db.refresh(sub)

    log_action(
        db, action="subscription_created", entity="subscription", user_id=current_user.id, workspace_id=workspace_id,
        entity_id=str(sub.id),
        details=f"{sub.fmt}, {len(sub.recipients)} destinatario(s), {sched.describe_frequency(sub.frequency, sub.days, sub.times, sub.month_day)}",
    )
    if granted:
        log_action(
            db, action="subscription_access_granted", entity="report", user_id=current_user.id, workspace_id=workspace_id,
            entity_id=str(report.id), details=f"assinatura {sub.id}: ver o relatorio para {granted} pessoa(s)",  # so a contagem
        )
    return _out(db, sub, current_user)


@router.get("/subscriptions/{subscription_id}", response_model=SubscriptionOut)
def get_subscription(workspace_id: int, subscription_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    sub = _get_subscription(db, workspace_id, subscription_id, current_user, "assinatura.ver")
    require_can_act(db, current_user, workspace_id, sub.created_by_id, "assinatura.ver", "Voce so ve as assinaturas que voce criou.", db.get(Report, sub.report_id))
    return _out(db, sub, current_user)


@router.put("/subscriptions/{subscription_id}", response_model=SubscriptionOut)
def update_subscription(
    workspace_id: int,
    subscription_id: int,
    data: SubscriptionUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    sub = _get_subscription(db, workspace_id, subscription_id, current_user, "assinatura.editar")
    report = db.get(Report, sub.report_id)
    require_can_act(db, current_user, workspace_id, sub.created_by_id, "assinatura.editar", "Voce so edita as assinaturas que voce criou.", report)
    changes = data.model_dump(exclude_unset=True)
    row = _settings(db)

    # Editor so mexe se a lista de dominios existir, mesmo sem trocar os destinatarios
    _check_recipients(db, current_user, workspace_id, changes.get("recipients", sub.recipients), row, report)

    was_enabled = bool(sub.enabled)
    if changes.get("include_ai_summary") and not sub.include_ai_summary:
        _check_ai_summary(db, current_user)
    if "frequency" in changes:
        _check_frequency(report, changes["frequency"])
    if "recipients" in changes:
        sub.recipients = changes["recipients"]
    if "days" in changes:
        sub.days = changes["days"]
    if "times" in changes:
        sub.times = changes["times"]
    if "format" in changes:
        sub.fmt = changes["format"]
    if "page_names" in changes:
        sub.page_names = changes["page_names"] or []
    for field in (
        "name", "timezone", "start_date", "end_date", "subject", "message", "enabled", "include_link", "include_preview",
        "include_ai_summary", "grant_view_access", "frequency", "month_day",
    ):
        if field in changes:
            setattr(sub, field, changes[field])
    try:
        sched.validate_period(sub.start_date, sub.end_date)
        _normalize_frequency(sub)
    except sched.ScheduleError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None

    if sub.enabled and not was_enabled:
        _check_report_ready(db, workspace_id, db.get(Report, sub.report_id), row)  # reativar exige tudo em ordem
        sub.consecutive_failures = 0
    _apply_schedule(sub)
    granted = _grant_view_access(db, current_user, report, sub.recipients) if sub.grant_view_access else 0
    db.commit()
    db.refresh(sub)

    if granted:
        log_action(
            db, action="subscription_access_granted", entity="report", user_id=current_user.id, workspace_id=workspace_id,
            entity_id=str(report.id), details=f"assinatura {sub.id}: ver o relatorio para {granted} pessoa(s)",  # so a contagem
        )
    log_action(
        db, action="subscription_updated", entity="subscription", user_id=current_user.id, workspace_id=workspace_id,
        entity_id=str(sub.id), details=", ".join(sorted(changes.keys())),  # so os nomes dos campos
    )
    return _out(db, sub, current_user)


@router.delete("/subscriptions/{subscription_id}", status_code=204)
def delete_subscription(
    workspace_id: int, subscription_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
):
    sub = _get_subscription(db, workspace_id, subscription_id, current_user, "assinatura.excluir")
    require_can_act(db, current_user, workspace_id, sub.created_by_id, "assinatura.excluir", "Voce so exclui as assinaturas que voce criou.", db.get(Report, sub.report_id))
    sub_id = sub.id
    db.query(SubscriptionRun).filter(SubscriptionRun.subscription_id == sub_id).delete(synchronize_session=False)
    db.delete(sub)
    db.commit()
    log_action(
        db, action="subscription_deleted", entity="subscription", user_id=current_user.id, workspace_id=workspace_id,
        entity_id=str(sub_id),
    )
    return Response(status_code=204)


@router.post("/subscriptions/{subscription_id}/run", response_model=RunNowOut, status_code=202)
@limiter.limit("5/minute")
def run_subscription_now(
    request: Request,
    workspace_id: int,
    subscription_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Envia agora, fora da agenda (o proximo horario agendado nao muda). O andamento sai em
    /powerbi/export-jobs/{job_id}, o mesmo acompanhamento do envio avulso."""
    sub = _get_subscription(db, workspace_id, subscription_id, current_user, "assinatura.executar")
    report = db.get(Report, sub.report_id)
    require_can_act(db, current_user, workspace_id, sub.created_by_id, "assinatura.executar", "Voce so envia agora as assinaturas que voce criou.", report)
    _check_recipients(db, current_user, workspace_id, sub.recipients, _settings(db), report)
    if subscription_runner.is_running(sub.id):
        raise HTTPException(status_code=409, detail="Essa assinatura ja esta sendo enviada. Aguarde terminar.")

    user_id, sub_id = current_user.id, sub.id  # valores simples: a thread nao pode tocar em objetos da sessao
    job = report_delivery.create_job(user_id)
    subscription_runner.start_run_thread(sub_id, "manual", job=job)
    log_action(
        db, action="subscription_run_requested", entity="subscription", user_id=user_id, workspace_id=workspace_id,
        entity_id=str(sub_id),
    )
    return RunNowOut(job_id=job.id)


@router.get("/subscriptions/{subscription_id}/runs", response_model=list[SubscriptionRunOut])
def list_runs(workspace_id: int, subscription_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    sub = _get_subscription(db, workspace_id, subscription_id, current_user, "assinatura.ver")
    require_can_act(db, current_user, workspace_id, sub.created_by_id, "assinatura.ver", "Voce so ve as assinaturas que voce criou.", db.get(Report, sub.report_id))
    return (
        db.query(SubscriptionRun)
        .filter(SubscriptionRun.subscription_id == sub.id)
        .order_by(SubscriptionRun.id.desc())
        .limit(RUNS_SHOWN)
        .all()
    )


@admin_router.get("/", response_model=list[SubscriptionOut])
def list_all_subscriptions(
    db: Session = Depends(get_db), current_user: User = Depends(require_global_permission("assinatura.todas"))
):
    """Visao do administrador: todas as assinaturas do sistema, de todas as colecoes. `can_edit`, `can_delete` e `can_run`
    dizem o que quem olha pode fazer com cada uma (o servidor confere de novo ao editar, excluir ou enviar)."""
    return [
        _out(db, s, current_user)
        for s in db.query(ReportSubscription)
        .join(Report, Report.id == ReportSubscription.report_id)
        .order_by(Report.collection_id, ReportSubscription.report_id, ReportSubscription.id)
        .all()
    ]


@admin_router.get("/reports")
def list_reports_for_new_subscription(
    db: Session = Depends(get_db), current_user: User = Depends(require_global_permission("assinatura.todas"))
):
    """Os relatorios em que quem olha pode criar uma assinatura (tem `assinatura.criar` na colecao), para escolher onde
    criar a nova."""
    rows = (
        db.query(Report, Workspace)
        .join(Workspace, Workspace.id == Report.collection_id)
        .order_by(Workspace.name, Report.name)
        .all()
    )
    result = []
    for report, workspace in rows:
        # Vale o que a pessoa tem NESTE relatorio: dado direto nele, vindo da coleção ou herdado
        if can_in_report(db, current_user, report, "assinatura.criar"):
            result.append(
                {
                    "report_id": report.id,
                    "report_name": report.name,
                    "collection_id": workspace.id,
                    "collection_name": workspace.name,
                }
            )
    return result
