"""Completa os dados de demonstracao com o que as telas mais novas precisam.

Roda depois do seed_demo.py, no banco temporario da demonstracao (run_demo.py precisa estar rodando). Cria pessoas,
grupos, pastas dentro de colecoes, um relatorio em varias pastas, permissoes por relatorio e por conta, o horario de um
relatorio, funcoes de RLS de um modelo, assinaturas e alertas. Tudo ficticio, nenhum e-mail sai da maquina.

Uso: python docs/demo/seed_extra.py"""

import json
import sys
import time
import urllib.error
import urllib.request

API = "http://127.0.0.1:8000"
EMAIL = "demo@example.com"
PASSWORD = "DemoSenha123"

PEOPLE = [
    ("Ana Souza", "ana.souza@example.com"),
    ("Bruno Lima", "bruno.lima@example.com"),
    ("Carla Mendes", "carla.mendes@example.com"),
    ("Diego Alves", "diego.alves@example.com"),
    ("Elisa Prado", "elisa.prado@example.com"),
]
GROUP_MEMBERS = {
    "Dados": ["ana.souza@example.com", "bruno.lima@example.com"],
    "Comercial": ["carla.mendes@example.com", "diego.alves@example.com"],
    "Diretoria": ["elisa.prado@example.com"],
}
SUBFOLDERS = {"Comercial": ["Vendas", "Campanhas"], "Financeiro": ["Contabilidade", "Planejamento"], "Operações": ["Atendimento"]}
REPORTS = [
    (1, "Comercial", "Vendas por região"),
    (2, "Comercial", "Funil comercial"),
    (3, "Financeiro", "Resultado mensal"),
    (4, "Financeiro", "Fluxo de caixa"),
    (5, "Operações", "Indicadores de atendimento"),
    (6, "Operações", "SLA e logística"),
]
SCHEDULES = [([0, 1, 2, 3, 4], ["08:00"]), ([0], ["07:30"]), ([4], ["17:00"]), ([0, 2, 4], ["09:00"]), ([1, 3], ["12:30"])]
MEASURES = [("Total de vendas", ">", 100000), ("Margem", "<", 0.15), ("Caixa final", "<", 50000), ("SLA cumprido", "<", 0.9)]

token = None

# Consumo da IA ficticio: (e-mail, perguntas, tokens de entrada por pergunta, tokens de saida por pergunta, dolares por pergunta)
AI_USAGE = [
    ("demo@example.com", 18, 2400, 520, 0.0081),
    ("ana.souza@example.com", 42, 3100, 700, 0.0102),
    ("bruno.lima@example.com", 27, 2800, 610, 0.0093),
    ("carla.mendes@example.com", 13, 2200, 480, 0.0074),
    ("diego.alves@example.com", 9, 2500, 560, 0.0085),
    ("elisa.prado@example.com", 5, 2000, 450, 0.0068),
]


def seed_ai_usage():
    """Grava linhas de consumo da IA direto no banco temporario da demonstracao: o consumo so nasce quando alguem
    usa o chat com uma chave de verdade, e a demonstracao nao tem chave."""
    import os
    import random
    import sqlite3
    import tempfile
    from datetime import datetime, timedelta, timezone
    from pathlib import Path

    demo_dir = Path(os.environ.get("DEMO_DIR") or Path(tempfile.gettempdir()) / "bihoster-demo")
    connection = sqlite3.connect(demo_dir / "demo.db")
    sorteio = random.Random(7)
    agora = datetime.now(timezone.utc)
    linhas = []
    for email, perguntas, entrada, saida, custo in AI_USAGE:
        for _ in range(perguntas):
            quando = agora - timedelta(days=sorteio.randint(0, 25), hours=sorteio.randint(0, 20))
            linhas.append(
                (
                    quando.strftime("%Y-%m-%d %H:%M:%S.%f"), email, "openrouter", "anthropic/claude-sonnet-4.5",
                    sorteio.randint(1, 2), entrada + sorteio.randint(-300, 300), saida + sorteio.randint(-80, 80), custo,
                )
            )
    connection.executemany(
        "INSERT INTO ai_usage (created_at, user_email, provider, model, llm_calls, input_tokens, output_tokens, cost_usd) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        linhas,
    )
    connection.commit()
    connection.close()


