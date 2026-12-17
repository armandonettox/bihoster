import logging
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.core import ai_history_runner, alert_runner, cache_warmup, capacity_runner, catalog_sync_runner, changelog, subscription_runner, tv_image_runner
from app.core import powerbi as core_powerbi
from app.core.config import settings
from app.core.database import Base, SessionLocal, engine
from app.core.rate_limit import limiter
from app.core.schema_migrations import ensure_schema_up_to_date
from app.models import email_template as email_template_model, access_grant as access_grant_model, access_extension as access_extension_model, access_schedule as access_schedule_model, ai_chat_log as ai_chat_log_model, ai_conversation, ai_provider, ai_report_settings as ai_report_settings_model, ai_usage as ai_usage_model, alert, audit_dashboard, audit_log, catalog_sync as catalog_sync_model, favorite, group_permission, invite, password_reset, powerbi_connection, report, report_grant as report_grant_model, report_schedule as report_schedule_model, report_open_stat as report_open_stat_model, dataset_grant as dataset_grant_model, connection_grant as connection_grant_model, gateway as gateway_model, service as service_model, subscription, tv as tv_model, user, workspace  # noqa: F401
from app.models import settings as settings_model  # noqa: F401
from app.routers import (  # noqa: F401
    access,
    access_extensions,
    access_schedules,
    cache_capacity,
    ai_access,
    analytics_access,
    ai_chat,
    ai_check,
    ai_log,
    ai_report,
    ai_history,
    ai_options,
    ai_settings,
    ai_usage,
    alerts,
    access_panel,
    catalog,
    dataset_security,
    workspace_catalog,
    audit,
    audit_dashboard,
    audit_query,
    auth,
    email_settings,
    email_templates,
    favorites,
    gateway,
    groups,
    home,
    powerbi,
    powerbi_catalog,
    powerbi_connections,
    report_export,
    report_access,
    reports,
    search,
    services,
    subscriptions,
    system,
    tvs,
    users,
)
from app.routers import settings as settings_router
from app.routers import workspaces

Base.metadata.create_all(bind=engine)
ensure_schema_up_to_date(engine, Base)

# Copia, uma vez, os papeis e permissoes antigos para o modelo novo de permissoes (idempotente; ver core/access_migration.py)
from app.core.access_migration import migrate_legacy_access, migrate_own_scope_split
from app.core.database import SessionLocal as _SessionLocal
_seed_db = _SessionLocal()
try:
    migrate_legacy_access(_seed_db)
    migrate_own_scope_split(_seed_db)
    # Colecao interna "Raiz", onde ficam os relatorios importados do Power BI (idempotente)
    from app.core.root_collection import ensure_root_collection
    ensure_root_collection(_seed_db)
    # O modo TV saiu das colecoes (agora e o modulo Modo TV): relatorio que estava marcado como TV vira painel
    from app.core.tv import move_old_tv_reports
    move_old_tv_reports(_seed_db)
finally:
    _seed_db.close()

# Mesma string usada como default em Settings.jwt_secret/encryption_key (core/config.py) --
# centralizada aqui pra essas duas checagens nao dessincronizarem se o default mudar um dia.
_INSECURE_DEFAULT = "change-me-in-env"

if not settings.jwt_secret or settings.jwt_secret == _INSECURE_DEFAULT:
    raise RuntimeError(
        "JWT_SECRET nao foi definido ou esta no valor padrao ('change-me-in-env') -- defina uma "
        "chave real e aleatoria na variavel de ambiente JWT_SECRET (ou no .env) antes de subir a "
        "aplicacao. Um valor vazio ou publico permite forjar tokens de qualquer usuario, inclusive "
        "administrador."
    )
if len(settings.jwt_secret) < 32:
    raise RuntimeError(
        "JWT_SECRET tem menos de 32 caracteres -- muito curto pra ser seguro com HS256. Defina uma "
        "chave aleatoria mais longa (ex: `openssl rand -hex 32`)."
    )
if not settings.encryption_key or settings.encryption_key == _INSECURE_DEFAULT:
    raise RuntimeError(
        "ENCRYPTION_KEY nao foi definida ou esta no valor padrao ('change-me-in-env') -- defina uma "
        "chave real e aleatoria na variavel de ambiente ENCRYPTION_KEY (ou no .env) antes de subir a "
        "aplicacao. Ela cifra os secrets do Power BI/Google guardados no banco."
    )

@asynccontextmanager
async def _lifespan(_: FastAPI):
    """Liga o aquecimento dos caches do Power BI ao subir e para ao desligar. Nos testes o
    TestClient sem `with` nao executa o lifespan, entao a tarefa nao roda la."""
    cache_warmup.start()
    subscription_runner.start()
    alert_runner.start()
    ai_history_runner.start()
    catalog_sync_runner.start()
    capacity_runner.start()
    tv_image_runner.start()
    try:
        yield
    finally:
        cache_warmup.stop()
        subscription_runner.stop()
        alert_runner.stop()
        ai_history_runner.stop()
        catalog_sync_runner.stop()
        capacity_runner.stop()
        tv_image_runner.stop()


app = FastAPI(title="BIHoster Python", lifespan=_lifespan)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)


