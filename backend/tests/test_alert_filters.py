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

    def test_erro_com_filtro_de_hierarquia_orienta_a_refazer_o_alerta(self, db_session, cenario):
        alerta_id = _alerta(db_session, cenario.rel_a)
        alerta = db_session.get(ReportAlert, alerta_id)
        alerta.filters = [
            {"kind": "tuple", "targets": [{"table": "Cal", "column": "ano"}, {"table": "Cal", "column": "mes"}], "values": [[2026, "dez"]]}
        ]
        db_session.commit()

        with (
            patch.object(alert_runner, "load_smtp_config", return_value=None),
            patch.object(powerbi, "get_report_details", return_value={"datasetId": "ds"}),
            patch.object(powerbi, "query_measure_value", side_effect=powerbi.PowerBIError("coluna nao existe")),
        ):
            alert_runner.check_alert(alerta_id, lambda: db_session)

        alerta = db_session.get(ReportAlert, alerta_id)
        assert alerta.last_status == "error"
        assert "hierarquia" in alerta.last_message and len(alerta.last_message) <= 300

    def test_erro_sem_filtro_de_hierarquia_nao_leva_a_dica(self, db_session, cenario):
        alerta_id = _alerta(db_session, cenario.rel_a)

        with (
            patch.object(alert_runner, "load_smtp_config", return_value=None),
            patch.object(powerbi, "get_report_details", return_value={"datasetId": "ds"}),
            patch.object(powerbi, "query_measure_value", side_effect=powerbi.PowerBIError("falhou")),
        ):
            alert_runner.check_alert(alerta_id, lambda: db_session)

        alerta = db_session.get(ReportAlert, alerta_id)
        assert alerta.last_status == "error" and "hierarquia" not in alerta.last_message


def _rel(operator, unit, count=1, include_today=False):
    return {"kind": "relative_date", "table": "Cal", "column": "data", "operator": operator, "count": count, "unit": unit, "include_today": include_today}


class TestDataRelativa:
    def test_ultimos_dias_terminam_ontem_ou_hoje(self):
        (sem_hoje,) = build_filter_args([_rel("InLast", "Days", 7)])
        assert sem_hoje == "FILTER(ALL('Cal'[data]), 'Cal'[data] >= ((TODAY() - 1) - 6) && 'Cal'[data] < (TODAY() - 1) + 1)"
        (com_hoje,) = build_filter_args([_rel("InLast", "Days", 7, include_today=True)])
        assert "'Cal'[data] >= ((TODAY() - 0) - 6) && 'Cal'[data] < (TODAY() - 0) + 1" in com_hoje

    def test_proximos_dias_e_este_dia(self):
        (proximos,) = build_filter_args([_rel("InNext", "Days", 3)])
        assert ">= (TODAY() + 1) &&" in proximos and "< ((TODAY() + 1) + 2) + 1" in proximos
        (hoje,) = build_filter_args([_rel("InThis", "Days")])
        assert ">= TODAY() && 'Cal'[data] < TODAY() + 1" in hoje

    def test_semanas_correm_sao_sete_dias_cada(self):
        (f,) = build_filter_args([_rel("InLast", "Weeks", 2)])
        assert "- 13)" in f

    def test_meses_e_anos_correm(self):
        (meses,) = build_filter_args([_rel("InLast", "Months", 3)])
        assert "EDATE(TODAY(), -3)" in meses
        (anos,) = build_filter_args([_rel("InLast", "Years", 1)])
        assert "EDATE(TODAY(), -12)" in anos

    def test_unidades_de_calendario(self):
        (mes,) = build_filter_args([_rel("InThis", "CalendarMonths")])
        assert "DATE(YEAR(TODAY()), MONTH(TODAY()), 1)" in mes and "EOMONTH(TODAY(), 0)" in mes
        (mes_passado,) = build_filter_args([_rel("InLast", "CalendarMonths", 1)])
        assert "EDATE(DATE(YEAR(TODAY()), MONTH(TODAY()), 1), -1)" in mes_passado
        (ano,) = build_filter_args([_rel("InThis", "CalendarYears")])
        assert "DATE(YEAR(TODAY()), 1, 1)" in ano and "DATE(YEAR(TODAY()), 12, 31)" in ano
        (semana,) = build_filter_args([_rel("InThis", "CalendarWeeks")])
        assert "WEEKDAY(TODAY(), 1)" in semana

    def test_este_periodo_nao_vale_para_meses_que_correm(self):
        # Um filtro assim guardado fora do formato e ignorado, nao derruba a verificacao
        assert build_filter_args([_rel("InThis", "Months")]) == []
        with pytest.raises(ValidationError):
            _parse_relative = {"kind": "relative_date", "table": "T", "column": "c", "operator": "InThis", "unit": "Months"}
            from app.core.alert_filters import RelativeDateFilter

            RelativeDateFilter.model_validate(_parse_relative)


