"""Modo TV: cadastro das TVs (com o que passa em cada uma e quem pode ver ou mexer) e a entrada da propria TV.

Duas partes:
- `router` (/tvs): para a pessoa logada. Ver (e utilizar) e modificar sao por TV (core/tv_access.py); criar TV e a
  permissao geral `tv.criar`.
- `player_router` (/tv-player): para a TV, sem login. Ela abre a pagina fixa /painel, digita o codigo que muda com o
  tempo (core/tv.py, o codigo diz de qual TV e) e recebe um token proprio de aparelho, que so serve para ler a lista
  dela, mandar o sinal de vida e buscar os embeds dos relatorios dessa lista."""

import logging
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.core import powerbi, rls_output, tv as tv_core, tv_access, tv_images
from app.core.access_deps import require_global_permission
from app.core.access_engine import effective_access
from app.core.audit import log_action
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.models.report import Report
from app.models.tv import Tv, TvDevice, TvGrant, TvItem
from app.models.user import User
from app.models.workspace import Group, Workspace
from app.routers import powerbi as embed_router
from app.routers.auth import get_current_user
from app.schemas.powerbi import EmbedConfig

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/tvs", tags=["tv"])
player_router = APIRouter(prefix="/tv-player", tags=["tv-player"])

TV_UPLOAD_DIR = Path(__file__).resolve().parent.parent.parent / "static" / "uploads" / "tv"
MAX_IMAGE_BYTES = 10 * 1024 * 1024
MIN_SECONDS = 3
MAX_SECONDS = 3600
MAX_ITEMS = 100
# O aparelho manda um sinal a cada minuto; sem sinal por 3 minutos a TV deixa de contar como "em exibicao"
ONLINE_WINDOW = timedelta(minutes=3)

ItemKind = Literal["report_page", "image", "youtube"]


# --- Entradas e saidas -----------------------------------------------------------------------------------------------


class ItemIn(BaseModel):
    kind: ItemKind
    seconds: int = Field(ge=MIN_SECONDS, le=MAX_SECONDS)
    report_id: Optional[int] = None
    page_name: Optional[str] = None
    image_url: Optional[str] = None
    video_url: Optional[str] = None
    sound: bool = False
    # Relatorio com RLS: a funcao que a TV usa (so vale com a chave geral ligada, e a pessoa precisa te-la)
    rls_role: Optional[str] = Field(default=None, max_length=200)
    # Pagina de relatorio: "image" (a imagem baixada do Power BI, o padrao dos itens novos) ou "live" (o relatorio ao vivo)
    display_mode: Literal["image", "live"] = "image"


class ItemsIn(BaseModel):
    items: list[ItemIn] = Field(max_length=MAX_ITEMS)


class ItemOut(BaseModel):
    id: int
    kind: ItemKind
    seconds: int
    report_id: Optional[int] = None
    report_name: Optional[str] = None
    collection_name: Optional[str] = None
    page_name: Optional[str] = None
    page_title: Optional[str] = None
    image_url: Optional[str] = None
    video_id: Optional[str] = None
    sound: bool = False
    rls_role: Optional[str] = None
    display_mode: Optional[Literal["image", "live"]] = None  # so nas paginas de relatorio
    image_state: Optional[Literal["ready", "pending", "failed"]] = None  # so no modo imagem
    image_updated_at: Optional[datetime] = None
    image_error: Optional[str] = None


class TvCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def _strip(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Informe o nome da TV")
        return value


class TvUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    # Vazio (null) = a TV fica conectada para sempre
    session_hours: Optional[int] = Field(default=None, ge=tv_core.MIN_SESSION_HOURS, le=tv_core.MAX_SESSION_HOURS)
    # Vazio (null) = a TV nao atualiza os dados sozinha
    refresh_minutes: Optional[int] = Field(default=None, ge=tv_core.MIN_REFRESH_MINUTES, le=tv_core.MAX_REFRESH_MINUTES)

    @field_validator("name")
    @classmethod
    def _strip(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return value
        value = value.strip()
        if not value:
            raise ValueError("Informe o nome da TV")
        return value


KEEP_AWAKE_STATES = ("playing", "blocked")


class DeviceOut(BaseModel):
    id: int
    label: str
    connected_at: Optional[datetime]
    last_seen_at: Optional[datetime]
    online: bool
    # O item que o aparelho esta mostrando agora (so vale com o aparelho em exibicao; vazio se nao informou)
    current_item_id: Optional[int] = None
    # Se o video que segura a tela acesa esta tocando no aparelho ("playing") ou a TV o recusou ("blocked"); so com o aparelho
    # em exibicao e se a versao do painel informou
    keep_awake: Optional[str] = None


class HeartbeatIn(BaseModel):
    item_id: Optional[int] = None
    # Texto livre de proposito: valor desconhecido vira "nao informado" no servidor em vez de recusar o sinal da TV
    keep_awake: Optional[str] = None


class TvSummary(BaseModel):
    id: int
    name: str
    level: Literal["ver", "modificar"]
    items_count: int
    total_seconds: int
    session_hours: Optional[int]
    refresh_minutes: Optional[int]
    online: bool
    # "live" = em exibicao agora, "silent" = ja conectou mas esta sem sinal, "never" = nunca foi conectada
    status: Literal["live", "silent", "never"]
    online_devices: int
    devices_count: int
    last_seen_at: Optional[datetime]


class TvOut(TvSummary):
    items: list[ItemOut]
    devices: list[DeviceOut]


class CodeOut(BaseModel):
    code: str
    expires_in_seconds: int
    step_seconds: int = tv_core.CODE_STEP_SECONDS


class GrantIn(BaseModel):
    user_id: Optional[int] = None
    group_id: Optional[int] = None
    level: Literal["ver", "modificar"]


class GrantsIn(BaseModel):
    grants: list[GrantIn] = Field(max_length=500)


class GrantOut(BaseModel):
    user_id: Optional[int] = None
    group_id: Optional[int] = None
    name: str
    level: Literal["ver", "modificar"]


class PersonOut(BaseModel):
    id: int
    name: str
    email: Optional[str] = None


class PeopleOut(BaseModel):
    users: list[PersonOut]
    groups: list[PersonOut]


class ReportChoice(BaseModel):
    id: int
    name: str
    collection_id: int
    collection_name: str


class PageChoice(BaseModel):
    name: str
    title: str


class ConnectIn(BaseModel):
    code: str = Field(min_length=1, max_length=32)


class ConnectOut(BaseModel):
    token: str
    expires_at: Optional[datetime] = None
    name: str


class PlayerItem(BaseModel):
    id: int
    report_id: Optional[int] = None
    kind: ItemKind
    seconds: int
    report_name: Optional[str] = None
    page_name: Optional[str] = None
    image_url: Optional[str] = None
    video_id: Optional[str] = None
    sound: bool = False
    display_mode: Optional[Literal["image", "live"]] = None
    # No modo imagem: quando a imagem foi baixada (muda a cada imagem nova; a TV so busca de novo quando muda). Vazio = ainda nao ha.
    image_version: Optional[str] = None


class PlaylistOut(BaseModel):
    name: str
    refresh_minutes: Optional[int] = None
    items: list[PlayerItem]


# --- Apoio -----------------------------------------------------------------------------------------------------------


def _utc(value: Optional[datetime]) -> Optional[datetime]:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def _seen_recently(value: Optional[datetime]) -> bool:
    seen = _utc(value)
    return seen is not None and datetime.now(timezone.utc) - seen < ONLINE_WINDOW


def _is_online(tv: Tv) -> bool:
    return any(_seen_recently(d.last_seen_at) for d in tv.devices) or _seen_recently(tv.last_seen_at)


def _status(tv: Tv) -> str:
    if _is_online(tv):
        return "live"
    return "silent" if (tv.devices or tv.last_seen_at is not None) else "never"


def _device_out(device: TvDevice) -> DeviceOut:
    return DeviceOut(
        id=device.id,
        label=device.label or "Aparelho sem identificacao",
        connected_at=_utc(device.connected_at),
        last_seen_at=_utc(device.last_seen_at),
        online=_seen_recently(device.last_seen_at),
        current_item_id=device.current_item_id if _seen_recently(device.last_seen_at) else None,
        keep_awake=device.keep_awake if _seen_recently(device.last_seen_at) else None,
    )


def _summary(tv: Tv, level: str) -> dict:
    return {
        "id": tv.id,
        "name": tv.name,
        "level": level,
        "items_count": len(tv.items),
        "total_seconds": sum(item.seconds for item in tv.items),
        "session_hours": tv.session_hours,
        "refresh_minutes": tv.refresh_minutes,
        "online": _is_online(tv),
        "status": _status(tv),
        "online_devices": sum(1 for d in tv.devices if _seen_recently(d.last_seen_at)),
        "devices_count": len(tv.devices),
        "last_seen_at": _utc(max((d.last_seen_at for d in tv.devices if d.last_seen_at), default=tv.last_seen_at)),
    }


def _item_out(db: Session, item: TvItem) -> ItemOut:
    report = db.query(Report).get(item.report_id) if item.report_id else None
    collection = db.query(Workspace).get(report.collection_id) if report else None
    return ItemOut(
        id=item.id,
        kind=item.kind,
        seconds=item.seconds,
        report_id=item.report_id,
        report_name=report.name if report else None,
        collection_name=collection.name if collection else None,
        page_name=item.page_name,
        image_url=item.image_url,
        video_id=item.video_id,
        sound=bool(item.sound),
        rls_role=item.rls_role,
        display_mode=tv_images.item_mode(item) if item.kind == "report_page" else None,
        image_state=_image_state(item),
        image_updated_at=_utc(item.image_updated_at) if _image_state(item) == "ready" else None,
        image_error=item.image_error if tv_images.item_mode(item) == tv_images.MODE_IMAGE else None,
    )


def _image_state(item: TvItem) -> Optional[str]:
    if tv_images.item_mode(item) != tv_images.MODE_IMAGE:
        return None
    if tv_images.image_path(item) is not None:
        return "ready"
    return "failed" if item.image_error else "pending"


def _tv_out(db: Session, tv: Tv, level: str) -> TvOut:
    return TvOut(**_summary(tv, level), items=[_item_out(db, i) for i in tv.items], devices=[_device_out(d) for d in tv.devices])


def _get_tv(db: Session, tv_id: int) -> Tv:
    tv = db.query(Tv).get(tv_id)
    if tv is None:
        raise HTTPException(status_code=404, detail="TV nao encontrada")
    return tv


def _require_level(db: Session, user: User, tv_id: int, needed: str) -> tuple[Tv, str]:
    """A TV e o nivel da pessoa nela. Quem nao enxerga a TV recebe 404 (nao revela que ela existe); quem enxerga mas
    nao pode o que pediu recebe 403."""
    tv = _get_tv(db, tv_id)
    level = tv_access.level_in_tv(db, user.id, tv_id)
    if level is None:
        raise HTTPException(status_code=404, detail="TV nao encontrada")
    if needed == tv_access.MODIFY and level != tv_access.MODIFY:
        raise HTTPException(status_code=403, detail="Voce nao tem permissao para modificar esta TV")
    return tv, level


def _remove_image_file(url: Optional[str]) -> None:
    if not url or not url.startswith("/static/uploads/tv/"):
        return
    try:
        (TV_UPLOAD_DIR / url.removeprefix("/static/uploads/tv/")).unlink(missing_ok=True)
    except OSError:
        pass


def _sniff_image(head: bytes) -> Optional[str]:
    """A extensao certa pelo conteudo do arquivo, nao pelo tipo que o navegador disse: so PNG, JPG, GIF e WebP."""
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if head.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return ".gif"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return ".webp"
    return None


def _visible_workspace_ids(db: Session, user: User) -> Optional[set[int]]:
    """As colecoes que a pessoa ve; None = todas (administrador)."""
    access = effective_access(db, user.id)
    if access.is_admin:
        return None
    return access.workspace_ids_with("colecao.ver")


def _is_rls(db: Session, report: Report) -> bool:
    connection = embed_router._get_connection_or_error(db, report)
    static = embed_router._get_report_static(connection, report.collection_id, report)
    return bool(static["needs_identity"])


def _audit(db: Session, user: Optional[User], action: str, tv: Tv, details: Optional[str] = None) -> None:
    log_action(db, action=action, entity="tv", user_id=user.id if user else None, entity_id=str(tv.id), details=details or tv.name)


# --- Rotas da pessoa logada ------------------------------------------------------------------------------------------


@router.get("", response_model=list[TvSummary])
def list_tvs(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    levels = tv_access.levels_for_user(db, current_user.id)
    if not levels:
        return []
    tvs = db.query(Tv).filter(Tv.id.in_(levels)).order_by(Tv.name).all()
    return [_summary(tv, levels[tv.id]) for tv in tvs]


@router.post("", response_model=TvOut, status_code=201)
def create_tv(
    data: TvCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_global_permission(tv_access.CREATE_KEY)),
):
    tv = Tv(name=data.name, link_secret=tv_core.new_secret(), code_secret=tv_core.new_secret(), created_by=current_user.id)
    db.add(tv)
    db.flush()
    # Quem cria a TV pode modificar ela (senao criaria algo que nao consegue abrir)
    db.add(TvGrant(tv_id=tv.id, user_id=current_user.id, level=tv_access.MODIFY))
    db.commit()
    db.refresh(tv)
    _audit(db, current_user, "create_tv", tv)
    return _tv_out(db, tv, tv_access.MODIFY)


@router.get("/people", response_model=PeopleOut)
def list_people(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Pessoas e grupos para escolher quem acessa uma TV. So para quem pode modificar alguma TV."""
    levels = tv_access.levels_for_user(db, current_user.id)
    if tv_access.MODIFY not in levels.values():
        raise HTTPException(status_code=403, detail="Voce nao tem permissao para essa acao")
    users = db.query(User).order_by(User.email).all()
    groups = db.query(Group).order_by(Group.name).all()
    return PeopleOut(
        users=[PersonOut(id=u.id, name=u.name or u.email, email=u.email) for u in users],
        groups=[PersonOut(id=g.id, name=g.name) for g in groups],
    )


@router.get("/available-reports", response_model=list[ReportChoice])
def available_reports(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Os relatorios que a pessoa pode colocar numa TV: os das colecoes que ela ve. Quem so olha uma TV nao monta lista."""
    levels = tv_access.levels_for_user(db, current_user.id)
    if tv_access.MODIFY not in levels.values() and not tv_access.can_create(db, current_user.id):
        raise HTTPException(status_code=403, detail="Voce nao tem permissao para essa acao")
    visible = _visible_workspace_ids(db, current_user)
    query = db.query(Report, Workspace).join(Workspace, Workspace.id == Report.collection_id)
    if visible is not None:
        query = query.filter(Report.collection_id.in_(visible or {-1}))
    rows = query.order_by(Workspace.name, Report.name).all()
    return [ReportChoice(id=r.id, name=r.name, collection_id=w.id, collection_name=w.name) for r, w in rows]


@router.get("/report-pages/{report_id}", response_model=list[PageChoice])
def report_pages(report_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """As paginas de um relatorio, para escolher qual passa na TV (so as escolhidas para o relatorio, se houver)."""
    report = db.query(Report).get(report_id)
    visible = _visible_workspace_ids(db, current_user)
    if report is None or (visible is not None and report.collection_id not in visible):
        raise HTTPException(status_code=404, detail="Relatorio nao encontrado")
    connection = embed_router._get_connection_or_error(db, report)
    pages = powerbi.list_pages(embed_router._connection_snapshot(connection), report.pbi_workspace_id, report.pbi_report_id)
    allowed = list(report.pbi_page_names or [])
    return [
        PageChoice(name=p["name"], title=p.get("displayName") or p["name"])
        for p in pages
        if not allowed or p["name"] in allowed
    ]


@router.get("/{tv_id}", response_model=TvOut)
def get_tv(tv_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    tv, level = _require_level(db, current_user, tv_id, tv_access.VIEW)
    return _tv_out(db, tv, level)


@router.put("/{tv_id}", response_model=TvOut)
def update_tv(tv_id: int, data: TvUpdate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    tv, level = _require_level(db, current_user, tv_id, tv_access.MODIFY)
    changes = data.model_dump(exclude_unset=True)
    if "name" in changes and changes["name"] is not None:
        tv.name = changes["name"]
    if "session_hours" in changes:
        tv.session_hours = changes["session_hours"]
    if "refresh_minutes" in changes:
        tv.refresh_minutes = changes["refresh_minutes"]
    db.commit()
    db.refresh(tv)
    _audit(db, current_user, "update_tv", tv)
    return _tv_out(db, tv, level)


@router.delete("/{tv_id}", status_code=204)
def delete_tv(tv_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    tv, _ = _require_level(db, current_user, tv_id, tv_access.MODIFY)
    images = [item.image_url for item in tv.items if item.image_url]
    shots = [item.image_file for item in tv.items if item.image_file]
    name = tv.name
    db.delete(tv)
    db.commit()
    for url in images:
        _remove_image_file(url)
    tv_images.remove_files(shots)
    log_action(db, action="delete_tv", entity="tv", user_id=current_user.id, entity_id=str(tv_id), details=name)


class ReportRlsOut(BaseModel):
    rls: bool
    switch_on: bool
    roles: list[str]


@router.get("/report-rls/{report_id}", response_model=ReportRlsOut)
def report_rls(report_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Para a tela de montar a TV: o relatorio tem RLS? a chave geral esta ligada? e quais funcoes a pessoa tem nele (a TV so
    pode usar uma delas)."""
    report = db.query(Report).get(report_id)
    visible = _visible_workspace_ids(db, current_user)
    if report is None or (visible is not None and report.collection_id not in visible):
        raise HTTPException(status_code=404, detail="Relatorio nao encontrado")
    if not _is_rls(db, report):
        return ReportRlsOut(rls=False, switch_on=rls_output.switch_on(db), roles=[])
    return ReportRlsOut(rls=True, switch_on=rls_output.switch_on(db), roles=rls_output.roles_held_by(db, current_user, report))


@router.put("/{tv_id}/items", response_model=TvOut)
def replace_items(tv_id: int, data: ItemsIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    tv, level = _require_level(db, current_user, tv_id, tv_access.MODIFY)
    already = {item.report_id for item in tv.items if item.report_id}
    # (relatorio, funcao) que ja estavam na TV e quem os escolheu: manter o mesmo item nao exige que quem edita tenha a funcao
    kept_roles = {(item.report_id, item.rls_role): item.rls_role_user_id for item in tv.items if item.rls_role}
    visible = _visible_workspace_ids(db, current_user)
    old_images = {item.image_url for item in tv.items if item.image_url}
    # Imagens baixadas dos itens de antes: o item igual (mesmo relatorio, pagina e funcao) as leva junto, sem baixar de novo
    old_shots: dict[tuple, list[TvItem]] = {}
    for item in tv.items:
        if item.kind == "report_page" and tv_images.item_mode(item) == tv_images.MODE_IMAGE and item.image_file:
            old_shots.setdefault((item.report_id, item.page_name, item.rls_role or ""), []).append(item)
    old_shot_files = {item.image_file for item in tv.items if item.image_file}
    carried: dict[int, TvItem] = {}  # posicao da linha nova -> item antigo de onde veio a imagem

    rows: list[TvItem] = []
    for position, entry in enumerate(data.items):
        row = TvItem(tv_id=tv.id, position=position, kind=entry.kind, seconds=entry.seconds)
        if entry.kind == "report_page":
            if not entry.report_id or not entry.page_name:
                raise HTTPException(status_code=422, detail="Escolha o relatorio e a pagina de cada item de relatorio")
            report = db.query(Report).get(entry.report_id)
            if report is None:
                raise HTTPException(status_code=404, detail="Relatorio nao encontrado")
            # Um relatorio que ja estava na TV continua valendo mesmo para quem nao o enxerga (outra pessoa o colocou);
            # um relatorio novo so entra se quem monta a lista o enxerga e ele nao tem seguranca por linha.
            if report.id not in already:
                if visible is not None and report.collection_id not in visible:
                    raise HTTPException(status_code=403, detail="Voce nao tem acesso ao relatorio escolhido")
            if _is_rls(db, report):
                role = (entry.rls_role or "").strip()
                if not rls_output.switch_on(db):
                    raise HTTPException(
                        status_code=400,
                        detail=f"O relatorio {report.name} tem seguranca por linha (RLS) e nao pode passar na TV. " + rls_output.SWITCH_OFF_MESSAGE,
                    )
                if not role:
                    raise HTTPException(status_code=400, detail=f"Escolha a funcao de seguranca que a TV usa para o relatorio {report.name}.")
                if (report.id, role) in kept_roles and kept_roles[(report.id, role)] is not None:
                    builder_id = kept_roles[(report.id, role)]  # o mesmo item de antes: continua com quem o escolheu
                else:
                    # Funcao nova: so entre as que quem monta tem (administrador tambem: a TV nunca mostra mais que o montador ve)
                    if role not in rls_output.roles_held_by(db, current_user, report):
                        raise HTTPException(status_code=403, detail=f"Voce nao tem a funcao {role} neste relatorio, entao nao pode escolhe-la para a TV.")
                    builder_id = current_user.id
                row.rls_role, row.rls_role_user_id = role, builder_id
            row.report_id, row.page_name = report.id, entry.page_name
            row.display_mode = entry.display_mode
            if entry.display_mode == tv_images.MODE_IMAGE:
                same = old_shots.get((report.id, entry.page_name, row.rls_role or ""))
                if same:
                    carried[position] = same.pop(0)
        elif entry.kind == "image":
            url = entry.image_url or ""
            if not url.startswith("/static/uploads/tv/") or ".." in url:
                raise HTTPException(status_code=422, detail="Envie a imagem pelo sistema antes de colocar na lista")
            row.image_url = url
        else:
            video_id = tv_core.youtube_video_id(entry.video_url or "")
            if video_id is None:
                raise HTTPException(status_code=422, detail="O link do YouTube nao e valido")
            row.video_id, row.sound = video_id, bool(entry.sound)
        rows.append(row)

    for position, old in carried.items():
        rows[position].image_file = old.image_file
        rows[position].image_updated_at = old.image_updated_at
        rows[position].image_source_refresh = old.image_source_refresh
        rows[position].image_error = old.image_error
        rows[position].image_checked_at = old.image_checked_at
    tv.items.clear()
    db.flush()
    for row in rows:
        tv.items.append(row)
    db.commit()
    db.refresh(tv)
    for url in old_images - {r.image_url for r in rows if r.image_url}:
        _remove_image_file(url)
    tv_images.remove_files(old_shot_files - {r.image_file for r in rows if r.image_file})
    # Item novo no modo imagem: baixa a imagem agora, em segundo plano (a TV mostra "Preparando" ate ela chegar)
    tv_images.start_refresh_in_background(
        [i.id for i in tv.items if tv_images.item_mode(i) == tv_images.MODE_IMAGE and not i.image_file and not i.image_error]
    )
    _audit(db, current_user, "update_tv_items", tv, f"{tv.name}: {len(rows)} itens")
    return _tv_out(db, tv, level)


@router.get("/{tv_id}/items/{item_id}/image")
def item_image_preview(
    tv_id: int,
    item_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """A imagem da pagina de um item, para a previa do cadastro. A imagem pode ter dado de beneficiario, entao so sai para quem
    ve a TV E tambem ve aquele relatorio (nas regras de sempre, inclusive o horario do relatorio); num item com funcao de
    RLS, so para quem tem essa mesma funcao no modelo (falha fechada, administrador incluido)."""
    from app.core.access_catalog import REPORT_VIEW
    from app.core.access_engine import can_in_report
    from app.core.report_schedule import ensure_report_open

    _require_level(db, current_user, tv_id, tv_access.VIEW)
    item = db.query(TvItem).filter(TvItem.id == item_id, TvItem.tv_id == tv_id).first()
    report = db.query(Report).get(item.report_id) if item is not None and item.report_id else None
    path = tv_images.image_path(item) if item is not None and tv_images.item_mode(item) == tv_images.MODE_IMAGE else None
    if report is None or path is None:
        raise HTTPException(status_code=404, detail="Imagem nao encontrada")
    if not can_in_report(db, current_user.id, REPORT_VIEW, report):
        raise HTTPException(status_code=403, detail="Voce nao tem acesso a este relatorio")
    ensure_report_open(db, current_user, report.id)
    if item.rls_role:
        if item.rls_role not in rls_output.roles_held_by(db, current_user, report):
            raise HTTPException(status_code=403, detail="Este item usa uma funcao de seguranca que voce nao tem")
        log_action(
            db, action="rls_output_tv_preview", entity="tv", user_id=current_user.id, entity_id=str(tv_id),
            details=f"item {item.id}: funcao {item.rls_role}",
        )
    return FileResponse(path, media_type="image/png", headers={"Cache-Control": "private, no-store"})


@router.post("/{tv_id}/items/{item_id}/refresh-image", status_code=202)
def refresh_item_image(tv_id: int, item_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """"Atualizar agora": baixa de novo a imagem da pagina, em segundo plano. A tela acompanha pelo estado do item."""
    tv, _ = _require_level(db, current_user, tv_id, tv_access.MODIFY)
    item = next((i for i in tv.items if i.id == item_id), None)
    if item is None or item.kind != "report_page":
        raise HTTPException(status_code=404, detail="Item nao encontrado")
    if tv_images.item_mode(item) != tv_images.MODE_IMAGE:
        raise HTTPException(status_code=400, detail="Este item mostra o relatorio ao vivo, nao uma imagem.")
    tv_images.start_refresh_in_background([item.id])
    _audit(db, current_user, "refresh_tv_image", tv, f"{tv.name}: item {item.id}")
    return {"started": True}


@router.post("/{tv_id}/image")
def upload_image(tv_id: int, file: UploadFile, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Guarda a imagem e devolve o endereco para usar num item. Confere o conteudo do arquivo, nao so o tipo informado."""
    _require_level(db, current_user, tv_id, tv_access.MODIFY)
    contents = file.file.read(MAX_IMAGE_BYTES + 1)
    if len(contents) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Imagem maior que o limite de 10MB")
    extension = _sniff_image(contents[:16])
    if extension is None:
        raise HTTPException(status_code=400, detail="Formato de imagem nao suportado (use PNG, JPG, GIF ou WebP)")
    TV_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    filename = f"{uuid.uuid4().hex}{extension}"
    (TV_UPLOAD_DIR / filename).write_bytes(contents)
    return {"image_url": f"/static/uploads/tv/{filename}"}


@router.get("/{tv_id}/code", response_model=CodeOut)
def get_code(tv_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    tv, _ = _require_level(db, current_user, tv_id, tv_access.VIEW)
    code, left = tv_core.current_code(tv)
    return CodeOut(code=code, expires_in_seconds=left)


@router.post("/{tv_id}/disconnect", status_code=204)
def disconnect_tv(tv_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    tv, _ = _require_level(db, current_user, tv_id, tv_access.VIEW)
    tv.sessions_revoked_at = datetime.now(timezone.utc)
    tv.last_seen_at = None
    for device in list(tv.devices):
        db.delete(device)
    db.commit()
    _audit(db, current_user, "tv_disconnect", tv)


@router.delete("/{tv_id}/devices/{device_id}", status_code=204)
def disconnect_device(tv_id: int, device_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Desconecta so um aparelho: o token dele deixa de valer e ele precisa do codigo de novo. Os outros seguem."""
    tv, _ = _require_level(db, current_user, tv_id, tv_access.VIEW)
    device = db.query(TvDevice).filter(TvDevice.id == device_id, TvDevice.tv_id == tv.id).first()
    if device is None:
        raise HTTPException(status_code=404, detail="Aparelho nao encontrado")
    label = device.label
    db.delete(device)
    db.commit()
    _audit(db, current_user, "tv_disconnect_device", tv, f"{tv.name}: {label}")


@router.get("/{tv_id}/grants", response_model=list[GrantOut])
def get_grants(tv_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    _require_level(db, current_user, tv_id, tv_access.MODIFY)
    result: list[GrantOut] = []
    for grant in db.query(TvGrant).filter(TvGrant.tv_id == tv_id).order_by(TvGrant.id).all():
        if grant.user_id is not None:
            user = db.query(User).get(grant.user_id)
            name = (user.name or user.email) if user else "(pessoa removida)"
        else:
            group = db.query(Group).get(grant.group_id)
            name = group.name if group else "(grupo removido)"
        result.append(GrantOut(user_id=grant.user_id, group_id=grant.group_id, name=name, level=grant.level))
    return result


@router.put("/{tv_id}/grants", response_model=list[GrantOut])
def replace_grants(tv_id: int, data: GrantsIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    tv, _ = _require_level(db, current_user, tv_id, tv_access.MODIFY)
    seen: dict[tuple[str, int], str] = {}
    for grant in data.grants:
        if (grant.user_id is None) == (grant.group_id is None):
            raise HTTPException(status_code=422, detail="Cada permissao e de uma pessoa ou de um grupo")
        key = ("user", grant.user_id) if grant.user_id is not None else ("group", grant.group_id)
        # Se a mesma pessoa ou grupo aparecer duas vezes, vale a permissao maior
        if tv_access._RANK[grant.level] > tv_access._RANK.get(seen.get(key, ""), 0):
            seen[key] = grant.level
    user_ids = [i for (kind, i) in seen if kind == "user"]
    group_ids = [i for (kind, i) in seen if kind == "group"]
    if user_ids and db.query(User).filter(User.id.in_(user_ids)).count() != len(user_ids):
        raise HTTPException(status_code=404, detail="Pessoa nao encontrada")
    if group_ids and db.query(Group).filter(Group.id.in_(group_ids)).count() != len(group_ids):
        raise HTTPException(status_code=404, detail="Grupo nao encontrado")
    db.query(TvGrant).filter(TvGrant.tv_id == tv_id).delete()
    for (kind, subject_id), level in seen.items():
        db.add(TvGrant(tv_id=tv_id, user_id=subject_id if kind == "user" else None, group_id=subject_id if kind == "group" else None, level=level))
    db.commit()
    _audit(db, current_user, "update_tv_grants", tv, f"{tv.name}: {len(seen)} permissoes")
    return get_grants(tv_id, db, current_user)


# --- Rotas da TV (sem login) -----------------------------------------------------------------------------------------


def _device_auth(authorization: Optional[str] = Header(default=None), db: Session = Depends(get_db)) -> tuple[Tv, Optional[TvDevice]]:
    """A TV e o aparelho donos do token. Token invalido, vencido, de outro tipo, de uma conexao ja desfeita ou de um
    aparelho desconectado: 401. Token antigo (de antes do /painel) nao traz aparelho e continua valendo."""
    token = (authorization or "").removeprefix("Bearer ").strip()
    payload = tv_core.read_device_token(token) if token else None
    tv = db.query(Tv).get(payload["tv"]) if payload else None
    if tv is None or tv_core.token_is_revoked(tv, payload):
        raise HTTPException(status_code=401, detail="Conexao da TV encerrada. Abra o /painel e digite o codigo de novo.")
    device = None
    if payload.get("dev"):
        device = db.query(TvDevice).filter(TvDevice.device_id == payload["dev"], TvDevice.tv_id == tv.id).first()
        if device is None:
            raise HTTPException(status_code=401, detail="Este aparelho foi desconectado. Digite o codigo de novo.")
    return tv, device


def _device_tv(auth: tuple[Tv, Optional[TvDevice]] = Depends(_device_auth)) -> Tv:
    return auth[0]


def _mark_seen(db: Session, tv: Tv, device: Optional[TvDevice]) -> None:
    now = datetime.now(timezone.utc)
    tv.last_seen_at = now
    if device is not None:
        device.last_seen_at = now
    db.commit()


def _origin(request: Request) -> str:
    """De onde vem a tentativa. Atras do nginx o backend so enxerga o IP do proprio nginx (todo mundo igual), entao vale
    o X-Real-IP que o nginx poe com o IP de quem chamou (e sobrescreve o que o cliente mandar; em producao a porta do
    backend nao fica exposta). Sem o cabecalho (teste, acesso direto), vale o IP da conexao."""
    real = (request.headers.get("x-real-ip") or "").strip()
    if real:
        return real[:64]
    return request.client.host if request.client else "desconhecido"


@player_router.post("/connect", response_model=ConnectOut)
@limiter.limit("20/minute")
def connect(request: Request, data: ConnectIn, db: Session = Depends(get_db)):
    """O codigo diz de qual TV e. Codigo errado e TV inexistente respondem igual para quem chuta; o bloqueio e por
    origem (IP), porque antes de acertar nao ha TV para trancar."""
    origin = _origin(request)
    if tv_core.is_locked(origin):
        raise HTTPException(status_code=429, detail="Muitas tentativas erradas. Espere alguns minutos e tente de novo.")
    tv, ambiguous = tv_core.find_tv_by_code(db.query(Tv).all(), data.code)
    if tv is None:
        tv_core.register_failure(origin)
        if ambiguous:
            raise HTTPException(status_code=409, detail="Este codigo esta em uso por mais de uma TV agora. Espere o codigo mudar e tente de novo.")
        raise HTTPException(status_code=403, detail="Codigo incorreto")
    tv_core.clear_failures(origin)
    device = TvDevice(
        tv_id=tv.id,
        device_id=tv_core.new_secret(),
        label=tv_core.describe_device(request.headers.get("user-agent")),
        last_seen_at=datetime.now(timezone.utc),
    )
    db.add(device)
    tv.last_seen_at = device.last_seen_at
    db.commit()
    token, expires_at = tv_core.create_device_token(tv, device.device_id)
    _audit(db, None, "tv_connect", tv, f"{tv.name}: {device.label}")
    return ConnectOut(token=token, expires_at=expires_at, name=tv.name)


@player_router.post("/heartbeat", status_code=204)
def heartbeat(
    payload: Optional[HeartbeatIn] = Body(default=None),
    db: Session = Depends(get_db),
    auth: tuple[Tv, Optional[TvDevice]] = Depends(_device_auth),
):
    """O sinal de vida que a TV manda a cada minuto: e dele que sai "em exibicao agora". Pode levar o item que a TV
    esta mostrando (`item_id`), para a previa do cadastro; TV antiga manda sem corpo e segue funcionando."""
    tv, device = auth
    if device is not None and payload is not None:
        shown = payload.item_id
        # So vale item desta TV: o id de outra TV (ou de um item apagado) vira "nao informado"
        device.current_item_id = shown if shown is not None and any(i.id == shown for i in tv.items) else None
        device.keep_awake = payload.keep_awake if payload.keep_awake in KEEP_AWAKE_STATES else None
    _mark_seen(db, tv, device)


@player_router.get("/playlist", response_model=PlaylistOut)
def playlist(db: Session = Depends(get_db), auth: tuple[Tv, Optional[TvDevice]] = Depends(_device_auth)):
    tv = auth[0]
    _mark_seen(db, *auth)
    items: list[PlayerItem] = []
    for item in tv.items:
        report_name = None
        if item.kind == "report_page":
            report = db.query(Report).get(item.report_id) if item.report_id else None
            if report is None:
                continue  # o relatorio foi apagado: o item sai da exibicao
            report_name = report.name
        items.append(
            PlayerItem(
                id=item.id,
                report_id=item.report_id if item.kind == "report_page" else None,
                kind=item.kind,
                seconds=item.seconds,
                report_name=report_name,
                page_name=item.page_name,
                image_url=item.image_url,
                video_id=item.video_id,
                sound=bool(item.sound),
                display_mode=tv_images.item_mode(item) if item.kind == "report_page" else None,
                image_version=_image_version(item),
            )
        )
    return PlaylistOut(name=tv.name, items=items, refresh_minutes=tv.refresh_minutes)


def _image_version(item: TvItem) -> Optional[str]:
    if tv_images.item_mode(item) != tv_images.MODE_IMAGE or tv_images.image_path(item) is None:
        return None
    updated = _utc(item.image_updated_at)
    return updated.isoformat() if updated else item.image_file


@player_router.get("/items/{item_id}/image")
def item_image(item_id: int, db: Session = Depends(get_db), tv: Tv = Depends(_device_tv)):
    """A imagem baixada da pagina de um item desta TV. Exige o token do aparelho: a imagem pode ter dado de beneficiario, por isso
    nao fica em /static."""
    item = db.query(TvItem).filter(TvItem.id == item_id, TvItem.tv_id == tv.id).first()
    path = tv_images.image_path(item) if item is not None and tv_images.item_mode(item) == tv_images.MODE_IMAGE else None
    if path is None:
        raise HTTPException(status_code=404, detail="Imagem nao encontrada")
    return FileResponse(path, media_type="image/png", headers={"Cache-Control": "private, no-store"})


@player_router.get("/items/{item_id}/embed", response_model=EmbedConfig)
def item_embed(item_id: int, db: Session = Depends(get_db), tv: Tv = Depends(_device_tv)):
    """O embed do relatorio de um item da lista desta TV. Relatorio com seguranca por linha nunca sai por aqui."""
    item = db.query(TvItem).filter(TvItem.id == item_id, TvItem.tv_id == tv.id).first()
    report = db.query(Report).get(item.report_id) if item and item.report_id else None
    if item is None or report is None:
        raise HTTPException(status_code=404, detail="Item nao encontrado")
    workspace_id = report.collection_id
    embed_router._prune_expired(embed_router._embed_cache)
    # Item com funcao de RLS: a TV so mostra com a chave geral ligada, a funcao escolhida e quem a escolheu ainda a tendo.
    # O token leva essa funcao e um nome neutro (nunca o e-mail de ninguem), e a funcao faz parte da chave do cache.
    if item.rls_role:
        return _rls_item_embed(db, tv, item, report)
    cached = embed_router._cached_embed_config(workspace_id, report.id, 0)
    if cached:
        return cached
    connection = embed_router._get_connection_or_error(db, report)
    config, needs_identity = embed_router._generate_embed_config(connection, workspace_id, report, None)
    if needs_identity:
        raise HTTPException(status_code=400, detail="Relatorios com seguranca por linha (RLS) nao podem passar na TV.")
    embed_router._store_embed_config(workspace_id, report.id, 0, config, needs_identity)
    return config


def _rls_item_embed(db: Session, tv: Tv, item: TvItem, report: Report) -> EmbedConfig:
    """O embed de um item de TV com RLS. Falha fechada: qualquer condicao que faltar responde 403 e nao gera token."""
    from app.core import dataset_security
    from app.models.user import User as UserModel

    if not rls_output.switch_on(db):
        raise HTTPException(status_code=403, detail="Relatorio com seguranca por linha nao passa na TV com a chave desligada.")
    builder = db.get(UserModel, item.rls_role_user_id) if item.rls_role_user_id else None
    if builder is None or item.rls_role not in rls_output.roles_held_by(db, builder, report):
        raise HTTPException(status_code=403, detail="Quem escolheu a funcao deste item nao a tem mais: o item nao passa na TV.")
    connection = embed_router._get_connection_or_error(db, report)
    key = (report.collection_id, report.id, ("tv", item.rls_role))
    cached = embed_router._embed_cache.get(key)
    if cached:
        return cached[1]
    config, needs_identity = embed_router._generate_embed_config(
        connection, report.collection_id, report, dataset_security.SHARED_USERNAME, [item.rls_role]
    )
    if not needs_identity:  # o Power BI diz que nao ha mais RLS: o token comum serve, sem funcao
        return config
    embed_router._store_embed_config_keyed(key, config)
    log_action(
        db, action="rls_output_tv", entity="tv", user_id=None, entity_id=str(tv.id),
        details=f"item {item.id}: funcao {item.rls_role}, escolhida pelo usuario {item.rls_role_user_id}",
    )
    return config
