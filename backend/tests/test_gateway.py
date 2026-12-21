"""Portao de entrada de servicos: handshake, sessao por servico, decisao de cada pedido e travas. Nada fala com a rede."""

import re
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest

from app.core import gateway, service_upstream
from app.core.access_schedule import Decision
from app.core.config import settings
from app.core.security import hash_password
from app.models.access_grant import AccessGrant
from app.models.audit_log import AuditLog
from app.models.gateway import GatewayCode, GatewaySession
from app.models.service import Service, ServiceGrant
from app.models.user import User
from app.models.workspace import Group, GroupMember

PASSWORD = "SenhaForte123"
SEGREDO = "segredo-de-teste-bem-longo-0123456789"
STATE = "estado-de-teste-1234567890"
HOST = "n8n.app.exemplo.com"


@pytest.fixture(autouse=True)
def _portao(monkeypatch):
    monkeypatch.setattr(settings, "gateway_shared_secret", SEGREDO)
    monkeypatch.setattr(settings, "gateway_base_domain", "app.exemplo.com")
    monkeypatch.setattr(settings, "gateway_portal_url", "https://bi.exemplo.com/")
    monkeypatch.setattr(settings, "gateway_cache_seconds", 0)
    monkeypatch.setattr(settings, "gateway_cookie_secure", True)
    monkeypatch.setattr(settings, "gateway_session_hours", 12)
    monkeypatch.setattr(service_upstream, "_resolve", lambda host: {"n8n": ["172.18.0.5"], "grafana": ["172.18.0.6"]}.get(host, []))
    gateway.clear_cache()
    yield
    gateway.clear_cache()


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
    n8n = Service(name="n8n", slug="n8n", upstream_url="http://n8n:5678", public_paths="/webhook\n/webhook-test")
    grafana = Service(name="Grafana", slug="grafana", upstream_url="http://grafana:3000")
    db_session.add_all([n8n, grafana])
    db_session.commit()
    db_session.add(ServiceGrant(service_id=n8n.id, user_id=ids["ana@example.com"], permission_key="servico.acessar"))
    db_session.commit()
    return {
        "admin": admin, "ana": ana, "beto": beto, "admin_id": ids["admin@example.com"], "ana_id": ids["ana@example.com"],
        "beto_id": ids["beto@example.com"], "n8n": n8n, "grafana": grafana,
    }


def _check(client, host=HOST, uri="/", method="GET", cookie=None, secret=True):
    headers = {"X-Forwarded-Host": host, "X-Forwarded-Uri": uri, "X-Forwarded-Method": method}
    if secret:
        headers["X-Gateway-Secret"] = SEGREDO
    if cookie:
        headers["Cookie"] = cookie
    client.cookies.clear()
    return client.get("/gateway/check", headers=headers, follow_redirects=False)


def _set_cookies(response) -> dict[str, SimpleCookie]:
    result = {}
    for raw in response.headers.get_list("set-cookie"):
        parsed = SimpleCookie()
        parsed.load(raw)
        for name, morsel in parsed.items():
            result[name] = morsel
    return result


def _authorize(client, quem, slug="n8n", state=STATE, next="/"):
    return client.post("/gateway/authorize", json={"service": slug, "state": state, "next": next}, headers=quem)


def _code_of(resposta) -> str:
    return parse_qs(urlsplit(resposta.json()["url"]).query)["code"][0]


def _callback(client, code, host=HOST, state=STATE, secret=True):
    headers = {"X-Forwarded-Host": host}
    if secret:
        headers["X-Gateway-Secret"] = SEGREDO
    if state is not None:
        headers["Cookie"] = f"{gateway.state_cookie_name()}={state}"
    client.cookies.clear()
    return client.get("/gateway/callback", params={"code": code}, headers=headers, follow_redirects=False)


def _entrar_no_servico(client, quem, slug="n8n", next="/"):
    """Faz o handshake inteiro e devolve o cookie de sessao, pronto para o cabecalho Cookie."""
    code = _code_of(_authorize(client, quem, slug=slug, next=next))
    resposta = _callback(client, code, host=f"{slug}.app.exemplo.com")
    assert resposta.status_code == 303, resposta.text
    return f"{gateway.session_cookie_name()}={_set_cookies(resposta)[gateway.session_cookie_name()].value}"


def _contar_conferencias(monkeypatch) -> list[int]:
    """Anota cada vez que a permissao e conferida de verdade (fora do cache)."""
    chamadas: list[int] = []
    original = gateway.denial_reason

    def contando(*args, **kwargs):
        chamadas.append(1)
        return original(*args, **kwargs)

    monkeypatch.setattr(gateway, "denial_reason", contando)
    return chamadas


