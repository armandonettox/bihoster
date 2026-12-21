"""Portao de entrada de servicos: a decisao de deixar (ou nao) uma requisicao chegar a um servico de fora.

Fluxo, em palavras:
1. O navegador abre `servico.app.dominio`. O roteador (Caddy) pergunta a `GET /gateway/check` se pode repassar.
2. Sem sessao valida, o portao manda a pessoa ao bihoster (handshake), onde ela ja esta logada. Ela volta a
   `servico.app.dominio/__gw/callback?code=...` com um codigo de uso unico, e ali ganha um cookie so daquele subdominio.
3. Com o cookie, cada pedido e conferido (conta bloqueada, senha trocada, horario de acesso, permissao no servico).

Regras que nao podem ser relaxadas:
- Falha fechada: qualquer duvida ou erro vira "nao".
- O cookie e so do subdominio (prefixo __Host-, sem Domain): um servico nunca enxerga a sessao de outro nem a do portal.
- O codigo e de uso unico, curto, preso ao servico e ao `state` do navegador que comecou o fluxo (sem isso, alguem poderia
  forcar a vitima a entrar numa conta que nao e a dela).
- Caminho publico (webhook) e lido com rigor: qualquer coisa fora do comum (codificacao %, barra dupla, `..`) NAO e publico.
- Nada daqui guarda cookie ou codigo em claro: so hashes."""

import hashlib
import hmac
import re
import secrets
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from urllib.parse import quote

from sqlalchemy import event, update
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.orm import Session

from app.core.access_catalog import SERVICE_ACCESS
from app.core.access_engine import effective_access
from app.core.access_schedule import evaluate_schedule
from app.core.config import settings
from app.core.security import password_fingerprint
from app.core.service_upstream import SLUG_RE, PinnedUpstream, pin_upstream
from app.models.access_extension import AccessExtensionRequest
from app.models.access_grant import AccessGrant
from app.models.access_schedule import AccessScheduleRange
from app.models.gateway import GatewayCode, GatewaySession
from app.models.service import Service, ServiceGrant
from app.models.user import User
from app.models.workspace import Group, GroupMember

CALLBACK_PATH = "/__gw/callback"
STATE_COOKIE_SECONDS = 600
MAX_PUBLIC_PATHS = 10
UPSTREAM_RECHECK_SECONDS = 60

# Caracteres que um caminho publico pode ter, sem nenhuma codificacao. O que fugir disso nunca e tratado como publico.
_PLAIN_PATH_RE = re.compile(r"^/[A-Za-z0-9._~!$&'()*+,;=:@/-]*$")
_STATE_RE = re.compile(r"^[A-Za-z0-9_-]{16,100}$")


# ---------------------------------------------------------------- configuracao

def enabled() -> bool:
    """O portao so funciona com o segredo do roteador e o dominio-base configurados."""
    return bool(settings.gateway_shared_secret.strip() and base_domain())


def base_domain() -> str:
    return settings.gateway_base_domain.strip().strip(".").lower()


def secret_ok(provided: str | None) -> bool:
    expected = settings.gateway_shared_secret.strip()
    if not expected or not provided:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


def session_cookie_name() -> str:
    return "__Host-bh_gw" if settings.gateway_cookie_secure else "bh_gw"


def state_cookie_name() -> str:
    return "__Host-bh_gw_state" if settings.gateway_cookie_secure else "bh_gw_state"


def cookie_options(max_age: int) -> dict:
    """Atributos de todo cookie do portao: sem JavaScript, so HTTPS, so do proprio endereco, nao enviado em pedido de outro site
    (exceto navegacao por link, que o handshake precisa)."""
    return {"max_age": max_age, "path": "/", "httponly": True, "secure": settings.gateway_cookie_secure, "samesite": "lax"}


# ---------------------------------------------------------------- tempo, hash e valores

def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)


