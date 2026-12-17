from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.orm import Session

from app.core import alert_runner, powerbi
from app.core.audit import log_action
from app.core.database import SessionLocal, get_db
from app.core.access_deps import DENIED_WORKSPACE, require_global_permission, require_report_permission
from app.core.access_engine import can_in_workspace
from app.core.access_ownership import can_act, can_in_report, require_can_act
from app.core.alert_rules import normalize_rule, rule_error
from app.models.alert import ReportAlert
from app.models.report import Report
from app.models.user import User
from app.models.workspace import Workspace
from app.routers import powerbi as embed_router
from app.routers.auth import get_current_user
from app.schemas.alert import AlertCreate, AlertOut, AlertUpdate, MeasureOut

router = APIRouter(prefix="/workspaces/{workspace_id}", tags=["alerts"])
# O módulo Alertas: a visão de todas as coleções. Criar, editar e excluir seguem pelas rotas de cada coleção, onde as
# permissões de alerta da coleção (e a regra do que é da própria pessoa) são conferidas.
admin_router = APIRouter(prefix="/alerts", tags=["alerts"])

MAX_PER_REPORT = 20
MIN_SECONDS_BETWEEN_CHECKS = 10


def _new_session() -> Session:
    return SessionLocal()


def _as_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _isoformat(dt) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def _out(db: Session, alert: ReportAlert, viewer: User | None = None) -> AlertOut:
    report = db.get(Report, alert.report_id)
    workspace = db.get(Workspace, report.collection_id) if report else None
    flags = {}
    if viewer is not None and report is not None:
        flags = {
            "can_edit": can_act(db, viewer, report.collection_id, alert.created_by_id, "alerta.editar", report),
            "can_delete": can_act(db, viewer, report.collection_id, alert.created_by_id, "alerta.excluir", report),
        }
    return AlertOut(
        **flags,
        created_by_id=alert.created_by_id,
        id=alert.id,
        report_id=alert.report_id,
        report_name=report.name if report else "(relatorio removido)",
        collection_id=report.collection_id if report else 0,
        collection_name=workspace.name if workspace else None,
        created_by_name=alert.created_by_name,
        name=alert.name,
        measure_name=alert.measure_name,
        table_name=alert.table_name,
        condition=alert.condition,
        threshold=alert.threshold,
        threshold_max=alert.threshold_max,
        include_min=alert.include_min is not False,
        include_max=alert.include_max is not False,
        value_is_percent=bool(alert.value_is_percent),
        recipients=alert.recipients,
        filters=alert.filters,
        subject=alert.subject,
        message=alert.message,
        check_interval_minutes=alert.check_interval_minutes,
        cooldown_hours=alert.cooldown_hours,
        enabled=bool(alert.enabled),
        last_checked_at=_isoformat(alert.last_checked_at),
        last_triggered_at=_isoformat(alert.last_triggered_at),
        last_value=alert.last_value,
        last_status=alert.last_status,
        last_message=alert.last_message,
        created_at=_isoformat(alert.created_at),
    )


def _get_alert(db: Session, workspace_id: int, alert_id: int, user: User | None = None, key: str | None = None) -> ReportAlert:
    """Com `user` e `key`, confere antes que a pessoa tem o item NESSE relatorio (direto, da coleção ou herdado)."""
    alert = db.get(ReportAlert, alert_id)
    report = db.get(Report, alert.report_id) if alert else None
    if user is not None and key is not None:
        allowed = can_in_workspace(db, user.id, key, workspace_id) or (report is not None and can_in_report(db, user, report, key))
        if not allowed:
            raise HTTPException(status_code=403, detail=DENIED_WORKSPACE)
    if alert is None or report is None or report.collection_id != workspace_id:
        raise HTTPException(status_code=404, detail="Alerta nao encontrado")
    return alert


@router.get("/reports/{report_id}/alerts", response_model=list[AlertOut])
def list_report_alerts(
    workspace_id: int, report_id: int, db: Session = Depends(get_db), current_user: User = Depends(require_report_permission("alerta.ver"))
):
    report = embed_router._get_report_or_404(db, workspace_id, report_id)
    alerts = db.query(ReportAlert).filter(ReportAlert.report_id == report.id).order_by(ReportAlert.id).all()
    # Sem a permissao de ver os de outras pessoas NESTE relatorio, so os que a propria pessoa criou
    if not can_in_report(db, current_user, report, "alerta.ver-outras"):
        alerts = [a for a in alerts if a.created_by_id == current_user.id]
    return [_out(db, a, current_user) for a in alerts]


