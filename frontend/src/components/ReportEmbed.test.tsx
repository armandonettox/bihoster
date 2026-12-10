import { act, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as reportsApi from "../api/reports";
import type { EmbedConfig } from "../api/reports";
import { downloadBlob } from "../utils/download";
import { toAlertFilter } from "../utils/alertFilters";
import ReportEmbed, { type ReportEmbedHandle } from "./ReportEmbed";

const mocks = vi.hoisted(() => {
  const handlers: Record<string, () => unknown> = {};
  const embedded = {
    on: vi.fn((name: string, handler: () => unknown) => {
      handlers[name] = handler;
    }),
    getPages: vi.fn().mockResolvedValue([]),
    updateSettings: vi.fn(),
    setAccessToken: vi.fn(),
    setPage: vi.fn(),
    getActivePage: vi.fn(),
    getFilters: vi.fn(),
  };
  const service = { embed: vi.fn(() => embedded), reset: vi.fn() };
  return { handlers, embedded, service };
});

vi.mock("powerbi-client", () => ({
  models: { TokenType: { Embed: 1 }, BackgroundType: { Transparent: 0 }, ExportDataType: { Summarized: 1 }, VisualContainerDisplayMode: { Visible: 0, Hidden: 1 }, FilterType: { Advanced: 0, Basic: 1, IncludeExclude: 3, RelativeDate: 4, TopN: 5, Tuple: 6, Hierarchy: 9 } },
}));
vi.mock("../utils/powerbiService", () => ({
  getPowerBiService: () => mocks.service,
  isPreloadStarted: () => true,
}));
vi.mock("../context/WorkspaceContext", () => ({ useWorkspace: () => ({ currentWorkspace: { id: 3 } }) }));
vi.mock("../api/reports", () => ({ getEmbedConfig: vi.fn(), getVisualOffsets: vi.fn() }));
vi.mock("../utils/download", () => ({ downloadBlob: vi.fn() }));

const getEmbedConfig = vi.mocked(reportsApi.getEmbedConfig);
const getVisualOffsets = vi.mocked(reportsApi.getVisualOffsets);

const CONFIG: EmbedConfig = {
  report_id: "pbi-rel",
  embed_url: "https://app.powerbi.com/reportEmbed?reportId=pbi-rel",
  access_token: "token-de-teste",
  page_name: null,
  page_names: [],
  expires_at: null,
  show_filter_pane: false,
  show_page_nav: true,
};

beforeEach(() => {
  for (const chave of Object.keys(mocks.handlers)) delete mocks.handlers[chave];
  mocks.service.embed.mockClear();
  mocks.service.reset.mockClear();
  mocks.embedded.on.mockClear();
  window.localStorage.clear();
  window.__bihosterEmbed = undefined;
  getEmbedConfig.mockResolvedValue(CONFIG);
});

describe("ReportEmbed", () => {
  it("busca a configuracao da colecao e abre o relatorio no servico compartilhado", async () => {
    render(<ReportEmbed reportId={34} />);

    await waitFor(() => expect(mocks.service.embed).toHaveBeenCalledTimes(1));

    expect(getEmbedConfig).toHaveBeenCalledWith(3, 34);
    const [container, config] = mocks.service.embed.mock.calls[0] as unknown as [HTMLElement, Record<string, unknown>];
    expect(container.className).toContain("report-embed-frame");
    expect(config).toMatchObject({
      type: "report",
      id: "pbi-rel",
      embedUrl: CONFIG.embed_url,
      accessToken: "token-de-teste",
    });
  });

  it("mostra o erro, sem abrir nada, quando a configuracao falha", async () => {
    getEmbedConfig.mockRejectedValue(new Error("502"));
    render(<ReportEmbed reportId={34} />);

    expect(await screen.findByText("Não foi possível exibir o relatorio")).toBeTruthy();
    expect(mocks.service.embed).not.toHaveBeenCalled();
  });

  it("libera o container no servico compartilhado ao sair da tela", async () => {
    const { unmount } = render(<ReportEmbed reportId={34} />);
    await waitFor(() => expect(mocks.service.embed).toHaveBeenCalled());

    unmount();

    expect(mocks.service.reset).toHaveBeenCalledTimes(1);
  });

  it("nao libera nada se o relatorio nem chegou a ser aberto", async () => {
    let resolver!: (c: EmbedConfig) => void;
    getEmbedConfig.mockReturnValue(new Promise<EmbedConfig>((r) => (resolver = r)));
    const { unmount } = render(<ReportEmbed reportId={34} />);

    unmount();
    resolver(CONFIG);

    expect(mocks.service.embed).not.toHaveBeenCalled();
    expect(mocks.service.reset).not.toHaveBeenCalled();
  });

  it("com a medicao ligada registra os tempos quando os visuais terminam de desenhar", async () => {
    window.localStorage.setItem("bihoster_debug_embed", "1");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    render(<ReportEmbed reportId={34} />);
    await waitFor(() => expect(mocks.service.embed).toHaveBeenCalled());

    act(() => {
      mocks.handlers.loaded();
      mocks.handlers.rendered();
    });

    expect(window.__bihosterEmbed).toHaveLength(1);
    expect(window.__bihosterEmbed?.[0]).toMatchObject({ relatorio: 34, erro: false, pre_carregado: true });
    expect(window.__bihosterEmbed?.[0].total_ms).not.toBeNull();
    info.mockRestore();
  });

  it("sem a medicao ligada nao escreve nada no console", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    render(<ReportEmbed reportId={34} />);
    await waitFor(() => expect(mocks.service.embed).toHaveBeenCalled());

    act(() => {
      mocks.handlers.rendered();
    });

    expect(info).not.toHaveBeenCalled();
    expect(window.__bihosterEmbed).toBeUndefined();
    info.mockRestore();
  });

  it("um erro do Power BI fecha a medicao marcada como erro", async () => {
    window.localStorage.setItem("bihoster_debug_embed", "1");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    render(<ReportEmbed reportId={34} />);
    await waitFor(() => expect(mocks.service.embed).toHaveBeenCalled());

    act(() => {
      mocks.handlers.error();
    });

    expect(window.__bihosterEmbed?.[0]).toMatchObject({ erro: true });
    info.mockRestore();
  });
});

