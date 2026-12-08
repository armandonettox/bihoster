"""Assinaturas da v1.59.1: frequencia mensal e "apos atualizacao de dados", resumo escrito pela IA do portal e acesso
para ver o relatorio dado aos destinatarios. Power BI, SMTP e IA sao simulados."""

from datetime import date, datetime, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from app.core import chat_engine, powerbi, subscription_runner, subscription_summary, tv_images
from app.core import subscription_schedule as sched
from app.models.report_grant import ReportGrant
from app.models.subscription import ReportSubscription, SubscriptionAccessMark
from tests.test_subscription_runner import NOW, entrega, fabrica, limpa_estado, montar, pbi, rodar  # noqa: F401
from tests.test_subscriptions_api import PAYLOAD, _criar, _headers, _url_rel, cenario  # noqa: F401

SP = "America/Sao_Paulo"


def utc(*args):
    return datetime(*args, tzinfo=timezone.utc)


class TestHorarioMensal:
    def test_proximo_envio_no_dia_do_mes(self):
        # 10/11 as 08:00 em Sao Paulo (UTC-3) = 11:00 UTC
        assert sched.next_monthly_after(10, ["08:00"], SP, utc(2026, 11, 4, 12, 0)) == utc(2026, 11, 10, 11, 0)

    def test_dia_que_ja_passou_vai_para_o_mes_seguinte(self):
        assert sched.next_monthly_after(3, ["08:00"], SP, utc(2026, 11, 4, 12, 0)) == utc(2026, 12, 3, 11, 0)

    def test_no_proprio_dia_depende_do_horario(self):
        assert sched.next_monthly_after(4, ["08:00", "17:00"], SP, utc(2026, 11, 4, 12, 0)) == utc(2026, 11, 4, 20, 0)

    def test_dia_31_cai_no_ultimo_dia_do_mes_curto(self):
        assert sched.next_monthly_after(31, ["08:00"], SP, utc(2026, 2, 1, 0, 0)) == utc(2026, 2, 28, 11, 0)
        assert sched.next_monthly_after(31, ["08:00"], SP, utc(2028, 2, 1, 0, 0)) == utc(2028, 2, 29, 11, 0)  # ano bissexto

    def test_virada_de_ano(self):
        assert sched.next_monthly_after(5, ["08:00"], SP, utc(2026, 12, 20, 0, 0)) == utc(2027, 1, 5, 11, 0)

    def test_data_inicial_adia_o_primeiro_envio(self):
        got = sched.next_monthly_after(10, ["08:00"], SP, utc(2026, 11, 4, 12, 0), start_date=date(2027, 1, 1))
        assert got == utc(2027, 1, 10, 11, 0)

    def test_data_final_encerra(self):
        assert sched.next_monthly_after(3, ["08:00"], SP, utc(2026, 11, 4, 12, 0), end_date=date(2026, 12, 2)) is None

    def test_dia_do_mes_valido(self):
        assert sched.validate_month_day(1) == 1 and sched.validate_month_day(31) == 31
        for ruim in (0, 32, -1):
            with pytest.raises(sched.ScheduleError):
                sched.validate_month_day(ruim)


class TestConferenciaAposAtualizacao:
    def test_proxima_conferencia_e_daqui_a_cinco_minutos(self):
        assert sched.next_refresh_check(utc(2026, 11, 4, 12, 0)) == utc(2026, 11, 4, 12, 5)

    def test_respeita_o_periodo(self):
        assert sched.next_refresh_check(utc(2026, 11, 4, 23, 58), end_date=date(2026, 11, 4)) is None
        assert sched.next_refresh_check(utc(2026, 11, 4, 12, 0), start_date=date(2026, 11, 10)) == utc(2026, 11, 10, 0, 0)

    def test_texto_de_cada_frequencia(self):
        assert sched.describe_frequency(None, [0, 2], ["08:00"], None) == "seg, qua às 08:00"
        assert sched.describe_frequency("monthly", [], ["08:00"], 10) == "todo mês, dia 10 às 08:00"
        assert sched.describe_frequency("after_refresh", [], [], None) == "após cada atualização de dados"


