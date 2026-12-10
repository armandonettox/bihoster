"""Deslocamento de visuais em grupos lido da definicao do Fabric. Transporte HTTP falso e dados ficticios."""

import base64
import json
from types import SimpleNamespace
from unittest.mock import patch

import httpx
import pytest

from app.core import powerbi, report_layout

CONEXAO = SimpleNamespace(id=7, tenant_id="t", client_id="c", client_secret="s")


def _parte(path, conteudo):
    return {"path": path, "payload": base64.b64encode(json.dumps(conteudo).encode()).decode(), "payloadType": "InlineBase64"}


def _pbir():
    return [
        _parte("definition/pages/p1/page.json", {"name": "ReportSection1"}),
        _parte("definition/pages/p1/visuals/g1/visual.json", {"name": "g1", "position": {"x": 100, "y": 50}, "visualGroup": {}}),
        _parte("definition/pages/p1/visuals/g2/visual.json", {"name": "g2", "position": {"x": 10, "y": 5}, "parentGroupName": "g1", "visualGroup": {}}),
        _parte("definition/pages/p1/visuals/c1/visual.json", {"name": "c1", "position": {"x": 1, "y": 2}, "parentGroupName": "g2"}),
        _parte("definition/pages/p1/visuals/solto/visual.json", {"name": "solto", "position": {"x": 300, "y": 300}}),
    ]


def _legado():
    config_grupo = json.dumps({"name": "gA", "singleVisualGroup": False})
    config_filho = json.dumps({"name": "cardX", "parentGroupName": "gA"})
    config_solto = json.dumps({"name": "barra"})
    return [
        _parte(
            "report.json",
            {
                "sections": [
                    {
                        "name": "ReportSectionA",
                        "visualContainers": [
                            {"x": 40, "y": 60, "config": config_grupo},
                            {"x": 3, "y": 4, "config": config_filho},
                            {"x": 500, "y": 500, "config": config_solto},
                        ],
                    }
                ]
            },
        )
    ]


class TestParseDefinition:
    def test_pbir_soma_grupos_aninhados(self):
        paginas = report_layout.parse_definition(_pbir())
        assert paginas == {"ReportSection1": {"g2": (100.0, 50.0), "c1": (110.0, 55.0)}}

    def test_legado_um_nivel(self):
        paginas = report_layout.parse_definition(_legado())
        assert paginas == {"ReportSectionA": {"cardX": (40.0, 60.0)}}

    def test_ciclo_de_grupos_nao_trava(self):
        partes = [
            _parte("definition/pages/p/visuals/a/visual.json", {"name": "a", "position": {"x": 1, "y": 1}, "parentGroupName": "b"}),
            _parte("definition/pages/p/visuals/b/visual.json", {"name": "b", "position": {"x": 2, "y": 2}, "parentGroupName": "a"}),
        ]
        report_layout.parse_definition(partes)

    def test_parte_ilegivel_e_ignorada(self):
        partes = [{"path": "definition/pages/p/visuals/a/visual.json", "payload": "!!!"}]
        assert report_layout.parse_definition(partes) == {}


@pytest.fixture
def fabric(monkeypatch):
    registro = {"requisicoes": [], "respostas": []}

    def handler(request: httpx.Request) -> httpx.Response:
        registro["requisicoes"].append(request)
        if "login" in str(request.url):
            return httpx.Response(200, json={"access_token": "tok-fabric", "expires_in": 3600})
        return registro["respostas"].pop(0)

    monkeypatch.setattr(powerbi, "_http", httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(report_layout.time, "sleep", lambda _s: None)
    report_layout._cache.clear()
    report_layout._fabric_tokens.clear()
    yield registro
    report_layout._cache.clear()
    report_layout._fabric_tokens.clear()


class TestGetVisualOffsets:
    def test_resposta_direta(self, fabric):
        fabric["respostas"] = [httpx.Response(200, json={"definition": {"parts": _pbir()}})]
        resultado = report_layout.get_visual_offsets(CONEXAO, "ws", "rep")
        assert resultado.available
        assert resultado.to_dict()["pages"]["ReportSection1"]["c1"] == {"dx": 110.0, "dy": 55.0}
        pedido = [r for r in fabric["requisicoes"] if "fabric" in str(r.url)][0]
        assert str(pedido.url) == "https://api.fabric.microsoft.com/v1/workspaces/ws/reports/rep/getDefinition"
        assert pedido.headers["authorization"] == "Bearer tok-fabric"
        assert any("scope=https%3A%2F%2Fapi.fabric.microsoft.com" in r.content.decode() for r in fabric["requisicoes"] if "login" in str(r.url))

    def test_operacao_assincrona(self, fabric):
        fabric["respostas"] = [
            httpx.Response(202, headers={"Location": "https://api.fabric.microsoft.com/v1/operations/op1", "Retry-After": "1"}),
            httpx.Response(200, json={"status": "Running"}),
            httpx.Response(200, json={"status": "Succeeded"}),
            httpx.Response(200, json={"definition": {"parts": _legado()}}),
        ]
        resultado = report_layout.get_visual_offsets(CONEXAO, "ws", "rep")
        assert resultado.available
        assert resultado.pages["ReportSectionA"]["cardX"] == (40.0, 60.0)

    def test_sem_permissao_vira_indisponivel_e_cacheia(self, fabric):
        fabric["respostas"] = [httpx.Response(403, json={"errorCode": "InsufficientPrivileges"})]
        primeiro = report_layout.get_visual_offsets(CONEXAO, "ws", "rep")
        segundo = report_layout.get_visual_offsets(CONEXAO, "ws", "rep")
        assert not primeiro.available and segundo is primeiro
        assert primeiro.to_dict()["pages"] == {}

    def test_operacao_que_falha(self, fabric):
        fabric["respostas"] = [
            httpx.Response(202, headers={"Location": "https://api.fabric.microsoft.com/v1/operations/op1"}),
            httpx.Response(200, json={"status": "Failed"}),
        ]
        assert not report_layout.get_visual_offsets(CONEXAO, "ws", "rep").available

    def test_falha_de_autenticacao_vira_indisponivel(self, monkeypatch):
        monkeypatch.setattr(powerbi, "_http", httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(401, text="no"))))
        report_layout._cache.clear()
        report_layout._fabric_tokens.clear()
        assert not report_layout.get_visual_offsets(CONEXAO, "ws", "rep").available
        report_layout._cache.clear()


class TestRota:
    def test_devolve_deslocamentos_e_indisponivel_sem_erro(self, client):
        from tests.test_powerbi_cache_sharing import _headers_de, _setup

        admin, workspace, (report,) = _setup(client, ["ds-1"])
        url = f"/workspaces/{workspace['id']}/powerbi/reports/{report['id']}/visual-offsets"
        report_layout._cache.clear()
        with patch.object(report_layout, "fetch_definition_parts", return_value=_pbir()):
            ok = client.get(url, headers=admin)
        assert ok.status_code == 200
        assert ok.json()["available"] is True
        assert ok.json()["pages"]["ReportSection1"]["c1"] == {"dx": 110.0, "dy": 55.0}

        report_layout._cache.clear()
        with patch.object(report_layout, "fetch_definition_parts", side_effect=powerbi.PowerBIError("HTTP 403")):
            falha = client.get(url, headers=admin)
        assert falha.status_code == 200
        assert falha.json()["available"] is False

        # Quem nao tem acesso ao relatorio nao chega la
        sem_acesso = client.get(url)
        assert sem_acesso.status_code in (401, 403)
        report_layout._cache.clear()