describe("ReportEmbed - contexto da pagina para o chat de IA", () => {
  function visual(title: string, type: string, csv: string | Error) {
    return {
      title,
      type,
      name: `v-${title}`,
      exportData: csv instanceof Error ? vi.fn().mockRejectedValue(csv) : vi.fn().mockResolvedValue({ data: csv }),
    };
  }

  async function abrir() {
    const ref = createRef<ReportEmbedHandle>();
    render(<ReportEmbed ref={ref} reportId={34} />);
    await waitFor(() => expect(mocks.service.embed).toHaveBeenCalled());
    return ref;
  }

  it("devolve a pagina ativa e os campos de cada grafico, lendo so uma linha de cada um", async () => {
    const ref = await abrir();
    const grafico = visual("Vidas por unidade", "barChart", 'dim_unidade[uf],"[Vidas Ativas]"\nES,9648');
    const semPermissao = visual("Custo", "card", new Error("sem permissao para exportar"));
    const texto = visual("Titulo", "textbox", "x");
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "ReportSection1",
      displayName: "Carteira",
      getVisuals: vi.fn().mockResolvedValue([grafico, texto, semPermissao]),
    });

    const contexto = await ref.current!.getPageContext();

    expect(contexto).toEqual({
      page_name: "ReportSection1",
      page_title: "Carteira",
      visuals: [
        { title: "Vidas por unidade", type: "barChart", fields: ["dim_unidade[uf]", "[Vidas Ativas]"] },
        { title: "Custo", type: "card", fields: [] },
      ],
    });
    expect(grafico.exportData).toHaveBeenCalledWith(1, 1);
    expect(texto.exportData).not.toHaveBeenCalled();
    mocks.embedded.getActivePage.mockReset();
  });

  it("le no maximo 40 graficos da pagina", async () => {
    const ref = await abrir();
    const muitos = Array.from({ length: 60 }, (_, i) => visual(`g${i}`, "barChart", "a[b]"));
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "P",
      displayName: "P",
      getVisuals: vi.fn().mockResolvedValue(muitos),
    });

    const contexto = await ref.current!.getPageContext();

    expect(contexto?.visuals).toHaveLength(40);
    mocks.embedded.getActivePage.mockReset();
  });

  it("devolve o nome tecnico da pagina ativa", async () => {
    const ref = await abrir();
    mocks.embedded.getActivePage.mockResolvedValue({ name: "ReportSection7", displayName: "Custo" });

    expect(await ref.current!.getActivePageName()).toBe("ReportSection7");
    mocks.embedded.getActivePage.mockReset();
  });

  it("com o relatorio ainda carregando devolve null, sem erro", async () => {
    getEmbedConfig.mockReturnValue(new Promise(() => {}));
    const ref = createRef<ReportEmbedHandle>();
    render(<ReportEmbed ref={ref} reportId={34} />);

    expect(await ref.current!.getPageContext()).toBeNull();
    expect(await ref.current!.getActivePageName()).toBeNull();
  });
});