def call(method: str, path: str, body=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    request = urllib.request.Request(API + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            raw = response.read()
            return response.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as error:
        raw = error.read().decode("utf-8", "replace")
        try:
            return error.code, json.loads(raw)
        except ValueError:
            return error.code, raw


def must(status: int, what: str, detail=None):
    if status >= 300:
        print(f"ERRO em {what}: HTTP {status} {str(detail)[:200]}")
        sys.exit(1)


def register(name: str, email: str):
    # O cadastro tem limite de 5 por minuto: espera e tenta de novo
    for _ in range(6):
        status, detail = call("POST", "/auth/register", {"name": name, "email": email, "password": PASSWORD})
        if status != 429:
            must(status, f"cadastro de {email}", detail)
            return
        time.sleep(15)
    must(429, f"cadastro de {email}")


def main():
    global token
    status, data = call("POST", "/auth/login", {"email": EMAIL, "password": PASSWORD})
    must(status, "login da demonstracao", data)
    token = data["access_token"]

    for name, email in PEOPLE:
        register(name, email)
    people = {user["email"]: user["id"] for user in call("GET", "/users/")[1]}

    groups = {group["name"]: group["id"] for group in call("GET", "/groups/")[1]}
    for name in GROUP_MEMBERS:
        status, data = call("POST", "/groups/", {"name": name})
        must(status, f"grupo {name}", data)
        groups[name] = data["id"]
    for group, emails in GROUP_MEMBERS.items():
        for email in emails:
            status, data = call("POST", f"/groups/{groups[group]}/members", {"email": email})
            must(status, f"{email} no grupo {group}", data)

    folders = {workspace["name"]: workspace["id"] for workspace in call("GET", "/workspaces/")[1]}
    for parent, names in SUBFOLDERS.items():
        for name in names:
            status, data = call("POST", "/workspaces/", {"name": name, "parent_id": folders[parent], "everyone_can_view": True})
            must(status, f"pasta {name}", data)
            folders[name] = data["id"]

    # Relatorios em varias pastas
    for report_id, owner, extra in [(1, "Comercial", ["Vendas", "Campanhas"]), (2, "Comercial", ["Vendas"]), (3, "Financeiro", ["Planejamento"])]:
        body = {"collection_ids": [folders[owner]] + [folders[name] for name in extra]}
        must(*call("PUT", f"/workspaces/{folders[owner]}/reports/{report_id}/folders", body)[:1], f"pastas do relatorio {report_id}")

    # Permissoes por relatorio e por conta do Power BI
    grants = [
        (1, "group", groups["Comercial"], "exportar"),
        (1, "group", groups["Dados"], "gerenciar"),
        (1, "user", people["elisa.prado@example.com"], "ver"),
        (3, "group", groups["Diretoria"], "exportar"),
        (3, "user", people["ana.souza@example.com"], "gerenciar"),
    ]
    for report_id, kind, subject_id, preset in grants:
        status, data = call("PUT", f"/access-panel/report/{report_id}/{kind}/{subject_id}", {"preset": preset})
        must(status, f"acesso ao relatorio {report_id}", data)
    for kind, subject_id in [("group", groups["Dados"]), ("user", people["bruno.lima@example.com"])]:
        status, data = call("PUT", f"/access-panel/connection/1/{kind}/{subject_id}", {"preset": "sincronizar"})
        must(status, "permissao da conta", data)

    # Horario de acesso do relatorio 1
    ranges = [{"days": [0, 1, 2, 3, 4], "start": "07:00", "end": "19:00"}, {"days": [5], "start": "08:00", "end": "12:00"}]
    must(*call("PUT", "/access-schedules/reports/1", {"ranges": ranges})[:1], "horario do relatorio")

    # Funcoes de RLS do modelo de vendas
    datasets = call("GET", "/catalog/datasets")[1]["items"]
    sales = next(item for item in datasets if "venda" in item["name"])
    roles = [
        {"group_id": groups["Comercial"], "user_id": None, "pbi_role": "Regional Sul"},
        {"group_id": groups["Diretoria"], "user_id": None, "pbi_role": "Todas as regioes"},
        {"group_id": None, "user_id": people["ana.souza@example.com"], "pbi_role": "Regional Norte"},
    ]
    must(*call("PUT", f"/catalog/datasets/{sales['id']}/security", {"rls_shared_by_roles": False, "grants": roles})[:1], "funcoes de RLS")

    # SMTP de mentira: so libera a criacao de assinaturas, o servidor nao existe
    smtp = {
        "smtp_host": "smtp.demo.invalid", "smtp_port": 587, "smtp_security": "starttls", "smtp_username": "demo",
        "smtp_password": "demo", "smtp_from_email": "relatorios@example.com", "smtp_from_name": "BIHoster Demo",
        "email_allowed_domains": "example.com",
    }
    must(*call("PUT", "/settings/email/", smtp)[:1], "SMTP de mentira")

    recipients = [email.split("@")[0] + "@example.com" for _, email in PEOPLE]
    for index in range(27):
        report_id, owner, name = REPORTS[index % len(REPORTS)]
        days, times = SCHEDULES[index % len(SCHEDULES)]
        person = PEOPLE[index % len(PEOPLE)][0].split()[0]
        body = {
            "name": f"{name} para {person}", "recipients": [recipients[index % len(recipients)]],
            "format": "PDF" if index % 3 else "PNG", "days": days, "times": times,
            "timezone": "America/Sao_Paulo", "enabled": index % 7 != 0,
        }
        status, data = call("POST", f"/workspaces/{folders[owner]}/reports/{report_id}/subscriptions", body)
        must(status, f"assinatura {index + 1}", data)

    for index in range(9):
        report_id, owner, name = REPORTS[index % len(REPORTS)]
        measure, condition, threshold = MEASURES[index % len(MEASURES)]
        body = {
            "name": f"{measure} em {name}", "measure_name": measure, "condition": condition, "threshold": threshold,
            "recipients": [recipients[index % len(recipients)]], "check_interval_minutes": 60, "cooldown_hours": 24,
            "enabled": index % 4 != 0,
        }
        status, data = call("POST", f"/workspaces/{folders[owner]}/reports/{report_id}/alerts", body)
        must(status, f"alerta {index + 1}", data)

    # Aberturas de relatorio, para a tabela de aberturas por hora do Cache ter linhas
    for report_id, owner, _ in REPORTS:
        call("GET", f"/workspaces/{folders[owner]}/powerbi/reports/{report_id}/embed")

    seed_ai_usage()

    print("Dados extras criados: 5 pessoas, 3 grupos, 5 pastas, 27 assinaturas, 9 alertas e o consumo da IA.")


if __name__ == "__main__":
    main()