class TestApiFrequencia:
    def test_mensal_nasce_com_o_proximo_envio_e_sem_dias_da_semana(self, client, cenario):
        resp = _criar(client, cenario, frequency="monthly", month_day=10, days=None)

        assert resp.status_code == 201, resp.text
        corpo = resp.json()
        assert corpo["frequency"] == "monthly" and corpo["month_day"] == 10 and corpo["days"] == []
        assert corpo["next_run_at"] and "dia 10" in corpo["schedule_text"]

    def test_mensal_exige_dia_do_mes_e_horario(self, client, cenario):
        assert _criar(client, cenario, frequency="monthly", days=None).status_code == 422
        assert _criar(client, cenario, frequency="monthly", month_day=10, days=None, times=None).status_code == 422
        assert _criar(client, cenario, frequency="monthly", month_day=32, days=None).status_code == 422

    def test_semanal_continua_exigindo_dias_e_horarios(self, client, cenario):
        assert _criar(client, cenario, days=None).status_code == 422
        assert _criar(client, cenario, times=None).status_code == 422
        assert _criar(client, cenario).json()["frequency"] == "weekly"

    def test_apos_atualizacao_nao_precisa_de_dias_nem_horarios(self, client, cenario):
        resp = _criar(client, cenario, frequency="after_refresh", days=None, times=None)

        assert resp.status_code == 201, resp.text
        assert resp.json()["times"] == [] and "atualização" in resp.json()["schedule_text"]
        assert resp.json()["next_run_at"]  # a proxima conferencia

    def test_apos_atualizacao_exige_modelo_conhecido(self, client, cenario, db_session):
        cenario_rel = cenario.rel_a
        from app.models.report import Report

        db_session.get(Report, cenario_rel["id"]).pbi_dataset_id = None
        db_session.commit()

        resp = _criar(client, cenario, frequency="after_refresh", days=None, times=None)

        assert resp.status_code == 400 and "modelo" in resp.json()["detail"]

    def test_editar_troca_de_semanal_para_mensal_e_volta(self, client, cenario):
        sub = _criar(client, cenario).json()
        url = f"/workspaces/{cenario.ws_a['id']}/subscriptions/{sub['id']}"

        mensal = client.put(url, json={"frequency": "monthly", "month_day": 15}, headers=cenario.admin).json()
        assert mensal["frequency"] == "monthly" and mensal["month_day"] == 15 and mensal["days"] == []
        assert mensal["times"] == ["08:00"]  # o horario continua valendo

        semanal = client.put(url, json={"frequency": "weekly", "days": [1], "times": ["09:30"]}, headers=cenario.admin).json()
        assert semanal["frequency"] == "weekly" and semanal["month_day"] is None and semanal["days"] == [1]

    def test_editar_para_mensal_sem_dia_e_recusado(self, client, cenario):
        sub = _criar(client, cenario).json()
        url = f"/workspaces/{cenario.ws_a['id']}/subscriptions/{sub['id']}"

        assert client.put(url, json={"frequency": "monthly"}, headers=cenario.admin).status_code == 400

    def test_frequencia_nao_pode_ser_nula_na_edicao(self, client, cenario):
        sub = _criar(client, cenario).json()
        url = f"/workspaces/{cenario.ws_a['id']}/subscriptions/{sub['id']}"

        assert client.put(url, json={"frequency": None}, headers=cenario.admin).status_code == 422


