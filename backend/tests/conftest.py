import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base
# Precisa importar todos os modelos antes do create_all -- mesmo padrao usado em app/main.py --
# senao tabelas referenciadas so por FK (sem import direto aqui) nao sao criadas.
from app.models import access_extension, email_template, access_grant, access_schedule, ai_chat_log, ai_conversation, ai_provider, ai_report_settings, ai_usage, alert, audit_dashboard, audit_log, catalog_sync, favorite, group_permission, invite, password_reset, powerbi_connection, report, report_grant, report_schedule, report_open_stat, dataset_grant, connection_grant, gateway, service, subscription, tv, user, workspace  # noqa: F401
from app.models import settings as settings_model  # noqa: F401


@pytest.fixture(autouse=True)
def _sem_rede_para_provedores(monkeypatch):
    """Nenhum teste fala com a internet de verdade: o cliente HTTP dos provedores de IA recusa toda
    chamada. O teste que precisa de resposta troca o cliente por um transporte falso proprio."""
    import httpx

    from app.core import ai_providers

    def recusa(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("sem rede nos testes")

    monkeypatch.setattr(ai_providers, "_http", httpx.Client(transport=httpx.MockTransport(recusa)))


@pytest.fixture(autouse=True)
def _imagens_da_tv_isoladas(monkeypatch, tmp_path):
    """As imagens da TV vao para uma pasta temporaria do teste, e o pedido de baixar em segundo plano so e registrado (a thread
    real abriria o banco de verdade e falaria com o Power BI). Devolve a lista dos pedidos."""
    from app.core import tv_images

    monkeypatch.setenv("DATA_DIR", str(tmp_path / "dados"))
    pedidos: list[list[int]] = []
    monkeypatch.setattr(tv_images, "start_refresh_in_background", lambda ids: pedidos.append(list(ids)))
    return pedidos


@pytest.fixture()
def db_session():
    """Sessao de banco isolada por teste -- SQLite em memoria, schema recriado do zero."""
    # StaticPool -- sem isso, cada conexao nova do pool pra um SQLite em memoria enxerga um
    # banco vazio diferente (o TestClient roda os endpoints sync numa threadpool, entao
    # precisa da MESMA conexao sendo reaproveitada, nao uma nova por checkout).
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


@pytest.fixture()
def make_user(db_session):
    from app.models.user import User

    def _make(email: str, name: str = "Teste") -> User:
        u = User(name=name, email=email, hashed_password="x")
        db_session.add(u)
        db_session.commit()
        db_session.refresh(u)
        return u

    return _make


@pytest.fixture()
def make_workspace(db_session):
    from app.models.workspace import Workspace

    def _make(name: str, slug: str | None = None) -> Workspace:
        w = Workspace(name=name, slug=slug or name.lower().replace(" ", "-"))
        db_session.add(w)
        db_session.commit()
        db_session.refresh(w)
        return w

    return _make


def _limpa_caches_do_powerbi():
    """Os caches do Power BI sao dicionarios em memoria do processo. Cada teste recria o banco do
    zero e reaproveita os mesmos ids (colecao 1, relatorio 1), entao um cache que sobrasse de um
    teste serviria dado de outro."""
    from app.core import ai_pricing, chat_dataset
    from app.routers import powerbi as embed_router

    from app.core import azure_capacity

    azure_capacity._BLOCK_NETWORK = True  # os testes nunca falam com o Azure: so um cliente HTTP simulado passa
    ai_pricing.clear_cache()
    chat_dataset.clear_caches()
    embed_router._embed_cache.clear()
    embed_router._refresh_info_cache.clear()
    embed_router._report_static_cache.clear()


@pytest.fixture()
def client(db_session):
    """TestClient da API real, com o banco trocado pela sessao isolada de db_session --
    exercita rotas HTTP de verdade (auth, permissao via dependency, etc), nao so funcoes
    isoladas. Reseta o rate limiter entre testes pra um teste nao esgotar o limite de
    outro (ex: 5/min em /auth/register)."""
    from fastapi.testclient import TestClient

    from app.core.database import get_db
    from app.core.rate_limit import limiter
    from app.main import app

    def _override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = _override_get_db
    limiter.reset()
    _limpa_caches_do_powerbi()
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()
        limiter.reset()
        _limpa_caches_do_powerbi()
