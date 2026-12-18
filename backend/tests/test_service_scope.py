"""Escopo de servico nas permissoes do portao de entrada (fatia 1 do gateway de servicos). Nada fala com a rede."""

import pytest
from fastapi import HTTPException

from app.core import access_catalog, service_access
from app.core.access_engine import effective_access
from app.models.access_grant import AccessGrant
from app.models.service import Service, ServiceGrant
from app.models.user import User
from app.models.workspace import Group, GroupMember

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
    ids = {u.email: u.id for u in db_session.query(User).all()}
    n8n = Service(name="n8n", slug="n8n", upstream_url="http://n8n:5678")
    grafana = Service(name="Grafana", slug="grafana", upstream_url="http://grafana:3000")
    grupo = Group(name="Automacao")
    db_session.add_all([n8n, grafana, grupo])
    db_session.commit()
    return {
        "admin": admin, "ana": ana, "beto": beto, "admin_id": ids["admin@example.com"], "ana_id": ids["ana@example.com"],
        "beto_id": ids["beto@example.com"], "n8n": n8n, "grafana": grafana, "grupo": grupo,
    }


class TestCatalogo:
    def test_acessar_vale_no_geral_e_num_servico(self):
        assert access_catalog.SERVICE_CAPABLE == {"servico.acessar"}
        assert access_catalog.scope_of("servico.acessar") == "global"

    def test_cadastrar_editar_e_apagar_servico_nao_e_permissao_delegavel(self):
        chaves = {p.key for p in access_catalog.CATALOG}
        assert {k for k in chaves if k.startswith("servico.")} == {"servico.acessar"}


class TestMotor:
    def test_um_item_dado_num_servico_vale_so_nele(self, db_session, cena):
        db_session.add(ServiceGrant(service_id=cena["n8n"].id, user_id=cena["ana_id"], permission_key="servico.acessar"))
        db_session.commit()

        acesso = effective_access(db_session, cena["ana_id"])

        assert acesso.has_in_service("servico.acessar", cena["n8n"].id) is True
        assert acesso.has_in_service("servico.acessar", cena["grafana"].id) is False
        assert acesso.global_keys == set() and acesso.by_workspace == {} and acesso.by_connection == {}
        assert acesso.services_with("servico.acessar") == {cena["n8n"].id}

    def test_a_permissao_geral_vale_em_todos_os_servicos(self, db_session, cena):
        db_session.add(AccessGrant(user_id=cena["ana_id"], workspace_id=None, permission_key="servico.acessar"))
        db_session.commit()

        acesso = effective_access(db_session, cena["ana_id"])

        assert acesso.has_in_service("servico.acessar", cena["n8n"].id) and acesso.has_in_service("servico.acessar", cena["grafana"].id)

    def test_o_grupo_da_pessoa_tambem_vale(self, db_session, cena):
        db_session.add(GroupMember(group_id=cena["grupo"].id, user_id=cena["ana_id"]))
        db_session.add(ServiceGrant(service_id=cena["grafana"].id, group_id=cena["grupo"].id, permission_key="servico.acessar"))
        db_session.commit()

        assert effective_access(db_session, cena["ana_id"]).has_in_service("servico.acessar", cena["grafana"].id)
        assert not effective_access(db_session, cena["beto_id"]).has_in_service("servico.acessar", cena["grafana"].id)

    def test_linha_com_item_que_nao_vale_num_servico_e_ignorada(self, db_session, cena):
        db_session.add(ServiceGrant(service_id=cena["n8n"].id, user_id=cena["ana_id"], permission_key="conexao.excluir"))
        db_session.commit()

        assert effective_access(db_session, cena["ana_id"]).by_service == {}

    def test_o_administrador_tem_acesso_a_todos(self, db_session, cena):
        assert effective_access(db_session, cena["admin_id"]).has_in_service("servico.acessar", cena["n8n"].id)