describe("ReportEmbed - baixar os dados das tabelas", () => {
  const baixar = vi.mocked(downloadBlob);

  function tabela(title: string, csv: string | Error, type = "tableEx") {
    return {
      title,
      type,
      name: `v-${title}`,
      exportData: csv instanceof Error ? vi.fn().mockRejectedValue(csv) : vi.fn().mockResolvedValue({ data: csv }),
    };
  }

  async function abrir(visuals: ReturnType<typeof tabela>[]) {
    const ref = createRef<ReportEmbedHandle>();
    render(<ReportEmbed ref={ref} reportId={34} />);
    await waitFor(() => expect(mocks.service.embed).toHaveBeenCalled());
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "ReportSection1",
      displayName: "Carteira",
      getVisuals: vi.fn().mockResolvedValue(visuals),
    });
    baixar.mockClear();
    return ref;
  }

  function lerBytes(blob: Blob): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const leitor = new FileReader();
      leitor.onload = () => resolve(new Uint8Array(leitor.result as ArrayBuffer));
      leitor.onerror = () => reject(leitor.error);
      leitor.readAsArrayBuffer(blob);
    });
  }

  it("CSV: um arquivo por tabela, com o titulo como nome", async () => {
    const ref = await abrir([tabela("Vendas", "a,b\n1,2"), tabela("Metas", "c\n3")]);

    await ref.current!.exportTableData();

    expect(baixar.mock.calls.map((c) => c[1])).toEqual(["Vendas.csv", "Metas.csv"]);
    expect(baixar.mock.calls[0][0].type).toContain("text/csv");
  });

  it("Excel de uma tabela: um arquivo .xlsx com o titulo da tabela", async () => {
    const ref = await abrir([tabela("Vendas", "Regiao,Total\nSul,10")]);

    await ref.current!.exportTableData("v-Vendas", "xlsx");

    expect(baixar).toHaveBeenCalledTimes(1);
    const [blob, nome] = baixar.mock.calls[0];
    expect(nome).toBe("Vendas.xlsx");
    expect(blob.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const texto = new TextDecoder().decode(await lerBytes(blob));
    expect(texto.startsWith("PK")).toBe(true);
    expect(texto).toContain('name="Vendas"');
    expect(texto).toContain("Regiao");
  });

  it("Excel de todas as tabelas: um arquivo com uma aba por tabela, nomeado pela pagina", async () => {
    const ref = await abrir([tabela("Vendas", "a\n1"), tabela("Vendas", "b\n2"), tabela("Metas", "c\n3")]);

    await ref.current!.exportTableData(undefined, "xlsx");

    expect(baixar).toHaveBeenCalledTimes(1);
    const [blob, nome] = baixar.mock.calls[0];
    expect(nome).toBe("Carteira.xlsx");
    const texto = new TextDecoder().decode(await lerBytes(blob));
    // Titulos repetidos ganham numero, para as abas terem nomes unicos
    expect(texto).toContain('name="Vendas"');
    expect(texto).toContain('name="Vendas (2)"');
    expect(texto).toContain('name="Metas"');
  });

  it("uma tabela com erro nao impede as outras de sairem", async () => {
    const ref = await abrir([tabela("Vendas", new Error("sem permissao")), tabela("Metas", "c\n3")]);

    await ref.current!.exportTableData(undefined, "csv");

    expect(baixar.mock.calls.map((c) => c[1])).toEqual(["Metas.csv"]);
  });

  it("se todas falharem, avisa em vez de baixar um arquivo vazio", async () => {
    const ref = await abrir([tabela("Vendas", new Error("sem permissao"))]);

    await expect(ref.current!.exportTableData(undefined, "xlsx")).rejects.toThrow("Não foi possível exportar os dados");
    expect(baixar).not.toHaveBeenCalled();
  });

  it("pagina sem tabela avisa", async () => {
    const ref = await abrir([tabela("Grafico", "a\n1", "barChart")]);

    await expect(ref.current!.exportTableData()).rejects.toThrow("Nenhum visual de tabela");
  });
});