class TestMotorFrequencias:
    def test_mensal_avanca_para_o_mes_seguinte(self, db_session, make_user):
        m = montar(db_session, make_user, next_run=NOW)
        m.sub.frequency, m.sub.month_day = "monthly", 4
        db_session.commit()
        iniciadas = []

        subscription_runner.process_due(fabrica(db_session), now=NOW, start=lambda i, t: iniciadas.append((i, t)))

        assert iniciadas == [(m.sub.id, "schedule")]
        assert m.sub.next_run_at.replace(tzinfo=timezone.utc) == utc(2026, 12, 4, 11, 0)

    def test_apos_atualizacao_dispara_so_a_conferencia_mesmo_atrasada(self, db_session, make_user):
        m = montar(db_session, make_user, next_run=utc(2026, 11, 1, 0, 0))  # atrasada em dias: nao e "horario perdido"
        m.sub.frequency, m.sub.days, m.sub.times = "after_refresh", [], []
        db_session.commit()
        iniciadas = []

        contagem = subscription_runner.process_due(fabrica(db_session), now=NOW, start=lambda i, t: iniciadas.append((i, t)))

        assert iniciadas == [(m.sub.id, subscription_runner.REFRESH_CHECK)] and contagem["perdidas"] == 0
        assert m.sub.next_run_at.replace(tzinfo=timezone.utc) == utc(2026, 11, 4, 11, 5)

    def _apos(self, db_session, make_user):
        m = montar(db_session, make_user)
        m.sub.frequency, m.sub.days, m.sub.times = "after_refresh", [], []
        db_session.commit()
        return m

    def test_primeira_conferencia_so_grava_o_ponto_de_partida(self, db_session, make_user):
        m = self._apos(db_session, make_user)
        deliver, chamadas = entrega(["ok"])

        with patch.object(tv_images, "latest_model_refresh", return_value="2026-11-04T10:00:00Z"):
            rodar(db_session, m.sub, deliver, trigger=subscription_runner.REFRESH_CHECK)

        assert chamadas == [] and m.sub.last_refresh_seen == "2026-11-04T10:00:00Z"

    def test_mesma_atualizacao_nao_envia_de_novo(self, db_session, make_user):
        m = self._apos(db_session, make_user)
        m.sub.last_refresh_seen = "2026-11-04T10:00:00Z"
        db_session.commit()
        deliver, chamadas = entrega(["ok"])

        with patch.object(tv_images, "latest_model_refresh", return_value="2026-11-04T10:00:00Z"):
            rodar(db_session, m.sub, deliver, trigger=subscription_runner.REFRESH_CHECK)

        assert chamadas == []

    def test_atualizacao_nova_envia_uma_vez_e_conta_como_envio_agendado(self, db_session, make_user):
        m = self._apos(db_session, make_user)
        m.sub.last_refresh_seen = "2026-11-04T10:00:00Z"
        db_session.commit()
        deliver, chamadas = entrega(["ok"])

        with patch.object(tv_images, "latest_model_refresh", return_value="2026-11-04T13:00:00Z"):
            rodar(db_session, m.sub, deliver, trigger=subscription_runner.REFRESH_CHECK)
            rodar(db_session, m.sub, deliver, trigger=subscription_runner.REFRESH_CHECK)  # a conferencia seguinte

        assert len(chamadas) == 1
        assert m.sub.last_refresh_seen == "2026-11-04T13:00:00Z" and m.sub.last_status == "ok"

    def test_falha_do_power_bi_na_conferencia_nao_envia_nem_pausa(self, db_session, make_user):
        m = self._apos(db_session, make_user)
        m.sub.last_refresh_seen = "2026-11-04T10:00:00Z"
        db_session.commit()
        deliver, chamadas = entrega(["ok"])

        with patch.object(tv_images, "latest_model_refresh", side_effect=powerbi.PowerBIError("fora do ar")):
            rodar(db_session, m.sub, deliver, trigger=subscription_runner.REFRESH_CHECK)

        assert chamadas == [] and m.sub.enabled and m.sub.consecutive_failures == 0


