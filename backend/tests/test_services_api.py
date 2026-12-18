"""Rotas /services: cadastro so do administrador da plataforma, lista de quem pode abrir e auditoria. Sem rede."""

import pytest

from app.core import service_upstream
from app.core.config import settings
from app.models.access_grant import AccessGrant
from app.models.audit_log import AuditLog
from app.models.service import Service, ServiceGrant
from app.models.user import User
from app.models.workspace import Group, GroupMember

PASSWORD = "SenhaForte123"
NOVO = {"name": "n8n", "slug": "n8n", "upstream_url": "http://n8n:5678"}


@pytest.fixture(autouse=True)
def _dns_falso(monkeypatch):
    monkeypatch.setattr(service_upstream, "_resolve", lambda host: {"n8n": ["172.18.0.5"], "grafana": ["172.18.0.6"]}.get(host, []))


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
    return {"admin": admin, "ana": ana, "beto": beto, "admin_id": ids["admin@example.com"], "ana_id": ids["ana@example.com"], "beto_id": ids["beto@example.com"]}


def _criar(client, cena, **extra):
    return client.post("/services/", json={**NOVO, **extra}, headers=cena["admin"])


class TestSoOAdministradorCadastra:
    def test_sem_login_nada_funciona(self, client):
        assert client.get("/services/").status_code == 401
        assert client.get("/services/mine").status_code == 401
        assert client.post("/services/", json=NOVO).status_code == 401
        assert client.put("/services/1", json={"name": "x"}).status_code == 401
        assert client.delete("/services/1").status_code == 401

    def test_pessoa_comum_nao_lista_nao_cria_nao_edita_nao_apaga(self, client, cena):
        servico = _criar(client, cena).json()

        assert client.get("/services/", headers=cena["ana"]).status_code == 403
        assert client.post("/services/", json={**NOVO, "slug": "outro"}, headers=cena["ana"]).status_code == 403
        assert client.put(f"/services/{servico['id']}", json={"name": "x"}, headers=cena["ana"]).status_code == 403
        assert client.delete(f"/services/{servico['id']}", headers=cena["ana"]).status_code == 403

    def test_nem_quem_tem_todas_as_permissoes_delegaveis_cadastra(self, client, db_session, cena):
        """Cadastrar servico nao existe como permissao: so o grupo Administradores."""
        from app.core.access_catalog import GLOBAL_KEYS

        db_session.add_all([AccessGrant(user_id=cena["ana_id"], workspace_id=None, permission_key=key) for key in GLOBAL_KEYS])
        db_session.commit()

        assert client.post("/services/", json=NOVO, headers=cena["ana"]).status_code == 403
        assert client.get("/services/", headers=cena["ana"]).status_code == 403


class TestCadastro:
    def test_cria_e_o_administrador_ve_o_endereco_interno(self, client, cena):
        resposta = _criar(client, cena, description="Automacoes", icon="bolt")

        assert resposta.status_code == 201
        corpo = resposta.json()
        assert corpo["slug"] == "n8n" and corpo["upstream_url"] == "http://n8n:5678"
        assert corpo["enabled"] is True and corpo["open_in_new_tab"] is True
        assert [s["slug"] for s in client.get("/services/", headers=cena["admin"]).json()] == ["n8n"]

    def test_o_endereco_e_gravado_na_forma_limpa(self, client, cena):
        assert _criar(client, cena, upstream_url="  HTTP://N8N:5678/ ").json()["upstream_url"] == "http://n8n:5678"

    def test_url_publica_so_com_dominio_base_configurado(self, client, cena, monkeypatch):
        assert _criar(client, cena).json()["url"] is None
        monkeypatch.setattr(settings, "gateway_base_domain", "app.exemplo.com.")
        assert client.get("/services/", headers=cena["admin"]).json()[0]["url"] == "https://n8n.app.exemplo.com"

    def test_slug_repetido_da_409(self, client, cena):
        _criar(client, cena)
        assert _criar(client, cena, name="Outro").status_code == 409
        assert _criar(client, cena, slug="N8N").status_code == 409

    @pytest.mark.parametrize("slug", ["www", "bi", "n8n.teste", "-x", "a--b", ""])
    def test_slug_invalido_ou_reservado_da_422(self, client, cena, slug):
        assert _criar(client, cena, slug=slug).status_code == 422

    @pytest.mark.parametrize(
        "url", ["http://127.0.0.1:8000", "http://localhost", "http://169.254.169.254", "http://backend:8000", "ftp://n8n", "http://u:p@n8n", "http://n8n/x", "http://n8n:22", "http://2130706433"],
    )
    def test_endereco_perigoso_da_422_e_nao_grava(self, client, db_session, cena, url):
        assert _criar(client, cena, upstream_url=url).status_code == 422
        assert db_session.query(Service).count() == 0

    def test_nome_em_branco_e_icone_ruim_dao_422(self, client, cena):
        assert _criar(client, cena, name="   ").status_code == 422
        assert _criar(client, cena, icon="<script>").status_code == 422
        assert _criar(client, cena, description="x" * 301).status_code == 422

    def test_nome_que_resolve_para_endereco_perigoso_da_422(self, client, monkeypatch, cena):
        monkeypatch.setattr(service_upstream, "_resolve", lambda host: ["169.254.169.254"])
        assert _criar(client, cena, upstream_url="http://parece-ok.exemplo.com").status_code == 422