describe("ReportEmbed - leitura antecipada das tabelas", () => {
  function pagina(titulos: string[]) {
    return {
      name: "ReportSection1",
      displayName: "Carteira",
      getVisuals: vi.fn().mockResolvedValue(titulos.map((title) => ({ title, type: "tableEx", name: `v-${title}` }))),
    };
  }

  async function abrir() {
    const ref = createRef<ReportEmbedHandle>();
    render(<ReportEmbed ref={ref} reportId={34} />);
    await waitFor(() => expect(mocks.service.embed).toHaveBeenCalled());
    await waitFor(() => expect(mocks.handlers.rendered).toBeTypeOf("function"));
    mocks.embedded.getActivePage.mockReset();
    return ref;
  }

  it("antes de a pagina desenhar nao ha tabelas lidas; depois que desenha, a resposta e imediata", async () => {
    const ref = await abrir();
    mocks.embedded.getActivePage.mockResolvedValue(pagina(["Vendas", "Metas"]));

    expect(ref.current!.peekTableVisuals()).toBeNull();

    await act(async () => {
      mocks.handlers.rendered();
    });

    await waitFor(() =>
      expect(ref.current!.peekTableVisuals()).toEqual([
        { name: "v-Vendas", title: "Vendas" },
        { name: "v-Metas", title: "Metas" },
      ]),
    );
  });

  it("pedir as tabelas depois da leitura nao volta ao Power BI", async () => {
    const ref = await abrir();
    mocks.embedded.getActivePage.mockResolvedValue(pagina(["Vendas"]));
    await act(async () => {
      mocks.handlers.rendered();
    });
    await waitFor(() => expect(ref.current!.peekTableVisuals()).not.toBeNull());
    mocks.embedded.getActivePage.mockClear();

    const lista = await ref.current!.getTableVisuals();

    expect(lista).toEqual([{ name: "v-Vendas", title: "Vendas" }]);
    expect(mocks.embedded.getActivePage).not.toHaveBeenCalled();
  });

  it("varios desenhos seguidos fazem uma leitura so", async () => {
    const ref = await abrir();
    const p = pagina(["Vendas"]);
    mocks.embedded.getActivePage.mockResolvedValue(p);

    await act(async () => {
      mocks.handlers.rendered();
      mocks.handlers.rendered();
      mocks.handlers.rendered();
    });
    await waitFor(() => expect(ref.current!.peekTableVisuals()).not.toBeNull());
    await act(async () => {
      mocks.handlers.rendered();
    });

    expect(mocks.embedded.getActivePage).toHaveBeenCalledTimes(1);
  });

  it("trocar de pagina zera a leitura e a pagina nova e lida quando desenha", async () => {
    const ref = await abrir();
    mocks.embedded.getActivePage.mockResolvedValue(pagina(["Vendas"]));
    await act(async () => {
      mocks.handlers.rendered();
    });
    await waitFor(() => expect(ref.current!.peekTableVisuals()).not.toBeNull());

    mocks.embedded.getActivePage.mockResolvedValue(pagina(["Metas"]));
    await act(async () => {
      (mocks.handlers.pageChanged as unknown as (e: unknown) => void)({ detail: { newPage: { name: "ReportSection2" } } });
    });
    expect(ref.current!.peekTableVisuals()).toBeNull();

    await act(async () => {
      mocks.handlers.rendered();
    });
    await waitFor(() => expect(ref.current!.peekTableVisuals()).toEqual([{ name: "v-Metas", title: "Metas" }]));
  });

  it("uma leitura que comecou antes da troca de pagina nao guarda as tabelas da pagina antiga", async () => {
    const ref = await abrir();
    let liberar: (valor: ReturnType<typeof pagina>) => void = () => {};
    mocks.embedded.getActivePage.mockReturnValueOnce(new Promise((resolve) => (liberar = resolve)));

    await act(async () => {
      mocks.handlers.rendered();
    });
    await act(async () => {
      (mocks.handlers.pageChanged as unknown as (e: unknown) => void)({ detail: { newPage: { name: "ReportSection2" } } });
    });
    await act(async () => {
      liberar(pagina(["Antiga"]));
    });

    expect(ref.current!.peekTableVisuals()).toBeNull();
  });
});

describe("ReportEmbed - paginas e tabelas escolhidas para o Exportar", () => {
  const pagina = (name: string, displayName: string, visibility = 0) => ({ name, displayName, visibility });

  async function abrir(config: EmbedConfig = CONFIG) {
    getEmbedConfig.mockResolvedValue(config);
    const ref = createRef<ReportEmbedHandle>();
    render(<ReportEmbed ref={ref} reportId={34} />);
    await waitFor(() => expect(mocks.handlers.loaded).toBeTypeOf("function"));
    return ref;
  }

  it("antes de o relatorio carregar, a lista de paginas ainda nao existe", async () => {
    const ref = await abrir();

    expect(ref.current!.peekPages()).toBeNull();
  });

  it("le as paginas quando o relatorio carrega, sem as ocultas", async () => {
    mocks.embedded.getPages.mockResolvedValue([pagina("P1", "Resumo"), pagina("P2", "Dica", 1), pagina("P3", "Detalhe")]);
    const ref = await abrir();

    await act(async () => {
      await mocks.handlers.loaded();
    });

    expect(ref.current!.peekPages()).toEqual([
      { name: "P1", displayName: "Resumo" },
      { name: "P3", displayName: "Detalhe" },
    ]);
  });

  it("com paginas escolhidas para o relatorio, so elas entram na lista", async () => {
    mocks.embedded.getPages.mockResolvedValue([pagina("P1", "Resumo"), pagina("P2", "Dica"), pagina("P3", "Detalhe")]);
    const ref = await abrir({ ...CONFIG, page_names: ["P3"] });

    await act(async () => {
      await mocks.handlers.loaded();
    });

    expect(ref.current!.peekPages()).toEqual([{ name: "P3", displayName: "Detalhe" }]);
  });

  it("pedir as paginas antes de elas estarem lidas le na hora", async () => {
    mocks.embedded.getPages.mockResolvedValue([pagina("P1", "Resumo")]);
    const ref = await abrir();

    const lista = await ref.current!.getReportPages();

    expect(lista).toEqual([{ name: "P1", displayName: "Resumo" }]);
    expect(ref.current!.peekPages()).toEqual(lista);
  });

  it("Excel de varias tabelas escolhidas: so as escolhidas, cada uma numa aba", async () => {
    const baixar = vi.mocked(downloadBlob);
    const ref = await abrir();
    const tabela = (title: string) => ({ title, type: "tableEx", name: `v-${title}`, exportData: vi.fn().mockResolvedValue({ data: "a\n1" }) });
    const vendas = tabela("Vendas");
    const metas = tabela("Metas");
    const custos = tabela("Custos");
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "P1",
      displayName: "Carteira",
      getVisuals: vi.fn().mockResolvedValue([vendas, metas, custos]),
    });
    baixar.mockClear();

    await ref.current!.exportTableData(["v-Vendas", "v-Custos"], "xlsx");

    expect(vendas.exportData).toHaveBeenCalled();
    expect(custos.exportData).toHaveBeenCalled();
    expect(metas.exportData).not.toHaveBeenCalled();
    expect(baixar).toHaveBeenCalledTimes(1);
    expect(baixar.mock.calls[0][1]).toBe("Carteira.xlsx");
  });
});