class TestFuncoesPuras:
    @pytest.mark.parametrize(
        "host,esperado",
        [
            ("n8n.app.exemplo.com", "n8n"), ("N8N.APP.EXEMPLO.COM", "n8n"), ("n8n.app.exemplo.com:443", "n8n"), ("n8n.app.exemplo.com.", "n8n"),
            ("app.exemplo.com", None), ("a.b.app.exemplo.com", None), ("n8n.exemplo.com", None), ("n8n.app.exemplo.com.evil.com", None),
            ("evil-app.exemplo.com", None), ("xn--a.app.exemplo.com", None), ("-n8n.app.exemplo.com", None), ("", None), (None, None),
            ("n8n.app.exemplo.com@evil.com", None), (".app.exemplo.com", None), ("n8n..app.exemplo.com", None),
        ],
    )
    def test_slug_do_host(self, host, esperado):
        assert gateway.slug_from_host(host) == esperado

    @pytest.mark.parametrize("valor", ["/", "/painel", "/a/b?x=1", "/a/b#c"])
    def test_next_local_passa(self, valor):
        assert gateway.safe_next(valor) == valor

    @pytest.mark.parametrize("valor", ["//evil.com", "/\\evil.com", "https://evil.com", "evil.com", "", None, "javascript:alert(1)", "/a\\b", "/a\nb", "/" + "x" * 600])
    def test_next_de_outro_lugar_vira_raiz(self, valor):
        assert gateway.safe_next(valor) == "/"

    @pytest.mark.parametrize(
        "uri,publico",
        [
            ("/webhook", True), ("/webhook/abc", True), ("/webhook/abc/def?x=1", True), ("/webhook-test/abc", True),
            ("/webhookx", False), ("/Webhook/abc", False), ("/", False), ("/rest/login", False), ("/webhook/../rest/x", False),
            ("/webhook/./x", False), ("/webhook/%2e%2e/rest/x", False), ("/webhook%2fabc", False), ("/webhook/a%20b", False),
            ("//webhook/abc", False), ("/webhook//abc", False), ("/webhook\\abc", False), ("/webhook/ab c", False), ("webhook/abc", False),
            ("", False), (None, False), ("/rest?x=/webhook/a", False), ("/rest#/webhook/a", False), ("/webhook/\u00e7", False), ("/webhook/a\x00b", False),
        ],
    )
    def test_caminho_publico_e_lido_com_rigor(self, uri, publico):
        assert gateway.path_is_public(uri, ["/webhook", "/webhook-test"]) is publico

    def test_sem_caminhos_nada_e_publico(self):
        assert gateway.path_is_public("/webhook/abc", []) is False

    def test_normaliza_e_tira_repetidos(self):
        assert gateway.normalize_public_paths(["/webhook/", "/webhook", " /webhook-test "]) == ["/webhook", "/webhook-test"]
        assert gateway.normalize_public_paths(None) == []

    @pytest.mark.parametrize("lista", [["/"], ["//"], ["webhook"], ["/a/../b"], ["/a/./b"], ["/a%2fb"], ["/a b"], ["/a//b"], [""], ["/" + "x" * 101], [f"/p{i}" for i in range(11)], ["/a?x=1"], ["/\u00e7"]])
    def test_caminho_publico_invalido_no_cadastro(self, lista):
        with pytest.raises(ValueError):
            gateway.normalize_public_paths(lista)

    def test_cookies_so_do_subdominio(self):
        nome = gateway.session_cookie_name()
        opcoes = gateway.cookie_options(60)
        assert nome.startswith("__Host-") and gateway.state_cookie_name().startswith("__Host-")
        assert opcoes["httponly"] is True and opcoes["secure"] is True and opcoes["samesite"] == "lax" and opcoes["path"] == "/"
        assert "domain" not in opcoes


class TestPortaoDesligadoOuSemSegredo:
    @pytest.mark.parametrize("campo", ["gateway_shared_secret", "gateway_base_domain"])
    def test_sem_configuracao_tudo_fecha(self, client, cena, monkeypatch, campo):
        monkeypatch.setattr(settings, campo, "")

        assert _check(client).status_code == 503
        assert _callback(client, "x").status_code == 503
        assert client.get("/gateway/ask", params={"domain": HOST}).status_code == 404
        assert _authorize(client, cena["ana"]).status_code == 503

    def test_check_e_callback_sem_o_segredo_ou_com_segredo_errado(self, client, cena):
        assert _check(client, secret=False).status_code == 403
        assert _callback(client, "x", secret=False).status_code == 403
        resposta = client.get("/gateway/check", headers={"X-Forwarded-Host": HOST, "X-Gateway-Secret": SEGREDO + "x"})
        assert resposta.status_code == 403
        resposta = client.get("/gateway/check", headers={"X-Forwarded-Host": HOST, "X-Gateway-Secret": ""})
        assert resposta.status_code == 403

    def test_a_recusa_nao_vaza_nada_sobre_o_servico(self, client, cena):
        assert _check(client, secret=False).text == "Acesso negado"


