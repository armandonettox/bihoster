"""Validacao do nome (slug) e do endereco interno de um servico do portao de entrada.

O endereco interno e escrito pelo administrador e o roteador passa a repassar requisicoes para ele. Sem cuidado, isso vira
SSRF: apontar o servico para o proprio backend, para o servico de metadados da nuvem (169.254.169.254) ou para uma porta de
banco ou do Docker faria o portao entregar o que nunca deveria sair. As regras daqui valem como defesa em camadas, mesmo
sendo so o administrador quem cadastra (uma sessao de administrador roubada nao pode virar acesso a rede interna).

Pontos de atencao:
- O nome do host NAO e resolvido so no cadastro para sempre: um nome pode passar a apontar para outro lugar depois (DNS
  rebinding). Por isso a checagem roda de novo a cada minuto no portao, e `pin_upstream` entrega ao roteador o IP ja
  conferido no lugar do nome, para ele nao resolver nada na hora de conectar. Aqui no cadastro e a primeira barreira.
- Nome sem resolucao (como `n8n`, que so existe na rede do Docker) e aceito: ele so funciona dentro daquela rede.
- Endereco IP escrito de forma estranha (decimal, octal, hexadecimal) e recusado: o sistema pode le-lo como outro IP."""

import ipaddress
import re
import socket
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlsplit

from app.core.config import settings

SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$")

# Nomes que nunca podem ser de um servico: ou sao do proprio portao, ou de uso comum em dominio
RESERVED_SLUGS = frozenset(
    {
        "www", "app", "apps", "api", "bi", "admin", "administrator", "auth", "login", "logout", "sso", "gateway", "gw",
        "mail", "smtp", "imap", "pop", "ftp", "ns", "dns", "static", "assets", "cdn", "status", "health", "docs", "root",
        "localhost", "internal", "test", "dev", "staging",
    }
)

# Hosts que apontam para a propria maquina, para a nuvem ou para os servicos do proprio bihoster
ALWAYS_BLOCKED_HOSTS = frozenset(
    {
        "localhost", "ip6-localhost", "host.docker.internal", "gateway.docker.internal", "metadata", "metadata.google.internal",
        "instance-data", "kubernetes", "kubernetes.default", "backend", "frontend", "caddy", "docker", "dockerd",
    }
)

# Servicos do proprio bihoster: tambem valem como primeiro pedaco do nome (`backend.qualquer.coisa`) e na forma que o
# Docker Compose da aos conteineres (`bihoster-backend-1`, `bihoster_backend_1`, `outro-projeto-caddy-2`)
_STACK_SERVICES = frozenset({"backend", "frontend", "caddy"})
_STACK_CONTAINER_RE = re.compile(r"^(?:[a-z0-9.-]*[-_])?(?:backend|frontend|caddy)[-_]\d+$")
_STACK_PREFIXED_RE = re.compile(r"^bihoster[-_](?:backend|frontend|caddy)(?:[-_]\d+)?$")

# Portas de servicos que nao falam HTTP e que seriam alvos de SSRF (SSH, e-mail, bancos, API do Docker)
BLOCKED_PORTS = frozenset({22, 23, 25, 110, 143, 445, 465, 587, 2375, 2376, 3306, 5432, 6379, 11211, 27017})

_HOST_RE = re.compile(r"^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$")
_CGNAT = ipaddress.ip_network("100.64.0.0/10")  # inclui o endereco de metadados de algumas nuvens (100.100.100.200)
_AWS_IPV6_METADATA = ipaddress.ip_network("fd00:ec2::/32")
# Faixas que nunca sao de um servico: "esta rede", protocolos da IETF e as de traducao IPv4/IPv6 (NAT64, 6to4, Teredo),
# que carregam um IPv4 escondido (64:ff9b::a9fe:a9fe vira 169.254.169.254), alem do IPv6 site-local ja abandonado
_NEVER_ALLOWED_NETWORKS = tuple(
    ipaddress.ip_network(net)
    for net in ("0.0.0.0/8", "192.0.0.0/24", "64:ff9b::/96", "64:ff9b:1::/48", "2002::/16", "2001::/32", "fec0::/10")
)