class TestEdicao:
    def test_edita_campos_e_o_slug_nao_muda(self, client, cena):
        servico = _criar(client, cena).json()

        resposta = client.put(f"/services/{servico['id']}", json={"name": "Automacao", "slug": "trocado", "open_in_new_tab": False, "enabled": False}, headers=cena["admin"])

        assert resposta.status_code == 200
        corpo = resposta.json()
        assert (corpo["name"], corpo["slug"], corpo["open_in_new_tab"], corpo["enabled"]) == ("Automacao", "n8n", False, False)

    def test_trocar_o_endereco_revalida(self, client, cena):
        servico = _criar(client, cena).json()

        assert client.put(f"/services/{servico['id']}", json={"upstream_url": "http://127.0.0.1:9000"}, headers=cena["admin"]).status_code == 422
        assert client.put(f"/services/{servico['id']}", json={"upstream_url": None}, headers=cena["admin"]).status_code == 422
        assert client.put(f"/services/{servico['id']}", json={"upstream_url": "http://grafana:3000"}, headers=cena["admin"]).json()["upstream_url"] == "http://grafana:3000"

    def test_nome_nulo_ou_em_branco_da_422(self, client, cena):
        servico = _criar(client, cena).json()
        assert client.put(f"/services/{servico['id']}", json={"name": None}, headers=cena["admin"]).status_code == 422
        assert client.put(f"/services/{servico['id']}", json={"name": "  "}, headers=cena["admin"]).status_code == 422

    @pytest.mark.parametrize("campo", ["enabled", "open_in_new_tab"])
    def test_ligado_e_nova_aba_nulos_dao_422_e_nao_religam(self, client, cena, campo):
        servico = _criar(client, cena).json()
        client.put(f"/services/{servico['id']}", json={"enabled": False}, headers=cena["admin"])

        assert client.put(f"/services/{servico['id']}", json={campo: None}, headers=cena["admin"]).status_code == 422

        lista = {s["id"]: s for s in client.get("/services/", headers=cena["admin"]).json()}
        assert lista[servico["id"]]["enabled"] is False  # continua desligado

    def test_descricao_e_icone_podem_ser_limpos_com_nulo(self, client, cena):
        servico = client.post("/services/", json={"name": "n8n", "slug": "n8n", "upstream_url": "http://n8n:5678", "description": "Fluxos", "icon": "hub"}, headers=cena["admin"]).json()

        corpo = client.put(f"/services/{servico['id']}", json={"description": None, "icon": None}, headers=cena["admin"]).json()

        assert corpo["description"] is None and corpo["icon"] is None

    def test_servico_que_nao_existe_da_404(self, client, cena):
        assert client.put("/services/999", json={"name": "x"}, headers=cena["admin"]).status_code == 404
        assert client.delete("/services/999", headers=cena["admin"]).status_code == 404


