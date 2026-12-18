"""Tira as imagens do historico de versoes a partir da demonstracao local, com dados ficticios.

Compila o frontend, sobe a demonstracao (Power BI de mentira, dados de seed_demo.py e seed_extra.py), fotografa as telas
da lista SHOTS com o Chrome sem janela e grava cada uma em backend/app/changelog/img/ como JPG de 1000 px de largura.
No fim monta uma folha de miniaturas para conferir tudo de uma vez e desliga o que ligou.

Precisa de: pip install playwright pillow, do Chrome instalado e das portas 8000 e 5180 livres.

Uso (a partir de qualquer pasta):
    python docs/demo/capturar_imagens.py                  # todas as imagens
    python docs/demo/capturar_imagens.py --so permissoes-do-relatorio,pastas-na-colecao
    python docs/demo/capturar_imagens.py --listar         # mostra as imagens e a versao de cada uma
    python docs/demo/capturar_imagens.py --sem-compilar   # usa o frontend/dist que ja existe
    python docs/demo/capturar_imagens.py --manter         # deixa a demonstracao ligada no fim

Tela nova ou mudada: acrescente uma entrada em SHOTS (nome do arquivo, versao e a funcao que chega na tela)."""

import argparse
import os
import shutil
import socket
import subprocess
import sys
import json
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEMO = Path(__file__).resolve().parent
IMG_DIR = ROOT / "backend" / "app" / "changelog" / "img"
WEB = "http://localhost:5180"
API_PORT, WEB_PORT = 8000, 5180
EMAIL, PASSWORD = "demo@example.com", "DemoSenha123"
WIDTH = 1000


def _open_workspace(page):
    page.goto(WEB + "/catalog")
    page.wait_for_timeout(1200)
    page.get_by_text("Workspace demo-wor").first.click()
    page.wait_for_timeout(2200)


def _open_report_panel(page):
    _open_workspace(page)
    page.locator("tr", has_text="Vendas por região").first.get_by_role("button", name="Compartilhar").click()
    page.wait_for_timeout(1800)


def _open_models_tab(page):
    _open_workspace(page)
    page.get_by_role("button", name="Modelos semânticos").click()
    page.wait_for_timeout(1000)


def _open_admin(page, tab):
    page.goto(WEB + "/settings")
    page.wait_for_timeout(1500)
    # A aba tem um icone com texto (nome do Material Symbols): o nome acessivel e so o rotulo
    page.get_by_role("tab", name=tab, exact=True).click()
    page.wait_for_timeout(1200)


def shot_workspaces(page):
    page.goto(WEB + "/catalog")
    page.wait_for_timeout(1800)


def shot_reports_list(page):
    _open_workspace(page)


def shot_report_permissions(page):
    _open_report_panel(page)


def shot_report_schedule(page):
    _open_report_panel(page)
    page.get_by_text("Horário de acesso do relatório").first.click()
    page.wait_for_timeout(1200)


def shot_folders(page):
    page.goto(WEB + "/")
    page.wait_for_timeout(1500)
    page.get_by_text("Comercial", exact=True).first.click()
    page.wait_for_timeout(2500)


def shot_models_with_roles(page):
    _open_models_tab(page)


def shot_dataset_security(page):
    _open_models_tab(page)
    page.locator("tr", has_text="ds-venda").first.locator("button").last.click()
    page.wait_for_timeout(500)
    # O menu do ultimo item abre perto do rodape e o clique normal acha o botao fora da tela
    page.locator(".kebab-menu-item", has_text="Segurança dos dados").first.evaluate("el => el.click()")
    page.wait_for_timeout(1800)


def shot_power_bi_account(page):
    _open_admin(page, "Geral")


def shot_account_permissions(page):
    _open_admin(page, "Geral")
    page.locator("button[aria-label='Mais opcoes']").last.click()
    page.wait_for_timeout(500)
    page.locator(".kebab-menu-item", has_text="Gerenciar permissões").first.evaluate("el => el.click()")
    page.wait_for_timeout(1800)


def shot_cache_capacity(page):
    _open_admin(page, "Cache e capacidade")


def shot_openings_by_hour(page):
    _open_admin(page, "Cache e capacidade")
    page.get_by_role("button", name="Abrir Aberturas por hora").click()
    page.wait_for_timeout(1800)


def shot_rls_output_switch(page):
    _open_admin(page, "Geral")
    page.get_by_role("button", name="Editar Saída de relatório com RLS").click()
    page.wait_for_timeout(1500)


def shot_paged_subscriptions(page):
    page.goto(WEB + "/subscriptions")
    page.wait_for_timeout(2000)
    page.get_by_label("Linhas por página").select_option("10")
    page.wait_for_timeout(1000)