class TestHandshakeCompleto:
    def test_do_pedido_sem_sessao_ate_o_servico_abrir(self, client, cena):
        # 1. sem sessao: o roteador recebe um redirecionamento ao portal, com state, e o cookie de state
        primeira = _check(client, uri="/workflows?x=1")
        assert primeira.status_code == 302
        local = urlsplit(primeira.headers["location"])
        assert f"{local.scheme}://{local.netloc}{local.path}" == "https://bi.exemplo.com/gateway/authorize"
        consulta = parse_qs(local.query)
        assert consulta["service"] == ["n8n"] and consulta["next"] == ["/workflows?x=1"]
        state = consulta["state"][0]
        assert gateway.valid_state(state)
        cookie_state = _set_cookies(primeira)[gateway.state_cookie_name()]
        assert cookie_state.value == state

        # 2. no portal a pessoa ja esta logada: pede o codigo
        resposta = _authorize(client, cena["ana"], state=state, next=consulta["next"][0])
        assert resposta.status_code == 200
        assert resposta.json()["url"].startswith("https://n8n.app.exemplo.com/__gw/callback?code=")

        # 3. volta ao servico com o codigo: ganha a sessao e vai para onde queria
        retorno = _callback(client, _code_of(resposta), state=state)
        assert retorno.status_code == 303 and retorno.headers["location"] == "/workflows?x=1"

        # 4. com o cookie, o roteador e liberado e sabe para onde repassar
        cookie = f"{gateway.session_cookie_name()}={_set_cookies(retorno)[gateway.session_cookie_name()].value}"
        liberado = _check(client, uri="/workflows", cookie=cookie)
        assert liberado.status_code == 200
        assert liberado.headers["x-bh-upstream"] == "http://172.18.0.5:5678"  # o nome resolve aqui: sai o IP conferido
        assert liberado.headers["x-bh-user-id"] == str(cena["ana_id"]) and liberado.headers["x-bh-user-email"] == "ana@example.com"

    def test_o_state_e_reaproveitado_enquanto_o_cookie_existe(self, client, cena):
        primeira = _check(client)
        state = _set_cookies(primeira)[gateway.state_cookie_name()].value
        segunda = _check(client, cookie=f"{gateway.state_cookie_name()}={state}")
        assert parse_qs(urlsplit(segunda.headers["location"]).query)["state"] == [state]

    def test_state_de_cookie_estragado_e_trocado(self, client, cena):
        resposta = _check(client, cookie=f"{gateway.state_cookie_name()}=curto")
        assert parse_qs(urlsplit(resposta.headers["location"]).query)["state"][0] != "curto"

    def test_cookies_saem_com_os_atributos_de_seguranca(self, client, cena):
        state = _set_cookies(_check(client))[gateway.state_cookie_name()]
        assert state["httponly"] and state["secure"] and state["samesite"].lower() == "lax" and state["path"] == "/" and not state["domain"]

        retorno = _callback(client, _code_of(_authorize(client, cena["ana"])))
        sessao = _set_cookies(retorno)[gateway.session_cookie_name()]
        assert sessao["httponly"] and sessao["secure"] and sessao["samesite"].lower() == "lax" and sessao["path"] == "/" and not sessao["domain"]
        assert int(sessao["max-age"]) == 12 * 3600
        apagado = _set_cookies(retorno)[gateway.state_cookie_name()]
        assert apagado.value == "" and int(apagado["max-age"]) == 0

    def test_so_get_e_head_sao_redirecionados_o_resto_recebe_401(self, client, cena):
        assert _check(client, method="HEAD").status_code == 302
        for metodo in ("POST", "PUT", "DELETE", "PATCH"):
            resposta = _check(client, method=metodo)
            assert resposta.status_code == 401 and "location" not in resposta.headers

    def test_sem_portal_configurado_nao_ha_para_onde_mandar(self, client, cena, monkeypatch):
        monkeypatch.setattr(settings, "gateway_portal_url", "")
        assert _check(client).status_code == 503

    def test_o_valor_do_cookie_nao_fica_guardado_em_claro(self, client, db_session, cena):
        cookie = _entrar_no_servico(client, cena["ana"])
        valor = cookie.split("=", 1)[1]
        sessoes = db_session.query(GatewaySession).all()
        assert len(sessoes) == 1 and sessoes[0].token_hash == gateway.hash_value(valor) and valor not in sessoes[0].token_hash
        assert all(valor not in str(linha) for linha in db_session.query(GatewayCode).all())

    def test_respostas_do_portao_nunca_vao_para_cache(self, client, cena):
        cookie = _entrar_no_servico(client, cena["ana"])
        for resposta in (_check(client), _check(client, cookie=cookie), _check(client, host="x.exemplo.com")):
            assert resposta.headers["cache-control"] == "no-store"


class TestAutorizar:
    def test_sem_login_no_portal_da_401(self, client, cena):
        assert client.post("/gateway/authorize", json={"service": "n8n", "state": STATE}).status_code == 401

    def test_sem_permissao_servico_inexistente_e_desligado_respondem_igual(self, client, db_session, cena):
        cena["grafana"].enabled = False
        db_session.commit()

        respostas = [_authorize(client, cena["beto"]), _authorize(client, cena["ana"], slug="grafana"), _authorize(client, cena["ana"], slug="nao-existe")]
        cena["n8n"].enabled = False
        db_session.commit()
        respostas.append(_authorize(client, cena["ana"]))

        assert {r.status_code for r in respostas} == {403}
        assert len({r.text for r in respostas}) == 1

    def test_state_curto_ou_com_caractere_estranho_da_422(self, client, cena):
        for state in ("curto", "x" * 101, "com espaco 1234567890", "a;b=c-1234567890123"):
            assert _authorize(client, cena["ana"], state=state).status_code == 422

    def test_next_de_outro_site_vira_raiz(self, client, cena):
        retorno = _callback(client, _code_of(_authorize(client, cena["ana"], next="//evil.com/x")))
        assert retorno.headers["location"] == "/"

    def test_o_administrador_abre_qualquer_servico_ligado(self, client, cena):
        assert _authorize(client, cena["admin"], slug="grafana").status_code == 200

    def test_permissao_geral_serve(self, client, db_session, cena):
        db_session.add(AccessGrant(user_id=cena["beto_id"], workspace_id=None, permission_key="servico.acessar"))
        db_session.commit()
        assert _authorize(client, cena["beto"], slug="grafana").status_code == 200

    def test_fica_registrado_quem_abriu_e_a_tentativa_negada(self, client, db_session, cena):
        _authorize(client, cena["ana"])
        _authorize(client, cena["beto"])
        _authorize(client, cena["beto"])  # a segunda dentro da janela nao repete a linha

        acoes = [(l.action, l.user_id, l.details) for l in db_session.query(AuditLog).filter(AuditLog.entity == "service").order_by(AuditLog.id)]
        assert acoes == [("gateway_access", cena["ana_id"], "n8n"), ("gateway_access_denied", cena["beto_id"], "n8n")]

    def test_pessoa_bloqueada_nao_recebe_codigo(self, client, db_session, cena):
        # A sessao do portal dela ja cai antes (401); o importante e nao existir caminho que emita codigo
        db_session.get(User, cena["ana_id"]).is_blocked = True
        db_session.commit()
        assert _authorize(client, cena["ana"]).status_code in (401, 403)
        assert db_session.query(GatewayCode).count() == 0

    def test_fora_do_horario_nao_recebe_codigo(self, client, db_session, cena, monkeypatch):
        monkeypatch.setattr(gateway, "evaluate_schedule", lambda db, user: Decision(allowed=False))
        assert _authorize(client, cena["ana"]).status_code == 403
        assert db_session.query(GatewayCode).count() == 0