@router.get("/reports/{report_id}/measures", response_model=list[MeasureOut])
def list_report_measures(
    workspace_id: int, report_id: int, db: Session = Depends(get_db), _: User = Depends(require_report_permission("alerta.ver"))
):
    """Lista as medidas disponiveis no dataset do relatorio (via INFO.MEASURES() do Power BI)."""
    report = embed_router._get_report_or_404(db, workspace_id, report_id)
    connection = embed_router._get_connection_or_error(db, report)
    conn_snap = embed_router._connection_snapshot(connection)
    try:
        details = powerbi.get_report_details(conn_snap, report.pbi_workspace_id, report.pbi_report_id)
        dataset_id = details.get("datasetId")
    except powerbi.PowerBIError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    if not dataset_id:
        raise HTTPException(status_code=400, detail="Dataset ID nao encontrado para este relatorio.")
    try:
        measures = powerbi.list_measures(conn_snap, report.pbi_workspace_id, dataset_id)
    except powerbi.PowerBIError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return [MeasureOut(measure_name=m["measure_name"], table_name=m["table_name"]) for m in measures]


@router.post("/reports/{report_id}/alerts", response_model=AlertOut, status_code=201)
def create_alert(
    workspace_id: int,
    report_id: int,
    data: AlertCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_report_permission("alerta.criar")),
):
    report = embed_router._get_report_or_404(db, workspace_id, report_id)
    if db.query(ReportAlert).filter(ReportAlert.report_id == report.id).count() >= MAX_PER_REPORT:
        raise HTTPException(status_code=400, detail=f"Cada relatorio pode ter no maximo {MAX_PER_REPORT} alertas.")
    threshold, threshold_max, percent = normalize_rule(data.condition, data.threshold, data.threshold_max, data.value_is_percent)
    alert = ReportAlert(
        report_id=report.id,
        created_by_id=current_user.id,
        created_by_name=current_user.name,
        name=data.name,
        measure_name=data.measure_name,
        table_name=data.table_name or None,
        condition=data.condition,
        threshold=threshold,
        threshold_max=threshold_max,
        include_min=data.include_min,
        include_max=data.include_max,
        value_is_percent=percent,
        subject=data.subject,
        message=data.message,
        check_interval_minutes=data.check_interval_minutes,
        cooldown_hours=data.cooldown_hours,
        enabled=data.enabled,
    )
    alert.recipients = data.recipients
    alert.filters = [f.model_dump() for f in data.filters]
    db.add(alert)
    db.commit()
    db.refresh(alert)
    log_action(db, action="alert_created", entity="alert", user_id=current_user.id,
               workspace_id=workspace_id, entity_id=str(alert.id),
               details=f"{alert.measure_name} {alert.condition} {alert.threshold:g}")
    return _out(db, alert, current_user)


def _apply_rule_changes(alert: ReportAlert, changes: dict) -> None:
    """Confere a regra que fica depois da edicao (o que veio misturado com o que ja estava gravado) e normaliza os campos
    que a condicao nao usa. Mexe em `changes` para o laco de gravacao so setar o que sobrou."""
    rule_fields = ("condition", "threshold", "threshold_max", "value_is_percent")
    if not any(f in changes for f in rule_fields):
        return
    condition = changes.get("condition") or alert.condition
    threshold = changes["threshold"] if "threshold" in changes else alert.threshold
    threshold_max = changes["threshold_max"] if "threshold_max" in changes else alert.threshold_max
    percent = changes["value_is_percent"] if "value_is_percent" in changes else alert.value_is_percent
    error = rule_error(condition, threshold, threshold_max, bool(percent))
    if error:
        raise HTTPException(status_code=422, detail=error)
    threshold, threshold_max, percent = normalize_rule(condition, threshold, threshold_max, percent)
    changes.update(condition=condition, threshold=threshold, threshold_max=threshold_max, value_is_percent=percent)