def shot_title_icons(page):
    page.goto(WEB + "/subscriptions")
    page.wait_for_timeout(2000)


def shot_titles_standard(page):
    page.goto(WEB + "/catalog")
    page.wait_for_timeout(2500)


def shot_paged_audit(page):
    page.goto(WEB + "/audit")
    page.wait_for_timeout(2500)
    page.get_by_label("Linhas por página").select_option("10")
    page.wait_for_timeout(1500)


def shot_paged_reports(page):
    _open_workspace(page)
    page.get_by_label("Linhas por página").scroll_into_view_if_needed()
    page.wait_for_timeout(600)


def shot_ai_usage(page):
    _open_admin(page, "IA")
    page.get_by_role("button", name="Abrir Consumo da IA").click()
    page.wait_for_timeout(1800)


def shot_sync_window(page):
    _open_admin(page, "Geral")
    page.get_by_role("button", name="Sincronizar", exact=True).first.click()
    page.wait_for_timeout(800)
    page.get_by_label("Só os que eu escolher").check()
    page.wait_for_timeout(1500)


def shot_home_accents(page):
    page.goto(WEB + "/")
    page.wait_for_timeout(2500)


def shot_report_collections(page):
    _open_workspace(page)


def shot_admin_icons(page):
    _open_admin(page, "Geral")


def shot_admin_sem_homepage(page):
    _open_admin(page, "Geral")


def _api(method, path, body=None, token=None, headers=None):
    """Chama a API da demonstracao direto (sem o navegador), para montar o que a foto precisa mostrar."""
    request = urllib.request.Request(
        f"http://127.0.0.1:{API_PORT}{path}",
        data=json.dumps(body).encode("utf-8") if body is not None else None,
        method=method,
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {}), **(headers or {})},
    )
    with urllib.request.urlopen(request, timeout=15) as response:
        raw = response.read()
    return json.loads(raw) if raw else None


def _admin_token():
    return _api("POST", "/auth/login", {"email": EMAIL, "password": PASSWORD})["access_token"]


CHROME_WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
SMART_TV = "Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/7.0 Chrome/94.0 TV Safari/537.36"
_tv_ids = {}


def _make_tvs():
    """Duas TVs: a da recepcao com dois aparelhos em exibicao e a da sala de reunioes que nunca foi conectada."""
    if _tv_ids:
        return
    token = _admin_token()
    sala = _api("POST", "/tvs", {"name": "Sala de reuniões"}, token)
    recepcao = _api("POST", "/tvs", {"name": "TV da recepção"}, token)
    code = _api("GET", f"/tvs/{recepcao['id']}/code", token=token)["code"]
    # O primeiro aparelho segura a tela acesa (video tocando); o segundo teve o video recusado pela TV
    for agent, keep_awake in ((CHROME_WINDOWS, "playing"), (SMART_TV, "blocked")):
        connected = _api("POST", "/tv-player/connect", {"code": code}, headers={"User-Agent": agent})
        _api("POST", "/tv-player/heartbeat", {"item_id": None, "keep_awake": keep_awake}, token=connected["token"])
    _tv_ids.update(sala=sala["id"], recepcao=recepcao["id"])


def shot_tv_list_status(page):
    _make_tvs()
    page.goto(WEB + "/tv")
    page.wait_for_selector(".tv-card")
    page.wait_for_timeout(1200)


def _open_tv_menu_option(page, option):
    """Abre o menu de tres pontinhos do topo da TV e escolhe uma opcao (acesso, aparelhos e permissoes ficam em janelas)."""
    page.locator(".tv-head-row").get_by_role("button", name="Mais opções").click()
    page.get_by_role("button", name=option).click()
    page.get_by_role("dialog").wait_for()


def shot_tv_devices(page):
    _make_tvs()
    page.goto(WEB + f"/tv/{_tv_ids['recepcao']}")
    page.get_by_role("heading", name="Prévia da TV").wait_for()
    _open_tv_menu_option(page, "Aparelhos conectados")
    page.wait_for_timeout(1500)


def shot_brand_tv_panel(page):
    _open_admin(page, "Marca")
    page.get_by_role("button", name="Editar Painel de TV").click()
    page.wait_for_selector("#tv-panel-title")
    page.fill("#tv-panel-title", "Painel de TV da Best")
    page.fill("#tv-panel-message", "Digite o código que aparece no cadastro da sua TV.")
    page.fill("#tv-panel-button", "Entrar")
    page.fill("#tv-panel-bg-color", "#252D65")
    page.wait_for_timeout(800)


