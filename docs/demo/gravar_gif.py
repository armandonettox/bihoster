"""Grava o GIF "passeio pelo sistema" (docs/demo.gif e a copia do historico de versoes) a partir da demonstracao local.

Sobe a demonstracao como o capturar_imagens.py (dados ficticios, Power BI de mentira), passa pelas telas da lista
PASSOS com o Chrome sem janela, tira uma foto de cada e monta o GIF. Nao precisa de gravador de tela: nenhum rotulo
de ferramenta entra nos quadros.

Precisa de: pip install playwright pillow, do Chrome instalado e das portas 8000 e 5180 livres. No Windows, rode pelo
PowerShell (o build do frontend recusa o Git Bash, L-642).

Uso (a partir de qualquer pasta):
    python docs/demo/gravar_gif.py                  # grava e copia para docs/demo.gif e para o historico de versoes
    python docs/demo/gravar_gif.py --sem-copiar     # deixa o GIF so na pasta temporaria (imprime o caminho)
    python docs/demo/gravar_gif.py --sem-compilar   # usa o frontend/dist que ja existe
    python docs/demo/gravar_gif.py --quadros        # tambem guarda cada quadro em PNG na pasta temporaria

Tela nova ou mudada: ajuste a lista PASSOS (nome, tempo na tela em milissegundos e a funcao que chega na tela)."""

import argparse
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import capturar_imagens as base  # noqa: E402

ROOT = base.ROOT
WEB = base.WEB
GIF_DOCS = ROOT / "docs" / "demo.gif"
GIF_HISTORICO = ROOT / "backend" / "app" / "changelog" / "img" / "passeio-pelo-sistema.gif"
VIEWPORT = (1280, 600)
LARGURA = 1000
CORES = 96


def passo_inicio(page):
    page.goto(WEB + "/")
    page.wait_for_timeout(1800)


def passo_colecao(page):
    page.goto(WEB + "/")
    page.wait_for_timeout(1200)
    page.get_by_text("Comercial", exact=True).first.click()
    page.wait_for_timeout(2000)


def passo_relatorio(page):
    # Clicar no relatorio ja abre em tela cheia, com a barra de cima escondida
    page.get_by_text("Vendas por região").first.click()
    page.wait_for_timeout(3500)


def passo_exportar(page):
    # A seta do topo mostra a barra com Exportar, Assinar, Alertas e Chat
    page.get_by_label("Mostrar barra superior").click()
    page.wait_for_timeout(900)
    page.get_by_role("button", name="Exportar").first.click()
    page.wait_for_timeout(900)


def passo_modulos(page):
    page.goto(WEB + "/")
    page.wait_for_timeout(1500)
    page.get_by_label("Módulos").click()
    page.wait_for_timeout(900)


def passo_alertas(page):
    page.goto(WEB + "/alerts")
    page.wait_for_timeout(1800)


def passo_assinaturas(page):
    page.goto(WEB + "/subscriptions")
    page.wait_for_timeout(1800)


def passo_tvs(page):
    page.goto(WEB + "/tv")
    page.wait_for_timeout(1500)
    # Duas TVs para a lista nao ficar vazia (banco temporario da demonstracao)
    campo = page.get_by_placeholder("Nome da nova TV", exact=False)
    for nome in ("Sala de reuniões", "TV da recepção"):
        if page.get_by_text(nome, exact=True).count() == 0:
            campo.fill(nome)
            page.get_by_role("button", name="Criar TV").click()
            page.wait_for_timeout(1500)
            if "/tv/" in page.url:
                page.goto(WEB + "/tv")
                page.wait_for_timeout(1200)
                campo = page.get_by_placeholder("Nome da nova TV", exact=False)
    page.wait_for_timeout(600)


def passo_tv_detalhe(page):
    page.get_by_text("TV da recepção", exact=True).first.click()
    page.wait_for_timeout(2200)


def passo_usuarios(page):
    page.goto(WEB + "/users")
    page.wait_for_timeout(2200)


def passo_auditoria(page):
    page.goto(WEB + "/audit")
    page.wait_for_timeout(2200)


def passo_administracao(page):
    base._open_admin(page, "Cache e capacidade")
    page.wait_for_timeout(800)


