"""Deslocamento dos visuais que estao dentro de grupos, lido da definicao do relatorio na API do Fabric.

A API de visuais do powerbi-client informa a posicao de quem esta num grupo RELATIVA ao canto do grupo e nao diz qual e o
grupo. A definicao do relatorio (getDefinition) traz o grupo de cada visual; somando a posicao dos grupos acima de um visual
sai o quanto ele esta deslocado na pagina. Tudo aqui e melhor esforco: qualquer falha (permissao, formato, rede) vira
"indisponivel" e o portal continua com a heuristica de antes. Nunca levanta erro para quem chama."""

import base64
import json
import logging
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

from app.core import powerbi

logger = logging.getLogger(__name__)

FABRIC_API_BASE = "https://api.fabric.microsoft.com/v1"
FABRIC_SCOPE = "https://api.fabric.microsoft.com/.default"

# Tempo maximo esperando a operacao assincrona do Fabric e intervalo entre consultas
_LRO_MAX_SECONDS = 25.0
_LRO_DEFAULT_WAIT = 1.0

_fabric_tokens: dict[int, tuple[str, str, datetime]] = {}  # conta -> (token, client_id, vencimento)
_fabric_lock = threading.Lock()

# Resultado por relatorio. Sucesso vale mais tempo; falha vale pouco, so para nao insistir a cada clique
_CACHE_OK = timedelta(minutes=30)
_CACHE_FAIL = timedelta(minutes=5)
_cache: dict[tuple, tuple[datetime, "LayoutOffsets"]] = {}


class LayoutOffsets:
    """`pages` mapeia nome tecnico da pagina -> nome do visual -> (dx, dy). So tem visuais com deslocamento diferente de zero."""

    def __init__(self, available: bool, pages: Optional[dict[str, dict[str, tuple[float, float]]]] = None, reason: str = ""):
        self.available = available
        self.pages = pages or {}
        self.reason = reason

    def to_dict(self) -> dict:
        return {
            "available": self.available,
            "reason": self.reason,
            "pages": {page: {name: {"dx": dx, "dy": dy} for name, (dx, dy) in visuals.items()} for page, visuals in self.pages.items()},
        }


def _fabric_token(connection) -> str:
    cached = _fabric_tokens.get(connection.id)
    now = datetime.now(timezone.utc)
    if cached and cached[1] == connection.client_id and now < cached[2]:
        return cached[0]
    with _fabric_lock:
        cached = _fabric_tokens.get(connection.id)
        if cached and cached[1] == connection.client_id and now < cached[2]:
            return cached[0]
        url = powerbi.AAD_TOKEN_URL.format(tenant_id=connection.tenant_id)
        data = {
            "grant_type": "client_credentials",
            "client_id": connection.client_id,
            "client_secret": connection.client_secret,
            "scope": FABRIC_SCOPE,
        }
        response = powerbi._http.post(url, data=data)
        if response.status_code != 200:
            raise powerbi.PowerBIError(f"Falha ao autenticar no Fabric: {powerbi._error_detail(response)}")
        payload = response.json()
        expires_at = now + timedelta(seconds=payload["expires_in"] - 60)
        _fabric_tokens[connection.id] = (payload["access_token"], connection.client_id, expires_at)
        return payload["access_token"]


def _fabric_headers(connection) -> dict:
    return {"Authorization": f"Bearer {_fabric_token(connection)}"}


def _retry_wait(response) -> float:
    try:
        return max(0.0, min(float(response.headers.get("Retry-After", _LRO_DEFAULT_WAIT)), 5.0))
    except (TypeError, ValueError):
        return _LRO_DEFAULT_WAIT


def fetch_definition_parts(connection, pbi_workspace_id: str, pbi_report_id: str) -> list[dict]:
    """Pede a definicao do relatorio ao Fabric (operacao assincrona longa) e devolve a lista de partes (`path`, `payload` em base64)."""
    url = f"{FABRIC_API_BASE}/workspaces/{pbi_workspace_id}/reports/{pbi_report_id}/getDefinition"
    response = powerbi._http.post(url, headers=_fabric_headers(connection))
    if response.status_code == 202:
        location = response.headers.get("Location")
        if not location:
            raise powerbi.PowerBIError("O Fabric nao informou onde consultar a operacao")
        deadline = time.monotonic() + _LRO_MAX_SECONDS
        wait = _retry_wait(response)
        while True:
            if time.monotonic() + wait > deadline:
                raise powerbi.PowerBIError("A definicao do relatorio nao ficou pronta a tempo")
            time.sleep(wait)
            poll = powerbi._http.get(location, headers=_fabric_headers(connection))
            if poll.status_code != 200:
                raise powerbi.PowerBIError(f"Falha ao consultar a operacao do Fabric: {powerbi._error_detail(poll)}")
            state = (poll.json() or {}).get("status")
            if state == "Succeeded":
                result_url = poll.headers.get("Location") or f"{location.rstrip('/')}/result"
                response = powerbi._http.get(result_url, headers=_fabric_headers(connection))
                break
            if state in ("Failed", "Canceled"):
                raise powerbi.PowerBIError("O Fabric nao conseguiu gerar a definicao do relatorio")
            wait = _retry_wait(poll)
    if response.status_code != 200:
        raise powerbi.PowerBIError(f"Falha ao ler a definicao do relatorio no Fabric: {powerbi._error_detail(response)}")
    return ((response.json() or {}).get("definition") or {}).get("parts") or []