@router.put("/alerts/{alert_id}", response_model=AlertOut)
def update_alert(
    workspace_id: int,
    alert_id: int,
    data: AlertUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    alert = _get_alert(db, workspace_id, alert_id, current_user, "alerta.editar")
    require_can_act(db, current_user, workspace_id, alert.created_by_id, "alerta.editar", "Voce so edita os alertas que voce criou.", db.get(Report, alert.report_id))
    changes = data.model_dump(exclude_unset=True)
    _apply_rule_changes(alert, changes)
    if "recipients" in changes:
        alert.recipients = changes.pop("recipients")
    if "filters" in changes:
        alert.filters = changes.pop("filters") or []
    for field, value in changes.items():
        setattr(alert, field, value)
    db.commit()
    db.refresh(alert)
    log_action(db, action="alert_updated", entity="alert", user_id=current_user.id,
               workspace_id=workspace_id, entity_id=str(alert_id),
               details=", ".join(sorted(changes.keys())))
    return _out(db, alert, current_user)


@router.post("/alerts/{alert_id}/check", response_model=AlertOut)
def check_alert_now(
    workspace_id: int, alert_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
):
    """Verifica o alerta agora, sem esperar o intervalo. E a MESMA verificacao do monitor: consulta a medida, grava o
    ultimo valor e, se a regra for satisfeita e o intervalo de aviso (cooldown) ja tiver passado, envia o e-mail."""
    alert = _get_alert(db, workspace_id, alert_id, current_user, "alerta.editar")
    require_can_act(db, current_user, workspace_id, alert.created_by_id, "alerta.editar", "Voce so verifica os alertas que voce criou.", db.get(Report, alert.report_id))
    # Trava contra clique repetido: cada verificacao e uma consulta ao Power BI
    if alert.last_checked_at is not None:
        elapsed = (datetime.now(timezone.utc) - _as_utc(alert.last_checked_at)).total_seconds()
        if elapsed < MIN_SECONDS_BETWEEN_CHECKS:
            raise HTTPException(status_code=429, detail="Este alerta acabou de ser verificado. Aguarde alguns segundos e tente de novo.")
    # O monitor grava e fecha a sessao que recebe: ele usa uma propria, e esta so relê o alerta depois
    alert_runner.check_alert(alert_id, _new_session)
    db.refresh(alert)
    log_action(db, action="alert_checked_now", entity="alert", user_id=current_user.id,
               workspace_id=workspace_id, entity_id=str(alert_id), details=alert.last_status or "")
    return _out(db, alert, current_user)


@router.delete("/alerts/{alert_id}", status_code=204)
def delete_alert(
    workspace_id: int, alert_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
):
    alert = _get_alert(db, workspace_id, alert_id, current_user, "alerta.excluir")
    require_can_act(db, current_user, workspace_id, alert.created_by_id, "alerta.excluir", "Voce so exclui os alertas que voce criou.", db.get(Report, alert.report_id))
    db.delete(alert)
    db.commit()
    log_action(db, action="alert_deleted", entity="alert", user_id=current_user.id,
               workspace_id=workspace_id, entity_id=str(alert_id))
    return Response(status_code=204)


@admin_router.get("/", response_model=list[AlertOut])
def list_all_alerts(db: Session = Depends(get_db), current_user: User = Depends(require_global_permission("alerta.todas"))):
    """Todos os alertas do portal, de todas as coleções. `can_edit` e `can_delete` dizem o que quem olha pode fazer com
    cada um (o servidor confere de novo ao editar ou excluir)."""
    alerts = (
        db.query(ReportAlert)
        .join(Report, Report.id == ReportAlert.report_id)
        .order_by(Report.collection_id, ReportAlert.report_id, ReportAlert.id)
        .all()
    )
    return [_out(db, a, current_user) for a in alerts]


@admin_router.get("/reports")
def list_reports_for_new_alert(
    db: Session = Depends(get_db), current_user: User = Depends(require_global_permission("alerta.todas"))
):
    """Os relatórios em que quem olha pode criar um alerta (tem `alerta.criar` na coleção), para escolher onde criar o novo."""
    rows = (
        db.query(Report, Workspace)
        .join(Workspace, Workspace.id == Report.collection_id)
        .order_by(Workspace.name, Report.name)
        .all()
    )
    result = []
    for report, workspace in rows:
        # Vale o que a pessoa tem NESTE relatorio: dado direto nele, vindo da coleção ou herdado
        if can_in_report(db, current_user, report, "alerta.criar"):
            result.append(
                {
                    "report_id": report.id,
                    "report_name": report.name,
                    "collection_id": workspace.id,
                    "collection_name": workspace.name,
                }
            )
    return result
