"""Relatorios da tela inicial: todos, recentes e recomendados. O acesso vem sempre das colecoes."""

from datetime import datetime, timedelta, timezone

from app.models.audit_log import AuditLog
from tests.access_helpers import tirar_acesso


def _register_and_login(client, email: str = "admin@example.com") -> tuple[dict, int]:
    client.post("/auth/register", json={"name": email.split("@")[0], "email": email, "password": "SenhaForte123"})
    token = client.post("/auth/login", json={"email": email, "password": "SenhaForte123"}).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    return headers, client.get("/auth/me", headers=headers).json()["id"]


def _connection(client, headers) -> dict:
    return client.post(
        "/powerbi-connections/",
        json={"name": "Conta", "tenant_id": "t1", "client_id": "c1", "client_secret": "s1"},
        headers=headers,
    ).json()


def _workspace(client, headers, name: str) -> dict:
    return client.post("/workspaces/", json={"name": name}, headers=headers).json()


def _report(client, headers, workspace: dict, connection: dict, name: str) -> dict:
    resp = client.post(
        f"/workspaces/{workspace['id']}/reports/",
        json={
            "name": name,
            "powerbi_connection_id": connection["id"],
            "pbi_workspace_id": "pbi-ws-1",
            "pbi_report_id": f"pbi-{name}",
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _utc_naive(minutes_ago: int) -> datetime:
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)).replace(tzinfo=None)


def _view(db_session, user_id: int, report: dict, minutes_ago: int):
    db_session.add(
        AuditLog(
            user_id=user_id,
            workspace_id=report["collection_id"],
            action="view_report",
            entity="report",
            entity_id=str(report["id"]),
            created_at=_utc_naive(minutes_ago),
        )
    )


def _tirar_acesso_do_grupo_padrao(client, admin, workspace: dict):
    grupo_padrao = next(g for g in client.get("/groups/", headers=admin).json() if g["is_default"])
    tirar_acesso(client, admin, workspace["id"], grupo_padrao["id"])


def test_lista_os_relatorios_das_colecoes_que_a_pessoa_ve_em_ordem_de_nome(client):
    admin, _ = _register_and_login(client)
    connection = _connection(client, admin)
    comercial = _workspace(client, admin, "Comercial")
    financeiro = _workspace(client, admin, "Financeiro")
    _report(client, admin, comercial, connection, "Vendas")
    _report(client, admin, financeiro, connection, "Caixa")

    resp = client.get("/home/reports", headers=admin)

    assert resp.status_code == 200
    assert [(r["name"], r["collection_name"]) for r in resp.json()] == [("Caixa", "Financeiro"), ("Vendas", "Comercial")]


def test_relatorio_de_colecao_sem_acesso_nao_aparece(client):
    admin, _ = _register_and_login(client)
    connection = _connection(client, admin)
    secreta = _workspace(client, admin, "Diretoria")
    aberta = _workspace(client, admin, "Comercial")
    _report(client, admin, secreta, connection, "Folha")
    _report(client, admin, aberta, connection, "Vendas")
    _tirar_acesso_do_grupo_padrao(client, admin, secreta)
    outro, _ = _register_and_login(client, "outro@example.com")

    assert [r["name"] for r in client.get("/home/reports", headers=outro).json()] == ["Vendas"]
    assert {r["name"] for r in client.get("/home/reports", headers=admin).json()} == {"Folha", "Vendas"}


def test_relatorio_em_duas_pastas_aparece_uma_vez(client):
    admin, _ = _register_and_login(client)
    connection = _connection(client, admin)
    a = _workspace(client, admin, "A")
    b = _workspace(client, admin, "B")
    report = _report(client, admin, a, connection, "Vendas")
    resp = client.put(
        f"/workspaces/{a['id']}/reports/{report['id']}/folders",
        json={"collection_ids": [a["id"], b["id"]]},
        headers=admin,
    )
    assert resp.status_code == 200, resp.text

    reports = client.get("/home/reports", headers=admin).json()

    assert [r["name"] for r in reports] == ["Vendas"]


def test_sem_login_e_negado(client):
    for rota in ("reports", "recent", "recommended"):
        assert client.get(f"/home/{rota}").status_code == 401


def test_recentes_ordena_pela_abertura_mais_recente_e_nao_repete_relatorio(client, db_session):
    admin, user_id = _register_and_login(client)
    connection = _connection(client, admin)
    ws = _workspace(client, admin, "Comercial")
    a = _report(client, admin, ws, connection, "A")
    b = _report(client, admin, ws, connection, "B")
    _report(client, admin, ws, connection, "C")

    # a aberto ha muito tempo e ha pouco, b no meio, c nunca
    _view(db_session, user_id, a, 500)
    _view(db_session, user_id, b, 100)
    _view(db_session, user_id, a, 5)
    db_session.commit()

    resp = client.get("/home/recent", headers=admin)

    assert [r["id"] for r in resp.json()] == [a["id"], b["id"]]


