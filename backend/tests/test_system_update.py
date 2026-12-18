"""Testes da aba Atualizacoes: comparacao de versao (unidade) e as rotas /system/version*
(via TestClient, com as chamadas ao GitHub e ao docker compose mockadas -- nada disso deve
bater na rede nem chamar subprocess de verdade num teste)."""

from unittest.mock import MagicMock, patch

import pytest

from app.core import system_update
from app.core.system_update import ReleaseInfo


def _register_and_login(client, email: str, name: str = "Admin") -> str:
    client.post("/auth/register", json={"name": name, "email": email, "password": "SenhaForte123"})
    resp = client.post("/auth/login", json={"email": email, "password": "SenhaForte123"})
    return resp.json()["access_token"]


def _auth_headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_is_newer_compara_versoes_ignorando_prefixo_v():
    assert system_update.is_newer("1.5.0", "1.4.9")
    assert system_update.is_newer("v2.0.0", "1.9.9")
    assert not system_update.is_newer("1.4.0", "1.4.0")
    assert not system_update.is_newer("1.3.0", "1.4.0")


def test_is_newer_nunca_oferece_atualizacao_em_build_dev():
    # Build local sem tag (settings.app_version == "dev") nao tem versao de referencia real
    # pra comparar -- nunca deve dizer que ha atualizacao disponivel.
    assert not system_update.is_newer("99.0.0", "dev")


def test_current_version_qualquer_usuario_logado_ve_sem_consultar_github(client, monkeypatch):
    _register_and_login(client, "admin@example.com")
    # segundo usuario nao e admin da plataforma
    user_token = _register_and_login(client, "leitor@example.com", name="Leitor")

    monkeypatch.setattr(system_update.settings, "app_version", "1.7.5")
    with patch.object(system_update, "fetch_latest_release") as fetch:
        resp = client.get("/system/current-version", headers=_auth_headers(user_token))

    assert resp.status_code == 200
    assert resp.json() == {"current_version": "1.7.5"}
    fetch.assert_not_called()


def test_current_version_exige_login(client):
    assert client.get("/system/current-version").status_code in (401, 403)


def test_version_status_sem_atualizacao_disponivel(client, monkeypatch):
    admin_token = _register_and_login(client, "admin@example.com")
    headers = _auth_headers(admin_token)

    monkeypatch.setattr(system_update.settings, "app_version", "1.0.0")
    fake_release = ReleaseInfo(version="1.0.0", name="v1.0.0", changelog="", published_at=None)
    with patch.object(system_update, "fetch_latest_release", return_value=fake_release):
        resp = client.get("/system/version", headers=headers)

    assert resp.status_code == 200
    body = resp.json()
    assert body["current_version"] == "1.0.0"
    assert body["has_update"] is False


def test_version_status_com_atualizacao_disponivel(client, monkeypatch):
    admin_token = _register_and_login(client, "admin@example.com")
    headers = _auth_headers(admin_token)

    monkeypatch.setattr(system_update.settings, "app_version", "1.0.0")
    fake_release = ReleaseInfo(version="1.4.0", name="v1.4.0", changelog="novidades", published_at=None)
    with patch.object(system_update, "fetch_latest_release", return_value=fake_release):
        resp = client.get("/system/version", headers=headers)

    assert resp.status_code == 200
    body = resp.json()
    assert body["has_update"] is True
    assert body["latest"]["version"] == "1.4.0"


def test_version_status_nao_derruba_quando_github_falha(client, monkeypatch):
    """GitHub fora do ar/rate limit nao pode derrubar a aba -- so nao mostra atualizacao."""
    import httpx

    admin_token = _register_and_login(client, "admin@example.com")
    headers = _auth_headers(admin_token)

    with patch.object(system_update, "fetch_latest_release", side_effect=httpx.HTTPError("boom")):
        resp = client.get("/system/version", headers=headers)

    assert resp.status_code == 200
    assert resp.json()["has_update"] is False


def test_apply_update_bloqueado_quando_auto_update_desligado(client, monkeypatch):
    admin_token = _register_and_login(client, "admin@example.com")
    headers = _auth_headers(admin_token)

    monkeypatch.setattr(system_update, "is_auto_update_enabled", lambda: False)
    resp = client.post("/system/version/apply", headers=headers)

    assert resp.status_code == 403


def test_apply_update_rejeita_sem_versao_mais_nova(client, monkeypatch):
    admin_token = _register_and_login(client, "admin@example.com")
    headers = _auth_headers(admin_token)

    monkeypatch.setattr(system_update, "is_auto_update_enabled", lambda: True)
    monkeypatch.setattr(system_update.settings, "app_version", "2.0.0")
    fake_release = ReleaseInfo(version="2.0.0", name="v2.0.0", changelog="", published_at=None)
    with patch.object(system_update, "fetch_latest_release", return_value=fake_release):
        resp = client.post("/system/version/apply", headers=headers)

    assert resp.status_code == 400