class TestCallback:
    def test_codigo_so_vale_uma_vez(self, client, db_session, cena):
        code = _code_of(_authorize(client, cena["ana"]))
        assert _callback(client, code).status_code == 303
        assert _callback(client, code).status_code == 400
        assert db_session.query(GatewaySession).count() == 1

    @pytest.mark.parametrize("state", [None, "", "outro-estado-1234567890", "curto"])
    def test_sem_o_cookie_de_state_do_mesmo_navegador_o_codigo_nao_vale(self, client, db_session, cena, state):
        code = _code_of(_authorize(client, cena["ana"]))
        assert _callback(client, code, state=state).status_code == 400
        assert db_session.query(GatewaySession).count() == 0
        # e o codigo continua inteiro para o navegador certo
        assert _callback(client, code).status_code == 303

    def test_codigo_de_um_servico_nao_abre_outro(self, client, db_session, cena):
        db_session.add(ServiceGrant(service_id=cena["grafana"].id, user_id=cena["ana_id"], permission_key="servico.acessar"))
        db_session.commit()
        code = _code_of(_authorize(client, cena["ana"]))
        assert _callback(client, code, host="grafana.app.exemplo.com").status_code == 400

    def test_codigo_vencido_ou_inventado(self, client, db_session, cena):
        code = _code_of(_authorize(client, cena["ana"]))
        db_session.query(GatewayCode).update({GatewayCode.expires_at: datetime.now(timezone.utc) - timedelta(seconds=1)})
        db_session.commit()
        assert _callback(client, code).status_code == 400
        assert _callback(client, "inventado").status_code == 400
        assert _callback(client, "").status_code == 400

    def test_host_que_nao_e_de_servico_da_404(self, client, cena):
        code = _code_of(_authorize(client, cena["ana"]))
        for host in ("app.exemplo.com", "x.exemplo.com", "nao-existe.app.exemplo.com", ""):
            assert _callback(client, code, host=host).status_code == 404

    def test_perder_a_permissao_entre_o_codigo_e_a_volta_recusa(self, client, db_session, cena):
        code = _code_of(_authorize(client, cena["ana"]))
        db_session.query(ServiceGrant).delete()
        db_session.commit()
        assert _callback(client, code).status_code == 403
        assert db_session.query(GatewaySession).count() == 0

    def test_cada_volta_cria_uma_sessao_nova(self, client, db_session, cena):
        a = _entrar_no_servico(client, cena["ana"])
        b = _entrar_no_servico(client, cena["ana"])
        assert a != b and db_session.query(GatewaySession).count() == 2

    def test_a_resposta_nao_vaza_o_codigo_pelo_referer(self, client, cena):
        retorno = _callback(client, _code_of(_authorize(client, cena["ana"])))
        assert retorno.headers["referrer-policy"] == "no-referrer" and retorno.headers["cache-control"] == "no-store"