def shot_tv_panel(page):
    token = _admin_token()
    _api(
        "PUT",
        "/settings/",
        {
            "tv_panel_title": "Painel de TV da Best",
            "tv_panel_message": "Digite o código que aparece no cadastro da sua TV.",
            "tv_panel_button": "Entrar",
            "tv_panel_bg_color": "#252D65",
        },
        token,
    )
    page.evaluate("() => localStorage.removeItem('tv_token')")
    page.goto(WEB + "/painel")
    page.wait_for_selector("input[aria-label='Código de acesso']")
    page.fill("input[aria-label='Código de acesso']", "482915")
    page.wait_for_timeout(1200)


_tv_image_state = {}


def _make_tv_images():
    """Uma TV com duas paginas em imagem (a segunda de outro relatorio) e uma ao vivo. O backend baixa as imagens em segundo
    plano do Power BI de mentira; espera ate elas ficarem prontas."""
    if _tv_image_state:
        return
    token = _admin_token()
    reports = _api("GET", "/tvs/available-reports", token=token)
    assert len(reports) >= 2, "a demonstracao precisa de pelo menos dois relatorios"
    tv = _api("POST", "/tvs", {"name": "Painel da diretoria"}, token)
    items = [
        {"kind": "report_page", "seconds": 20, "report_id": reports[0]["id"], "page_name": "ReportSection1", "display_mode": "image"},
        {"kind": "report_page", "seconds": 20, "report_id": reports[1]["id"], "page_name": "ReportSection1", "display_mode": "image"},
        {"kind": "report_page", "seconds": 30, "report_id": reports[0]["id"], "page_name": "ReportSection1", "display_mode": "live"},
    ]
    _api("PUT", f"/tvs/{tv['id']}/items", {"items": items}, token)
    for _ in range(40):
        detail = _api("GET", f"/tvs/{tv['id']}", token=token)
        states = [i["image_state"] for i in detail["items"] if i["display_mode"] == "image"]
        if states and all(state == "ready" for state in states):
            break
        time.sleep(1)
    else:
        raise RuntimeError("as imagens da TV nao ficaram prontas a tempo")
    _tv_image_state.update(id=tv["id"], code=_api("GET", f"/tvs/{tv['id']}/code", token=token)["code"])


def shot_tv_images_editor(page):
    _make_tv_images()
    page.goto(WEB + f"/tv/{_tv_image_state['id']}")
    page.get_by_role("heading", name="Programação").wait_for()
    page.get_by_role("heading", name="Programação").evaluate("el => el.scrollIntoView({block: 'start'})")
    page.wait_for_selector(".tv-image-status-ok")
    page.wait_for_timeout(1200)


def shot_tv_images_player(page):
    _make_tv_images()
    connected = _api("POST", "/tv-player/connect", {"code": _tv_image_state["code"]})
    page.goto(WEB + "/painel")
    page.evaluate("(t) => localStorage.setItem('tv_token', t)", connected["token"])
    page.goto(WEB + "/painel")
    page.wait_for_selector("img.tv-player-image")
    page.wait_for_timeout(1500)


_tv_live = {}


def _make_tv_live():
    """A TV das imagens com um aparelho em exibicao, que informa qual item esta mostrando (o primeiro, uma pagina em imagem)."""
    _make_tv_images()
    if _tv_live:
        return
    token = _admin_token()
    tv_id = _tv_image_state["id"]
    detail = _api("GET", f"/tvs/{tv_id}", token=token)
    code = _api("GET", f"/tvs/{tv_id}/code", token=token)["code"]
    connected = _api("POST", "/tv-player/connect", {"code": code}, headers={"User-Agent": SMART_TV})
    _api("POST", "/tv-player/heartbeat", {"item_id": detail["items"][0]["id"]}, token=connected["token"])
    _tv_live["token"] = connected["token"]


def _open_tv_editor_with_preview(page):
    _make_tv_live()
    page.goto(WEB + f"/tv/{_tv_image_state['id']}")
    page.get_by_role("heading", name="Prévia da TV").wait_for()


def shot_tv_preview_live(page):
    _open_tv_editor_with_preview(page)
    page.wait_for_selector(".tv-preview-media")
    page.wait_for_timeout(1500)


def shot_tv_preview_simulation(page):
    _open_tv_editor_with_preview(page)
    page.get_by_role("button", name="Simulação").click()
    page.wait_for_selector(".tv-preview-media")
    page.wait_for_timeout(1500)


def shot_tv_menu(page):
    _open_tv_editor_with_preview(page)
    page.locator(".tv-head-row").get_by_role("button", name="Mais opções").click()
    page.wait_for_timeout(600)


