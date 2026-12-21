"""Rotas do portao de entrada de servicos. Duas familias:

- Para a pessoa (com login do portal): `POST /gateway/authorize` e `POST /gateway/sessions/revoke`.
- Para o roteador (Caddy), nunca para o navegador: `GET /gateway/check`, `GET /gateway/callback` e `GET /gateway/ask`.
  `check` e `callback` exigem o segredo compartilhado (cabecalho `X-Gateway-Secret`); `ask` so responde a chamada direta, sem
  passar pelo proxy do frontend. O nginx do frontend tambem bloqueia essas tres rotas por fora (frontend/nginx.conf).

Tudo aqui falha fechado: segredo ou dominio nao configurados, erro ou duvida resultam em recusa."""

from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from slowapi.util import get_remote_address
from sqlalchemy.orm import Session

from app.core import gateway
from app.core.audit import log_action, log_view_once
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.models.service import Service
from app.models.user import User
from app.routers.auth import get_current_user

router = APIRouter(prefix="/gateway", tags=["gateway"])

DENIED = "Voce nao tem acesso a este servico"
_NO_STORE = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}


class AuthorizeIn(BaseModel):
    service: str = Field(min_length=1, max_length=60)
    state: str = Field(min_length=16, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")
    next: str = Field(default="/", max_length=500)


class AuthorizeOut(BaseModel):
    url: str


def _plain(status_code: int, text: str, headers: dict | None = None) -> Response:
    return Response(content=text, status_code=status_code, media_type="text/plain; charset=utf-8", headers={**_NO_STORE, **(headers or {})})


def _from_router(request: Request) -> Response | None:
    """Confere que o pedido veio do roteador: portao ligado e segredo certo. Devolve a resposta de recusa, ou None se pode seguir."""
    if not gateway.enabled():
        return _plain(503, "Portao de servicos nao configurado")
    if not gateway.secret_ok(request.headers.get("x-gateway-secret")):
        return _plain(403, "Acesso negado")
    return None


@router.post("/authorize", response_model=AuthorizeOut)
@limiter.limit("60/minute")
def authorize(
    request: Request,
    data: AuthorizeIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """A pessoa ja esta logada no portal e quer abrir um servico: devolve o endereco de volta ao servico com um codigo de uso
    unico. Servico que nao existe, desligado ou sem permissao respondem igual (nao da para descobrir nomes de servico)."""
    if not gateway.enabled():
        raise HTTPException(status_code=503, detail="Portao de servicos nao configurado")
    slug = data.service.strip().lower()
    service = db.query(Service).filter(Service.slug == slug).first()
    if service is None or service.enabled is False:
        raise HTTPException(status_code=403, detail=DENIED)
    reason = gateway.denial_reason(db, current_user, service)
    if reason:
        if reason == "sem permissao":
            log_view_once(db, "gateway_access_denied", "service", current_user.id, service.id, details=service.slug)
        raise HTTPException(status_code=403, detail=DENIED)
    code = gateway.issue_code(db, current_user, service, data.state, data.next)
    log_view_once(db, "gateway_access", "service", current_user.id, service.id, details=service.slug)
    return AuthorizeOut(url=f"https://{service.slug}.{gateway.base_domain()}{gateway.CALLBACK_PATH}?code={code}")


@router.post("/sessions/revoke", status_code=status.HTTP_204_NO_CONTENT)
@limiter.limit("30/minute")
def revoke_my_sessions(request: Request, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Sair de todos os servicos: corta as sessoes de servico desta pessoa. Chamada ao sair do portal."""
    gateway.revoke_sessions(db, user_id=current_user.id)


def _header_safe(value: str) -> str:
    """Cabecalho HTTP so leva latin-1: um e-mail com acento ou outro alfabeto derrubaria a resposta (erro 500 em todo pedido).
    Fora do ASCII, o valor vai codificado em UTF-8 com porcentagem, como numa URL."""
    try:
        value.encode("ascii")
        return value
    except UnicodeEncodeError:
        return quote(value, safe="@+._-")


@router.get("/check")
def check(request: Request, db: Session = Depends(get_db)):
    """Pergunta do roteador antes de repassar cada pedido. 200 libera (e diz para onde repassar), 302 manda fazer o handshake,
    403 recusa, 404 e servico que nao existe."""
    refused = _from_router(request)
    if refused is not None:
        return refused
    host = request.headers.get("x-forwarded-host")
    uri = request.headers.get("x-forwarded-uri") or "/"
    method = (request.headers.get("x-forwarded-method") or "GET").upper()
    try:
        verdict = gateway.evaluate_request(db, host, uri, request.cookies.get(gateway.session_cookie_name()))
    except Exception:
        return _plain(403, "Acesso negado")  # erro inesperado: nunca libera

    if verdict.kind == "unknown":
        return _plain(404, "Nao encontrado")
    if verdict.kind == "deny":
        return _plain(403, "Voce nao tem acesso a este servico")
    if verdict.kind == "allow":
        upstream = verdict.upstream
        if upstream is None:
            return _plain(403, "Acesso negado")  # liberado sem endereco: nunca repassa
        headers = {**_NO_STORE, "X-BH-Upstream": upstream.url}
        if upstream.server_name:
            headers["X-BH-Upstream-Sni"] = upstream.server_name
        if verdict.user is not None:
            headers["X-BH-User-Id"] = str(verdict.user.id)
            headers["X-BH-User-Email"] = _header_safe(verdict.user.email)
        return Response(status_code=200, headers=headers)

    # Sem sessao valida: handshake. So navegacao (GET e HEAD) e redirecionada; o resto recebe 401.
    if method not in ("GET", "HEAD"):
        return _plain(401, "Entre pelo portal para abrir este servico")
    current_state = request.cookies.get(gateway.state_cookie_name())
    state = current_state if gateway.valid_state(current_state) else gateway.new_state()
    target = gateway.portal_login_url(verdict.service.slug, state, uri)
    if target is None:
        return _plain(503, "Portao de servicos nao configurado")
    response = Response(status_code=302, headers={**_NO_STORE, "Location": target})
    response.set_cookie(gateway.state_cookie_name(), state, **gateway.cookie_options(gateway.STATE_COOKIE_SECONDS))
    return response


def router_client_key(request: Request) -> str:
    """Chave do limite de taxa do `callback`. Atras do roteador todo pedido chega do mesmo IP (o do Caddy), e um balde so para
    todo mundo deixaria uma pessoa travar a entrada de todas as outras. O Caddy sobrescreve o X-Forwarded-For com o IP real de
    quem chamou, mas so se confia nele quando o pedido traz o segredo do roteador; sem o segredo, vale o IP da conexao."""
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded and gateway.enabled() and gateway.secret_ok(request.headers.get("x-gateway-secret")):
        return forwarded.split(",")[0].strip() or get_remote_address(request)
    return get_remote_address(request)


@router.get("/callback")
@limiter.limit("120/minute", key_func=router_client_key)
def callback(request: Request, code: str = "", db: Session = Depends(get_db)):
    """A pessoa volta do portal com o codigo: cria a sessao do servico e manda para onde ela queria ir. O roteador encaminha
    `/__gw/callback` de cada servico para ca, com o segredo."""
    refused = _from_router(request)
    if refused is not None:
        return refused
    slug = gateway.slug_from_host(request.headers.get("x-forwarded-host"))
    service = db.query(Service).filter(Service.slug == slug).first() if slug else None
    if service is None or service.enabled is False:
        return _plain(404, "Nao encontrado")
    row = gateway.consume_code(db, code, service, request.cookies.get(gateway.state_cookie_name()))
    if row is None:
        return _plain(400, "Link de acesso invalido ou vencido. Volte ao servico e tente de novo.")
    user = db.get(User, row.user_id)
    if user is None or gateway.denial_reason(db, user, service):
        return _plain(403, "Voce nao tem acesso a este servico")
    token, seconds = gateway.create_session(db, user, service)
    response = Response(status_code=303, headers={**_NO_STORE, "Location": gateway.safe_next(row.next_path)})
    response.set_cookie(gateway.session_cookie_name(), token, **gateway.cookie_options(seconds))
    response.delete_cookie(gateway.state_cookie_name(), path="/", secure=bool(gateway.cookie_options(0)["secure"]), httponly=True, samesite="lax")
    return response


@router.get("/ask")
def ask(request: Request, domain: str = "", db: Session = Depends(get_db)):
    """Pergunta do Caddy antes de emitir um certificado para um nome (TLS sob demanda): so ha certificado para o endereco de
    um servico que existe e esta ligado. Sem isso, qualquer um forcaria a emissao de certificados para nomes inventados.
    So responde chamada direta do roteador: pedido que passou pelo proxy do frontend (que sempre acrescenta X-Real-IP e
    X-Forwarded-For) e recusado."""
    if not gateway.enabled() or request.headers.get("x-real-ip") or request.headers.get("x-forwarded-for"):
        return _plain(404, "Nao encontrado")
    name = domain.strip().lower().rstrip(".")
    if name == gateway.base_domain():
        return _plain(200, "ok")
    slug = gateway.slug_from_host(name)
    service = db.query(Service).filter(Service.slug == slug).first() if slug else None
    if service is None or service.enabled is False:
        return _plain(404, "Nao encontrado")
    return _plain(200, "ok")