@pytest.fixture(autouse=True)
def _sem_copia_real_do_banco(monkeypatch, tmp_path):
    """A rota copia o banco antes de atualizar; nestes testes isso nao pode tocar no banco de desenvolvimento nem escrever
    fora da pasta temporaria (a copia de verdade tem testes proprios em test_system_update_backup.py)."""
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setattr(system_update, "backup_database", lambda *args, **kwargs: None)


def test_apply_update_dispara_quando_ha_versao_nova_e_auditoria_registrada(client, monkeypatch):
    admin_token = _register_and_login(client, "admin@example.com")
    headers = _auth_headers(admin_token)

    monkeypatch.setattr(system_update, "is_auto_update_enabled", lambda: True)
    monkeypatch.setattr(system_update.settings, "app_version", "1.0.0")
    fake_release = ReleaseInfo(version="1.5.0", name="v1.5.0", changelog="", published_at=None)
    fake_log_path = MagicMock()
    fake_log_path.name = "20260101T000000Z_v1.5.0.log"

    with patch.object(system_update, "fetch_latest_release", return_value=fake_release), patch.object(
        system_update, "apply_update", return_value=fake_log_path
    ) as mocked_apply:
        resp = client.post("/system/version/apply", headers=headers)

    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "started"
    assert body["target_version"] == "1.5.0"
    mocked_apply.assert_called_once_with("1.5.0")

    audit_resp = client.get("/audit", headers=headers)
    actions = [entry["action"] for entry in audit_resp.json()]
    assert "apply_update" in actions


def test_apply_update_nao_admin_e_bloqueado(client, monkeypatch):
    _register_and_login(client, "admin@example.com")  # primeiro usuario vira admin (bootstrap)
    viewer_token = _register_and_login(client, "viewer@example.com", name="Viewer")

    monkeypatch.setattr(system_update, "is_auto_update_enabled", lambda: True)
    resp = client.post("/system/version/apply", headers=_auth_headers(viewer_token))

    assert resp.status_code == 403


class TestProblemaDaAtualizacaoAutomatica:
    def test_desligada_nao_avisa_nada(self, monkeypatch, tmp_path):
        monkeypatch.setenv("ENABLE_AUTO_UPDATE", "false")
        monkeypatch.setenv("DEPLOY_DIR", str(tmp_path))
        assert system_update.auto_update_problem() is None

    def test_ligada_sem_o_socket_do_docker_avisa(self, monkeypatch, tmp_path):
        monkeypatch.setenv("ENABLE_AUTO_UPDATE", "true")
        monkeypatch.setenv("DOCKER_HOST", f"unix://{tmp_path / 'nao-existe.sock'}")
        (tmp_path / "docker-compose.yml").write_text("services: {}")
        monkeypatch.setenv("DEPLOY_DIR", str(tmp_path))
        assert system_update.auto_update_problem() == "sem_socket"

    def test_ligada_com_socket_mas_sem_o_compose_do_servidor_avisa(self, monkeypatch, tmp_path):
        monkeypatch.setenv("ENABLE_AUTO_UPDATE", "true")
        monkeypatch.setenv("DOCKER_HOST", "tcp://docker.interno:2375")
        monkeypatch.setenv("DEPLOY_DIR", str(tmp_path))
        assert system_update.auto_update_problem() == "sem_deploy"

    def test_ligada_e_completa_nao_avisa(self, monkeypatch, tmp_path):
        monkeypatch.setenv("ENABLE_AUTO_UPDATE", "true")
        monkeypatch.setenv("DOCKER_HOST", "tcp://docker.interno:2375")
        (tmp_path / "docker-compose.yml").write_text("services: {}")
        monkeypatch.setenv("DEPLOY_DIR", str(tmp_path))
        assert system_update.auto_update_problem() is None

    def test_o_status_da_versao_traz_o_problema(self, client, monkeypatch):
        admin_token = _register_and_login(client, "admin@example.com")
        monkeypatch.setattr(system_update, "auto_update_problem", lambda: "sem_socket")
        fake_release = ReleaseInfo(version="1.0.0", name="v1.0.0", changelog="", published_at=None)
        with patch.object(system_update, "fetch_latest_release", return_value=fake_release):
            resp = client.get("/system/version", headers=_auth_headers(admin_token))
        assert resp.json()["auto_update_problem"] == "sem_socket"