def shot_tv_add_and_save(page):
    """O tempo de um item mudado em Editar (aparece a barra de salvar flutuante) e a janela do + Adicionar aberta."""
    _open_tv_editor_with_preview(page)
    page.locator(".tv-item").first.get_by_role("button", name="Mais opções").click()
    page.get_by_role("button", name="Editar", exact=True).click()
    page.get_by_label("Tempo na tela (segundos)").fill("15")
    page.get_by_role("button", name="Salvar").click()
    page.get_by_role("button", name="Adicionar", exact=True).click()
    page.get_by_role("dialog").wait_for()
    page.wait_for_selector(".floating-save-bar")
    page.wait_for_timeout(800)


def shot_cache_tv_images(page):
    _open_admin(page, "Cache e capacidade")
    page.get_by_role("button", name="Editar Imagens da TV").click()
    page.wait_for_selector("#tv-image-minutes")
    page.wait_for_timeout(800)


def shot_home_reports(page):
    page.goto(WEB + "/")
    page.wait_for_selector(".report-icon-card")
    page.wait_for_timeout(1800)


def _open_first_report_menu(page):
    page.goto(WEB + "/")
    page.wait_for_selector(".report-icon-card")
    page.wait_for_timeout(1500)
    page.locator(".report-icon-card").first.get_by_role("button", name="Mais opções").click()
    page.wait_for_timeout(500)


def shot_home_report_menu(page):
    _open_first_report_menu(page)


def shot_home_manage_access(page):
    _open_first_report_menu(page)
    page.locator(".kebab-menu-item", has_text="Gerenciar acesso").first.evaluate("el => el.click()")
    page.wait_for_selector(".rpt-entry")
    page.locator(".rpt-entry select").first.select_option(label="Personalizar…")
    page.wait_for_selector(".rpt-custom-section")
    page.locator(".rpt-help-trigger").hover()
    page.wait_for_timeout(1200)


def _open_subscriptions_drawer(page):
    page.goto(WEB + "/")
    page.wait_for_selector(".report-icon-card")
    page.locator(".report-icon-card").first.click()
    page.wait_for_timeout(3000)
    page.get_by_label("Mostrar barra superior").click()
    page.wait_for_timeout(500)
    page.get_by_role("button", name="Assinar").click()
    page.wait_for_selector(".sub-item")
    page.wait_for_timeout(800)


def shot_subscription_list(page):
    _open_subscriptions_drawer(page)
    page.locator(".sub-item-toggle").first.click()
    page.wait_for_timeout(600)


def shot_subscription_type(page):
    _open_subscriptions_drawer(page)
    page.get_by_role("button", name="Nova assinatura").click()
    page.wait_for_selector(".sub-type-card")
    page.wait_for_timeout(500)


def shot_subscription_new(page):
    _open_subscriptions_drawer(page)
    page.get_by_role("button", name="Nova assinatura").click()
    page.get_by_role("button", name="Padrão").click()
    page.get_by_placeholder("Insira os endereços de e-mail").fill("pessoa@example.com, ana@example.com, x@")
    page.keyboard.press("Tab")
    page.wait_for_timeout(600)


def shot_subscription_more_options(page):
    _open_subscriptions_drawer(page)
    page.get_by_role("button", name="Nova assinatura").click()
    page.get_by_role("button", name="Padrão").click()
    page.get_by_placeholder("Insira os endereços de e-mail").fill("pessoa@example.com,")
    page.get_by_role("button", name="Mais opções").click()
    page.locator(".sub-drawer .rpt-drawer-body").evaluate("el => el.scrollTop = el.scrollHeight")
    page.wait_for_timeout(600)


def shot_subscription_monthly(page):
    _open_subscriptions_drawer(page)
    page.get_by_role("button", name="Nova assinatura").click()
    page.get_by_role("button", name="Padrão").click()
    page.get_by_placeholder("Insira os endereços de e-mail").fill("pessoa@example.com,")
    page.get_by_label("Frequência").select_option("monthly")
    page.get_by_label("Dia do mês").select_option("10")
    page.locator(".sub-drawer .rpt-drawer-body").evaluate("el => el.scrollTop = el.scrollHeight * 0.45")
    page.wait_for_timeout(600)


def shot_subscription_ia_e_acesso(page):
    _open_subscriptions_drawer(page)
    page.get_by_role("button", name="Nova assinatura").click()
    page.get_by_role("button", name="Padrão").click()
    page.get_by_placeholder("Insira os endereços de e-mail").fill("pessoa@example.com,")
    page.get_by_label("Frequência").select_option("after_refresh")
    page.get_by_role("button", name="Mais opções").click()
    page.locator(".sub-drawer .rpt-drawer-body").evaluate("el => el.scrollTop = el.scrollHeight")
    page.wait_for_timeout(600)


def _open_alerts_drawer(page):
    page.goto(WEB + "/")
    page.wait_for_selector(".report-icon-card")
    page.locator(".report-icon-card").first.click()
    page.wait_for_timeout(3000)
    page.get_by_label("Mostrar barra superior").click()
    page.wait_for_timeout(500)
    page.get_by_role("button", name="Alertas").click()
    page.wait_for_selector(".alr-tab")
    page.wait_for_timeout(800)


