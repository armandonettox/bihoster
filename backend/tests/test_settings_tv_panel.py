"""A tela /painel (onde a TV digita o codigo) e personalizavel em Administracao > Marca: textos, cor e imagem de fundo.
Nulo ou vazio significa "usar o padrao da interface"; a rota GET e publica porque a tela abre sem login."""

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32
CAMPOS_DE_TEXTO = ("tv_panel_title", "tv_panel_message", "tv_panel_button", "tv_panel_ended_title", "tv_panel_ended_message")


def _headers(client, email: str = "admin@example.com") -> dict:
    client.post("/auth/register", json={"name": "Admin", "email": email, "password": "SenhaForte123"})
    token = client.post("/auth/login", json={"email": email, "password": "SenhaForte123"}).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_por_padrao_nada_do_painel_vem_personalizado(client):
    corpo = client.get("/settings/").json()

    for campo in (*CAMPOS_DE_TEXTO, "tv_panel_bg_color", "tv_panel_bg_url"):
        assert corpo[campo] is None


def test_admin_grava_os_textos_e_a_cor_e_o_get_publico_devolve(client):
    headers = _headers(client)
    dados = {
        "tv_panel_title": "Painel da Best",
        "tv_panel_message": "Digite o codigo que aparece no cadastro da TV.",
        "tv_panel_button": "Entrar",
        "tv_panel_ended_title": "Conexao encerrada",
        "tv_panel_ended_message": "Digite o codigo de novo.",
        "tv_panel_bg_color": "#112233",
    }

    resp = client.put("/settings/", json=dados, headers=headers)

    assert resp.status_code == 200
    anonimo = client.get("/settings/").json()
    for campo, valor in dados.items():
        assert resp.json()[campo] == valor and anonimo[campo] == valor


def test_texto_vazio_volta_ao_padrao_e_a_cor_pode_ser_apagada(client):
    headers = _headers(client)
    client.put("/settings/", json={"tv_panel_title": "Meu painel", "tv_panel_bg_color": "#112233"}, headers=headers)

    resp = client.put("/settings/", json={"tv_panel_title": "   ", "tv_panel_bg_color": None}, headers=headers)

    assert resp.json()["tv_panel_title"] is None and resp.json()["tv_panel_bg_color"] is None


def test_cor_invalida_e_texto_grande_demais_sao_recusados(client):
    headers = _headers(client)

    assert client.put("/settings/", json={"tv_panel_bg_color": "azul"}, headers=headers).status_code == 422
    assert client.put("/settings/", json={"tv_panel_title": "x" * 81}, headers=headers).status_code == 422
    assert client.put("/settings/", json={"tv_panel_message": "x" * 301}, headers=headers).status_code == 422


def test_quem_nao_e_admin_nao_muda_o_painel(client):
    _headers(client)  # o primeiro usuario e o administrador
    outra = _headers(client, "outra@example.com")

    assert client.put("/settings/", json={"tv_panel_title": "X"}, headers=outra).status_code == 403
    assert client.post("/settings/tv-panel-background", files={"file": ("f.png", PNG, "image/png")}, headers=outra).status_code == 403


def test_enviar_e_remover_a_imagem_de_fundo(client):
    headers = _headers(client)

    enviada = client.post("/settings/tv-panel-background", files={"file": ("f.png", PNG, "image/png")}, headers=headers)
    assert enviada.status_code == 200 and enviada.json()["tv_panel_bg_url"].startswith("/static/uploads/")

    removida = client.delete("/settings/tv-panel-background", headers=headers)
    assert removida.status_code == 200 and removida.json()["tv_panel_bg_url"] is None


def test_imagem_de_fundo_so_aceita_formatos_seguros(client):
    headers = _headers(client)

    resp = client.post("/settings/tv-panel-background", files={"file": ("f.svg", b"<svg/>", "image/svg+xml")}, headers=headers)

    assert resp.status_code == 400
