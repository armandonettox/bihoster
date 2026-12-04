from sqlalchemy import Boolean, Column, Float, Integer, String

from app.core.crypto import EncryptedString
from app.core.database import Base


class AppSettings(Base):
    """Configuracoes globais de marca do sistema -- uma unica linha (id=1), compartilhada por todos os workspaces."""

    __tablename__ = "app_settings"

    id = Column(Integer, primary_key=True, default=1)
    company_name = Column(String, default="BIHoster", nullable=False)
    primary_color = Column(String, default="#1E3A6B", nullable=False)
    secondary_color = Column(String, default="#5B9BD5", nullable=False)
    logo_url = Column(String, nullable=True)
    favicon_url = Column(String, nullable=True)
    login_image_url = Column(String, nullable=True)
    login_layout = Column(String, default="centered", nullable=False)  # "centered" ou "split"
    timezone = Column(String, default="America/Sao_Paulo", nullable=False)  # IANA, ex: "America/Sao_Paulo"
    site_url = Column(String, nullable=True)
    support_email = Column(String, nullable=True)
    force_https = Column(Boolean, default=False, nullable=False)
    default_workspace_id = Column(Integer, nullable=True)

    # Textos das telas de erro: pagina nao encontrada (404) e erro inesperado. Tudo nullable: a migracao
    # automatica so acrescenta colunas nulaveis, e nulo vale o texto padrao da interface.
    not_found_title = Column(String, nullable=True)
    not_found_message = Column(String, nullable=True)
    not_found_button = Column(String, nullable=True)
    error_title = Column(String, nullable=True)
    error_message = Column(String, nullable=True)
    error_button = Column(String, nullable=True)
    # Textos das telas de aviso: fora do horario de acesso e sem acesso a nenhuma colecao (mesma regra: nulo = padrao)
    outside_hours_title = Column(String, nullable=True)
    outside_hours_message = Column(String, nullable=True)
    outside_hours_button = Column(String, nullable=True)
    no_access_title = Column(String, nullable=True)
    no_access_message = Column(String, nullable=True)
    no_access_button = Column(String, nullable=True)

    # Pagina /painel (onde a TV digita o codigo). Tudo nulo = o visual padrao; texto vazio vale o texto padrao
    tv_panel_title = Column(String, nullable=True)
    tv_panel_message = Column(String, nullable=True)
    tv_panel_button = Column(String, nullable=True)
    tv_panel_ended_title = Column(String, nullable=True)
    tv_panel_ended_message = Column(String, nullable=True)
    tv_panel_bg_color = Column(String, nullable=True)
    tv_panel_bg_url = Column(String, nullable=True)

    # nullable por causa da migracao automatica: ALTER TABLE nao suporta DEFAULT, entao linhas
    # existentes chegam com NULL; _to_out usa bool() para normalizar antes de devolver ao cliente
    single_collection_redirect = Column(Boolean, default=False, nullable=True)

    allow_registration = Column(Boolean, default=True, nullable=False)
    google_oauth_enabled = Column(Boolean, default=False, nullable=False)
    google_client_id = Column(String, nullable=True)
    google_client_secret = Column(EncryptedString, nullable=True)  # cifrado em repouso, nunca exposto pela API publica
    google_allowed_domains = Column(String, nullable=True)  # dominios separados por virgula, ex: "empresa.com,empresa.com.br"

    # Servidor de e-mail (SMTP) usado pelas assinaturas de relatorio. Tudo nullable: a migracao
    # automatica so acrescenta colunas nulaveis, e e-mail nao configurado e um estado valido.
    # Nada disto entra em SettingsOut (a rota de configuracoes e publica): so as rotas de
    # /settings/email, restritas a administradores, leem e gravam.
    smtp_host = Column(String, nullable=True)
    smtp_port = Column(Integer, nullable=True)
    smtp_security = Column(String, nullable=True)  # "starttls", "ssl" ou "none"
    smtp_username = Column(String, nullable=True)
    smtp_password = Column(EncryptedString, nullable=True)  # cifrado em repouso, nunca devolvido pela API
    smtp_from_email = Column(String, nullable=True)
    smtp_from_name = Column(String, nullable=True)
    # Dominios que podem receber e-mail do sistema, separados por virgula. Vazio = qualquer um.
    email_allowed_domains = Column(String, nullable=True)
    # Logo so dos e-mails (caminho em /static/uploads/). Nulo = usa a logo da marca.
    email_logo_url = Column(String, nullable=True)

    # Cache de embed tokens do Power BI (ver core/cache_warmup.py).
    # Nullable para compatibilidade com instancias existentes; o router usa os defaults abaixo.
    cache_warmup_enabled = Column(Boolean, nullable=True)         # default True
    cache_warmup_interval_seconds = Column(Integer, nullable=True)  # default 240
    # Fase 5 (v1.54.0), tudo desligado por padrao (nulo = desligado):
    # pre-carregar os scripts do Power BI no navegador (powerbi.preload; nulo = ligado, e o que sempre rodou, so desliga quem
    # escolhe), aquecer so os relatorios abertos recentemente (nas ultimas `cache_warmup_recent_hours` horas, padrao 72) e
    # permitir pausar/retomar a capacidade pelo Azure (nulo = desligado).
    embed_preload_enabled = Column(Boolean, nullable=True)
    cache_warmup_only_recent = Column(Boolean, nullable=True)
    cache_warmup_recent_hours = Column(Integer, nullable=True)
    capacity_control_enabled = Column(Boolean, nullable=True)
    # v1.55.0: deixa relatorio com RLS sair por e-mail, arquivo e TV (core/rls_output.py). Nulo = desligado.
    rls_output_enabled = Column(Boolean, nullable=True)
    # v1.57.1: de quantos em quantos minutos o portal pergunta ao Power BI se o modelo de um relatorio da TV (modo imagem)
    # terminou uma atualizacao nova (core/tv_images.py). Nulo = 5.
    tv_image_check_minutes = Column(Integer, nullable=True)

    # Chat de IA (ver core/ai_options.py). Nullable: a migracao automatica so adiciona colunas
    # nulaveis; nulo vale o padrao de cada opcao.
    ai_retention_days = Column(Integer, nullable=True)  # por quanto tempo o historico fica guardado; padrao 30
    ai_daily_question_limit = Column(Integer, nullable=True)  # perguntas por pessoa por dia; padrao 50, 0 = sem limite
    ai_openrouter_monthly_budget = Column(Float, nullable=True)  # dolares por mes so do OpenRouter; nulo ou 0 = sem orcamento