def test_recentes_nao_degrada_quando_um_relatorio_e_aberto_muitas_vezes(client, db_session):
    admin, user_id = _register_and_login(client)
    connection = _connection(client, admin)
    ws = _workspace(client, admin, "Comercial")
    a, b, c = (_report(client, admin, ws, connection, nome) for nome in "ABC")

    _view(db_session, user_id, b, 300)
    _view(db_session, user_id, c, 200)
    for i in range(60):
        _view(db_session, user_id, a, 100 - i // 2)
    db_session.commit()

    resp = client.get("/home/recent", headers=admin)

    assert [r["id"] for r in resp.json()] == [a["id"], c["id"], b["id"]]


def test_recentes_so_mostra_as_aberturas_da_propria_pessoa(client, db_session):
    admin, admin_id = _register_and_login(client)
    connection = _connection(client, admin)
    ws = _workspace(client, admin, "Comercial")
    a = _report(client, admin, ws, connection, "A")
    outro, _ = _register_and_login(client, "outro@example.com")
    _view(db_session, admin_id, a, 5)
    db_session.commit()

    assert client.get("/home/recent", headers=outro).json() == []


def test_recentes_descarta_relatorio_que_a_pessoa_perdeu_o_acesso(client, db_session):
    admin, _ = _register_and_login(client)
    connection = _connection(client, admin)
    ws = _workspace(client, admin, "Diretoria")
    report = _report(client, admin, ws, connection, "Folha")
    outro, outro_id = _register_and_login(client, "outro@example.com")
    _view(db_session, outro_id, report, 5)
    db_session.commit()
    assert [r["id"] for r in client.get("/home/recent", headers=outro).json()] == [report["id"]]

    _tirar_acesso_do_grupo_padrao(client, admin, ws)

    assert client.get("/home/recent", headers=outro).json() == []


def test_recomendado_poe_os_mais_abertos_primeiro_e_completa_com_os_mais_novos(client, db_session):
    admin, admin_id = _register_and_login(client)
    _, outro_id = _register_and_login(client, "outro@example.com")
    connection = _connection(client, admin)
    ws = _workspace(client, admin, "Comercial")
    a, b, c = (_report(client, admin, ws, connection, nome) for nome in "ABC")

    # b: 3 aberturas, a: 1 abertura, c: nenhuma
    _view(db_session, admin_id, b, 10)
    _view(db_session, outro_id, b, 20)
    _view(db_session, outro_id, b, 30)
    _view(db_session, admin_id, a, 15)
    db_session.commit()

    resp = client.get("/home/recommended", headers=admin)

    assert [r["id"] for r in resp.json()] == [b["id"], a["id"], c["id"]]


def test_recomendado_ignora_aberturas_com_mais_de_30_dias(client, db_session):
    admin, admin_id = _register_and_login(client)
    connection = _connection(client, admin)
    ws = _workspace(client, admin, "Comercial")
    a = _report(client, admin, ws, connection, "A")
    b = _report(client, admin, ws, connection, "B")
    # a foi muito aberto, mas ha 40 dias; b uma vez agora
    for _ in range(5):
        _view(db_session, admin_id, a, 40 * 24 * 60)
    _view(db_session, admin_id, b, 10)
    db_session.commit()

    resp = client.get("/home/recommended", headers=admin)

    assert [r["id"] for r in resp.json()] == [b["id"], a["id"]]


def test_recomendado_sem_historico_mostra_os_mais_novos_e_respeita_o_limite(client):
    admin, _ = _register_and_login(client)
    connection = _connection(client, admin)
    ws = _workspace(client, admin, "Comercial")
    criados = [_report(client, admin, ws, connection, f"R{i:02d}") for i in range(15)]

    resp = client.get("/home/recommended", headers=admin)

    assert [r["id"] for r in resp.json()] == [r["id"] for r in reversed(criados)][:12]


def test_recomendado_nao_traz_relatorio_sem_acesso(client, db_session):
    admin, admin_id = _register_and_login(client)
    connection = _connection(client, admin)
    secreta = _workspace(client, admin, "Diretoria")
    folha = _report(client, admin, secreta, connection, "Folha")
    for _ in range(3):
        _view(db_session, admin_id, folha, 10)
    db_session.commit()
    _tirar_acesso_do_grupo_padrao(client, admin, secreta)
    outro, _ = _register_and_login(client, "outro@example.com")

    assert client.get("/home/recommended", headers=outro).json() == []


def _same_powerbi_report(client, headers, workspace: dict, connection: dict, name: str, pbi_report: str = "pbi-carteira") -> dict:
    """Cadastra em uma colecao o MESMO relatorio do Power BI (mesmos ids) que ja pode estar em outras."""
    resp = client.post(
        f"/workspaces/{workspace['id']}/reports/",
        json={
            "name": name,
            "powerbi_connection_id": connection["id"],
            "pbi_workspace_id": "pbi-ws-1",
            "pbi_report_id": pbi_report,
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _tres_colecoes_com_o_mesmo_relatorio(client, admin):
    connection = _connection(client, admin)
    diretoria = _workspace(client, admin, "Diretoria")
    comercial = _workspace(client, admin, "Comercial")
    credenciamento = _workspace(client, admin, "Credenciamento")
    return [_same_powerbi_report(client, admin, w, connection, "Carteira") for w in (diretoria, comercial, credenciamento)]


def test_mesmo_relatorio_do_power_bi_em_varias_colecoes_aparece_uma_vez(client):
    admin, _ = _register_and_login(client)
    cadastros = _tres_colecoes_com_o_mesmo_relatorio(client, admin)

    reports = client.get("/home/reports", headers=admin).json()

    assert [r["name"] for r in reports] == ["Carteira"]
    # Sem favorito, quem representa e o cadastro mais antigo
    assert reports[0]["id"] == min(c["id"] for c in cadastros)


def test_relatorios_diferentes_com_o_mesmo_nome_continuam_separados(client):
    admin, _ = _register_and_login(client)
    connection = _connection(client, admin)
    a = _workspace(client, admin, "A")
    b = _workspace(client, admin, "B")
    _same_powerbi_report(client, admin, a, connection, "Custo", pbi_report="pbi-custo-1")
    _same_powerbi_report(client, admin, b, connection, "Custo", pbi_report="pbi-custo-2")

    assert [r["name"] for r in client.get("/home/reports", headers=admin).json()] == ["Custo", "Custo"]


def test_quem_representa_o_relatorio_e_o_cadastro_favoritado(client):
    admin, _ = _register_and_login(client)
    cadastros = _tres_colecoes_com_o_mesmo_relatorio(client, admin)
    favorito = max(c["id"] for c in cadastros)
    assert client.post(f"/favorites/{favorito}", headers=admin).status_code == 201

    reports = client.get("/home/reports", headers=admin).json()

    assert [r["id"] for r in reports] == [favorito]


def test_so_conta_o_cadastro_que_a_pessoa_acessa(client):
    admin, _ = _register_and_login(client)
    connection = _connection(client, admin)
    secreta = _workspace(client, admin, "Diretoria")
    aberta = _workspace(client, admin, "Comercial")
    _same_powerbi_report(client, admin, secreta, connection, "Carteira")
    visivel = _same_powerbi_report(client, admin, aberta, connection, "Carteira")
    _tirar_acesso_do_grupo_padrao(client, admin, secreta)
    outro, _ = _register_and_login(client, "outro@example.com")

    reports = client.get("/home/reports", headers=outro).json()

    # A pessoa sem acesso a Diretoria ve o cadastro da Comercial, nunca o da outra colecao
    assert [(r["id"], r["collection_name"]) for r in reports] == [(visivel["id"], "Comercial")]


def test_recentes_une_as_aberturas_do_mesmo_relatorio_em_varias_colecoes(client, db_session):
    admin, user_id = _register_and_login(client)
    cadastros = _tres_colecoes_com_o_mesmo_relatorio(client, admin)
    outro = _same_powerbi_report(client, admin, _workspace(client, admin, "Outra"), _connection(client, admin), "Caixa", "pbi-caixa")
    _view(db_session, user_id, cadastros[0], minutes_ago=30)
    _view(db_session, user_id, cadastros[2], minutes_ago=5)
    _view(db_session, user_id, outro, minutes_ago=10)
    db_session.commit()

    recent = client.get("/home/recent", headers=admin).json()

    assert [r["name"] for r in recent] == ["Carteira", "Caixa"]


def test_recomendado_soma_as_aberturas_do_mesmo_relatorio_em_varias_colecoes(client, db_session):
    admin, user_id = _register_and_login(client)
    cadastros = _tres_colecoes_com_o_mesmo_relatorio(client, admin)
    outro = _same_powerbi_report(client, admin, _workspace(client, admin, "Outra"), _connection(client, admin), "Caixa", "pbi-caixa")
    # Cada cadastro de Carteira teve 1 abertura (3 no total); Caixa teve 2
    for cadastro in cadastros:
        _view(db_session, user_id, cadastro, minutes_ago=10)
    _view(db_session, user_id, outro, minutes_ago=10)
    _view(db_session, user_id, outro, minutes_ago=20)
    db_session.commit()

    recommended = client.get("/home/recommended", headers=admin).json()

    assert [r["name"] for r in recommended] == ["Carteira", "Caixa"]