def _alert_create_tab(page):
    page.get_by_role("tab", name="Criar alerta").click()
    page.wait_for_function("document.querySelectorAll('#alr-visual option').length > 1")
    page.locator("#alr-visual").select_option(index=1)
    page.wait_for_timeout(400)


def shot_alert_create(page):
    _open_alerts_drawer(page)
    _alert_create_tab(page)


def shot_alert_beside_report(page):
    _open_alerts_drawer(page)
    page.get_by_role("tab", name="Criar alerta").click()
    page.wait_for_function("document.querySelectorAll('#alr-visual option').length > 1")
    page.wait_for_timeout(400)


def shot_alert_footer_menu(page):
    shot_alert_beside_report(page)
    page.get_by_role("button", name="Mais opções do rodapé").click()
    page.wait_for_timeout(300)


def shot_alert_help(page):
    shot_alert_beside_report(page)
    page.get_by_role("button", name="Ajuda sobre alertas").click()
    page.wait_for_selector(".alr-help")
    page.wait_for_timeout(300)


def shot_alert_manage(page):
    _open_alerts_drawer(page)
    _alert_create_tab(page)
    page.get_by_role("button", name="Criar", exact=True).click()
    page.wait_for_selector(".alr-card-open")
    page.wait_for_timeout(600)
    page.get_by_role("radio", name="Torna-se").check()
    page.get_by_label("Condição").select_option("between")
    page.get_by_label("Mín").fill("100000")
    page.get_by_label("Máx").fill("500000")
    page.wait_for_timeout(600)


def shot_alert_check_now(page):
    # Usa o alerta de exemplo que a demonstracao ja traz: criar um alerta aqui trava, porque o Power BI de mentira nao
    # responde a leitura dos filtros do relatorio (getAlertFilters)
    _open_alerts_drawer(page)
    page.get_by_role("tab", name="Gerenciar alertas").click()
    page.wait_for_selector(".alr-card")
    page.wait_for_timeout(500)
    page.get_by_role("button", name="Mais opções", exact=True).first.click()
    page.get_by_role("button", name="Verificar agora").wait_for()
    page.wait_for_timeout(300)


def _make_services():
    """Cadastra dois servicos de exemplo (so enderecos ficticios: o roteador nao existe na demonstracao)."""
    token = _admin_token()
    if _api("GET", "/services/", token=token):
        return
    _api("POST", "/services/", {
        "name": "n8n", "slug": "n8n", "upstream_url": "http://n8n:5678", "icon": "account_tree",
        "description": "Automação de fluxos", "open_in_new_tab": True, "public_paths": ["/webhook", "/webhook-test"],
    }, token=token)
    _api("POST", "/services/", {
        "name": "Grafana", "slug": "grafana", "upstream_url": "http://grafana:3000", "icon": "monitoring",
        "description": "Painéis de monitoramento", "open_in_new_tab": False,
    }, token=token)


def _grant_service_access():
    """Da acesso ao Grafana a um grupo da demonstracao, para o painel de permissoes aparecer com alguem na lista."""
    token = _admin_token()
    grafana = next(s for s in _api("GET", "/services/", token=token) if s["slug"] == "grafana")
    # A busca ignora texto vazio e ja deixa de fora o grupo de administradores
    grupos = [s for s in _api("GET", "/access-panel/subjects?q=a", token=token) if s["kind"] == "group"]
    if not grupos:
        raise SystemExit("A demonstracao nao tem grupo para receber o acesso de exemplo ao servico")
    if grupos:
        _api("PUT", f"/access-panel/service/{grafana['id']}/group/{grupos[0]['id']}", {"permissions": ["servico.acessar"]}, token=token)


def shot_services_launcher(page):
    _make_services()
    page.goto(WEB + "/")
    page.wait_for_timeout(1800)
    page.get_by_role("button", name="Serviços", exact=True).click()
    page.get_by_role("button", name="Ver todos").wait_for()
    page.wait_for_timeout(300)


def shot_services_all(page):
    _make_services()
    page.goto(WEB + "/services")
    page.wait_for_timeout(1500)


def shot_services_admin(page):
    _make_services()
    _open_admin(page, "Serviços")
    page.get_by_text("Abre em nova aba").first.wait_for()
    page.wait_for_timeout(300)


def shot_services_permissions(page):
    _make_services()
    _grant_service_access()
    _open_admin(page, "Serviços")
    page.get_by_role("button", name="Mais opções", exact=True).first.click()
    page.get_by_role("button", name="Gerenciar permissões").click()
    page.wait_for_timeout(1800)