# (nome, tempo na tela em ms, funcao que chega na tela). A ordem e a do passeio.
PASSOS = [
    ("inicio", 1500, passo_inicio),
    ("colecao", 1800, passo_colecao),
    ("relatorio", 1800, passo_relatorio),
    ("exportar", 1800, passo_exportar),
    ("modulos", 1800, passo_modulos),
    ("alertas", 1800, passo_alertas),
    ("assinaturas", 1800, passo_assinaturas),
    ("modo-tv", 1800, passo_tvs),
    ("tv-detalhe", 1800, passo_tv_detalhe),
    ("usuarios", 1800, passo_usuarios),
    ("auditoria", 1800, passo_auditoria),
    ("administracao", 2400, passo_administracao),
]


def montar_gif(pngs, duracoes, destino: Path):
    from PIL import Image

    quadros = []
    for png in pngs:
        imagem = Image.open(png).convert("RGB")
        imagem = imagem.resize((LARGURA, round(imagem.height * LARGURA / imagem.width)), Image.LANCZOS)
        quadros.append(imagem.quantize(colors=CORES, method=Image.MEDIANCUT, dither=Image.Dither.NONE))
    quadros[0].save(destino, save_all=True, append_images=quadros[1:], duration=duracoes, loop=0, optimize=True, disposal=1)


def main():
    parser = argparse.ArgumentParser(description="Grava o GIF do passeio pelo sistema.")
    parser.add_argument("--sem-copiar", action="store_true", help="nao copia para docs/demo.gif nem para o historico")
    parser.add_argument("--sem-compilar", action="store_true", help="usa o frontend/dist que ja existe")
    parser.add_argument("--quadros", action="store_true", help="guarda cada quadro em PNG na pasta temporaria")
    args = parser.parse_args()

    for port in (base.API_PORT, base.WEB_PORT):
        if base.port_in_use(port):
            sys.exit(f"A porta {port} esta ocupada. Feche o que usa essa porta e rode de novo (nao desligo programa de outra pessoa).")

    from playwright.sync_api import sync_playwright

    work = Path(tempfile.mkdtemp(prefix="bihoster-gif-"))
    if not args.sem_compilar:
        print("Compilando o frontend...")
        base.build_frontend()
    print("Subindo a demonstracao...")
    procs = base.start_demo(work)
    pngs, duracoes = [], []
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(channel="chrome", headless=True)
            page = base.login(browser)
            page.set_viewport_size({"width": VIEWPORT[0], "height": VIEWPORT[1]})
            for nome, duracao, acao in PASSOS:
                try:
                    acao(page)
                except Exception as erro:
                    page.screenshot(path=str(work / f"erro-{nome}.png"))
                    browser.close()
                    sys.exit(f"ERRO no passo {nome}: {str(erro).splitlines()[0][:200]} (print em {work})")
                # Tira o ponteiro da tela: o realce de passar o mouse do clique anterior nao entra no quadro
                page.mouse.move(VIEWPORT[0] - 4, VIEWPORT[1] - 4)
                page.wait_for_timeout(300)
                png = work / f"{len(pngs) + 1:02d}-{nome}.png"
                page.screenshot(path=str(png))
                pngs.append(png)
                duracoes.append(duracao)
                print(f"ok  {png.name}")
            browser.close()
    finally:
        base.stop_demo(procs)

    gif = work / "passeio-pelo-sistema.gif"
    montar_gif(pngs, duracoes, gif)
    print(f"GIF: {gif} ({gif.stat().st_size / 1e6:.2f} MB, {len(pngs)} quadros, {sum(duracoes) / 1000:.0f} s)")
    if gif.stat().st_size > 2_000_000:
        print("Aviso: passou de 2 MB; diminua CORES ou LARGURA.")
    if args.quadros:
        print(f"Quadros em PNG: {work}")
    if args.sem_copiar:
        return
    # Confira o GIF (abra os quadros) antes de commitar: a copia ja sobrescreve os arquivos do repositorio
    for destino in (GIF_DOCS, GIF_HISTORICO):
        shutil.copyfile(gif, destino)
    print(f"Copiado para {GIF_DOCS} e {GIF_HISTORICO}")


if __name__ == "__main__":
    main()