class TestDecisaoDeCadaPedido:
    def test_servico_que_nao_existe_ou_esta_desligado_da_404(self, client, db_session, cena):
        for host in ("nao-existe.app.exemplo.com", "app.exemplo.com", "x.y.app.exemplo.com", "exemplo.com", ""):
            assert _check(client, host=host).status_code == 404
        cena["n8n"].enabled = False
        db_session.commit()
        assert _check(client).status_code == 404

    def test_cookie_de_outro_servico_nao_vale_aqui(self, client, db_session, cena):
        db_session.add(ServiceGrant(service_id=cena["grafana"].id, user_id=cena["ana_id"], permission_key="servico.acessar"))
        db_session.commit()
        cookie_grafana = _entrar_no_servico(client, cena["ana"], slug="grafana")

        assert _check(client, host="grafana.app.exemplo.com", cookie=cookie_grafana).status_code == 200
        assert _check(client, host=HOST, cookie=cookie_grafana).status_code == 302

    @pytest.mark.parametrize("cookie", ["", "bh=1", f"{gateway.session_cookie_name()}=", f"{gateway.session_cookie_name()}=inventado", f"{gateway.session_cookie_name()}={'a' * 5000}"])
    def test_cookie_ausente_ou_invalido_manda_para_o_login(self, client, cena, cookie):
        assert _check(client, cookie=cookie or None).status_code == 302

    def test_sessao_vencida_manda_para_o_login_de_novo(self, client, db_session, cena):
        cookie = _entrar_no_servico(client, cena["ana"])
        db_session.query(GatewaySession).update({GatewaySession.expires_at: datetime.now(timezone.utc) - timedelta(seconds=1)})
        db_session.commit()
        assert _check(client, cookie=cookie).status_code == 302

    def test_pessoa_bloqueada_perde_o_acesso(self, client, db_session, cena):
        cookie = _entrar_no_servico(client, cena["ana"])
        db_session.get(User, cena["ana_id"]).is_blocked = True
        db_session.commit()
        assert _check(client, cookie=cookie).status_code == 403

    def test_conta_trancada_por_tentativas_perde_o_acesso(self, client, db_session, cena):
        cookie = _entrar_no_servico(client, cena["ana"])
        db_session.get(User, cena["ana_id"]).locked_until = datetime.now(timezone.utc) + timedelta(minutes=5)
        db_session.commit()
        assert _check(client, cookie=cookie).status_code == 403

    def test_trocar_a_senha_derruba_a_sessao(self, client, db_session, cena):
        cookie = _entrar_no_servico(client, cena["ana"])
        db_session.get(User, cena["ana_id"]).hashed_password = "$2b$12$outrohashqualquer"
        db_session.commit()

        assert _check(client, cookie=cookie).status_code == 302
        assert db_session.query(GatewaySession).one().revoked_at is not None
        assert _check(client, cookie=cookie).status_code == 302  # e continua derrubada

    def test_perder_a_permissao_corta_o_acesso(self, client, db_session, cena):
        cookie = _entrar_no_servico(client, cena["ana"])
        assert _check(client, cookie=cookie).status_code == 200
        db_session.query(ServiceGrant).delete()
        db_session.commit()
        assert _check(client, cookie=cookie).status_code == 403

    def test_fora_do_horario_de_acesso_recusa(self, client, cena, monkeypatch):
        cookie = _entrar_no_servico(client, cena["ana"])
        monkeypatch.setattr(gateway, "evaluate_schedule", lambda db, user: Decision(allowed=False))
        assert _check(client, cookie=cookie).status_code == 403

    def test_a_decisao_fica_em_cache_por_pouco_tempo_e_limpar_o_cache_vale_na_hora(self, client, cena, monkeypatch):
        monkeypatch.setattr(settings, "gateway_cache_seconds", 30)
        cookie = _entrar_no_servico(client, cena["ana"])
        conferencias = _contar_conferencias(monkeypatch)

        assert _check(client, cookie=cookie).status_code == 200
        assert _check(client, cookie=cookie).status_code == 200
        assert len(conferencias) == 1  # o segundo pedido saiu do cache, sem conferir a permissao de novo

        gateway.clear_cache()
        assert _check(client, cookie=cookie).status_code == 200
        assert len(conferencias) == 2

    def test_cache_zero_confere_a_cada_pedido(self, client, db_session, cena):
        cookie = _entrar_no_servico(client, cena["ana"])
        _check(client, cookie=cookie)
        db_session.query(ServiceGrant).delete()
        db_session.commit()
        assert _check(client, cookie=cookie).status_code == 403

    def test_o_cache_nunca_vale_para_outro_servico(self, client, db_session, cena, monkeypatch):
        monkeypatch.setattr(settings, "gateway_cache_seconds", 30)
        cookie = _entrar_no_servico(client, cena["ana"])
        assert _check(client, cookie=cookie).status_code == 200
        assert _check(client, host="grafana.app.exemplo.com", cookie=cookie).status_code == 302

    def test_endereco_interno_que_passa_a_apontar_para_lugar_proibido_recusa(self, client, cena, monkeypatch):
        cookie = _entrar_no_servico(client, cena["ana"])
        assert _check(client, cookie=cookie).status_code == 200

        monkeypatch.setattr(service_upstream, "_resolve", lambda host: ["169.254.169.254"])
        gateway.clear_cache()

        assert _check(client, cookie=cookie).status_code == 403
        assert _check(client, uri="/webhook/abc").status_code == 403  # nem o caminho publico escapa

    def test_nome_que_resolve_chega_ao_roteador_como_ip_conferido(self, client, db_session, cena, monkeypatch):
        cena["n8n"].upstream_url = "http://n8n.interno.exemplo.com:5678"
        db_session.commit()
        monkeypatch.setattr(service_upstream, "_resolve", lambda host: ["10.0.0.7"])
        gateway.clear_cache()

        resposta = _check(client, uri="/webhook/abc")

        assert resposta.status_code == 200 and resposta.headers["x-bh-upstream"] == "http://10.0.0.7:5678"
        assert "x-bh-upstream-sni" not in resposta.headers

    def test_nome_do_docker_que_o_backend_nao_resolve_segue_como_nome(self, client, cena, monkeypatch):
        """Em producao o backend nao esta na rede dos servicos: `n8n` nao resolve aqui e o roteador usa o DNS interno do Docker."""
        monkeypatch.setattr(service_upstream, "_resolve", lambda host: [])
        gateway.clear_cache()

        resposta = _check(client, uri="/webhook/abc")

        assert resposta.headers["x-bh-upstream"] == "http://n8n:5678" and "x-bh-upstream-sni" not in resposta.headers

    def test_https_com_ip_fixado_manda_o_nome_para_o_certificado(self, client, db_session, cena, monkeypatch):
        cena["n8n"].upstream_url = "https://n8n.interno.exemplo.com"
        db_session.commit()
        monkeypatch.setattr(service_upstream, "_resolve", lambda host: ["10.0.0.7"])
        gateway.clear_cache()

        resposta = _check(client, uri="/webhook/abc")

        assert resposta.headers["x-bh-upstream"] == "https://10.0.0.7"
        assert resposta.headers["x-bh-upstream-sni"] == "n8n.interno.exemplo.com"

    def test_rebinding_entre_uma_conferencia_e_outra_nao_muda_o_ip_ate_a_proxima(self, client, db_session, cena, monkeypatch):
        """O nome passa a apontar para lugar proibido logo depois da conferencia: o roteador segue recebendo o IP bom (sem
        resolver nada) e, na conferencia seguinte (a cada minuto), o servico e recusado."""
        cena["n8n"].upstream_url = "http://n8n.interno.exemplo.com:5678"
        db_session.commit()
        monkeypatch.setattr(service_upstream, "_resolve", lambda host: ["10.0.0.7"])
        gateway.clear_cache()
        assert _check(client, uri="/webhook/abc").headers["x-bh-upstream"] == "http://10.0.0.7:5678"

        monkeypatch.setattr(service_upstream, "_resolve", lambda host: ["169.254.169.254"])
        # dentro do minuto: segue o IP ja conferido, o endereco novo nunca chega ao roteador
        resposta = _check(client, uri="/webhook/abc")
        assert resposta.status_code == 200 and resposta.headers["x-bh-upstream"] == "http://10.0.0.7:5678"
        assert "169.254" not in str(resposta.headers)

        gateway._upstream_cache.clear()  # passa o minuto
        assert _check(client, uri="/webhook/abc").status_code == 403

    def test_liberado_sem_endereco_nunca_repassa(self, client, cena, monkeypatch):
        original = gateway.evaluate_request

        def sem_endereco(*args, **kwargs):
            verdict = original(*args, **kwargs)
            verdict.upstream = None
            return verdict

        monkeypatch.setattr("app.routers.gateway.gateway.evaluate_request", sem_endereco)
        resposta = _check(client, uri="/webhook/abc")
        assert resposta.status_code == 403 and "x-bh-upstream" not in resposta.headers

    def test_erro_inesperado_nunca_libera(self, client, cena, monkeypatch):
        def quebra(*args, **kwargs):
            raise RuntimeError("falha")

        monkeypatch.setattr(gateway, "evaluate_request", quebra)
        resposta = _check(client, uri="/webhook/abc")
        assert resposta.status_code == 403 and "x-bh-upstream" not in resposta.headers