def shot_updates_auto_warning(page):
    """Atualizacao automatica ligada sem o socket do Docker: a aba avisa o que falta (o ambiente da demonstracao faz isso)."""
    _open_admin(page, "Atualizações")
    page.get_by_role("alert").wait_for()
    page.wait_for_timeout(300)


def shot_alert_change(page):
    _open_alerts_drawer(page)
    _alert_create_tab(page)
    page.get_by_role("button", name="Criar", exact=True).click()
    page.wait_for_selector(".alr-card-open")
    page.wait_for_timeout(600)
    page.get_by_label("Quando", exact=True).select_option("increases_by")
    page.get_by_label("Por", exact=True).fill("15")
    page.get_by_role("checkbox", name="Porcentagem (%)").check()
    page.locator(".alr-drawer .rpt-drawer-body").evaluate("el => el.scrollTop = el.scrollHeight")
    page.wait_for_timeout(600)


# (nome do arquivo, versao, largura e altura da tela, funcao que chega na tela)
SHOTS = [
    ("relatorios-workspaces", "1.47.0", (1280, 720), shot_workspaces),
    ("permissoes-do-relatorio", "1.48.0", (1280, 860), shot_report_permissions),
    ("pastas-na-colecao", "1.49.0", (1280, 720), shot_folders),
    ("modelos-com-funcoes-de-rls", "1.50.0", (1280, 720), shot_models_with_roles),
    ("seguranca-do-modelo", "1.50.0", (1280, 720), shot_dataset_security),
    ("relatorios-lista", "1.51.0", (1280, 720), shot_reports_list),
    ("conta-power-bi", "1.52.0", (1280, 940), shot_power_bi_account),
    ("permissoes-da-conta", "1.52.0", (1280, 940), shot_account_permissions),
    ("horario-do-relatorio", "1.53.0", (1280, 960), shot_report_schedule),
    ("cache-e-capacidade", "1.54.0", (1280, 720), shot_cache_capacity),
    ("aberturas-por-hora", "1.54.0", (1280, 720), shot_openings_by_hour),
    ("chave-saida-com-rls", "1.55.0", (1280, 720), shot_rls_output_switch),
    ("assinaturas-com-paginas", "1.55.2", (1280, 1180), shot_paged_subscriptions),
    ("auditoria-linhas-por-pagina", "1.55.6", (1280, 1360), shot_paged_audit),
    ("relatorios-linhas-por-pagina", "1.55.6", (1280, 900), shot_paged_reports),
    ("consumo-da-ia", "1.55.7", (1280, 1000), shot_ai_usage),
    ("janela-sincronizar", "1.55.7", (1280, 900), shot_sync_window),
    ("inicio-com-acentos", "1.55.8", (1280, 760), shot_home_accents),
    ("inicio-relatorios", "1.56.0", (1280, 760), shot_home_reports),
    ("inicio-menu-do-relatorio", "1.56.0", (1280, 760), shot_home_report_menu),
    ("inicio-gerenciar-acesso", "1.56.0", (1280, 900), shot_home_manage_access),
    ("inicio-so-relatorios", "1.56.2", (1280, 760), shot_home_reports),
    ("relatorio-em-colecoes", "1.56.3", (1500, 760), shot_report_collections),
    ("administracao-com-icones", "1.56.4", (1280, 760), shot_admin_icons),
    ("administracao-sem-homepage", "1.56.5", (1280, 760), shot_admin_sem_homepage),
    ("painel-de-tv-marca", "1.57.0", (1280, 1100), shot_brand_tv_panel),
    ("tv-lista-com-status", "1.57.0", (1280, 600), shot_tv_list_status),
    ("tv-aparelhos-conectados", "1.57.0", (1280, 1000), shot_tv_devices),
    ("painel-da-tv", "1.57.0", (1280, 720), shot_tv_panel),
    ("tv-programacao-em-imagem", "1.57.1", (1280, 900), shot_tv_images_editor),
    ("tv-mostrando-a-imagem", "1.57.1", (1280, 720), shot_tv_images_player),
    ("cache-imagens-da-tv", "1.57.1", (1280, 800), shot_cache_tv_images),
    ("titulos-com-icones", "1.57.6", (1280, 520), shot_title_icons),
    ("relatorios-no-padrao-das-paginas", "1.57.8", (1280, 520), shot_titles_standard),
    ("tv-previa-ao-vivo", "1.58.0", (1280, 960), shot_tv_preview_live),
    ("tv-previa-simulacao", "1.58.0", (1280, 960), shot_tv_preview_simulation),
    ("tv-menu-de-opcoes", "1.58.0", (1280, 560), shot_tv_menu),
    ("tv-adicionar-e-salvar", "1.58.0", (1280, 760), shot_tv_add_and_save),
    ("assinatura-lista", "1.59.0", (1280, 800), shot_subscription_list),
    ("assinatura-tipo", "1.59.0", (1280, 640), shot_subscription_type),
    ("assinatura-nova", "1.59.0", (1280, 800), shot_subscription_new),
    ("assinatura-mais-opcoes", "1.59.0", (1280, 800), shot_subscription_more_options),
    ("assinatura-mensal", "1.59.1", (1280, 800), shot_subscription_monthly),
    ("assinatura-ia-e-acesso", "1.59.1", (1280, 900), shot_subscription_ia_e_acesso),
    ("tv-aparelhos-tela-acesa", "1.59.2", (1280, 760), shot_tv_devices),
    ("assinatura-acesso-retirado", "1.59.3", (1280, 900), shot_subscription_ia_e_acesso),
    ("alerta-criar", "1.60.0", (1280, 760), shot_alert_create),
    ("alerta-intervalo", "1.60.0", (1280, 900), shot_alert_manage),
    ("alerta-aumenta-em", "1.60.0", (1280, 900), shot_alert_change),
    ("alerta-ao-lado-do-relatorio", "1.61.0", (1280, 760), shot_alert_beside_report),
    ("alerta-escolher-visual", "1.62.0", (1480, 734), shot_alert_beside_report),
    ("alerta-visual-selecionado", "1.62.0", (1480, 734), shot_alert_create),
    ("alerta-menu-rodape", "1.62.2", (1480, 734), shot_alert_footer_menu),
    ("alerta-ajuda", "1.62.6", (1480, 734), shot_alert_help),
    ("alerta-verificar-agora", "1.62.10", (1480, 734), shot_alert_check_now),
    ("servicos-lancador", "1.63.0", (1280, 480), shot_services_launcher),
    ("servicos-ver-todos", "1.63.0", (1280, 420), shot_services_all),
    ("servicos-administracao", "1.63.0", (1280, 700), shot_services_admin),
    ("servicos-permissoes", "1.63.0", (1280, 860), shot_services_permissions),
    ("atualizacoes-aviso-automatica", "1.63.1", (1280, 620), shot_updates_auto_warning),
]


