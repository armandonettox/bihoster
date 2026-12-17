"""Acesso por servico pelo painel "Gerenciar permissoes" (fatia 2b do gateway de servicos). Nada fala com a rede."""

import pytest

from app.models.audit_log import AuditLog
from app.models.service import Service, ServiceGrant
from app.models.user import User
from app.models.workspace import Group

PASSWORD = "SenhaForte123"


def _entrar(client, email):
    client.post("/auth/register", json={"name": email.split("@")[0], "email": email, "password": PASSWORD})
    token = client.post("/auth/login", json={"email": email, "password": PASSWORD}).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def cena(client, db_session):
    admin = _entrar(client, "admin@example.com")
    ana = _entrar(client, "ana@example.com")
    beto = _entrar(client, "beto@example.com")
    caio = _entrar(client, "caio@example.com")
    ids = {u.email: u.id for u in db_session.query(User).all()}
    n8n = Service(name="n8n", slug="n8n", upstream_url="http://n8n:5678")
    grafana = Service(name="Grafana", slug="grafana", upstream_url="http://grafana:3000")
    grupo = Group(name="Automacao")
    db_session.add_all([n8n, grafana, grupo])
    db_session.commit()
    return {
        "admin": admin, "ana": ana, "beto": beto, "caio": caio, "ana_id": ids["ana@example.com"], "beto_id": ids["beto@example.com"],
        "caio_id": ids["caio@example.com"], "n8n": n8n, "grafana": grafana, "grupo": grupo,
    }


def _dar(client, cena, servico, quem, preset="acessar", como="admin"):
    return client.put(f"/access-panel/service/{servico.id}/user/{cena[quem + '_id']}", json={"preset": preset}, headers=cena[como])


def _gerente(client, cena, quem="ana"):
    """Quem edita permissoes (e ve membros e grupos), mas nao e administradora."""
    client.put(
        f"/access/users/{cena[quem + '_id']}",
        json={"blocks": [{"workspace_id": None, "permissions": ["permissoes.editar", "membros.ver", "grupos.ver"]}]},
        headers=cena["admin"],
    )


