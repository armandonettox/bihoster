"""Regras dos alertas no estilo do Power BI Service (v1.60.0): "Torna-se" (comparacao e faixa) e "Alteracoes"
(mudanca desde a checagem anterior), a validacao pelas rotas e o runner."""

from unittest.mock import patch

import pytest

from app.core import alert_rules, alert_runner, powerbi
from app.core.alert_rules import condition_met, describe_rule, normalize_rule, rule_error
from app.models.alert import ReportAlert
from app.routers import alerts as alerts_router
from tests.test_modulos_alertas_e_assinaturas import _alerta
from tests.test_subscriptions_api import cenario  # noqa: F401  (cenario e fixture)


class TestTornaSe:
    @pytest.mark.parametrize(
        ("condicao", "valor", "limite", "esperado"),
        [
            (">", 11, 10, True), (">", 10, 10, False),
            ("<", 9, 10, True), ("<", 10, 10, False),
            (">=", 10, 10, True), ("<=", 10, 10, True), ("<=", 11, 10, False),
            ("=", 10, 10, True), ("=", 11, 10, False),
            ("!=", 11, 10, True), ("!=", 10, 10, False),
        ],
    )
    def test_comparacoes(self, condicao, valor, limite, esperado):
        assert condition_met(valor, condicao, limite) is esperado

    def test_dentro_do_intervalo_inclui_os_extremos_por_padrao(self):
        assert condition_met(5, "between", 5, threshold_max=10) is True
        assert condition_met(10, "between", 5, threshold_max=10) is True
        assert condition_met(7, "between", 5, threshold_max=10) is True
        assert condition_met(11, "between", 5, threshold_max=10) is False

    def test_dentro_do_intervalo_sem_incluir_os_extremos(self):
        assert condition_met(5, "between", 5, threshold_max=10, include_min=False) is False
        assert condition_met(10, "between", 5, threshold_max=10, include_max=False) is False
        assert condition_met(7, "between", 5, threshold_max=10, include_min=False, include_max=False) is True

    def test_fora_do_intervalo_e_o_contrario_de_dentro(self):
        assert condition_met(11, "outside", 5, threshold_max=10) is True
        assert condition_met(4, "outside", 5, threshold_max=10) is True
        assert condition_met(5, "outside", 5, threshold_max=10) is False
        # Extremo que nao entra no intervalo fica fora dele
        assert condition_met(5, "outside", 5, threshold_max=10, include_min=False) is True

    def test_faixa_sem_maximo_nunca_dispara(self):
        assert condition_met(7, "between", 5) is False
        assert condition_met(7, "outside", 5) is False


class TestAlteracoes:
    def test_sem_valor_anterior_nunca_dispara(self):
        for condicao in ("changes", "changes_by", "increases_by", "decreases_by"):
            assert condition_met(100, condicao, 1) is False

    def test_qualquer_mudanca(self):
        assert condition_met(11, "changes", 0, previous=10) is True
        assert condition_met(9, "changes", 0, previous=10) is True
        assert condition_met(10, "changes", 0, previous=10) is False

    def test_altera_por_vale_nos_dois_sentidos(self):
        assert condition_met(15, "changes_by", 5, previous=10) is True
        assert condition_met(5, "changes_by", 5, previous=10) is True
        assert condition_met(13, "changes_by", 5, previous=10) is False

    def test_aumenta_em_e_diminui_em_cada_um_no_seu_sentido(self):
        assert condition_met(15, "increases_by", 5, previous=10) is True
        assert condition_met(5, "increases_by", 5, previous=10) is False
        assert condition_met(5, "decreases_by", 5, previous=10) is True
        assert condition_met(15, "decreases_by", 5, previous=10) is False

    def test_porcentagem_e_sobre_o_valor_anterior(self):
        assert condition_met(110, "increases_by", 10, previous=100, percent=True) is True
        assert condition_met(109, "increases_by", 10, previous=100, percent=True) is False
        assert condition_met(90, "decreases_by", 10, previous=100, percent=True) is True
        assert condition_met(80, "changes_by", 20, previous=100, percent=True) is True

    def test_porcentagem_sobre_valor_anterior_zero_conta_como_mudanca_grande(self):
        assert condition_met(1, "increases_by", 50, previous=0, percent=True) is True
        assert condition_met(-1, "decreases_by", 50, previous=0, percent=True) is True
        assert condition_met(0, "changes_by", 50, previous=0, percent=True) is False