describe("ReportEmbed - visuais para os alertas", () => {
  async function abrir(config: Partial<EmbedConfig> = {}) {
    getEmbedConfig.mockResolvedValue({ ...CONFIG, ...config });
    const ref = createRef<ReportEmbedHandle>();
    render(<ReportEmbed ref={ref} reportId={34} />);
    await waitFor(() => expect(mocks.service.embed).toHaveBeenCalled());
    return ref;
  }

  const v = (name: string, type: string, title = "", layout: object = { x: 0, y: 0, width: 10, height: 10 }) => ({ name, type, title, layout });

  it("lista so os visuais com valor, com o titulo ou 'tipo N' e em ordem alfabetica", async () => {
    const ref = await abrir();
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "P",
      displayName: "P",
      getVisuals: vi.fn().mockResolvedValue([
        v("a", "card"),
        v("b", "lineChart", "Evolução"),
        v("c", "textbox"),
        v("d", "slicer", "Filtro"),
        v("e", "card"),
        v("f", "image"),
        v("g", "card", "Dados atualizados em"),
        v("h", "card", "Oculto", { displayState: { mode: 1 } }),
      ]),
    });

    const lista = await ref.current!.listPageVisuals();

    expect(lista.map((x) => x.label)).toEqual(["Dados atualizados em", "Evolução", "card 1", "card 2"]);
    expect(lista.map((x) => x.name)).toEqual(["g", "b", "a", "e"]);
    mocks.embedded.getActivePage.mockReset();
  });

  it("numera por tipo na ordem alfabetica do nome do visual e trata 'Cartao' como sem titulo", async () => {
    const ref = await abrir();
    // Como no relatorio de cobranca: a ordem do Power BI Service e a dos nomes (digito antes de letra), nao a da lista
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "P",
      displayName: "P",
      getVisuals: vi.fn().mockResolvedValue([
        v("card-valor-recuperado", "cardVisual", "Cartão"),
        v("card-beneficiarios-cobrados", "cardVisual", "Cartão"),
        v("93cecde6fd57d25acdff", "cardVisual", "Cartão"),
        v("card-taxa-recuperacao", "cardVisual", "Cartão"),
        v("vg-faixa-exibindo", "card", "Cartão"),
      ]),
    });

    const lista = await ref.current!.listPageVisuals();

    expect(lista.map((x) => x.label)).toEqual(["card 1", "cardVisual 1", "cardVisual 2", "cardVisual 3", "cardVisual 4"]);
    expect(lista.map((x) => x.name)).toEqual(["vg-faixa-exibindo", "93cecde6fd57d25acdff", "card-beneficiarios-cobrados", "card-taxa-recuperacao", "card-valor-recuperado"]);
    mocks.embedded.getActivePage.mockReset();
  });

  it("com o relatorio ainda carregando, listar os visuais avisa com erro", async () => {
    getEmbedConfig.mockReturnValue(new Promise(() => {}));
    const ref = createRef<ReportEmbedHandle>();
    render(<ReportEmbed ref={ref} reportId={34} />);

    await expect(ref.current!.listPageVisuals()).rejects.toThrow();
  });

  it("destaca o visual: escurece a area e deixa so o retangulo dele, na escala da pagina", async () => {
    const ref = await abrir({ show_page_nav: false });
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "P",
      displayName: "P",
      defaultSize: { width: 1000, height: 500 },
      getVisuals: vi.fn().mockResolvedValue([v("a", "card", "", { x: 100, y: 50, width: 200, height: 100 })]),
    });
    // O jsdom nao mede nada: a area do relatorio tem 500 x 500, entao a pagina cabe na largura (escala 0,5) e fica no meio
    const frame = document.querySelector(".report-embed-frame") as HTMLElement;
    Object.defineProperty(frame, "clientWidth", { configurable: true, value: 500 });
    Object.defineProperty(frame, "clientHeight", { configurable: true, value: 500 });

    await act(async () => {
      await ref.current!.spotlightVisual("a");
    });

    const caixa = document.querySelector(".report-spotlight-box") as HTMLElement;
    expect(caixa).toBeTruthy();
    expect(caixa.style.left).toBe("50px");
    expect(caixa.style.top).toBe("150px");
    expect(caixa.style.width).toBe("100px");
    expect(caixa.style.height).toBe("50px");

    await act(async () => {
      await ref.current!.spotlightVisual(null);
    });
    expect(document.querySelector(".report-spotlight")).toBeNull();
    mocks.embedded.getActivePage.mockReset();
  });

  it("pagina de tamanho predefinido (16:9) usa 1280 x 720 em vez de adivinhar pelos visuais", async () => {
    const ref = await abrir({ show_page_nav: false });
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "P",
      displayName: "P",
      defaultSize: { type: 0 },
      defaultDisplayOption: 0,
      // O ultimo visual termina bem antes da borda da pagina: a conta antiga erraria a escala
      getVisuals: vi.fn().mockResolvedValue([v("a", "card", "", { x: 128, y: 72, width: 256, height: 144 })]),
    });
    const frame = document.querySelector(".report-embed-frame") as HTMLElement;
    Object.defineProperty(frame, "clientWidth", { configurable: true, value: 640 });
    Object.defineProperty(frame, "clientHeight", { configurable: true, value: 360 });

    await act(async () => {
      await ref.current!.spotlightVisual("a");
    });

    const caixa = document.querySelector(".report-spotlight-box") as HTMLElement;
    expect(caixa.style.left).toBe("64px");
    expect(caixa.style.top).toBe("36px");
    expect(caixa.style.width).toBe("128px");
    mocks.embedded.getActivePage.mockReset();
  });

  it("visuais em grupos (posicao relativa ao grupo, um sobre o outro) nao recebem destaque", async () => {
    const ref = await abrir({ show_page_nav: false });
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "P",
      displayName: "P",
      defaultSize: { width: 1000, height: 500 },
      getVisuals: vi.fn().mockResolvedValue([
        v("grafico", "lineChart", "Evolução", { x: 0, y: 0, width: 400, height: 200 }),
        v("cartao", "cardVisual", "", { x: 0, y: 0, width: 200, height: 100 }),
      ]),
    });
    const frame = document.querySelector(".report-embed-frame") as HTMLElement;
    Object.defineProperty(frame, "clientWidth", { configurable: true, value: 500 });
    Object.defineProperty(frame, "clientHeight", { configurable: true, value: 250 });

    await act(async () => {
      await ref.current!.spotlightVisual("cartao");
    });

    expect(document.querySelector(".report-spotlight")).toBeNull();
    mocks.embedded.getActivePage.mockReset();
  });

  it("com a definicao do relatorio, o visual dentro de grupo e destacado no lugar exato", async () => {
    getVisualOffsets.mockResolvedValue({ available: true, pages: { P: { cartao: { dx: 300, dy: 100 } } } });
    const ref = await abrir({ show_page_nav: false });
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "P",
      displayName: "P",
      defaultSize: { width: 1000, height: 500 },
      getVisuals: vi.fn().mockResolvedValue([
        v("grafico", "lineChart", "Evolução", { x: 0, y: 0, width: 400, height: 200 }),
        v("cartao", "cardVisual", "", { x: 0, y: 0, width: 200, height: 100 }),
      ]),
    });
    const frame = document.querySelector(".report-embed-frame") as HTMLElement;
    Object.defineProperty(frame, "clientWidth", { configurable: true, value: 500 });
    Object.defineProperty(frame, "clientHeight", { configurable: true, value: 250 });

    await act(async () => {
      await ref.current!.spotlightVisual("cartao");
    });

    // Escala 0,5: x = (0 + 300) * 0,5 e y = (0 + 100) * 0,5
    const caixa = document.querySelector(".report-spotlight-box") as HTMLElement;
    expect(caixa).toBeTruthy();
    expect(caixa.style.left).toBe("150px");
    expect(caixa.style.top).toBe("50px");
    expect(caixa.style.width).toBe("100px");
    getVisualOffsets.mockReset();
    mocks.embedded.getActivePage.mockReset();
  });

  it("sem o tamanho da pagina nao desenha o destaque", async () => {
    const ref = await abrir({ show_page_nav: false });
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "P",
      displayName: "P",
      getVisuals: vi.fn().mockResolvedValue([v("a", "card", "", { x: 10, y: 10, width: 100, height: 50 })]),
    });
    const frame = document.querySelector(".report-embed-frame") as HTMLElement;
    Object.defineProperty(frame, "clientWidth", { configurable: true, value: 500 });
    Object.defineProperty(frame, "clientHeight", { configurable: true, value: 500 });

    await act(async () => {
      await ref.current!.spotlightVisual("a");
    });

    expect(document.querySelector(".report-spotlight")).toBeNull();
    mocks.embedded.getActivePage.mockReset();
  });

  it("com o painel de paginas visivel nao desenha o destaque (a conta nao fecharia)", async () => {
    const ref = await abrir({ show_page_nav: true });
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "P",
      displayName: "P",
      defaultSize: { width: 1000, height: 500 },
      getVisuals: vi.fn().mockResolvedValue([v("a", "card")]),
    });
    const frame = document.querySelector(".report-embed-frame") as HTMLElement;
    Object.defineProperty(frame, "clientWidth", { configurable: true, value: 500 });
    Object.defineProperty(frame, "clientHeight", { configurable: true, value: 500 });

    await act(async () => {
      await ref.current!.spotlightVisual("a");
    });

    expect(document.querySelector(".report-spotlight")).toBeNull();
    mocks.embedded.getActivePage.mockReset();
  });
});