class TestEmailNoCabecalho:
    def test_email_com_acento_nao_derruba_a_resposta_e_vai_codificado(self, client, db_session, cena):
        cookie = _entrar_no_servico(client, cena["ana"])
        db_session.get(User, cena["ana_id"]).email = "josé@exemplo.com.br"
        db_session.commit()

        resposta = _check(client, cookie=cookie)

        assert resposta.status_code == 200
        assert resposta.headers["x-bh-user-email"] == "jos%C3%A9@exemplo.com.br"

    def test_email_comum_vai_como_esta(self, client, cena):
        cookie = _entrar_no_servico(client, cena["ana"])

        assert _check(client, cookie=cookie).headers["x-bh-user-email"] == "ana@example.com"

    @pytest.mark.parametrize("email", ["ana+teste@example.com", "o'neil@example.com", "a.b_c-d@example.com"])
    def test_caracteres_comuns_de_email_nao_mudam(self, email):
        from app.routers.gateway import _header_safe

        assert _header_safe(email) == email


class TestCaminhosPublicos:
    def test_webhook_passa_sem_login_e_sem_dados_de_pessoa(self, client, cena):
        resposta = _check(client, uri="/webhook/abc-123?x=1")
        assert resposta.status_code == 200 and resposta.headers["x-bh-upstream"] == "http://172.18.0.5:5678"
        assert "x-bh-user-id" not in resposta.headers and "x-bh-user-email" not in resposta.headers

    @pytest.mark.parametrize("uri", ["/", "/rest/login", "/webhookx", "/webhook/../rest/x", "/webhook/%2e%2e/rest/x", "/webhook%2f..%2frest", "//webhook/x", "/webhook\\..\\rest"])
    def test_o_resto_e_tentativas_de_burlar_exigem_login(self, client, cena, uri):
        assert _check(client, uri=uri).status_code == 302

    def test_post_em_webhook_tambem_passa(self, client, cena):
        assert _check(client, uri="/webhook/abc", method="POST").status_code == 200

    def test_servico_sem_caminho_publico_nao_libera_nada(self, client, cena):
        assert _check(client, host="grafana.app.exemplo.com", uri="/webhook/abc").status_code == 302

    def test_servico_desligado_nem_o_webhook(self, client, db_session, cena):
        cena["n8n"].enabled = False
        db_session.commit()
        assert _check(client, uri="/webhook/abc").status_code == 404


class TestCacheLimpoQuandoOAcessoMuda:
    """Com o cache ligado (30 s), tirar o acesso de alguem vale no pedido seguinte, nao so depois dos segundos de validade."""

    @pytest.fixture
    def logada(self, client, cena, monkeypatch):
        monkeypatch.setattr(settings, "gateway_cache_seconds", 30)
        cookie = _entrar_no_servico(client, cena["ana"])
        conferencias = _contar_conferencias(monkeypatch)
        assert _check(client, cookie=cookie).status_code == 200
        assert len(conferencias) == 1
        assert _check(client, cookie=cookie).status_code == 200
        assert len(conferencias) == 1  # confirma que o cache esta valendo antes da mudanca
        return cookie, conferencias

    def test_tirar_a_permissao_em_lote(self, client, db_session, logada):
        cookie, _ = logada
        db_session.query(ServiceGrant).delete()
        db_session.commit()

        assert _check(client, cookie=cookie).status_code == 403

    def test_tirar_a_permissao_pelo_painel(self, client, cena, logada):
        cookie, _ = logada
        pedido = client.put(f"/access-panel/service/{cena['n8n'].id}/user/{cena['ana_id']}", json={"permissions": []}, headers=cena["admin"])

        assert pedido.status_code == 200
        assert _check(client, cookie=cookie).status_code == 403

    def test_bloquear_a_pessoa(self, client, cena, logada):
        cookie, _ = logada
        assert client.post(f"/users/{cena['ana_id']}/block", headers=cena["admin"]).status_code == 204

        assert _check(client, cookie=cookie).status_code == 403

    def test_trocar_a_senha_derruba_a_sessao(self, client, db_session, cena, logada):
        cookie, _ = logada
        db_session.get(User, cena["ana_id"]).hashed_password = hash_password("OutraSenha12345")
        db_session.commit()

        assert _check(client, cookie=cookie).status_code == 302  # volta ao login do portal

    def test_sair_do_grupo_que_dava_o_acesso(self, client, db_session, cena, monkeypatch):
        monkeypatch.setattr(settings, "gateway_cache_seconds", 30)
        grupo = Group(name="Automacao")
        db_session.add(grupo)
        db_session.flush()
        db_session.add_all([
            GroupMember(group_id=grupo.id, user_id=cena["ana_id"]),
            ServiceGrant(service_id=cena["n8n"].id, group_id=grupo.id, permission_key="servico.acessar"),
        ])
        db_session.query(ServiceGrant).filter(ServiceGrant.user_id == cena["ana_id"]).delete()
        db_session.commit()
        cookie = _entrar_no_servico(client, cena["ana"])
        assert _check(client, cookie=cookie).status_code == 200

        db_session.query(GroupMember).filter(GroupMember.user_id == cena["ana_id"]).delete()  # em lote
        db_session.commit()

        assert _check(client, cookie=cookie).status_code == 403

    def test_apagar_um_membro_objeto_a_objeto(self, client, db_session, cena, monkeypatch):
        monkeypatch.setattr(settings, "gateway_cache_seconds", 30)
        grupo = Group(name="Automacao")
        db_session.add(grupo)
        db_session.flush()
        membro = GroupMember(group_id=grupo.id, user_id=cena["ana_id"])
        db_session.add_all([membro, ServiceGrant(service_id=cena["n8n"].id, group_id=grupo.id, permission_key="servico.acessar")])
        db_session.query(ServiceGrant).filter(ServiceGrant.user_id == cena["ana_id"]).delete()
        db_session.commit()
        cookie = _entrar_no_servico(client, cena["ana"])
        assert _check(client, cookie=cookie).status_code == 200

        db_session.delete(membro)  # pelo flush, nao em lote
        db_session.commit()

        assert _check(client, cookie=cookie).status_code == 403

    def test_mudanca_que_nao_mexe_no_acesso_nao_limpa_o_cache(self, client, db_session, cena, logada):
        cookie, conferencias = logada
        db_session.get(Service, cena["n8n"].id).description = "so uma descricao nova"
        db_session.commit()

        assert _check(client, cookie=cookie).status_code == 200
        assert len(conferencias) == 1  # continuou saindo do cache

    def test_entradas_vencidas_saem_da_memoria_quando_o_cache_enche(self, client, cena, monkeypatch):
        monkeypatch.setattr(settings, "gateway_cache_seconds", 30)
        monkeypatch.setattr(gateway, "_ALLOW_CACHE_SWEEP_AT", 5)
        for numero in range(5):
            gateway._allow_cache[f"vencida-{numero}"] = (0.0, 1, 1)  # venceu faz tempo e o cookie nunca mais volta
        cookie = _entrar_no_servico(client, cena["ana"])

        assert _check(client, cookie=cookie).status_code == 200

        assert not [chave for chave in gateway._allow_cache if chave.startswith("vencida-")]
        assert len(gateway._allow_cache) == 1  # so a entrada nova e valida

    def test_mudanca_desfeita_nao_limpa_o_cache(self, client, db_session, logada):
        cookie, conferencias = logada
        db_session.query(ServiceGrant).delete()
        db_session.rollback()

        assert _check(client, cookie=cookie).status_code == 200
        assert len(conferencias) == 1