def port_in_use(port: int) -> bool:
    with socket.socket() as sock:
        sock.settimeout(0.5)
        return sock.connect_ex(("127.0.0.1", port)) == 0


def backend_python() -> str:
    venv = ROOT / "backend" / ".venv" / ("Scripts" if os.name == "nt" else "bin") / ("python.exe" if os.name == "nt" else "python")
    return str(venv) if venv.exists() else sys.executable


def wait_for(url: str, seconds: int = 90):
    end = time.time() + seconds
    while time.time() < end:
        try:
            with urllib.request.urlopen(url, timeout=3) as response:
                if response.status == 200:
                    return
        except OSError:
            time.sleep(1)
    sys.exit(f"Nao subiu a tempo: {url}")


def build_frontend():
    # O valor vai pelo ambiente do processo, sem passar por um shell: o Git Bash trocaria "/api" por um caminho do Windows (L-642)
    env = dict(os.environ, VITE_API_URL="/api")
    npm = shutil.which("npm") or "npm"
    result = subprocess.run([npm, "run", "build"], cwd=ROOT / "frontend", env=env, capture_output=True, text=True)
    if result.returncode != 0:
        sys.exit("Falhou o build do frontend:\n" + (result.stdout + result.stderr)[-1500:])
    for js in (ROOT / "frontend" / "dist" / "assets").glob("*.js"):
        if b"Program Files/Git" in js.read_bytes():
            sys.exit("O build gravou um caminho do Git no lugar de /api. Rode a partir do PowerShell.")


def start_demo(log_dir: Path):
    py = backend_python()
    procs = []

    def launch(script, name):
        out = (log_dir / f"{name}.log").open("w", encoding="utf-8")
        # O dominio ficticio faz os servicos mostrarem o endereco publico de cada um (as fotos de servicos usam)
        # A atualizacao automatica fica ligada sem socket do Docker, para a aba Atualizacoes mostrar o aviso
        env = dict(
            os.environ,
            GATEWAY_BASE_DOMAIN="app.exemplo.com",
            ENABLE_AUTO_UPDATE="true",
            DOCKER_HOST="unix:///nao-existe/docker.sock",
        )
        proc = subprocess.Popen([py, str(DEMO / script)], cwd=ROOT, env=env, stdout=out, stderr=subprocess.STDOUT)
        procs.append(proc)
        return proc

    launch("run_demo.py", "backend")
    wait_for(f"http://127.0.0.1:{API_PORT}/health")
    for script in ("seed_demo.py", "seed_extra.py"):
        result = subprocess.run([py, str(DEMO / script)], cwd=ROOT, capture_output=True, text=True)
        if result.returncode != 0:
            stop_demo(procs)
            sys.exit(f"Falhou {script}:\n" + (result.stdout + result.stderr)[-1500:])
    launch("serve_demo.py", "frontend")
    wait_for(WEB + "/")
    return procs