class TestTextoDaRegra:
    def test_operador(self):
        assert describe_rule(">", 1000) == ("maior que", "1000")

    def test_faixa(self):
        assert describe_rule("between", 5, 10) == ("dentro do intervalo", "5 a 10")
        assert describe_rule("outside", 5, 10, include_min=False) == ("fora do intervalo", "5 (exclusive) a 10")

    def test_mudanca(self):
        assert describe_rule("changes", 0) == ("se alterou", "desde a última checagem")
        assert describe_rule("increases_by", 10, percent=True) == ("aumentou em pelo menos", "10%")
        assert describe_rule("decreases_by", 3) == ("diminuiu em pelo menos", "3")


class TestValidacao:
    def test_condicao_desconhecida(self):
        assert rule_error("xyz", 1, None, False)

    def test_operador_pede_valor(self):
        assert rule_error(">", None, None, False)
        assert rule_error(">", 0, None, False) is None

    def test_faixa_pede_minimo_e_maximo_em_ordem(self):
        assert rule_error("between", 5, None, False)
        assert rule_error("between", 10, 5, False)
        assert rule_error("between", 5, 5, False) is None

    def test_mudanca_por_valor_pede_valor_positivo(self):
        for condicao in ("changes_by", "increases_by", "decreases_by"):
            assert rule_error(condicao, None, None, False)
            assert rule_error(condicao, 0, None, False)
            assert rule_error(condicao, 1, None, True) is None

    def test_qualquer_mudanca_nao_pede_valor(self):
        assert rule_error("changes", None, None, False) is None

    def test_normaliza_o_que_a_condicao_nao_usa(self):
        assert normalize_rule(">", 5, 10, True) == (5, None, None)
        assert normalize_rule("changes", None, 10, True) == (0.0, None, None)
        assert normalize_rule("between", 5, 10, True) == (5, 10, None)
        assert normalize_rule("increases_by", 5, 10, True) == (5, None, True)


def _url(c, extra=""):
    return f"/workspaces/{c.ws_a['id']}/reports/{c.rel_a['id']}/alerts{extra}"


def _payload(**extra):
    base = dict(measure_name="Total", condition=">", threshold=10, recipients=["a@empresa.com"])
    base.update(extra)
    return base


class TestRotas:
    def test_cria_faixa_e_devolve_os_campos_novos(self, client, cenario):
        resp = client.post(_url(cenario), json=_payload(condition="between", threshold=5, threshold_max=10, include_max=False), headers=cenario.admin)

        assert resp.status_code == 201, resp.text
        corpo = resp.json()
        assert (corpo["condition"], corpo["threshold"], corpo["threshold_max"]) == ("between", 5, 10)
        assert corpo["include_min"] is True and corpo["include_max"] is False
        assert corpo["value_is_percent"] is False

    def test_cria_alteracoes_sem_valor(self, client, cenario):
        resp = client.post(_url(cenario), json=_payload(condition="changes", threshold=None), headers=cenario.admin)

        assert resp.status_code == 201, resp.text
        assert resp.json()["threshold"] == 0

    def test_cria_aumenta_em_porcentagem(self, client, cenario):
        resp = client.post(_url(cenario), json=_payload(condition="increases_by", threshold=15, value_is_percent=True), headers=cenario.admin)

        assert resp.status_code == 201, resp.text
        assert resp.json()["value_is_percent"] is True

    @pytest.mark.parametrize(
        "extra",
        [
            dict(condition="xyz"),
            dict(condition=">", threshold=None),
            dict(condition="between", threshold=10, threshold_max=5),
            dict(condition="between", threshold=5),
            dict(condition="increases_by", threshold=0),
        ],
    )
    def test_regra_invalida_responde_422(self, client, cenario, extra):
        assert client.post(_url(cenario), json=_payload(**extra), headers=cenario.admin).status_code == 422

    def test_o_que_a_condicao_nao_usa_nao_e_gravado(self, client, cenario):
        corpo = client.post(_url(cenario), json=_payload(threshold_max=99, value_is_percent=True), headers=cenario.admin).json()

        assert corpo["threshold_max"] is None and corpo["value_is_percent"] is False

    def test_editar_mistura_o_novo_com_o_que_ja_estava_gravado(self, client, cenario):
        criado = client.post(_url(cenario), json=_payload(), headers=cenario.admin).json()
        base = f"/workspaces/{cenario.ws_a['id']}/alerts/{criado['id']}"

        # So a condicao vira faixa: falta o maximo
        assert client.put(base, json={"condition": "between"}, headers=cenario.admin).status_code == 422
        resp = client.put(base, json={"condition": "between", "threshold_max": 50}, headers=cenario.admin)

        assert resp.status_code == 200, resp.text
        assert (resp.json()["threshold"], resp.json()["threshold_max"]) == (10, 50)

    def test_voltar_para_operador_limpa_o_maximo(self, client, cenario):
        criado = client.post(_url(cenario), json=_payload(condition="between", threshold=5, threshold_max=10), headers=cenario.admin).json()
        base = f"/workspaces/{cenario.ws_a['id']}/alerts/{criado['id']}"

        resp = client.put(base, json={"condition": "<"}, headers=cenario.admin)

        assert resp.status_code == 200
        assert resp.json()["threshold_max"] is None

    def test_editar_so_o_nome_nao_confere_a_regra(self, client, cenario):
        criado = client.post(_url(cenario), json=_payload(), headers=cenario.admin).json()
        base = f"/workspaces/{cenario.ws_a['id']}/alerts/{criado['id']}"

        assert client.put(base, json={"name": "Novo nome"}, headers=cenario.admin).status_code == 200


