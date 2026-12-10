"""Filtros do relatorio guardados no alerta (v1.62.1): a medida e consultada com os mesmos filtros que a pessoa via."""

from unittest.mock import patch

import pytest
from pydantic import ValidationError

from app.core import alert_runner, powerbi
from app.core.alert_filters import (
    AdvancedFilter,
    BasicFilter,
    build_filter_args,
    column_ref,
    dax_literal,
    with_filters,
)
from app.models.alert import ReportAlert
from tests.test_alert_rules import _payload, _url
from tests.test_modulos_alertas_e_assinaturas import _alerta
from tests.test_subscriptions_api import cenario  # noqa: F401  (cenario e fixture)


class TestLiterais:
    def test_texto_escapa_aspas(self):
        assert dax_literal('Cia "Alfa"') == '"Cia ""Alfa"""'

    def test_numero_booleano_e_vazio(self):
        assert dax_literal(5) == "5"
        assert dax_literal(2.5) == "2.5"
        assert dax_literal(True) == "TRUE()"
        assert dax_literal(None) == "BLANK()"

    def test_data_do_power_bi_vira_date(self):
        assert dax_literal("2026-01-31T00:00:00.000Z") == "DATE(2026, 1, 31)"
        assert dax_literal("2026-01-31T10:30:15Z") == "(DATE(2026, 1, 31) + TIME(10, 30, 15))"

    def test_texto_parecido_com_data_sem_hora_continua_texto(self):
        assert dax_literal("2026-01-31") == '"2026-01-31"'

    def test_nome_de_coluna_escapa_aspas_e_colchete(self):
        assert column_ref("Carteira d'Ouro", "Valor ]x") == "'Carteira d''Ouro'[Valor ]]x]"


class TestMontagem:
    def test_em_vira_treatas(self):
        args = build_filter_args([{"kind": "basic", "table": "Carteira", "column": "hub", "operator": "In", "values": ["ES", "CE"]}])
        assert args == ['TREATAS({"ES", "CE"}, \'Carteira\'[hub])']

    def test_nao_em_vira_filter_com_not(self):
        args = build_filter_args([{"kind": "basic", "table": "T", "column": "c", "operator": "NotIn", "values": [1, 2]}])
        assert args == ["FILTER(ALL('T'[c]), NOT('T'[c] IN {1, 2}))"]

    def test_condicoes_avancadas_com_e_ou(self):
        args = build_filter_args(
            [
                {
                    "kind": "advanced",
                    "table": "T",
                    "column": "valor",
                    "logical": "Or",
                    "conditions": [{"operator": "LessThan", "value": 10}, {"operator": "GreaterThanOrEqual", "value": 100}],
                }
            ]
        )
        assert args == ["FILTER(ALL('T'[valor]), ('T'[valor] < 10) || ('T'[valor] >= 100))"]

    @pytest.mark.parametrize(
        ("operador", "valor", "esperado"),
        [
            ("Contains", "ab", "CONTAINSSTRING('T'[c], \"ab\")"),
            ("DoesNotContain", "ab", "NOT(CONTAINSSTRING('T'[c], \"ab\"))"),
            ("StartsWith", "ab", "LEFT('T'[c], 2) = \"ab\""),
            ("DoesNotStartWith", "ab", "NOT(LEFT('T'[c], 2) = \"ab\")"),
            ("IsBlank", None, "ISBLANK('T'[c])"),
            ("IsNotBlank", None, "NOT(ISBLANK('T'[c]))"),
            ("Is", "x", "'T'[c] = \"x\""),
            ("IsNot", "x", "'T'[c] <> \"x\""),
            ("Is", None, "ISBLANK('T'[c])"),
        ],
    )
    def test_cada_operador_avancado(self, operador, valor, esperado):
        args = build_filter_args([{"kind": "advanced", "table": "T", "column": "c", "conditions": [{"operator": operador, "value": valor}]}])
        assert args == [f"FILTER(ALL('T'[c]), ({esperado}))"]

    def test_em_sem_valores_nao_filtra_nada(self):
        assert build_filter_args([{"kind": "basic", "table": "T", "column": "c", "operator": "In", "values": []}]) == []

    def test_filtro_guardado_fora_do_formato_e_ignorado(self):
        assert build_filter_args([{"kind": "basic", "table": "T"}, {"foo": 1}]) == []

    def test_texto_do_navegador_nao_escapa_do_literal(self):
        malicioso = '"}, 1) ) EVALUATE x //'
        args = build_filter_args([{"kind": "basic", "table": "T", "column": "c", "operator": "In", "values": [malicioso]}])
        assert args == ['TREATAS({"\"\"}, 1) ) EVALUATE x //"}, \'T\'[c])'.replace('\\"', '"')]

    def test_com_filtros_a_medida_vai_dentro_do_calculate(self):
        expr = with_filters("[Total]", [{"kind": "basic", "table": "T", "column": "c", "operator": "In", "values": ["a"]}])
        assert expr == "CALCULATE([Total], TREATAS({\"a\"}, 'T'[c]))"

    def test_sem_filtros_a_expressao_fica_igual(self):
        assert with_filters("[Total]", []) == "[Total]"
        assert with_filters("[Total]", None) == "[Total]"