class TestResumoPorIa:
    def _resposta(self, texto="Vendas subiram 10%.", outcome="answered", chamadas=2):
        return chat_engine.ChatAnswer(
            reply=texto, provider="openai", model="m", llm_calls=chamadas, input_tokens=100, output_tokens=20, outcome=outcome
        )

    def test_sem_permissao_de_usar_a_ia_nao_gera(self, db_session, make_user):
        m = montar(db_session, make_user)

        with patch.object(chat_engine, "answer_question") as motor:
            texto, motivo = subscription_summary.build_summary(db_session, m.criador.id, m.report.id, m.ws.id)

        assert texto is None and "permissao" in motivo
        motor.assert_not_called()

    def test_com_permissao_devolve_o_texto_e_conta_o_uso(self, db_session, make_user):
        m = montar(db_session, make_user)
        acesso = MagicMock()
        acesso.has_global.return_value = True

        with patch.object(subscription_summary, "effective_access", return_value=acesso), patch.object(
            chat_engine, "resolve_chat_provider", return_value=SimpleNamespace(provider="openai", model="m")
        ), patch.object(subscription_summary.ai_usage, "check_limits"), patch.object(
            subscription_summary.ai_usage, "record"
        ) as registro, patch.object(chat_engine, "answer_question", return_value=self._resposta()) as motor:
            texto, motivo = subscription_summary.build_summary(db_session, m.criador.id, m.report.id, m.ws.id)

        assert texto == "Vendas subiram 10%." and motivo == ""
        assert motor.call_args.kwargs["only_report_id"] == m.report.id
        registro.assert_called_once()

    def test_resposta_que_nao_e_dado_do_relatorio_vira_sem_resumo(self, db_session, make_user):
        m = montar(db_session, make_user)
        acesso = MagicMock()
        acesso.has_global.return_value = True

        with patch.object(subscription_summary, "effective_access", return_value=acesso), patch.object(
            chat_engine, "resolve_chat_provider", return_value=SimpleNamespace(provider="openai", model="m")
        ), patch.object(subscription_summary.ai_usage, "check_limits"), patch.object(
            subscription_summary.ai_usage, "record"
        ), patch.object(chat_engine, "answer_question", return_value=self._resposta("Nao posso.", outcome="blocked", chamadas=0)):
            texto, _ = subscription_summary.build_summary(db_session, m.criador.id, m.report.id, m.ws.id)

        assert texto is None

    def test_falha_da_ia_nunca_levanta(self, db_session, make_user):
        m = montar(db_session, make_user)
        acesso = MagicMock()
        acesso.has_global.return_value = True

        with patch.object(subscription_summary, "effective_access", return_value=acesso), patch.object(
            chat_engine, "resolve_chat_provider", return_value=SimpleNamespace(provider="openai", model="m")
        ), patch.object(subscription_summary.ai_usage, "check_limits"), patch.object(
            chat_engine, "answer_question", side_effect=RuntimeError("falhou")
        ):
            texto, motivo = subscription_summary.build_summary(db_session, m.criador.id, m.report.id, m.ws.id)

        assert texto is None and "IA" in motivo

    def test_o_resumo_entra_no_corpo_do_email_e_no_html(self, db_session, make_user):
        m = montar(db_session, make_user)
        m.sub.include_ai_summary = True
        db_session.commit()
        deliver, chamadas = entrega(["ok"])

        with patch.object(subscription_summary, "build_summary", return_value=("Vendas subiram 10%.", "")):
            rodar(db_session, m.sub, deliver)

        assert "Resumo gerado por IA" in chamadas[0]["body"] and "Vendas subiram 10%." in chamadas[0]["body"]
        assert "Vendas subiram 10%." in chamadas[0]["html"]

    def test_sem_resumo_o_email_sai_igual_e_o_historico_avisa(self, db_session, make_user):
        m = montar(db_session, make_user)
        m.sub.include_ai_summary = True
        db_session.commit()
        deliver, chamadas = entrega(["ok"])

        with patch.object(subscription_summary, "build_summary", return_value=(None, "limite de uso da IA atingido")):
            rodar(db_session, m.sub, deliver)

        assert len(chamadas) == 1 and "Resumo gerado por IA" not in chamadas[0]["body"]
        assert m.sub.last_status == "ok" and "sem o resumo da IA" in m.sub.last_message

    def test_nunca_gera_resumo_quando_nao_foi_pedido(self, db_session, make_user):
        m = montar(db_session, make_user)
        deliver, _ = entrega(["ok"])

        with patch.object(subscription_summary, "build_summary") as resumo:
            rodar(db_session, m.sub, deliver)

        resumo.assert_not_called()

    def test_com_rls_nao_gera_resumo(self, db_session, make_user):
        m = montar(db_session, make_user)
        m.sub.include_ai_summary = True
        db_session.commit()
        deliver, _ = entrega(["ok"])

        with patch.object(subscription_summary, "build_summary") as resumo:
            rodar(db_session, m.sub, deliver, rls=True)

        resumo.assert_not_called()