describe("ReportEmbed - filtros para os alertas", () => {
  const alvo = { table: "Carteira", column: "hub" };

  it("converte filtro basico, de incluir/excluir e avancado; 'todos' nao filtra e o resto fica de fora", () => {
    expect(toAlertFilter({ filterType: 1, target: alvo, operator: "In", values: ["ES", 5, null] })).toEqual({
      kind: "basic", table: "Carteira", column: "hub", operator: "In", values: ["ES", 5, null],
    });
    expect(toAlertFilter({ filterType: 1, target: alvo, operator: "NotIn", values: ["CE"] })).toMatchObject({ operator: "NotIn" });
    expect(toAlertFilter({ filterType: 1, target: alvo, operator: "All", values: [] })).toBeNull();
    expect(toAlertFilter({ filterType: 3, target: alvo, isExclude: true, values: ["x"] })).toMatchObject({ kind: "basic", operator: "NotIn" });
    expect(
      toAlertFilter({ filterType: 0, target: alvo, logicalOperator: "Or", conditions: [{ operator: "LessThan", value: 10 }, { operator: "GreaterThan", value: 100 }] }),
    ).toEqual({ kind: "advanced", table: "Carteira", column: "hub", logical: "Or", conditions: [{ operator: "LessThan", value: 10 }, { operator: "GreaterThan", value: 100 }] });
    // Data relativa, N primeiros, medida e operador desconhecido nao vao
    expect(toAlertFilter({ filterType: 4, target: alvo })).toBe("skip");
    expect(toAlertFilter({ filterType: 1, target: { table: "T", measure: "m" }, operator: "In", values: [] })).toBe("skip");
    expect(toAlertFilter({ filterType: 0, target: alvo, logicalOperator: "And", conditions: [{ operator: "Banana", value: 1 }] })).toBe("skip");
  });

  it("converte data relativa, os N primeiros e filtro de varias colunas", () => {
    // O servico manda o operador e a unidade como numero do enum ou como nome
    expect(toAlertFilter({ filterType: 4, target: alvo, operator: 0, timeUnitsCount: 7, timeUnitType: 0, includeToday: true })).toEqual({
      kind: "relative_date", table: "Carteira", column: "hub", operator: "InLast", count: 7, unit: "Days", include_today: true,
    });
    expect(toAlertFilter({ filterType: 4, target: alvo, operator: "InThis", timeUnitsCount: 1, timeUnitType: "CalendarMonths" })).toMatchObject({
      operator: "InThis", unit: "CalendarMonths", include_today: false,
    });
    // "Neste mes" que corre, minutos e contagem invalida nao vao
    expect(toAlertFilter({ filterType: 4, target: alvo, operator: "InThis", timeUnitType: "Months" })).toBe("skip");
    expect(toAlertFilter({ filterType: 4, target: alvo, operator: 0, timeUnitsCount: 5, timeUnitType: 7 })).toBe("skip");
    expect(toAlertFilter({ filterType: 4, target: alvo, operator: 0, timeUnitsCount: 0, timeUnitType: 0 })).toBe("skip");

    expect(toAlertFilter({ filterType: 5, target: alvo, operator: "Top", itemCount: 5, orderBy: { table: "M", measure: "Total" } })).toEqual({
      kind: "topn", table: "Carteira", column: "hub", operator: "Top", count: 5, order_by: { table: "M", measure: "Total" },
    });
    // Ordenar por coluna: com agregacao (numero ou nome) ou pelo proprio valor
    expect(toAlertFilter({ filterType: 5, target: alvo, operator: "Top", itemCount: 5, orderBy: { table: "V", column: "valor", aggregationFunction: 0 } })).toEqual({
      kind: "topn", table: "Carteira", column: "hub", operator: "Top", count: 5, order_by: { table: "V", column: "valor", aggregation: "Sum" },
    });
    expect(toAlertFilter({ filterType: 5, target: alvo, operator: "Bottom", itemCount: 2, orderBy: { table: "V", column: "data" } })).toMatchObject({
      order_by: { table: "V", column: "data" },
    });
    expect(toAlertFilter({ filterType: 5, target: alvo, operator: "Top", itemCount: 5, orderBy: { table: "V", column: "valor", aggregationFunction: "Mediana" } })).toBe("skip");

    // Filtro de medida (so condicoes numericas)
    const medida = { table: "Medidas", measure: "Total" };
    expect(toAlertFilter({ filterType: 0, target: medida, logicalOperator: "And", conditions: [{ operator: "GreaterThan", value: 100 }] })).toEqual({
      kind: "measure", table: "Medidas", measure: "Total", logical: "And", conditions: [{ operator: "GreaterThan", value: 100 }],
    });
    expect(toAlertFilter({ filterType: 0, target: medida, conditions: [{ operator: "IsBlank" }] })).toMatchObject({ conditions: [{ operator: "IsBlank", value: null }] });
    expect(toAlertFilter({ filterType: 0, target: medida, conditions: [{ operator: "Contains", value: "x" }] })).toBe("skip");
    expect(toAlertFilter({ filterType: 0, target: medida, conditions: [{ operator: "Is", value: "texto" }] })).toBe("skip");
    expect(toAlertFilter({ filterType: 1, target: medida, operator: "In", values: [1] })).toBe("skip");

    // Hierarquia: caminhos no mesmo nivel viram combinacoes; um nivel so vira filtro simples
    const niveis = [{ table: "Cal", hierarchy: "Data", hierarchyLevel: "ano" }, { table: "Cal", hierarchy: "Data", hierarchyLevel: "mes" }];
    expect(toAlertFilter({
      filterType: 9, target: niveis,
      hierarchyData: [{ value: 2026, children: [{ value: "jan", operator: "Selected" }, { value: "fev", operator: "Selected" }] }],
    })).toEqual({ kind: "tuple", targets: [{ table: "Cal", column: "ano" }, { table: "Cal", column: "mes" }], values: [[2026, "jan"], [2026, "fev"]] });
    expect(toAlertFilter({ filterType: 9, target: niveis, hierarchyData: [{ value: 2026 }, { value: 2025 }] })).toEqual({
      kind: "basic", table: "Cal", column: "ano", operator: "In", values: [2026, 2025],
    });
    // Niveis misturados, exclusao e mais caminho que niveis nao vao
    expect(toAlertFilter({ filterType: 9, target: niveis, hierarchyData: [{ value: 2026, children: [{ value: "jan" }] }, { value: 2025 }] })).toBe("skip");
    expect(toAlertFilter({ filterType: 9, target: niveis, hierarchyData: [{ value: 2026, operator: "NotSelected" }] })).toBe("skip");
    expect(toAlertFilter({ filterType: 9, target: niveis, hierarchyData: [{ value: 1, children: [{ value: 2, children: [{ value: 3 }] }] }] })).toBe("skip");
    expect(toAlertFilter({ filterType: 9, target: niveis, hierarchyData: [] })).toBe("skip");

    const alvos = [{ table: "G", column: "uf" }, { table: "G", column: "cidade" }];
    expect(toAlertFilter({ filterType: 6, target: alvos, operator: "In", values: [[{ value: "ES" }, { value: "Vitoria" }]] })).toEqual({
      kind: "tuple", targets: alvos, values: [["ES", "Vitoria"]],
    });
    expect(toAlertFilter({ filterType: 6, target: alvos, operator: "In", values: [[{ value: "ES" }]] })).toBe("skip");
  });

  it("junta filtros do relatorio, da pagina, do visual e das segmentacoes, sem repetir", async () => {
    getEmbedConfig.mockResolvedValue({ ...CONFIG, show_page_nav: false });
    const ref = createRef<ReportEmbedHandle>();
    render(<ReportEmbed ref={ref} reportId={34} />);
    await waitFor(() => expect(mocks.service.embed).toHaveBeenCalled());
    const hub = { filterType: 1, target: alvo, operator: "In", values: ["ES"] };
    mocks.embedded.getFilters.mockResolvedValue([hub]);
    mocks.embedded.getActivePage.mockResolvedValue({
      name: "P",
      displayName: "P",
      getFilters: vi.fn().mockResolvedValue([{ filterType: 4, target: alvo }]),
      getVisuals: vi.fn().mockResolvedValue([
        { name: "card", type: "card", getFilters: vi.fn().mockResolvedValue([{ filterType: 1, target: { table: "Carteira", column: "ano" }, operator: "In", values: [2026] }]) },
        { name: "seg", type: "slicer", getFilters: vi.fn(), getSlicerState: vi.fn().mockResolvedValue({ filters: [hub] }) },
        { name: "seg2", type: "slicer", getFilters: vi.fn(), getSlicerState: vi.fn().mockRejectedValue(new Error("sem estado")) },
        { name: "outro", type: "card", getFilters: vi.fn().mockResolvedValue([{ filterType: 1, target: { table: "Carteira", column: "x" }, operator: "In", values: [1] }]) },
      ]),
    });

    const lidos = await ref.current!.getAlertFilters("card");

    expect(lidos.filters.map((f) => ("column" in f ? f.column : ""))).toEqual(["hub", "ano"]);
    // Um de data relativa e uma segmentacao que nao respondeu
    expect(lidos.skipped).toBe(2);
    mocks.embedded.getActivePage.mockReset();
  });
});