Resolver = Callable[[str], list[str]]


def check_slug(slug: str) -> str:
    """Devolve o nome pronto para usar como subdominio ou levanta ValueError dizendo o que esta errado."""
    value = (slug or "").strip().lower()
    if not SLUG_RE.fullmatch(value):
        raise ValueError("O nome do subdominio usa so letras minusculas, numeros e hifen (1 a 30 caracteres), sem comecar nem terminar com hifen")
    if value.startswith("xn--") or "--" in value:
        raise ValueError("O nome do subdominio nao pode ter hifen duplo nem comecar com xn--")
    if value in RESERVED_SLUGS:
        raise ValueError(f"O nome '{value}' e reservado e nao pode ser usado por um servico")
    return value


def _resolve(host: str) -> list[str]:
    """Os enderecos IP de um nome. Nome que nao resolve aqui (por exemplo, so existe na rede do Docker) devolve lista vazia."""
    try:
        return sorted({info[4][0] for info in socket.getaddrinfo(host, None)})
    except (socket.gaierror, UnicodeError, OSError):
        return []


def _forbidden_reason(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> str | None:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return _forbidden_reason(ip.ipv4_mapped)
    if ip.is_loopback:
        return "loopback (a propria maquina)"
    if ip.is_link_local:
        return "link-local (inclui o servico de metadados da nuvem)"
    if ip.is_unspecified:
        return "endereco nao especificado"
    if ip.is_multicast or ip.is_reserved:
        return "endereco reservado ou multicast"
    if isinstance(ip, ipaddress.IPv4Address) and ip in _CGNAT:
        return "faixa 100.64.0.0/10 (usada por metadados de nuvem)"
    if isinstance(ip, ipaddress.IPv6Address) and ip in _AWS_IPV6_METADATA:
        return "metadados da nuvem (IPv6)"
    if any(ip.version == net.version and ip in net for net in _NEVER_ALLOWED_NETWORKS):
        return "faixa reservada (rede local, protocolo interno ou traducao IPv4/IPv6)"
    return None


def _extra_blocked_hosts() -> frozenset[str]:
    return frozenset(h.strip().lower() for h in settings.gateway_blocked_hosts.split(",") if h.strip())


def check_host_allowed(host: str, resolver: Resolver | None = None) -> None:
    """Levanta ValueError se o host (IP ou nome) nao pode ser alvo de um servico. Tambem usada pelo roteador a cada uso."""
    host = host.strip().lower().rstrip(".")
    if not host:
        raise ValueError("O endereco interno precisa de um host")
    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        literal = None
    if literal is not None:
        reason = _forbidden_reason(literal)
        if reason:
            raise ValueError(f"Esse endereco IP nao e permitido: {reason}")
        return

    if not _HOST_RE.fullmatch(host):
        raise ValueError("O host do endereco interno tem caracteres que nao sao permitidos")
    last_label = host.rsplit(".", 1)[-1]
    if last_label.isdigit() or last_label.startswith("0x"):
        raise ValueError("Endereco IP escrito de forma incompleta ou fora do padrao nao e permitido: use os quatro numeros separados por ponto")
    if (
        host in ALWAYS_BLOCKED_HOSTS
        or host in _extra_blocked_hosts()
        or host.endswith(".localhost")
        or host.split(".", 1)[0] in _STACK_SERVICES
        or _STACK_CONTAINER_RE.fullmatch(host)
        or _STACK_PREFIXED_RE.fullmatch(host)
    ):
        raise ValueError(f"O host '{host}' nao e permitido (e a propria maquina, a nuvem ou um servico do proprio bihoster)")

    for address in (resolver or _resolve)(host):
        try:
            ip = ipaddress.ip_address(address.split("%", 1)[0])
        except ValueError:
            raise ValueError("O host resolve para um endereco que nao foi possivel conferir")
        reason = _forbidden_reason(ip)
        if reason:
            raise ValueError(f"O host '{host}' aponta para um endereco nao permitido: {reason}")


def check_upstream_url(url: str, resolver: Resolver | None = None) -> str:
    """Confere o endereco interno e devolve a forma limpa (`esquema://host[:porta]`, sem caminho). Levanta ValueError
    dizendo o que esta errado. So http e https, sem usuario e senha, sem caminho, consulta ou ancora."""
    value = (url or "").strip()
    if not value or len(value) > 300 or any(ord(char) < 33 or ord(char) == 127 for char in value):
        raise ValueError("Endereco interno invalido")
    try:
        parts = urlsplit(value)
        port = parts.port
    except ValueError:
        raise ValueError("Endereco interno invalido")
    if parts.scheme not in ("http", "https"):
        raise ValueError("O endereco interno precisa comecar com http:// ou https://")
    if parts.username is not None or parts.password is not None or "@" in parts.netloc:
        raise ValueError("O endereco interno nao pode ter usuario e senha")
    if parts.path not in ("", "/") or parts.query or parts.fragment or "?" in value or "#" in value:
        raise ValueError("O endereco interno e so o endereco do servico (esquema, host e porta), sem caminho")
    host = (parts.hostname or "").lower().rstrip(".")
    if not host:
        raise ValueError("O endereco interno precisa de um host")
    if port is not None and not 1 <= port <= 65535:
        raise ValueError("Porta invalida")
    if port in BLOCKED_PORTS:
        raise ValueError(f"A porta {port} nao e permitida (nao e uma porta de aplicacao web)")

    check_host_allowed(host, resolver)

    shown_host = f"[{host}]" if ":" in host else host
    return f"{parts.scheme}://{shown_host}" + (f":{port}" if port is not None else "")


@dataclass(frozen=True)
class PinnedUpstream:
    """O endereco que o roteador deve usar. `url` e o que vai no cabecalho X-BH-Upstream: quando o nome foi resolvido aqui, e o IP
    ja conferido (o roteador nao resolve nada). `server_name` e o nome original, so quando o endereco e https e foi trocado por IP:
    o roteador precisa dele para validar o certificado, que e emitido para o nome e nao para o IP."""

    url: str
    server_name: str | None = None


def pin_upstream(url: str, resolver: Resolver | None = None) -> PinnedUpstream:
    """Confere o endereco interno (como `check_upstream_url`) e, se o nome resolve aqui, devolve o IP conferido no lugar do nome.

    Fixar o IP fecha a janela do DNS rebinding: sem isso, o nome e conferido aqui e resolvido de novo pelo roteador na hora de
    conectar, e um nome sob controle de outra pessoa pode apontar para um lugar permitido na conferencia e para um proibido na
    conexao. O nome e resolvido UMA vez: a lista conferida e a mesma da qual sai o IP fixado.

    Nome que nao resolve aqui (como `n8n`, que so existe na rede do Docker) segue como nome: o backend nao esta na rede dos
    servicos e o DNS interno do Docker e do administrador. Havendo varios IPs, fixa um so (IPv4 primeiro), sem balanceamento."""
    addresses = (resolver or _resolve)(_host_of(url))
    clean = check_upstream_url(url, lambda _host: addresses)
    parts = urlsplit(clean)
    host = (parts.hostname or "").lower()
    try:
        ipaddress.ip_address(host)
        return PinnedUpstream(clean)  # ja e um IP, nada a fixar
    except ValueError:
        pass
    parsed = []
    for address in addresses:
        parsed.append(ipaddress.ip_address(address.split("%", 1)[0]))  # ja validados por check_upstream_url
    if not parsed:
        return PinnedUpstream(clean)
    chosen = sorted(parsed, key=lambda ip: (ip.version != 4, int(ip)))[0]
    shown = f"[{chosen}]" if chosen.version == 6 else str(chosen)
    pinned = f"{parts.scheme}://{shown}" + (f":{parts.port}" if parts.port is not None else "")
    return PinnedUpstream(pinned, host if parts.scheme == "https" else None)


def _host_of(url: str) -> str:
    """O host de um endereco ja cadastrado, so para resolver antes da conferencia. Endereco estranho devolve vazio e a
    conferencia que vem depois recusa com a mensagem certa."""
    try:
        return (urlsplit((url or "").strip()).hostname or "").lower().rstrip(".")
    except ValueError:
        return ""