class TestPainelDeServico:
    def test_o_painel_lista_quem_tem_acesso_ao_servico(self, client, cena):
        _dar(client, cena, cena["n8n"], "ana")
        client.put(f"/access-panel/service/{cena['n8n'].id}/group/{cena['grupo'].id}", json={"preset": "acessar"}, headers=cena["admin"])

        dados = client.get(f"/access-panel/service/{cena['n8n'].id}", headers=cena["admin"]).json()

        assert dados["item"] == {"kind": "service", "id": cena["n8n"].id, "name": "n8n", "subtitle": "n8n"}
        assert {(e["subject_kind"], e["name"], e["preset"]) for e in dados["entries"]} == {("user", "Ana", "acessar"), ("group", "Automacao", "acessar")}
        assert [p["key"] for p in dados["presets"]] == ["acessar"]
        assert [p["key"] for p in dados["permissions"]] == ["servico.acessar"]
        assert dados["can_manage"] is True

    def test_dar_acesso_a_um_servico_nao_da_a_outro(self, client, cena):
        _dar(client, cena, cena["n8n"], "ana")

        meus = client.get("/services/mine", headers=cena["ana"]).json()

        assert [s["slug"] for s in meus] == ["n8n"]
        assert client.get("/services/mine", headers=cena["caio"]).json() == []

    def test_tirar_o_acesso_some_da_lista_da_pessoa(self, client, db_session, cena):
        _dar(client, cena, cena["n8n"], "ana")
        client.put(f"/access-panel/service/{cena['n8n'].id}/user/{cena['ana_id']}", json={"permissions": []}, headers=cena["admin"])

        assert db_session.query(ServiceGrant).count() == 0
        assert client.get("/services/mine", headers=cena["ana"]).json() == []

    def test_item_que_nao_vale_num_servico_e_recusado(self, client, db_session, cena):
        for chave in ("conexao.sincronizar", "relatorio.ver", "servico.cadastrar", "qualquer.coisa"):
            resposta = client.put(f"/access-panel/service/{cena['n8n'].id}/user/{cena['ana_id']}", json={"permissions": [chave]}, headers=cena["admin"])
            assert resposta.status_code == 422, chave
        assert db_session.query(ServiceGrant).count() == 0

    def test_preset_desconhecido_e_recusado(self, client, cena):
        assert _dar(client, cena, cena["n8n"], "ana", preset="gerenciar").status_code == 422

    def test_quem_nao_edita_permissoes_nao_mexe(self, client, cena):
        assert _dar(client, cena, cena["n8n"], "beto", como="caio").status_code == 403
        assert client.get(f"/access-panel/service/{cena['n8n'].id}", headers=cena["caio"]).status_code == 403

    def test_quem_edita_permissoes_so_da_o_que_tem_naquele_servico(self, client, cena):
        _gerente(client, cena)

        negado = _dar(client, cena, cena["n8n"], "beto", como="ana")  # edita permissoes, mas nao acessa o n8n
        assert negado.status_code == 403 and "Faltam" in negado.json()["detail"]

        _dar(client, cena, cena["n8n"], "ana")  # agora ela acessa o n8n
        assert _dar(client, cena, cena["n8n"], "beto", como="ana").status_code == 200
        assert _dar(client, cena, cena["grafana"], "caio", como="ana").status_code == 403  # mas nao o Grafana

    def test_a_permissao_geral_de_acessar_vale_em_todos_os_servicos(self, client, cena):
        client.put(f"/access/users/{cena['beto_id']}", json={"blocks": [{"workspace_id": None, "permissions": ["servico.acessar"]}]}, headers=cena["admin"])

        assert sorted(s["slug"] for s in client.get("/services/mine", headers=cena["beto"]).json()) == ["grafana", "n8n"]

    def test_servico_nao_tem_convite_por_e_mail(self, client, cena):
        resposta = client.post(f"/access-panel/service/{cena['n8n'].id}/invite", json={"email": "nova@example.com", "preset": "acessar"}, headers=cena["admin"])

        assert resposta.status_code == 400 and "ja ter conta" in resposta.json()["detail"]

    def test_o_catalogo_de_presets_do_servico(self, client, cena):
        dados = client.get("/access-panel/catalog/service", headers=cena["ana"]).json()

        assert [p["label"] for p in dados["presets"]] == ["Acessar"] and [p["key"] for p in dados["permissions"]] == ["servico.acessar"]

    def test_o_admin_da_plataforma_nao_recebe_linhas(self, client, db_session, cena):
        admin_id = db_session.query(User).filter_by(email="admin@example.com").one().id

        assert client.put(f"/access-panel/service/{cena['n8n'].id}/user/{admin_id}", json={"preset": "acessar"}, headers=cena["admin"]).status_code == 400

    def test_servico_que_nao_existe(self, client, cena):
        assert client.get("/access-panel/service/99999", headers=cena["admin"]).status_code == 404
        assert client.put(f"/access-panel/service/99999/user/{cena['ana_id']}", json={"preset": "acessar"}, headers=cena["admin"]).status_code == 404

    def test_pessoa_ou_grupo_que_nao_existe(self, client, cena):
        assert client.put(f"/access-panel/service/{cena['n8n'].id}/user/99999", json={"preset": "acessar"}, headers=cena["admin"]).status_code == 404
        assert client.put(f"/access-panel/service/{cena['n8n'].id}/group/99999", json={"preset": "acessar"}, headers=cena["admin"]).status_code == 404

    def test_lista_por_pessoa_e_lote_incluem_servicos(self, client, cena):
        _dar(client, cena, cena["n8n"], "ana")

        lista = client.get(f"/access-panel/by-subject/user/{cena['ana_id']}", params={"kind": "service"}, headers=cena["admin"]).json()
        lote = client.post(
            "/access-panel/bulk",
            json={"items": [{"kind": "service", "id": cena["n8n"].id}, {"kind": "service", "id": cena["grafana"].id}], "user_ids": [cena["beto_id"]], "preset": "acessar"},
            headers=cena["admin"],
        )

        assert [(i["name"], i["preset"], i["subtitle"]) for i in lista["items"]] == [("n8n", "acessar", "n8n")]
        assert lote.json() == {"items": 2, "subjects": 1, "changes": 2}
        assert sorted(s["slug"] for s in client.get("/services/mine", headers=cena["beto"]).json()) == ["grafana", "n8n"]

    def test_o_lote_pode_tirar_o_acesso(self, client, db_session, cena):
        _dar(client, cena, cena["n8n"], "ana")
        lote = client.post(
            "/access-panel/bulk",
            json={"items": [{"kind": "service", "id": cena["n8n"].id}], "user_ids": [cena["ana_id"]], "preset": "acessar", "mode": "remove"},
            headers=cena["admin"],
        )

        assert lote.status_code == 200 and lote.json()["changes"] == 1
        assert db_session.query(ServiceGrant).count() == 0

    def test_lote_com_um_servico_que_nao_pode_nao_grava_nada(self, client, db_session, cena):
        _gerente(client, cena)
        _dar(client, cena, cena["n8n"], "ana")  # ela acessa so o n8n

        lote = client.post(
            "/access-panel/bulk",
            json={"items": [{"kind": "service", "id": cena["n8n"].id}, {"kind": "service", "id": cena["grafana"].id}], "user_ids": [cena["caio_id"]], "preset": "acessar"},
            headers=cena["ana"],
        )

        assert lote.status_code == 403
        assert db_session.query(ServiceGrant).filter_by(user_id=cena["caio_id"]).count() == 0

    def test_o_access_me_traz_os_servicos(self, client, cena):
        _dar(client, cena, cena["grafana"], "ana")

        assert client.get("/access/me", headers=cena["ana"]).json()["service_permissions"] == {str(cena["grafana"].id): ["servico.acessar"]}

    def test_cada_mudanca_fica_na_auditoria(self, client, db_session, cena):
        _dar(client, cena, cena["n8n"], "ana")

        registro = db_session.query(AuditLog).filter(AuditLog.entity == "service_access").one()
        assert registro.entity_id == str(cena["n8n"].id)
        assert registro.action == "update"
        assert "n8n" in registro.details and "ana@example.com" in registro.details

    def test_excluir_a_pessoa_o_grupo_ou_o_servico_apaga_o_que_foi_dado(self, client, db_session, cena):
        _dar(client, cena, cena["n8n"], "ana")
        client.put(f"/access-panel/service/{cena['n8n'].id}/group/{cena['grupo'].id}", json={"preset": "acessar"}, headers=cena["admin"])
        _dar(client, cena, cena["grafana"], "beto")

        assert client.delete(f"/groups/{cena['grupo'].id}", headers=cena["admin"]).status_code in (200, 204)
        assert client.delete(f"/users/{cena['ana_id']}", headers=cena["admin"]).status_code in (200, 204)
        assert db_session.query(ServiceGrant).count() == 1
        assert client.delete(f"/services/{cena['grafana'].id}", headers=cena["admin"]).status_code == 204
        assert db_session.query(ServiceGrant).count() == 0