class TestRevogacao:
    def test_sair_dos_servicos_corta_todas_as_sessoes_da_pessoa(self, client, db_session, cena):
        cookie = _entrar_no_servico(client, cena["ana"])
        assert client.post("/gateway/sessions/revoke", headers=cena["ana"]).status_code == 204
        assert _check(client, cookie=cookie).status_code == 302

    def test_sair_nao_mexe_na_sessao_dos_outros(self, client, db_session, cena):
        db_session.add(ServiceGrant(service_id=cena["n8n"].id, user_id=cena["beto_id"], permission_key="servico.acessar"))
        db_session.commit()
        da_ana = _entrar_no_servico(client, cena["ana"])
        do_beto = _entrar_no_servico(client, cena["beto"])
        client.post("/gateway/sessions/revoke", headers=cena["ana"])

        assert _check(client, cookie=da_ana).status_code == 302
        assert _check(client, cookie=do_beto).status_code == 200

    def test_desligar_o_servico_derruba_as_sessoes_e_religar_nao_as_traz_de_volta(self, client, db_session, cena):
        cookie = _entrar_no_servico(client, cena["ana"])
        assert client.put(f"/services/{cena['n8n'].id}", json={"enabled": False}, headers=cena["admin"]).status_code == 200
        assert _check(client, cookie=cookie).status_code == 404
        client.put(f"/services/{cena['n8n'].id}", json={"enabled": True}, headers=cena["admin"])
        assert _check(client, cookie=cookie).status_code == 302

    def test_trocar_o_endereco_interno_derruba_as_sessoes(self, client, db_session, cena):
        cookie = _entrar_no_servico(client, cena["ana"])
        client.put(f"/services/{cena['n8n'].id}", json={"upstream_url": "http://grafana:3000"}, headers=cena["admin"])
        assert _check(client, cookie=cookie).status_code == 302

    def test_apagar_o_servico_ou_a_pessoa_apaga_codigos_e_sessoes(self, client, db_session, cena):
        _entrar_no_servico(client, cena["ana"])
        _authorize(client, cena["ana"])  # deixa um codigo em aberto
        assert db_session.query(GatewayCode).count() == 2 and db_session.query(GatewaySession).count() == 1

        assert client.delete(f"/users/{cena['ana_id']}", headers=cena["admin"]).status_code in (200, 204)
        assert db_session.query(GatewayCode).count() == 0 and db_session.query(GatewaySession).count() == 0

    def test_apagar_o_servico(self, client, db_session, cena):
        _entrar_no_servico(client, cena["ana"])
        assert client.delete(f"/services/{cena['n8n'].id}", headers=cena["admin"]).status_code == 204
        assert db_session.query(GatewayCode).count() == 0 and db_session.query(GatewaySession).count() == 0

    def test_codigos_e_sessoes_vencidos_sao_limpos_a_cada_novo_codigo(self, client, db_session, cena):
        _entrar_no_servico(client, cena["ana"])
        passado = datetime.now(timezone.utc) - timedelta(hours=1)
        db_session.query(GatewayCode).update({GatewayCode.expires_at: passado})
        db_session.query(GatewaySession).update({GatewaySession.expires_at: passado})
        db_session.commit()

        _authorize(client, cena["ana"])

        assert db_session.query(GatewaySession).count() == 0 and db_session.query(GatewayCode).count() == 1