class TestNPrimeiros:
    def test_top_ordena_pela_medida_em_ordem_decrescente(self):
        (arg,) = build_filter_args([{"kind": "topn", "table": "Hub", "column": "hub", "operator": "Top", "count": 5, "order_by": {"table": "M", "measure": "Total"}}])
        assert arg == "TOPN(5, ALL('Hub'[hub]), 'M'[Total], DESC)"

    def test_bottom_e_com_outros_filtros_calcula_dentro_deles(self):
        top = {"kind": "topn", "table": "Hub", "column": "hub", "operator": "Bottom", "count": 3, "order_by": {"table": "M", "measure": "Total"}}
        basic = {"kind": "basic", "table": "Cal", "column": "ano", "operator": "In", "values": [2026]}
        # O N primeiros vem por ultimo, mesmo guardado antes
        args = build_filter_args([top, basic])
        assert args[0] == "TREATAS({2026}, 'Cal'[ano])"
        assert args[1] == "CALCULATETABLE(TOPN(3, ALL('Hub'[hub]), 'M'[Total], ASC), TREATAS({2026}, 'Cal'[ano]))"

    def test_contagem_fora_do_limite_e_ignorada(self):
        assert build_filter_args([{"kind": "topn", "table": "H", "column": "h", "operator": "Top", "count": 0, "order_by": {"table": "M", "measure": "T"}}]) == []


class TestTupla:
    def test_combinacoes_viram_treatas_com_varias_colunas(self):
        (arg,) = build_filter_args(
            [{"kind": "tuple", "targets": [{"table": "G", "column": "uf"}, {"table": "G", "column": "cidade"}], "values": [["ES", "Vitoria"], ["CE", None]]}]
        )
        assert arg == "TREATAS({(\"ES\", \"Vitoria\"), (\"CE\", BLANK())}, 'G'[uf], 'G'[cidade])"

    def test_linha_com_tamanho_diferente_das_colunas_e_ignorada(self):
        assert build_filter_args([{"kind": "tuple", "targets": [{"table": "G", "column": "a"}, {"table": "G", "column": "b"}], "values": [["x"]]}]) == []

    def test_nome_com_caractere_de_controle_nao_passa(self):
        assert build_filter_args([{"kind": "tuple", "targets": [{"table": "G", "column": "a"}, {"table": "G", "column": "b"}], "values": [["x", "y"]]}]) == []



class TestNPrimeirosPorColuna:
    def _top(self, order_by):
        return build_filter_args([{"kind": "topn", "table": "Hub", "column": "hub", "operator": "Top", "count": 3, "order_by": order_by}])[0]

    def test_coluna_com_soma(self):
        arg = self._top({"table": "Vendas", "column": "valor", "aggregation": "Sum"})
        assert arg == "TOPN(3, ALL('Hub'[hub]), CALCULATE(SUM('Vendas'[valor])), DESC)"

    def test_contagem_distinta_e_nao_nulos(self):
        assert "DISTINCTCOUNT('V'[c])" in self._top({"table": "V", "column": "c", "aggregation": "Count"})
        assert "COUNTA('V'[c])" in self._top({"table": "V", "column": "c", "aggregation": "CountNonNull"})

    def test_coluna_sem_agregacao_ordena_pelo_proprio_valor(self):
        assert self._top({"table": "Hub", "column": "data"}) == "TOPN(3, ALL('Hub'[hub]), 'Hub'[data], DESC)"

    def test_medida_continua_igual(self):
        assert self._top({"table": "M", "measure": "Total"}) == "TOPN(3, ALL('Hub'[hub]), 'M'[Total], DESC)"

    def test_medida_e_coluna_juntas_ou_nenhuma_sao_recusadas(self):
        assert build_filter_args([{"kind": "topn", "table": "H", "column": "h", "operator": "Top", "count": 3, "order_by": {"table": "M", "measure": "T", "column": "c"}}]) == []
        assert build_filter_args([{"kind": "topn", "table": "H", "column": "h", "operator": "Top", "count": 3, "order_by": {"table": "M"}}]) == []


class TestFiltroDeMedida:
    def _f(self, **extra):
        return {"kind": "measure", "table": "Medidas", "measure": "Total", "conditions": [{"operator": "GreaterThan", "value": 100}], **extra}

    def test_envolve_a_medida_em_um_if(self):
        assert with_filters("[Soma]", [self._f()]) == "IF((('Medidas'[Total] > 100)), [Soma], BLANK())"

    def test_junto_com_outros_filtros_fica_dentro_do_calculate(self):
        basico = {"kind": "basic", "table": "T", "column": "c", "operator": "In", "values": ["a"]}
        dax = with_filters("[Soma]", [basico, self._f()])
        assert dax == "CALCULATE(IF((('Medidas'[Total] > 100)), [Soma], BLANK()), TREATAS({\"a\"}, 'T'[c]))"

    def test_duas_condicoes_com_ou(self):
        f = self._f(logical="Or", conditions=[{"operator": "LessThan", "value": 1}, {"operator": "IsBlank"}])
        assert "('Medidas'[Total] < 1) || (ISBLANK('Medidas'[Total]))" in with_filters("[Soma]", [f])

    def test_valor_nao_numerico_e_recusado(self):
        assert with_filters("[Soma]", [self._f(conditions=[{"operator": "Is", "value": "texto"}])]) == "[Soma]"

    def test_operador_de_texto_e_recusado(self):
        assert with_filters("[Soma]", [self._f(conditions=[{"operator": "Contains", "value": 1}])]) == "[Soma]"

    def test_valor_vazio_vira_teste_de_branco(self):
        f = self._f(conditions=[{"operator": "IsNot"}])
        assert "NOT(ISBLANK('Medidas'[Total]))" in with_filters("[Soma]", [f])