class TestOpcoesDeServico:
    def test_o_admin_e_quem_edita_permissoes_veem_as_opcoes(self, client, cena):
        _gerente(client, cena)

        for quem in ("admin", "ana"):
            lista = client.get("/services/options", headers=cena[quem]).json()
            assert [(s["name"], s["slug"]) for s in lista] == [("Grafana", "grafana"), ("n8n", "n8n")]

    def test_nunca_traz_o_endereco_interno(self, client, cena):
        lista = client.get("/services/options", headers=cena["admin"]).json()

        assert all(set(item) == {"id", "name", "slug"} for item in lista)
        assert "5678" not in str(lista) and "3000" not in str(lista)

    def test_busca_pelo_nome_sem_tratar_curingas_como_curingas(self, client, cena):
        assert [s["name"] for s in client.get("/services/options", params={"search": "graf"}, headers=cena["admin"]).json()] == ["Grafana"]
        assert client.get("/services/options", params={"search": "%"}, headers=cena["admin"]).json() == []
        assert client.get("/services/options", params={"search": "_"}, headers=cena["admin"]).json() == []

    def test_quem_nao_edita_permissoes_recebe_403(self, client, cena):
        assert client.get("/services/options", headers=cena["caio"]).status_code == 403

    def test_sem_login_recebe_401(self, client, cena):
        assert client.get("/services/options").status_code in (401, 403)

    def test_a_lista_completa_do_cadastro_continua_so_do_admin(self, client, cena):
        _gerente(client, cena)

        assert client.get("/services/", headers=cena["ana"]).status_code == 403