class TestApiResumoEAcesso:
    def test_quem_nao_pode_usar_a_ia_nao_liga_o_resumo(self, client, cenario):
        resp = _criar(client, cenario, headers=cenario.pessoa, include_ai_summary=True)

        assert resp.status_code == 403 and "IA" in resp.json()["detail"]

    def test_administrador_liga_e_o_valor_fica_gravado(self, client, cenario):
        corpo = _criar(client, cenario, include_ai_summary=True).json()

        assert corpo["include_ai_summary"] is True
        assert _criar(client, cenario).json()["include_ai_summary"] is False

    def test_editar_para_ligar_o_resumo_tambem_confere_a_permissao(self, client, cenario):
        sub = _criar(client, cenario, headers=cenario.pessoa).json()
        url = f"/workspaces/{cenario.ws_a['id']}/subscriptions/{sub['id']}"

        assert client.put(url, json={"include_ai_summary": True}, headers=cenario.pessoa).status_code == 403

    def _grants(self, db_session, relatorio_id):
        return db_session.query(ReportGrant).filter(ReportGrant.report_id == relatorio_id, ReportGrant.permission_key == "relatorio.ver").all()

    def _relatorio_fechado(self, client, cenario):
        """Uma colecao que ninguem alem do administrador ve (sem acesso padrao), com um relatorio."""
        conn = client.get("/powerbi-connections/", headers=cenario.admin).json()[0]
        ws = client.post("/workspaces/", json={"name": "Fechada", "everyone_can_view": False}, headers=cenario.admin).json()
        rel = client.post(
            f"/workspaces/{ws['id']}/reports/",
            json={"name": "Sigiloso", "powerbi_connection_id": conn["id"], "pbi_workspace_id": "pbi-ws",
                  "pbi_report_id": "pbi-sig", "pbi_dataset_id": "ds-9"},
            headers=cenario.admin,
        ).json()
        return ws, rel

    def test_da_ver_o_relatorio_so_a_quem_tem_conta_e_so_naquele_relatorio(self, client, cenario, db_session):
        ws, rel = self._relatorio_fechado(client, cenario)
        outro = client.get("/auth/me", headers=_headers(client, "recebe@empresa.com")).json()

        resp = _criar(
            client, cenario, ws=ws, rel=rel,
            recipients=["recebe@empresa.com", "semconta@empresa.com"], grant_view_access=True,
        )

        assert resp.status_code == 201, resp.text
        assert resp.json()["grant_view_access"] is True
        grants = self._grants(db_session, rel["id"])
        assert [g.user_id for g in grants] == [outro["id"]]  # quem nao tem conta nao ganha nada
        outro_relatorio = self._grants(db_session, cenario.rel_a["id"])
        assert all(g.user_id != outro["id"] for g in outro_relatorio)
        # so "ver": nenhum outro item (exportar, assinar...) foi dado
        todos = db_session.query(ReportGrant).filter(ReportGrant.user_id == outro["id"]).all()
        assert {g.permission_key for g in todos} == {"relatorio.ver"}

    def test_desligado_nao_da_acesso_nenhum(self, client, cenario, db_session):
        ws, rel = self._relatorio_fechado(client, cenario)
        _headers(client, "recebe@empresa.com")

        _criar(client, cenario, ws=ws, rel=rel, recipients=["recebe@empresa.com"])

        assert self._grants(db_session, rel["id"]) == []

    def test_nao_repete_linha_nem_mexe_em_quem_ja_ve(self, client, cenario, db_session):
        ws, rel = self._relatorio_fechado(client, cenario)
        _headers(client, "recebe@empresa.com")

        _criar(client, cenario, ws=ws, rel=rel, recipients=["recebe@empresa.com"], grant_view_access=True)
        _criar(client, cenario, ws=ws, rel=rel, recipients=["recebe@empresa.com"], grant_view_access=True)

        assert len(self._grants(db_session, rel["id"])) == 1
        # quem ja ve pela colecao (todos veem a A) nao ganha linha
        _criar(client, cenario, recipients=["recebe@empresa.com"], grant_view_access=True)
        assert self._grants(db_session, cenario.rel_a["id"]) == []

    def test_quem_nao_pode_compartilhar_o_relatorio_nao_da_acesso(self, client, cenario, db_session):
        # a `pessoa` edita a colecao A, mas isso nao inclui compartilhar relatorio
        resp = _criar(client, cenario, headers=cenario.pessoa, recipients=["gestor@empresa.com"], grant_view_access=True)

        assert resp.status_code == 403
        assert db_session.query(ReportSubscription).count() == 0  # a assinatura nao foi criada pela metade

    def test_editar_para_ligar_da_acesso_aos_destinatarios_atuais(self, client, cenario, db_session):
        ws, rel = self._relatorio_fechado(client, cenario)
        outro = client.get("/auth/me", headers=_headers(client, "recebe@empresa.com")).json()
        sub = _criar(client, cenario, ws=ws, rel=rel, recipients=["recebe@empresa.com"]).json()
        assert self._grants(db_session, rel["id"]) == []

        resp = client.put(
            f"/workspaces/{ws['id']}/subscriptions/{sub['id']}", json={"grant_view_access": True}, headers=cenario.admin
        )

        assert resp.status_code == 200, resp.text
        assert [g.user_id for g in self._grants(db_session, rel["id"])] == [outro["id"]]

    def test_auditoria_guarda_so_a_contagem(self, client, cenario, db_session):
        from app.models.audit_log import AuditLog

        ws, rel = self._relatorio_fechado(client, cenario)
        _headers(client, "recebe@empresa.com")
        _criar(client, cenario, ws=ws, rel=rel, recipients=["recebe@empresa.com"], grant_view_access=True)

        linha = db_session.query(AuditLog).filter(AuditLog.action == "subscription_access_granted").one()
        assert "1 pessoa" in linha.details and "@" not in linha.details