@app.exception_handler(core_powerbi.PowerBIError)
async def powerbi_error_handler(request: Request, exc: core_powerbi.PowerBIError):
    """Centraliza o 502 de falha ao chamar o Power BI -- evita repetir o mesmo
    try/except em cada endpoint de routers/powerbi.py e powerbi_catalog.py."""
    return JSONResponse(status_code=502, content={"detail": str(exc)})

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

LOCAL_HOSTS = {"localhost", "127.0.0.1"}


def _is_force_https_enabled() -> bool:
    """Query sincrona isolada para rodar em threadpool -- nao pode bloquear o event loop async."""
    from app.models.settings import AppSettings

    db = SessionLocal()
    try:
        settings_row = db.query(AppSettings).filter(AppSettings.id == 1).first()
        return bool(settings_row and settings_row.force_https)
    finally:
        db.close()


def _request_scheme(request: Request) -> str:
    """O scheme "real" da requisicao. Atras de um reverse proxy que termina TLS (padrao em
    self-host com nginx/Caddy na frente), uvicorn so ve a conexao HTTP pura entre o proxy e o
    backend -- request.url.scheme e sempre "http", mesmo com o cliente acessando via https.
    So confia no header X-Forwarded-Proto quando TRUST_PROXY_HEADERS=true (ver core/config.py)."""
    if settings.trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-proto")
        if forwarded:
            return forwarded.split(",")[0].strip()
    return request.url.scheme


@app.middleware("http")
async def force_https_redirect(request: Request, call_next):
    """So redireciona http->https quando habilitado em Configuracoes e o host nao e local
    (evita quebrar o ambiente de desenvolvimento)."""
    host = request.url.hostname or ""
    if _request_scheme(request) == "http" and host not in LOCAL_HOSTS:
        if await run_in_threadpool(_is_force_https_enabled):
            https_url = request.url.replace(scheme="https")
            return RedirectResponse(url=str(https_url), status_code=301)

    return await call_next(request)


logger = logging.getLogger(__name__)

# Acima disso a requisicao e registrada no log do backend como lenta.
SLOW_REQUEST_MS = 1000


@app.middleware("http")
async def request_timing(request: Request, call_next):
    """Mede quanto o backend levou em cada requisicao: devolve o tempo no cabecalho Server-Timing
    (aparece na aba Rede do navegador e no `curl -i`) e avisa no log quando passa de
    SLOW_REQUEST_MS. Registrado depois do force_https_redirect, entao mede tudo, inclusive ele.
    Loga so metodo, caminho e status -- nunca a query string, que pode ter token."""
    started = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - started) * 1000
    response.headers["Server-Timing"] = f"app;dur={elapsed_ms:.1f}"
    if elapsed_ms >= SLOW_REQUEST_MS:
        logger.warning(
            "requisicao lenta: %s %s -> %s em %.0f ms", request.method, request.url.path, response.status_code, elapsed_ms
        )
    return response


# Absoluto (relativo a este arquivo, nao ao cwd) -- rodar `uvicorn app.main:app` de um
# diretorio diferente de backend/ nao deve quebrar silenciosamente o serving de uploads.
_STATIC_DIR = Path(__file__).resolve().parent.parent / "static"
# As imagens do historico de versoes vem na imagem do sistema (app/changelog/img). Esta rota precisa vir antes de
# "/static", que senao responderia por ela.
app.mount("/static/changelog", StaticFiles(directory=changelog.IMAGES_DIR), name="changelog-images")
app.mount("/static", StaticFiles(directory=_STATIC_DIR), name="static")

app.include_router(auth.router)
app.include_router(workspaces.router)
app.include_router(groups.router)
app.include_router(access.router)
app.include_router(access_schedules.router)
app.include_router(access_extensions.router)
app.include_router(reports.router)
app.include_router(powerbi.router)
app.include_router(powerbi_catalog.router)
app.include_router(powerbi_connections.router)
app.include_router(catalog.router)
app.include_router(catalog.catalog_router)
app.include_router(dataset_security.router)
app.include_router(workspace_catalog.router)
app.include_router(access_panel.router)
app.include_router(report_access.router)
app.include_router(audit.router)
app.include_router(audit_dashboard.router)
app.include_router(audit_query.router)
app.include_router(audit.workspace_router)
app.include_router(settings_router.router)
app.include_router(cache_capacity.router)
app.include_router(email_settings.router)
app.include_router(email_templates.router)
app.include_router(ai_settings.router)
app.include_router(ai_access.router)
app.include_router(analytics_access.router)
app.include_router(ai_check.router)
app.include_router(ai_report.router)
app.include_router(ai_log.router)
app.include_router(ai_chat.router)
app.include_router(ai_history.router)
app.include_router(ai_options.router)
app.include_router(ai_usage.router)
app.include_router(report_export.router)
app.include_router(tvs.router)
app.include_router(tvs.player_router)
app.include_router(subscriptions.router)
app.include_router(subscriptions.admin_router)
app.include_router(alerts.router)
app.include_router(alerts.admin_router)
app.include_router(favorites.router)
app.include_router(users.router)
app.include_router(home.router)
app.include_router(search.router)
app.include_router(services.router)
app.include_router(gateway.router)
app.include_router(system.router)


@app.get("/health")
def health():
    return {"status": "ok"}
