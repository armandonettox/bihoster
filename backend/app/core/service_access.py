"""Permissao por servico do portao de entrada: gravar e conferir o que um grupo ou uma pessoa pode num servico so.

Espelha core/connection_access.py. Quem mexe: o administrador ou quem tem `permissoes.editar`, e sempre so com o que ja
tem naquele servico (a permissao geral vale em todos). Cadastrar, editar e apagar o servico em si nao passa por aqui:
isso e so do administrador da plataforma."""

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core import access_catalog
from app.core.access_catalog import SERVICE_CAPABLE
from app.core.access_engine import EffectiveAccess, effective_access
from app.models.service import Service, ServiceGrant
from app.models.user import User

GROUP = "group_id"
USER = "user_id"


def validate_keys(keys: list[str]) -> list[str]:
    unknown = [key for key in keys if key not in SERVICE_CAPABLE]
    if unknown:
        raise HTTPException(status_code=422, detail=f"Permissao que nao vale num servico: {', '.join(sorted(set(unknown)))}")
    return sorted(set(keys))


def with_dependents(keys: set[str]) -> set[str]:
    """Nao ha permissao que dependa de outra num servico: so existe "acessar"."""
    return set(keys)


def can_manage(access: EffectiveAccess) -> bool:
    return access.is_admin or access.has_global("permissoes.editar")


def require_can_manage(db: Session, actor: User, service: Service) -> EffectiveAccess:
    access = effective_access(db, actor.id)
    if not can_manage(access):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Voce nao pode mudar os acessos deste servico")
    return access


def check_can_change(access: EffectiveAccess, service_id: int, changed: set[str]) -> None:
    """Tudo o que entra ou sai precisa ser algo que quem faz a mudanca tem neste servico."""
    if access.is_admin:
        return
    missing = sorted(key for key in changed if not access.has_in_service(key, service_id))
    if missing:
        labels = ", ".join(dict.fromkeys(access_catalog.get(key).label if access_catalog.get(key) else key for key in missing))
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Voce so pode dar ou tirar permissoes que voce mesmo tem neste servico. Faltam: {labels}",
        )


def subject_keys(db: Session, service_id: int, subject: str, subject_id: int) -> set[str]:
    rows = db.query(ServiceGrant.permission_key).filter(ServiceGrant.service_id == service_id, getattr(ServiceGrant, subject) == subject_id).all()
    return {row[0] for row in rows}


def set_subject_keys(db: Session, service_id: int, subject: str, subject_id: int, keys: set[str]) -> tuple[set[str], set[str]]:
    """Deixa o grupo ou a pessoa com exatamente `keys` neste servico. Devolve (antes, depois). Quem chama faz o commit."""
    rows = db.query(ServiceGrant).filter(ServiceGrant.service_id == service_id, getattr(ServiceGrant, subject) == subject_id).all()
    before = {row.permission_key for row in rows}
    for row in rows:
        if row.permission_key not in keys:
            db.delete(row)
    for key in keys - before:
        db.add(ServiceGrant(service_id=service_id, permission_key=key, **{subject: subject_id}))
    return before, set(keys)


def services_the_user_can_open(db: Session, user_id: int) -> list[Service]:
    """Os servicos ligados que a pessoa pode abrir: todos, se a permissao for geral ou se ela for administradora; senao so
    os que recebeu. Servico desligado (`enabled` falso) nunca aparece, nem para o administrador. Ordem por nome."""
    access = effective_access(db, user_id)
    query = db.query(Service).filter((Service.enabled.is_(None)) | (Service.enabled.is_(True)))
    services = query.order_by(Service.name).all()
    return [service for service in services if access.has_in_service(access_catalog.SERVICE_ACCESS, service.id)]
