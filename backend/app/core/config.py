import os
from pathlib import Path

from pydantic_settings import BaseSettings

from app.core.bootstrap_secrets import ensure_secrets

ensure_secrets()


def _read_app_version() -> str:
    """Le de /app/VERSION (gravado no build da imagem, ver Dockerfile) -- nao de env var, pra
    nao poder ser falsificado por uma variavel esquecida no host. Fora do container (dev local
    sem Docker) o arquivo nao existe, entao cai pra "dev"."""
    version_file = Path(os.environ.get("VERSION_FILE", "/app/VERSION"))
    try:
        value = version_file.read_text(encoding="utf-8").strip()
        return value or "dev"
    except OSError:
        return "dev"


class Settings(BaseSettings):
    app_version: str = _read_app_version()
    # Configuracoes gerais da aplicacao, lidas de variaveis de ambiente ou .env
    database_url: str = "sqlite:///./bihoster.db"
    jwt_secret: str = "change-me-in-env"
    jwt_algorithm: str = "HS256"
    # Usada para cifrar secrets guardados no banco (client_secret do Power BI, do Google OAuth)
    # em repouso -- separada do jwt_secret pra nao acoplar rotacao de uma na outra.
    encryption_key: str = "change-me-in-env"
    access_token_expire_minutes: int = 60
    # Sessao deslizante (POST /auth/refresh): teto absoluto desde o login, em horas. Depois disso
    # e preciso entrar de novo, mesmo com a tela aberta. 0 desliga o teto (sessao sem fim).
    session_max_hours: int = 168
    max_failed_login_attempts: int = 5
    account_lock_minutes: int = 15
    cors_origins: str = "http://localhost:5173"
    # Desligado por padrao -- so ligar quando o backend roda atras de um reverse proxy confiavel
    # (nginx/Caddy/Traefik do proprio host) que sempre define X-Forwarded-Proto. Com um proxy
    # TLS-terminating na frente, o uvicorn so ve conexoes HTTP puras (o proxy fala com o backend
    # em texto claro) -- sem isso, force_https (Configuracoes > Geral) entra em loop de redirect
    # 301 pra sempre, porque a app nunca enxerga "https" de verdade. Nunca ativar se o backend
    # estiver exposto direto na internet sem proxy na frente -- qualquer cliente poderia forjar
    # o header e enganar essa checagem.
    trust_proxy_headers: bool = False
    # Enche os caches do Power BI em segundo plano logo depois que o backend sobe e os renova antes de
    # vencerem (ver app/core/cache_warmup.py). Desligue se nao quiser chamadas ao Power BI sem
    # ninguem usando o portal.
    cache_warmup_enabled: bool = True
    cache_warmup_interval_seconds: int = 240
    # Agendador das assinaturas de relatorio (envio recorrente por e-mail). Desligue com
    # SUBSCRIPTIONS_ENABLED=false se quiser que nenhum envio programado rode neste servidor.
    subscriptions_enabled: bool = True
    # Portao de entrada de servicos (n8n e outros): dominio-base dos subdominios, como "app.exemplo.com" (cada servico fica em
    # slug.app.exemplo.com). Vazio = o portao nao monta enderecos publicos. gateway_blocked_hosts e uma lista, separada por
    # virgula, de nomes de host que nunca podem ser alvo de um servico alem dos que ja vem bloqueados.
    gateway_base_domain: str = ""
    gateway_blocked_hosts: str = ""
    # Segredo que so o roteador (Caddy) conhece: sem ele o backend recusa /gateway/check e /gateway/callback. Vazio desliga o
    # portao inteiro (as rotas respondem como indisponiveis). Use um valor longo e aleatorio e o mesmo no roteador.
    gateway_shared_secret: str = ""
    # Endereco do proprio bihoster, para onde a pessoa sem sessao no servico e mandada fazer o handshake (sem barra no fim)
    gateway_portal_url: str = ""
    # Quanto dura a sessao de um servico, em horas (curta de proposito: renovar e invisivel enquanto a sessao do portal vale)
    gateway_session_hours: int = 12
    # Validade do codigo de uso unico, em segundos
    gateway_code_seconds: int = 60
    # Por quantos segundos uma decisao "pode" fica guardada em memoria antes de conferir de novo as permissoes (0 confere a
    # cada pedido). Mudar permissao, grupo, horario, bloqueio ou senha limpa esse cache na hora; o tempo so vale para o resto.
    gateway_cache_seconds: int = 30
    # Cookies com Secure e prefixo __Host-. So desligue em desenvolvimento local sem HTTPS.
    gateway_cookie_secure: bool = True

    class Config:
        env_file = ".env"

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


settings = Settings()