class TestValidacao:
    def test_nome_com_caractere_de_controle_nao_passa(self):
        with pytest.raises(ValidationError):
            BasicFilter(table="T\x01", column="c", operator="In", values=[])

    def test_operador_desconhecido_nao_passa(self):
        with pytest.raises(ValidationError):
            AdvancedFilter(table="T", column="c", conditions=[{"operator": "Matches", "value": "x"}])

    def test_numero_de_valores_tem_limite(self):
        with pytest.raises(ValidationError):
            BasicFilter(table="T", column="c", operator="In", values=list(range(501)))

    def test_valor_nao_finito_nao_passa(self):
        with pytest.raises(ValidationError):
            BasicFilter(table="T", column="c", operator="In", values=[float("inf")])


class TestRotas:
    FILTRO = {"kind": "basic", "table": "Carteira", "column": "hub", "operator": "In", "values": ["ES"]}

    def test_cria_com_filtros_e_devolve_eles(self, client, cenario):
        resp = client.post(_url(cenario), json=_payload(filters=[self.FILTRO]), headers=cenario.admin)

        assert resp.status_code == 201
        assert resp.json()["filters"] == [self.FILTRO]

    def test_alerta_sem_filtros_devolve_lista_vazia(self, client, cenario):
        resp = client.post(_url(cenario), json=_payload(), headers=cenario.admin)

        assert resp.json()["filters"] == []

    def test_filtro_invalido_responde_422(self, client, cenario):
        ruim = {"kind": "basic", "table": "", "column": "hub", "operator": "In", "values": []}
        assert client.post(_url(cenario), json=_payload(filters=[ruim]), headers=cenario.admin).status_code == 422

    def test_editar_troca_e_limpa_os_filtros(self, client, cenario):
        criado = client.post(_url(cenario), json=_payload(filters=[self.FILTRO]), headers=cenario.admin).json()
        url = f"/workspaces/{cenario.ws_a['id']}/alerts/{criado['id']}"

        assert client.put(url, json={"name": "Meta"}, headers=cenario.admin).json()["filters"] == [self.FILTRO]
        assert client.put(url, json={"filters": []}, headers=cenario.admin).json()["filters"] == []


class TestRunner:
    def test_a_consulta_leva_os_filtros_guardados(self, db_session, cenario):
        alerta_id = _alerta(db_session, cenario.rel_a)
        alerta = db_session.get(ReportAlert, alerta_id)
        alerta.filters = [{"kind": "basic", "table": "Carteira", "column": "hub", "operator": "In", "values": ["ES"]}]
        db_session.commit()
        consultas = []

        def consultar(conexao, workspace, dataset, expressao):
            consultas.append(expressao)
            return 11.0

        with (
            patch.object(alert_runner, "load_smtp_config", return_value=None),
            patch.object(powerbi, "get_report_details", return_value={"datasetId": "ds"}),
            patch.object(powerbi, "query_measure_value", side_effect=consultar),
        ):
            alert_runner.check_alert(alerta_id, lambda: db_session)

        assert consultas == ["CALCULATE([Total], TREATAS({\"ES\"}, 'Carteira'[hub]))"]

    def test_alerta_sem_filtros_consulta_a_medida_pura(self, db_session, cenario):
        alerta_id = _alerta(db_session, cenario.rel_a)
        consultas = []

        def consultar(conexao, workspace, dataset, expressao):
            consultas.append(expressao)
            return 11.0

        with (
            patch.object(alert_runner, "load_smtp_config", return_value=None),
            patch.object(powerbi, "get_report_details", return_value={"datasetId": "ds"}),
            patch.object(powerbi, "query_measure_value", side_effect=consultar),
        ):
            alert_runner.check_alert(alerta_id, lambda: db_session)

        assert consultas == ["[Total]"]