def stop_demo(procs):
    for proc in procs:
        proc.terminate()
    for proc in procs:
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()


def login(browser):
    context = browser.new_context(viewport={"width": 1280, "height": 720}, locale="pt-BR", color_scheme="light")
    page = context.new_page()
    page.goto(WEB + "/login")
    page.get_by_label("Email").fill(EMAIL)
    page.locator("input[type=password]").first.fill(PASSWORD)
    page.get_by_role("button", name="Entrar").click()
    page.wait_for_url(lambda url: "/login" not in url, timeout=15000)
    page.wait_for_timeout(1500)
    return page


def to_jpg(png: Path, target: Path):
    from PIL import Image

    image = Image.open(png).convert("RGB")
    image = image.resize((WIDTH, round(image.height * WIDTH / image.width)), Image.LANCZOS)
    image.save(target, "JPEG", quality=82, optimize=True)
    return image.size, target.stat().st_size


def contact_sheet(files, target: Path):
    from PIL import Image, ImageDraw

    thumbs = []
    for file in files:
        image = Image.open(file).convert("RGB")
        image = image.resize((600, round(image.height * 600 / image.width)))
        ImageDraw.Draw(image).text((6, 6), file.stem, fill=(220, 0, 0))
        thumbs.append(image)
    columns = 3
    rows = [thumbs[i:i + columns] for i in range(0, len(thumbs), columns)]
    sheet = Image.new("RGB", (600 * columns, sum(max(t.height for t in row) for row in rows)), "white")
    y = 0
    for row in rows:
        for column, thumb in enumerate(row):
            sheet.paste(thumb, (column * 600, y))
        y += max(t.height for t in row)
    sheet.save(target)


def main():
    parser = argparse.ArgumentParser(description="Tira as imagens do historico de versoes.")
    parser.add_argument("--so", help="nomes das imagens separados por virgula")
    parser.add_argument("--listar", action="store_true", help="mostra as imagens e a versao de cada uma")
    parser.add_argument("--sem-compilar", action="store_true", help="usa o frontend/dist que ja existe")
    parser.add_argument("--manter", action="store_true", help="deixa a demonstracao ligada no fim")
    args = parser.parse_args()

    if args.listar:
        for name, version, _, _ in SHOTS:
            print(f"{version:8} {name}")
        return
    wanted = {name.strip() for name in args.so.split(",")} if args.so else None
    shots = [shot for shot in SHOTS if wanted is None or shot[0] in wanted]
    unknown = (wanted or set()) - {shot[0] for shot in SHOTS}
    if unknown:
        sys.exit("Imagem desconhecida: " + ", ".join(sorted(unknown)))

    for port in (API_PORT, WEB_PORT):
        if port_in_use(port):
            sys.exit(f"A porta {port} esta ocupada. Feche o que usa essa porta e rode de novo (nao desligo programa de outra pessoa).")

    from playwright.sync_api import sync_playwright

    work = Path(tempfile.mkdtemp(prefix="bihoster-capturas-"))
    # A demonstracao usa a pasta bihoster-demo do temporario para o banco: os logs ficam fora dela
    if not args.sem_compilar:
        print("Compilando o frontend...")
        build_frontend()
    print("Subindo a demonstracao...")
    procs = start_demo(work)
    failures = []
    saved = []
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
            page = login(browser)
            for name, _, (width, height), action in shots:
                try:
                    page.set_viewport_size({"width": width, "height": height})
                    action(page)
                    png = work / f"{name}.png"
                    page.screenshot(path=str(png))
                    size, bytes_ = to_jpg(png, IMG_DIR / f"{name}.jpg")
                    saved.append(IMG_DIR / f"{name}.jpg")
                    print(f"ok  {name}.jpg {size[0]}x{size[1]} {bytes_ // 1024} KB")
                except Exception as error:
                    failures.append(name)
                    page.screenshot(path=str(work / f"erro-{name}.png"))
                    print(f"ERRO {name}: {str(error).splitlines()[0][:150]}")
            browser.close()
    finally:
        if args.manter:
            print("Demonstracao deixada ligada em " + WEB)
        else:
            stop_demo(procs)

    if saved:
        sheet = work / "folha.png"
        contact_sheet(saved, sheet)
        print(f"Folha de miniaturas para conferir: {sheet}")
    if failures:
        sys.exit("Falharam: " + ", ".join(failures) + f" (prints do erro em {work})")


if __name__ == "__main__":
    main()