class TestCadastroComCaminhosPublicos:
    def test_cria_normaliza_e_devolve_a_lista(self, client, cena):
        resposta = client.post(
            "/services/", json={"name": "Outro", "slug": "outro", "upstream_url": "http://n8n:5678", "public_paths": ["/hook/", "/hook", "/api/v1/hooks"]}, headers=cena["admin"]
        )
        assert resposta.status_code == 201 and resposta.json()["public_paths"] == ["/hook", "/api/v1/hooks"]

    @pytest.mark.parametrize("lista", [["/"], ["hook"], ["/a/../b"], ["/a%2fb"], [f"/p{i}" for i in range(11)]])
    def test_lista_invalida_da_422(self, client, db_session, cena, lista):
        resposta = client.post("/services/", json={"name": "Outro", "slug": "outro", "upstream_url": "http://n8n:5678", "public_paths": lista}, headers=cena["admin"])
        assert resposta.status_code == 422
        assert db_session.query(Service).filter(Service.slug == "outro").count() == 0

    def test_edita_e_limpa(self, client, cena):
        servico = cena["grafana"]
        assert client.put(f"/services/{servico.id}", json={"public_paths": ["/hook"]}, headers=cena["admin"]).json()["public_paths"] == ["/hook"]
        assert client.put(f"/services/{servico.id}", json={"public_paths": []}, headers=cena["admin"]).json()["public_paths"] == []
        assert client.put(f"/services/{servico.id}", json={"public_paths": ["/"]}, headers=cena["admin"]).status_code == 422

    def test_pessoa_comum_nao_ve_caminhos_publicos_na_lista_dela(self, client, cena):
        assert "public_paths" not in client.get("/services/mine", headers=cena["ana"]).json()[0]


class TestAsk:
    def test_so_ha_certificado_para_servico_que_existe_e_esta_ligado(self, client, db_session, cena):
        assert client.get("/gateway/ask", params={"domain": HOST}).status_code == 200
        assert client.get("/gateway/ask", params={"domain": "app.exemplo.com"}).status_code == 200
        for dominio in ("nao-existe.app.exemplo.com", "a.b.app.exemplo.com", "evil.com", "n8n.app.exemplo.com.evil.com", ""):
            assert client.get("/gateway/ask", params={"domain": dominio}).status_code == 404
        cena["n8n"].enabled = False
        db_session.commit()
        assert client.get("/gateway/ask", params={"domain": HOST}).status_code == 404

    @pytest.mark.parametrize("cabecalho", [{"X-Real-IP": "1.2.3.4"}, {"X-Forwarded-For": "1.2.3.4"}])
    def test_pedido_que_passou_pelo_proxy_do_frontend_e_recusado(self, client, cena, cabecalho):
        assert client.get("/gateway/ask", params={"domain": HOST}, headers=cabecalho).status_code == 404


def _pedido(headers: dict[str, str], cliente=("10.0.0.9", 5000)):
    from starlette.requests import Request

    scope = {
        "type": "http", "method": "GET", "path": "/gateway/callback", "query_string": b"",
        "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()], "client": cliente,
    }
    return Request(scope)


class TestLimiteDoCallback:
    """Atras do Caddy todo pedido vem do mesmo IP; o limite precisa ser por pessoa, sem deixar ninguem forjar o IP dos outros."""

    def test_com_o_segredo_do_roteador_vale_o_ip_encaminhado(self):
        from app.routers.gateway import router_client_key

        chave = router_client_key(_pedido({"X-Gateway-Secret": SEGREDO, "X-Forwarded-For": "203.0.113.7"}))
        assert chave == "203.0.113.7"

    def test_so_o_primeiro_ip_da_lista_conta(self):
        from app.routers.gateway import router_client_key

        chave = router_client_key(_pedido({"X-Gateway-Secret": SEGREDO, "X-Forwarded-For": "203.0.113.7, 10.0.0.1"}))
        assert chave == "203.0.113.7"

    def test_sem_o_segredo_o_ip_encaminhado_e_ignorado(self):
        from app.routers.gateway import router_client_key

        assert router_client_key(_pedido({"X-Forwarded-For": "203.0.113.7"})) == "10.0.0.9"

    def test_com_o_segredo_errado_o_ip_encaminhado_e_ignorado(self):
        from app.routers.gateway import router_client_key

        chave = router_client_key(_pedido({"X-Gateway-Secret": "errado", "X-Forwarded-For": "203.0.113.7"}))
        assert chave == "10.0.0.9"

    def test_com_o_segredo_mas_sem_ip_encaminhado_vale_o_da_conexao(self):
        from app.routers.gateway import router_client_key

        assert router_client_key(_pedido({"X-Gateway-Secret": SEGREDO})) == "10.0.0.9"

    def test_portao_desligado_ignora_o_ip_encaminhado(self, monkeypatch):
        from app.routers.gateway import router_client_key

        monkeypatch.setattr(settings, "gateway_shared_secret", "")
        chave = router_client_key(_pedido({"X-Gateway-Secret": "", "X-Forwarded-For": "203.0.113.7"}))
        assert chave == "10.0.0.9"


class TestNginxDoFrontend:
    def test_as_rotas_internas_do_portao_nao_passam_pelo_proxy_publico(self):
        conf = (Path(__file__).resolve().parents[2] / "frontend" / "nginx.conf").read_text(encoding="utf-8")
        bloco = re.search(r"location ~ \^/api/gateway/\(check\|callback\|ask\)\(/\|\$\) \{\s*return 404;\s*\}", conf)
        assert bloco is not None
        # a regra de bloqueio vem antes do proxy geral da API
        assert conf.index("location ~ ^/api/gateway/") < conf.index("location /api/ {")
        # e as rotas que a pessoa usa (authorize e sessions/revoke) nao foram bloqueadas
        assert "authorize" not in bloco.group(0) and "revoke" not in bloco.group(0)