def hash_value(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def new_secret() -> str:
    return secrets.token_urlsafe(32)


def valid_state(value: str | None) -> bool:
    return bool(value) and _STATE_RE.fullmatch(value) is not None


def new_state() -> str:
    return secrets.token_urlsafe(24)


# ---------------------------------------------------------------- endereco e caminho

def slug_from_host(host: str | None) -> str | None:
    """`n8n.app.exemplo.com` -> `n8n`. So vale um rotulo logo antes do dominio-base; o resto (outro dominio, mais de um nivel,
    o proprio dominio-base) devolve None."""
    base = base_domain()
    if not host or not base:
        return None
    value = host.strip().lower().rstrip(".")
    if value.count(":") == 1:  # tira a porta
        value = value.rsplit(":", 1)[0]
    suffix = "." + base
    if not value.endswith(suffix):
        return None
    label = value[: -len(suffix)]
    return label if SLUG_RE.fullmatch(label) and "--" not in label else None


def safe_next(path: str | None) -> str:
    """Caminho de volta depois do login: so um caminho local, nunca outro site."""
    value = (path or "").strip()
    if not value or len(value) > 500 or not value.startswith("/") or value.startswith("//") or value.startswith("/\\"):
        return "/"
    if "\\" in value or any(ord(char) < 32 or ord(char) == 127 for char in value):
        return "/"
    return value


def normalize_public_paths(items: list[str] | None) -> list[str]:
    """Confere e limpa a lista de caminhos publicos de um servico. Levanta ValueError dizendo o que esta errado."""
    result: list[str] = []
    for raw in items or []:
        item = (raw or "").strip()
        if not item.startswith("/") or not _PLAIN_PATH_RE.fullmatch(item):
            raise ValueError(f"Caminho publico invalido: '{item}'. Use so letras, numeros e . _ ~ - / comecando por /")
        item = item.rstrip("/")
        if not item:
            raise ValueError("Liberar o caminho / tornaria o servico inteiro publico e nao e permitido")
        if len(item) > 100 or "//" in item or {".", ".."} & set(item.split("/")):
            raise ValueError(f"Caminho publico invalido: '{item}'")
        if item not in result:
            result.append(item)
    if len(result) > MAX_PUBLIC_PATHS:
        raise ValueError(f"No maximo {MAX_PUBLIC_PATHS} caminhos publicos por servico")
    return result


def public_paths_of(service: Service) -> list[str]:
    return [line for line in (service.public_paths or "").split("\n") if line]


def path_is_public(uri: str | None, prefixes: list[str]) -> bool:
    """O caminho pedido esta liberado sem login? Rigido de proposito: o servico de fora e o proxy podem ler o caminho de
    outro jeito que nos (codificacao %, barra dupla, `..`), e a diferenca viraria atalho para o que nao e publico. Por isso,
    qualquer caractere fora do comum, ou segmento `.`/`..`, ou barra dupla, faz o caminho NAO ser publico."""
    if not uri or not prefixes:
        return False
    path = uri.split("?", 1)[0].split("#", 1)[0]
    if not _PLAIN_PATH_RE.fullmatch(path) or "//" in path:
        return False
    if {".", ".."} & set(path.split("/")):
        return False
    return any(path == prefix or path.startswith(prefix + "/") for prefix in prefixes)


# ---------------------------------------------------------------- cache de decisoes (em memoria, curto)

# Os caches vivem na memoria de UM processo. Isso so e correto porque o backend roda com um worker so (`--workers 1` no
# Dockerfile, que ja e obrigatorio por outros motivos). Com varios workers, limpar o cache num deles nao limparia nos outros:
# aí seria preciso um cache compartilhado (banco ou redis) ou aceitar que tirar o acesso demora o tempo do cache.
_allow_cache: dict[str, tuple[float, int, int]] = {}  # hash do cookie -> (vale ate, id da pessoa, id do servico)
_upstream_cache: dict[tuple[int, str], tuple[float, PinnedUpstream]] = {}
_ALLOW_CACHE_SWEEP_AT = 2000  # a partir daqui, cada insercao varre as entradas vencidas


def clear_cache() -> None:
    _allow_cache.clear()
    _upstream_cache.clear()


def _sweep_allow_cache() -> None:
    """Tira do cache o que ja venceu. Sem isso, uma entrada cujo cookie nunca mais volta ficaria na memoria para sempre."""
    now = time.monotonic()
    for key in [key for key, (expires, _, _) in _allow_cache.items() if expires <= now]:
        _allow_cache.pop(key, None)


def _pinned_upstream(service: Service) -> PinnedUpstream | None:
    """O endereco para onde o roteador deve repassar, ou None se o endereco interno deixou de ser permitido. Conferido de novo
    a cada minuto, porque um nome pode passar a apontar para outro lugar depois do cadastro (DNS rebinding). Quando o nome
    resolve aqui, o que sai e o IP ja conferido: o roteador nao resolve de novo e nao ha janela entre conferir e conectar."""
    key = (service.id, service.upstream_url)
    cached = _upstream_cache.get(key)
    if cached is not None and cached[0] > time.monotonic():
        return cached[1]
    try:
        pinned = pin_upstream(service.upstream_url)
    except ValueError:
        _upstream_cache.pop(key, None)
        return None
    _upstream_cache[key] = (time.monotonic() + UPSTREAM_RECHECK_SECONDS, pinned)
    return pinned


# ---------------------------------------------------------------- pessoa e permissao

def denial_reason(db: Session, user: User, service: Service) -> str | None:
    """Por que esta pessoa nao pode abrir este servico agora, ou None se pode. Mesmas travas do login do portal."""
    if user.is_blocked:
        return "conta bloqueada"
    if user.locked_until is not None and _aware(user.locked_until) > _now():
        return "conta bloqueada"
    if not evaluate_schedule(db, user).allowed:
        return "fora do horario de acesso"
    if not effective_access(db, user.id).has_in_service(SERVICE_ACCESS, service.id):
        return "sem permissao"
    return None


# ---------------------------------------------------------------- codigo e sessao

def purge_expired(db: Session) -> None:
    now = _now()
    db.query(GatewayCode).filter(GatewayCode.expires_at < now).delete(synchronize_session=False)
    db.query(GatewaySession).filter(GatewaySession.expires_at < now).delete(synchronize_session=False)
    db.commit()


def issue_code(db: Session, user: User, service: Service, state: str, next_path: str | None) -> str:
    """Emite o codigo de uso unico. Quem chama ja conferiu que a pessoa pode abrir o servico e que `state` e valido."""
    purge_expired(db)
    code = new_secret()
    db.add(
        GatewayCode(
            code_hash=hash_value(code),
            user_id=user.id,
            service_id=service.id,
            state_hash=hash_value(state),
            next_path=safe_next(next_path),
            expires_at=_now() + timedelta(seconds=max(5, settings.gateway_code_seconds)),
        )
    )
    db.commit()
    return code


def consume_code(db: Session, code: str | None, service: Service, state_cookie: str | None) -> GatewayCode | None:
    """Troca o codigo por permissao de criar a sessao. Devolve None para qualquer problema (nao existe, ja usado, vencido,
    de outro servico, ou o navegador nao e o que comecou o fluxo), sem dizer qual. O uso e marcado de forma atomica: dois
    pedidos com o mesmo codigo nunca passam os dois."""
    if not code or not valid_state(state_cookie):
        return None
    row = db.query(GatewayCode).filter(GatewayCode.code_hash == hash_value(code)).first()
    if row is None or row.used_at is not None or row.service_id != service.id or _aware(row.expires_at) <= _now():
        return None
    if not hmac.compare_digest(row.state_hash, hash_value(state_cookie)):
        return None
    result = db.execute(
        update(GatewayCode).where(GatewayCode.id == row.id, GatewayCode.used_at.is_(None)).values(used_at=_now())
    )
    db.commit()
    if result.rowcount != 1:
        return None
    return row


def create_session(db: Session, user: User, service: Service) -> tuple[str, int]:
    """Cria a sessao e devolve (valor do cookie, segundos de validade). Sempre um valor novo: nunca reaproveita o de antes."""
    seconds = max(60, settings.gateway_session_hours * 3600)
    token = new_secret()
    db.add(
        GatewaySession(
            token_hash=hash_value(token),
            user_id=user.id,
            service_id=service.id,
            pv=password_fingerprint(user.hashed_password),
            expires_at=_now() + timedelta(seconds=seconds),
        )
    )
    db.commit()
    return token, seconds


def revoke_sessions(db: Session, user_id: int | None = None, service_id: int | None = None) -> int:
    """Corta as sessoes de uma pessoa, de um servico ou de uma pessoa num servico. Vale na hora (limpa o cache)."""
    query = db.query(GatewaySession).filter(GatewaySession.revoked_at.is_(None))
    if user_id is not None:
        query = query.filter(GatewaySession.user_id == user_id)
    if service_id is not None:
        query = query.filter(GatewaySession.service_id == service_id)
    count = query.update({GatewaySession.revoked_at: _now()}, synchronize_session=False)
    db.commit()
    clear_cache()
    return count


def delete_for_service(db: Session, service_id: int) -> None:
    db.query(GatewayCode).filter(GatewayCode.service_id == service_id).delete(synchronize_session=False)
    db.query(GatewaySession).filter(GatewaySession.service_id == service_id).delete(synchronize_session=False)
    clear_cache()


def delete_for_user(db: Session, user_id: int) -> None:
    db.query(GatewayCode).filter(GatewayCode.user_id == user_id).delete(synchronize_session=False)
    db.query(GatewaySession).filter(GatewaySession.user_id == user_id).delete(synchronize_session=False)
    clear_cache()


# ---------------------------------------------------------------- decisao de cada pedido

@dataclass
class Verdict:
    kind: str  # "allow", "login", "deny" ou "unknown"
    service: Service | None = None
    user: User | None = None
    reason: str = ""
    upstream: PinnedUpstream | None = None  # so no "allow": para onde o roteador repassa


def portal_login_url(slug: str, state: str, next_path: str) -> str | None:
    portal = settings.gateway_portal_url.strip().rstrip("/")
    if not portal:
        return None
    return f"{portal}/gateway/authorize?service={quote(slug)}&state={quote(state)}&next={quote(safe_next(next_path), safe='/')}"


def evaluate_request(db: Session, host: str | None, uri: str | None, session_cookie: str | None) -> Verdict:
    """Decide o que fazer com um pedido ao servico. Nunca levanta erro para fora: o que nao for claramente "pode" e "nao"."""
    slug = slug_from_host(host)
    if slug is None:
        return Verdict("unknown")
    service = db.query(Service).filter(Service.slug == slug).first()
    if service is None or service.enabled is False:
        return Verdict("unknown")
    upstream = _pinned_upstream(service)
    if upstream is None:
        return Verdict("deny", service, reason="endereco interno nao permitido")

    if path_is_public(uri, public_paths_of(service)):
        return Verdict("allow", service, upstream=upstream)

    if not session_cookie:
        return Verdict("login", service)
    token_hash = hash_value(session_cookie)

    cached = _allow_cache.get(token_hash)
    if cached is not None and cached[0] > time.monotonic() and cached[2] == service.id:
        user = db.get(User, cached[1])
        if user is not None:
            return Verdict("allow", service, user, upstream=upstream)
    _allow_cache.pop(token_hash, None)

    session = db.query(GatewaySession).filter(GatewaySession.token_hash == token_hash).first()
    if (
        session is None
        or session.revoked_at is not None
        or session.service_id != service.id
        or _aware(session.expires_at) <= _now()
    ):
        return Verdict("login", service)
    user = db.get(User, session.user_id)
    if user is None:
        return Verdict("login", service)
    if session.pv != password_fingerprint(user.hashed_password):
        # Senha trocada depois de emitida a sessao: ela deixa de valer
        session.revoked_at = _now()
        db.commit()
        return Verdict("login", service)
    reason = denial_reason(db, user, service)
    if reason:
        return Verdict("deny", service, user, reason)

    ttl = max(0, settings.gateway_cache_seconds)
    if ttl:
        remaining = (_aware(session.expires_at) - _now()).total_seconds()
        if len(_allow_cache) >= _ALLOW_CACHE_SWEEP_AT:
            _sweep_allow_cache()
        _allow_cache[token_hash] = (time.monotonic() + min(ttl, remaining), user.id, service.id)
    return Verdict("allow", service, user, upstream=upstream)


# ---------------------------------------------------------------- cache limpo quando o acesso muda

# O que a decisao "pode abrir?" consulta: permissao, grupos, horario e a conta em si. Qualquer gravacao nestas tabelas
# invalida o cache de decisoes (que guarda so "pode") na hora, em vez de esperar os segundos de validade.
_WATCHED_MODELS = (AccessGrant, ServiceGrant, GroupMember, Group, AccessScheduleRange, AccessExtensionRequest)
_USER_FIELDS = ("is_blocked", "locked_until", "hashed_password")
_DIRTY_FLAG = "gateway_cache_dirty"


def _user_changed(user: User) -> bool:
    state = sa_inspect(user)
    return any(state.attrs[name].history.has_changes() for name in _USER_FIELDS)


@event.listens_for(Session, "before_flush")
def _mark_when_flushing_access_changes(session, flush_context, instances):
    """Gravacao objeto a objeto: marca a sessao se mexeu em algo que muda quem pode abrir o que."""
    if session.info.get(_DIRTY_FLAG):
        return
    for obj in (*session.new, *session.dirty, *session.deleted):
        if isinstance(obj, _WATCHED_MODELS) or (isinstance(obj, User) and (obj in session.deleted or _user_changed(obj))):
            session.info[_DIRTY_FLAG] = True
            return


@event.listens_for(Session, "do_orm_execute")
def _mark_when_bulk_access_changes(state):
    """Gravacao em lote (`query.update/delete`), que nao passa pelo flush acima."""
    if not (state.is_update or state.is_delete) or state.bind_mapper is None:
        return
    model = state.bind_mapper.class_
    if issubclass(model, _WATCHED_MODELS) or issubclass(model, User):
        state.session.info[_DIRTY_FLAG] = True


@event.listens_for(Session, "after_commit")
def _clear_cache_after_commit(session):
    # So depois do commit: limpar antes deixaria um pedido repovoar o cache com a decisao antiga
    if session.info.pop(_DIRTY_FLAG, False):
        clear_cache()


@event.listens_for(Session, "after_rollback")
def _forget_after_rollback(session):
    session.info.pop(_DIRTY_FLAG, None)