class TestListaDeQuemUsa:
    def test_so_aparece_o_que_a_pessoa_recebeu_e_sem_endereco_interno(self, client, db_session, cena):
        n8n = _criar(client, cena).json()
        _criar(client, cena, name="Grafana", slug="grafana", upstream_url="http://grafana:3000")
        db_session.add(ServiceGrant(service_id=n8n["id"], user_id=cena["ana_id"], permission_key="servico.acessar"))
        db_session.commit()

        da_ana = client.get("/services/mine", headers=cena["ana"]).json()

        assert [s["slug"] for s in da_ana] == ["n8n"]
        assert "upstream_url" not in da_ana[0] and "http://n8n" not in str(da_ana)
        assert client.get("/services/mine", headers=cena["beto"]).json() == []

    def test_permissao_geral_mostra_todos_em_ordem_de_nome(self, client, db_session, cena):
        _criar(client, cena)
        _criar(client, cena, name="Grafana", slug="grafana", upstream_url="http://grafana:3000")
        db_session.add(AccessGrant(user_id=cena["beto_id"], workspace_id=None, permission_key="servico.acessar"))
        db_session.commit()

        assert [s["name"] for s in client.get("/services/mine", headers=cena["beto"]).json()] == ["Grafana", "n8n"]

    def test_grupo_da_pessoa_vale(self, client, db_session, cena):
        n8n = _criar(client, cena).json()
        grupo = Group(name="Automacao")
        db_session.add(grupo)
        db_session.commit()
        db_session.add_all([GroupMember(group_id=grupo.id, user_id=cena["ana_id"]), ServiceGrant(service_id=n8n["id"], group_id=grupo.id, permission_key="servico.acessar")])
        db_session.commit()

        assert [s["slug"] for s in client.get("/services/mine", headers=cena["ana"]).json()] == ["n8n"]

    def test_servico_desligado_some_ate_para_o_administrador(self, client, cena):
        servico = _criar(client, cena).json()
        client.put(f"/services/{servico['id']}", json={"enabled": False}, headers=cena["admin"])

        assert client.get("/services/mine", headers=cena["admin"]).json() == []
        assert len(client.get("/services/", headers=cena["admin"]).json()) == 1  # o cadastro continua visivel na administracao

    def test_o_administrador_ve_todos_os_ligados(self, client, cena):
        _criar(client, cena)
        assert [s["slug"] for s in client.get("/services/mine", headers=cena["admin"]).json()] == ["n8n"]


class TestExclusao:
    def test_apaga_o_servico_e_as_concessoes_so_dele(self, client, db_session, cena):
        n8n = _criar(client, cena).json()
        grafana = _criar(client, cena, name="Grafana", slug="grafana", upstream_url="http://grafana:3000").json()
        db_session.add_all([
            ServiceGrant(service_id=n8n["id"], user_id=cena["ana_id"], permission_key="servico.acessar"),
            ServiceGrant(service_id=grafana["id"], user_id=cena["ana_id"], permission_key="servico.acessar"),
        ])
        db_session.commit()

        assert client.delete(f"/services/{n8n['id']}", headers=cena["admin"]).status_code == 204

        assert [s.slug for s in db_session.query(Service).all()] == ["grafana"]
        assert [g.service_id for g in db_session.query(ServiceGrant).all()] == [grafana["id"]]

    def test_depois_de_apagar_o_nome_pode_ser_usado_de_novo(self, client, cena):
        servico = _criar(client, cena).json()
        client.delete(f"/services/{servico['id']}", headers=cena["admin"])
        assert _criar(client, cena).status_code == 201


class TestAuditoria:
    def test_criar_editar_e_apagar_ficam_registrados_com_o_nome_e_sem_o_endereco(self, client, db_session, cena):
        servico = _criar(client, cena).json()
        client.put(f"/services/{servico['id']}", json={"upstream_url": "http://grafana:3000"}, headers=cena["admin"])
        client.delete(f"/services/{servico['id']}", headers=cena["admin"])

        linhas = db_session.query(AuditLog).filter(AuditLog.entity == "service").order_by(AuditLog.id).all()

        assert [l.action for l in linhas] == ["service_create", "service_update", "service_delete"]
        assert all(l.user_id == cena["admin_id"] and l.entity_id == str(servico["id"]) for l in linhas)
        assert linhas[1].details == "n8n (endereco interno alterado)"
        assert not any("http" in (l.details or "") for l in linhas)

    def test_pedido_recusado_nao_deixa_registro(self, client, db_session, cena):
        _criar(client, cena, upstream_url="http://127.0.0.1")
        client.post("/services/", json=NOVO, headers=cena["ana"])
        assert db_session.query(AuditLog).filter(AuditLog.entity == "service").count() == 0


class TestAccessMe:
    def test_traz_o_que_a_pessoa_recebeu_por_servico(self, client, db_session, cena):
        servico = _criar(client, cena).json()
        db_session.add(ServiceGrant(service_id=servico["id"], user_id=cena["ana_id"], permission_key="servico.acessar"))
        db_session.commit()

        assert client.get("/access/me", headers=cena["ana"]).json()["service_permissions"] == {str(servico["id"]): ["servico.acessar"]}
        assert client.get("/access/me", headers=cena["beto"]).json()["service_permissions"] == {}