def _json_part(part: dict) -> Optional[dict]:
    try:
        raw = base64.b64decode(part.get("payload") or "")
        data = json.loads(raw.decode("utf-8-sig"))
        return data if isinstance(data, dict) else None
    except (ValueError, TypeError):
        return None


def _number(value) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def _offsets_from_nodes(nodes: dict[str, tuple[Optional[str], float, float]]) -> dict[str, tuple[float, float]]:
    """`nodes`: nome -> (grupo pai, x, y). Devolve o deslocamento de cada visual somando a posicao dos grupos acima dele."""
    result: dict[str, tuple[float, float]] = {}
    for name, (parent, _x, _y) in nodes.items():
        dx = dy = 0.0
        seen = {name}
        while parent and parent in nodes and parent not in seen:
            seen.add(parent)
            parent_of_parent, px, py = nodes[parent]
            dx += px
            dy += py
            parent = parent_of_parent
        if dx or dy:
            result[name] = (dx, dy)
    return result


def parse_definition(parts: list[dict]) -> dict[str, dict[str, tuple[float, float]]]:
    """Le as partes do relatorio nos dois formatos: PBIR (um `visual.json` por visual) e o legado (`report.json` unico)."""
    pages: dict[str, dict[str, tuple[Optional[str], float, float]]] = {}
    page_names: dict[str, str] = {}  # pasta da pagina -> nome tecnico

    for part in parts:
        path = (part.get("path") or "").replace("\\", "/")
        segments = path.split("/")
        if len(segments) == 4 and segments[0] == "definition" and segments[1] == "pages" and segments[3] == "page.json":
            data = _json_part(part)
            if data:
                page_names[segments[2]] = str(data.get("name") or segments[2])

    for part in parts:
        path = (part.get("path") or "").replace("\\", "/")
        segments = path.split("/")
        if len(segments) == 6 and segments[:2] == ["definition", "pages"] and segments[3] == "visuals" and segments[5] == "visual.json":
            data = _json_part(part)
            if not data:
                continue
            position = data.get("position") or {}
            name = str(data.get("name") or segments[4])
            page = page_names.get(segments[2], segments[2])
            pages.setdefault(page, {})[name] = (data.get("parentGroupName"), _number(position.get("x")), _number(position.get("y")))
        elif path == "report.json":
            report = _json_part(part) or {}
            for section in report.get("sections") or []:
                page = str(section.get("name") or "")
                if not page:
                    continue
                nodes = pages.setdefault(page, {})
                for container in section.get("visualContainers") or []:
                    try:
                        config = json.loads(container.get("config") or "{}")
                    except (ValueError, TypeError):
                        config = {}
                    name = config.get("name")
                    if not name:
                        continue
                    nodes[str(name)] = (config.get("parentGroupName"), _number(container.get("x")), _number(container.get("y")))

    result: dict[str, dict[str, tuple[float, float]]] = {}
    for page, nodes in pages.items():
        offsets = _offsets_from_nodes(nodes)
        if offsets:
            result[page] = offsets
    return result


def _compute(connection, pbi_workspace_id: str, pbi_report_id: str) -> LayoutOffsets:
    try:
        parts = fetch_definition_parts(connection, pbi_workspace_id, pbi_report_id)
        if not parts:
            return LayoutOffsets(False, reason="definicao vazia")
        return LayoutOffsets(True, parse_definition(parts))
    except powerbi.PowerBIError as exc:
        logger.info("Definicao do relatorio indisponivel no Fabric: %s", exc)
        return LayoutOffsets(False, reason="sem acesso a definicao do relatorio")
    except Exception:  # melhor esforco: nunca derruba o alerta por causa do destaque
        logger.exception("Falha ao ler o layout do relatorio")
        return LayoutOffsets(False, reason="falha ao ler a definicao")


def get_visual_offsets(connection, pbi_workspace_id: str, pbi_report_id: str) -> LayoutOffsets:
    """Deslocamentos por pagina e visual, com cache por relatorio (`_CACHE_OK` / `_CACHE_FAIL`)."""
    powerbi.prune_expired(_cache)
    key = (connection.id, pbi_workspace_id, pbi_report_id)
    cached = _cache.get(key)
    if cached:
        return cached[1]
    result = _compute(connection, pbi_workspace_id, pbi_report_id)
    _cache[key] = (datetime.now(timezone.utc) + (_CACHE_OK if result.available else _CACHE_FAIL), result)
    return result


def invalidate_connection(connection_id: int) -> None:
    for key in [k for k in _cache if k[0] == connection_id]:
        _cache.pop(key, None)
    _fabric_tokens.pop(connection_id, None)