class TestRunner:
    def _checar(self, db_session, alerta_id, valor):
        with (
            patch.object(alert_runner, "load_smtp_config", return_value=None),
            patch.object(powerbi, "get_report_details", return_value={"datasetId": "ds"}),
            patch.object(powerbi, "query_measure_value", return_value=valor),
        ):
            alert_runner.check_alert(alerta_id, lambda: db_session)
        db_session.expire_all()
        return db_session.get(ReportAlert, alerta_id)

    def _alerta_com(self, db_session, cenario, **campos):
        alerta_id = _alerta(db_session, cenario.rel_a)
        alerta = db_session.get(ReportAlert, alerta_id)
        for nome, valor in campos.items():
            setattr(alerta, nome, valor)
        db_session.commit()
        return alerta_id

    def test_primeira_checagem_de_mudanca_so_guarda_o_ponto_de_partida(self, db_session, cenario):
        alerta_id = self._alerta_com(db_session, cenario, condition="changes", threshold=0.0)

        alerta = self._checar(db_session, alerta_id, 100.0)

        assert alerta.last_value == 100.0
        assert alerta.last_status == "ok" and alerta.last_triggered_at is None

    def test_mudanca_dispara_na_segunda_checagem(self, db_session, cenario):
        alerta_id = self._alerta_com(db_session, cenario, condition="increases_by", threshold=10.0, value_is_percent=True, last_value=100.0)

        alerta = self._checar(db_session, alerta_id, 120.0)

        assert alerta.last_status == "triggered" and alerta.last_triggered_at is not None
        assert alerta.last_value == 120.0

    def test_sem_mudanca_suficiente_nao_dispara(self, db_session, cenario):
        alerta_id = self._alerta_com(db_session, cenario, condition="increases_by", threshold=10.0, value_is_percent=True, last_value=100.0)

        alerta = self._checar(db_session, alerta_id, 105.0)

        assert alerta.last_status == "ok" and alerta.last_value == 105.0

    def test_faixa_dispara_quando_o_valor_sai_do_intervalo(self, db_session, cenario):
        alerta_id = self._alerta_com(db_session, cenario, condition="outside", threshold=5.0, threshold_max=10.0)

        assert self._checar(db_session, alerta_id, 7.0).last_status == "ok"
        # Cooldown so conta depois de um disparo, entao a checagem seguinte pode disparar
        assert self._checar(db_session, alerta_id, 12.0).last_status == "triggered"

    def test_o_alerta_antigo_continua_igual(self, db_session, cenario):
        alerta_id = self._alerta_com(db_session, cenario)  # > 10

        assert self._checar(db_session, alerta_id, 11.0).last_status == "triggered"