class TestListaDeServicosDaPessoa:
    def test_so_aparecem_os_servicos_que_a_pessoa_recebeu(self, db_session, cena):
        db_session.add(ServiceGrant(service_id=cena["n8n"].id, user_id=cena["ana_id"], permission_key="servico.acessar"))
        db_session.commit()

        assert [s.slug for s in service_access.services_the_user_can_open(db_session, cena["ana_id"])] == ["n8n"]
        assert service_access.services_the_user_can_open(db_session, cena["beto_id"]) == []

    def test_o_administrador_ve_todos_em_ordem_de_nome(self, db_session, cena):
        assert [s.slug for s in service_access.services_the_user_can_open(db_session, cena["admin_id"])] == ["grafana", "n8n"]

    def test_servico_desligado_nunca_aparece_nem_para_o_administrador(self, db_session, cena):
        cena["n8n"].enabled = False
        db_session.commit()

        assert [s.slug for s in service_access.services_the_user_can_open(db_session, cena["admin_id"])] == ["grafana"]

    def test_servico_antigo_com_enabled_nulo_vale_ligado(self, db_session, cena):
        assert cena["n8n"].enabled is None
        assert "n8n" in [s.slug for s in service_access.services_the_user_can_open(db_session, cena["admin_id"])]


class TestGravacaoDeAcessos:
    def test_so_aceita_itens_que_valem_num_servico(self):
        assert service_access.validate_keys(["servico.acessar", "servico.acessar"]) == ["servico.acessar"]
        with pytest.raises(HTTPException) as erro:
            service_access.validate_keys(["conexao.sincronizar"])
        assert erro.value.status_code == 422

    def test_set_subject_keys_devolve_antes_e_depois_e_apaga_o_que_saiu(self, db_session, cena):
        antes, depois = service_access.set_subject_keys(db_session, cena["n8n"].id, service_access.USER, cena["ana_id"], {"servico.acessar"})
        db_session.commit()
        assert (antes, depois) == (set(), {"servico.acessar"})

        antes, depois = service_access.set_subject_keys(db_session, cena["n8n"].id, service_access.USER, cena["ana_id"], set())
        db_session.commit()
        assert (antes, depois) == ({"servico.acessar"}, set())
        assert db_session.query(ServiceGrant).count() == 0

    def test_quem_nao_tem_o_item_no_servico_nao_pode_dar_nem_tirar(self, db_session, cena):
        db_session.add(AccessGrant(user_id=cena["ana_id"], workspace_id=None, permission_key="permissoes.editar"))
        db_session.commit()
        acesso = effective_access(db_session, cena["ana_id"])

        with pytest.raises(HTTPException) as erro:
            service_access.check_can_change(acesso, cena["n8n"].id, {"servico.acessar"})
        assert erro.value.status_code == 403

    def test_quem_tem_o_item_naquele_servico_pode_repassar_so_nele(self, db_session, cena):
        db_session.add(ServiceGrant(service_id=cena["n8n"].id, user_id=cena["ana_id"], permission_key="servico.acessar"))
        db_session.commit()
        acesso = effective_access(db_session, cena["ana_id"])

        service_access.check_can_change(acesso, cena["n8n"].id, {"servico.acessar"})
        with pytest.raises(HTTPException):
            service_access.check_can_change(acesso, cena["grafana"].id, {"servico.acessar"})

    def test_so_administrador_ou_quem_edita_permissoes_mexe_nos_acessos(self, db_session, cena):
        with pytest.raises(HTTPException) as erro:
            service_access.require_can_manage(db_session, db_session.get(User, cena["beto_id"]), cena["n8n"])
        assert erro.value.status_code == 403
        assert service_access.require_can_manage(db_session, db_session.get(User, cena["admin_id"]), cena["n8n"]).is_admin


class TestLimpezaAoExcluir:
    def test_excluir_a_pessoa_ou_o_grupo_apaga_o_que_foi_dado(self, client, db_session, cena):
        db_session.add_all([
            ServiceGrant(service_id=cena["n8n"].id, user_id=cena["ana_id"], permission_key="servico.acessar"),
            ServiceGrant(service_id=cena["n8n"].id, group_id=cena["grupo"].id, permission_key="servico.acessar"),
            ServiceGrant(service_id=cena["grafana"].id, user_id=cena["beto_id"], permission_key="servico.acessar"),
        ])
        db_session.commit()

        assert client.delete(f"/groups/{cena['grupo'].id}", headers=cena["admin"]).status_code in (200, 204)
        assert client.delete(f"/users/{cena['ana_id']}", headers=cena["admin"]).status_code in (200, 204)

        restantes = db_session.query(ServiceGrant).all()
        assert [(g.service_id, g.user_id) for g in restantes] == [(cena["grafana"].id, cena["beto_id"])]