class TestRetirarOAcessoQueAAssinaturaDeu:
    """A opcao Dar permissao para ver (v1.59.3): o que a assinatura deu sai quando ela deixa de querer, e so isso."""

    _grants = TestApiResumoEAcesso._grants
    _relatorio_fechado = TestApiResumoEAcesso._relatorio_fechado

    def _url(self, ws, sub):
        return f"/workspaces/{ws['id']}/subscriptions/{sub['id']}"

    def _dar(self, client, cenario, db_session, **extra):
        ws, rel = self._relatorio_fechado(client, cenario)
        pessoa = client.get("/auth/me", headers=_headers(client, "recebe@empresa.com")).json()
        sub = _criar(client, cenario, ws=ws, rel=rel, recipients=["recebe@empresa.com"], grant_view_access=True, **extra).json()
        assert [g.user_id for g in self._grants(db_session, rel["id"])] == [pessoa["id"]]
        return ws, rel, pessoa, sub

    def test_desligar_a_opcao_retira_o_acesso(self, client, cenario, db_session):
        ws, rel, _, sub = self._dar(client, cenario, db_session)

        resp = client.put(self._url(ws, sub), json={"grant_view_access": False}, headers=cenario.admin)

        assert resp.status_code == 200, resp.text
        assert self._grants(db_session, rel["id"]) == []

    def test_tirar_o_destinatario_retira_o_acesso_dele(self, client, cenario, db_session):
        ws, rel, _, sub = self._dar(client, cenario, db_session)

        client.put(self._url(ws, sub), json={"recipients": ["outro@empresa.com"]}, headers=cenario.admin)

        assert self._grants(db_session, rel["id"]) == []

    def test_excluir_a_assinatura_retira_o_acesso(self, client, cenario, db_session):
        ws, rel, _, sub = self._dar(client, cenario, db_session)

        assert client.delete(self._url(ws, sub), headers=cenario.admin).status_code == 204

        assert self._grants(db_session, rel["id"]) == []

    def test_o_que_foi_dado_na_mao_no_painel_nunca_e_retirado(self, client, cenario, db_session):
        from app.core import report_access

        ws, rel, pessoa, sub = self._dar(client, cenario, db_session)
        # Alguem mexeu no acesso da pessoa pelo painel (deu mais um item): a decisao passou a ser dessa pessoa
        report_access.set_subject_keys(db_session, rel["id"], report_access.USER, pessoa["id"], {"relatorio.ver", "relatorio.exportar"})
        db_session.commit()

        client.put(self._url(ws, sub), json={"grant_view_access": False}, headers=cenario.admin)

        chaves = {g.permission_key for g in db_session.query(ReportGrant).filter(ReportGrant.report_id == rel["id"], ReportGrant.user_id == pessoa["id"])}
        assert chaves == {"relatorio.ver", "relatorio.exportar"}

    def test_quem_ja_via_por_outro_caminho_nao_perde_nada(self, client, cenario, db_session):
        # A colecao A todos veem: a assinatura nao da linha nem marca, e desligar nao tira o que nunca foi dela
        sub = _criar(client, cenario, recipients=["recebe@empresa.com"], grant_view_access=True).json()

        resp = client.put(self._url(cenario.ws_a, sub), json={"grant_view_access": False}, headers=cenario.admin)

        assert resp.status_code == 200
        assert db_session.query(SubscriptionAccessMark).count() == 0

    def test_duas_assinaturas_so_retiram_quando_a_ultima_sai(self, client, cenario, db_session):
        ws, rel, pessoa, primeira = self._dar(client, cenario, db_session)
        segunda = _criar(client, cenario, ws=ws, rel=rel, recipients=["recebe@empresa.com"], grant_view_access=True).json()
        assert db_session.query(SubscriptionAccessMark).filter(SubscriptionAccessMark.report_id == rel["id"]).count() == 2

        client.delete(self._url(ws, primeira), headers=cenario.admin)
        assert len(self._grants(db_session, rel["id"])) == 1  # a segunda ainda quer

        client.delete(self._url(ws, segunda), headers=cenario.admin)
        assert self._grants(db_session, rel["id"]) == []

    def test_retirar_tira_so_o_ver_e_so_dessa_pessoa(self, client, cenario, db_session):
        ws, rel, pessoa, sub = self._dar(client, cenario, db_session)
        outra = client.get("/auth/me", headers=_headers(client, "gestor@empresa.com")).json()
        from app.core import report_access

        report_access.set_subject_keys(db_session, rel["id"], report_access.USER, outra["id"], {"relatorio.ver"})
        db_session.commit()

        client.put(self._url(ws, sub), json={"grant_view_access": False}, headers=cenario.admin)

        assert [g.user_id for g in self._grants(db_session, rel["id"])] == [outra["id"]]  # a outra pessoa nao foi tocada

    def test_auditoria_do_retiro_guarda_so_a_contagem(self, client, cenario, db_session):
        from app.models.audit_log import AuditLog

        ws, rel, _, sub = self._dar(client, cenario, db_session)
        client.delete(self._url(ws, sub), headers=cenario.admin)

        linha = db_session.query(AuditLog).filter(AuditLog.action == "subscription_access_revoked").one()
        assert "1 pessoa" in linha.details and "@" not in linha.details

    def test_excluir_o_relatorio_nao_deixa_marca_solta(self, client, cenario, db_session):
        from app.models.subscription import delete_subscriptions_of_reports

        ws, rel, _, _ = self._dar(client, cenario, db_session)

        delete_subscriptions_of_reports(db_session, [rel["id"]])
        db_session.commit()

        assert db_session.query(SubscriptionAccessMark).count() == 0