class _SessaoQueNaoFecha:
    """A rota abre uma sessao propria para o monitor, que a fecha no fim. No teste o banco e a sessao isolada de
    `db_session`: este invólucro a entrega ao monitor sem deixar fechar."""

    def __init__(self, sessao):
        self._sessao = sessao

    def __getattr__(self, nome):
        return getattr(self._sessao, nome)

    def close(self):
        pass


@pytest.fixture(autouse=False)
def _monitor_na_sessao_do_teste(db_session):
    with patch.object(alerts_router, "_new_session", lambda: _SessaoQueNaoFecha(db_session)):
        yield


@pytest.mark.usefixtures("_monitor_na_sessao_do_teste")
class TestVerificarAgora:
    def _url_check(self, cenario, alerta_id):
        return f"/workspaces/{cenario.ws_a['id']}/alerts/{alerta_id}/check"

    def _verificar(self, client, cenario, alerta_id, valor, headers=None):
        with (
            patch.object(alert_runner, "load_smtp_config", return_value=None),
            patch.object(powerbi, "get_report_details", return_value={"datasetId": "ds"}),
            patch.object(powerbi, "query_measure_value", return_value=valor),
        ):
            return client.post(self._url_check(cenario, alerta_id), headers=headers or cenario.admin)

    def test_grava_o_valor_e_devolve_o_alerta_atualizado(self, client, db_session, cenario):
        alerta_id = _alerta(db_session, cenario.rel_a)  # > 10

        resp = self._verificar(client, cenario, alerta_id, 5.0)

        assert resp.status_code == 200, resp.text
        corpo = resp.json()
        assert corpo["id"] == alerta_id
        assert corpo["last_value"] == 5.0 and corpo["last_status"] == "ok"
        assert corpo["last_checked_at"] is not None

    def test_regra_satisfeita_marca_como_disparado(self, client, db_session, cenario):
        alerta_id = _alerta(db_session, cenario.rel_a)

        corpo = self._verificar(client, cenario, alerta_id, 11.0).json()

        assert corpo["last_status"] == "triggered" and corpo["last_triggered_at"] is not None

    def test_falha_do_power_bi_aparece_na_resposta_sem_derrubar_a_rota(self, client, db_session, cenario):
        alerta_id = _alerta(db_session, cenario.rel_a)
        with (
            patch.object(alert_runner, "load_smtp_config", return_value=None),
            patch.object(powerbi, "get_report_details", return_value={"datasetId": "ds"}),
            patch.object(powerbi, "query_measure_value", side_effect=powerbi.PowerBIError("modelo recusou")),
        ):
            resp = client.post(self._url_check(cenario, alerta_id), headers=cenario.admin)

        assert resp.status_code == 200
        assert resp.json()["last_status"] == "error"
        assert "modelo recusou" in resp.json()["last_message"]

    def test_clique_repetido_em_seguida_responde_429(self, client, db_session, cenario):
        alerta_id = _alerta(db_session, cenario.rel_a)

        assert self._verificar(client, cenario, alerta_id, 5.0).status_code == 200
        assert self._verificar(client, cenario, alerta_id, 5.0).status_code == 429

    def test_alerta_de_outra_pessoa_e_recusado(self, client, db_session, cenario):
        alerta_id = _alerta(db_session, cenario.rel_a, nome="De outro")

        resp = self._verificar(client, cenario, alerta_id, 5.0, headers=cenario.pessoa)

        assert resp.status_code == 403
        db_session.expire_all()
        assert db_session.get(ReportAlert, alerta_id).last_checked_at is None

    def test_alerta_que_nao_existe_responde_404(self, client, cenario):
        assert client.post(self._url_check(cenario, 9999), headers=cenario.admin).status_code == 404

    def test_sem_entrar_no_sistema_recusa(self, client, db_session, cenario):
        alerta_id = _alerta(db_session, cenario.rel_a)

        assert client.post(self._url_check(cenario, alerta_id)).status_code == 401


def test_o_modulo_de_regras_nao_depende_do_banco():
    assert alert_rules.condition_met(1, ">", 0) is True
