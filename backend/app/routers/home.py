from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.audit import log_view_once
from app.core.database import get_db
from app.core.workspace_deps import get_effective_roles_map
from app.models.audit_log import AuditLog
from app.models.report import Report
from app.models.report_grant import ReportCollection
from app.models.user import User
from app.models.workspace import Workspace
from app.routers.auth import get_current_user
from app.schemas.home import HomeReportEntry

router = APIRouter(prefix="/home", tags=["home"])

# Quantos relatorios cada aba de destaque mostra (Recentes e Recomendado)
HOME_LIMIT = 12
# Quantas linhas ler antes de filtrar acesso; folga pra descartar relatorios apagados ou sem acesso
CANDIDATES = 200
# Janela em que as aberturas contam para o Recomendado
RECOMMENDED_DAYS = 30


def _to_entry(report: Report, folder: Workspace) -> HomeReportEntry:
    return HomeReportEntry(
        id=report.id,
        name=report.name,
        collection_id=folder.id,
        collection_name=folder.name,
        collection_icon=folder.icon,
        collection_color=folder.color,
        thumbnail_url=report.thumbnail_url,
        display_type=report.display_type,
    )


def _accessible_reports(db: Session, user_id: int) -> dict[int, HomeReportEntry]:
    """Os relatorios que a pessoa ve, pelo acesso as colecoes: os das colecoes que ela acessa e os que aparecem em uma
    pasta dela por vinculo (um relatorio em varias pastas entra uma vez). Relatorio dado direto, sem a colecao, fica fora
    daqui e continua na aba Compartilhados. A Raiz nunca entra: o mapa de acesso ja a tira."""
    workspace_ids = set(get_effective_roles_map(db, user_id))
    if not workspace_ids:
        return {}

    # Para cada relatorio vinculado, a primeira pasta vinculada que a pessoa acessa
    linked_folder: dict[int, int] = {}
    links = (
        db.query(ReportCollection.report_id, ReportCollection.collection_id)
        .filter(ReportCollection.collection_id.in_(workspace_ids))
        .order_by(ReportCollection.id)
        .all()
    )
    for report_id, collection_id in links:
        linked_folder.setdefault(report_id, collection_id)

    reports = (
        db.query(Report)
        .filter((Report.collection_id.in_(workspace_ids)) | (Report.id.in_(list(linked_folder) or [-1])))
        .order_by(Report.name, Report.id)
        .all()
    )
    folder_ids = {r.collection_id if r.collection_id in workspace_ids else linked_folder[r.id] for r in reports}
    folders = {w.id: w for w in db.query(Workspace).filter(Workspace.id.in_(folder_ids or {-1})).all()}

    result: dict[int, HomeReportEntry] = {}
    for report in reports:
        folder_id = report.collection_id if report.collection_id in workspace_ids else linked_folder[report.id]
        folder = folders.get(folder_id)
        if folder is not None:
            result[report.id] = _to_entry(report, folder)
    return result


@router.post("/collections/{workspace_id}/view", status_code=204)
def record_collection_view(
    workspace_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workspace = db.query(Workspace).get(workspace_id)
    if not workspace:
        raise HTTPException(status_code=404, detail="Colecao nao encontrada")

    roles_by_workspace = get_effective_roles_map(db, current_user.id)
    if roles_by_workspace.get(workspace_id) is None:
        raise HTTPException(status_code=403, detail="Voce nao tem acesso a essa colecao")

    # Reabrir a mesma colecao em seguida nao grava outra linha: cada abertura virava uma linha
    # de auditoria (a tabela crescia sem limite e poluia a tela de auditoria). Dentro da janela
    # a visita anterior ja representa "visto recentemente".
    log_view_once(
        db,
        action="view_collection",
        entity="workspace",
        user_id=current_user.id,
        workspace_id=workspace_id,
        entity_id=workspace_id,
    )


@router.get("/reports", response_model=list[HomeReportEntry])
def list_home_reports(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Todos os relatorios que a pessoa ve pelo acesso as colecoes, em ordem de nome."""
    return list(_accessible_reports(db, current_user.id).values())


@router.get("/recent", response_model=list[HomeReportEntry])
def list_recent_reports(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Os relatorios que a pessoa abriu por ultimo: uma linha por relatorio, com a abertura mais recente primeiro.
    Descarta o que foi apagado ou que ela perdeu o acesso."""
    last_view = func.max(AuditLog.created_at).label("last_view")
    rows = (
        db.query(AuditLog.entity_id, last_view)
        .filter(
            AuditLog.user_id == current_user.id,
            AuditLog.action == "view_report",
            AuditLog.entity_id.isnot(None),
        )
        .group_by(AuditLog.entity_id)
        .order_by(last_view.desc(), AuditLog.entity_id.desc())
        .limit(CANDIDATES)
        .all()
    )
    accessible = _accessible_reports(db, current_user.id)

    entries: list[HomeReportEntry] = []
    for row in rows:
        entry = accessible.get(int(row.entity_id)) if str(row.entity_id).isdigit() else None
        if entry is None:
            continue
        entries.append(entry)
        if len(entries) >= HOME_LIMIT:
            break
    return entries


@router.get("/recommended", response_model=list[HomeReportEntry])
def list_recommended_reports(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Os mais abertos nos ultimos 30 dias entre os relatorios que a pessoa ve. Se houver menos que o limite, completa com
    os mais novos, para a aba nunca ficar vazia numa instalacao sem historico."""
    accessible = _accessible_reports(db, current_user.id)
    if not accessible:
        return []

    since = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=RECOMMENDED_DAYS)
    opens = func.count(AuditLog.id).label("opens")
    rows = (
        db.query(AuditLog.entity_id, opens)
        .filter(AuditLog.action == "view_report", AuditLog.entity_id.isnot(None), AuditLog.created_at >= since)
        .group_by(AuditLog.entity_id)
        .order_by(opens.desc(), AuditLog.entity_id.desc())
        .limit(CANDIDATES)
        .all()
    )

    entries: list[HomeReportEntry] = []
    seen: set[int] = set()
    for row in rows:
        report_id = int(row.entity_id) if str(row.entity_id).isdigit() else None
        if report_id in accessible and report_id not in seen:
            entries.append(accessible[report_id])
            seen.add(report_id)
        if len(entries) >= HOME_LIMIT:
            return entries

    # Completa com os mais novos (maior id = cadastrado depois)
    for report_id in sorted(accessible, reverse=True):
        if report_id not in seen:
            entries.append(accessible[report_id])
        if len(entries) >= HOME_LIMIT:
            break
    return entries
