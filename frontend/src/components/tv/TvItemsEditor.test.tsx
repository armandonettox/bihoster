import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as tvsApi from "../../api/tvs";
import TvItemsEditor, { draftsFromItems, inputsFromDrafts, itemsFromDrafts, youtubeIdFromLink, type DraftItem } from "./TvItemsEditor";

vi.mock("../../api/tvs", () => ({
  listTvReports: vi.fn(),
  listTvReportPages: vi.fn(),
  uploadTvImage: vi.fn(),
  getReportRls: vi.fn(),
}));
vi.mock("../../context/ToastContext", () => ({ useToast: () => ({ showToast: vi.fn() }) }));

const listTvReports = vi.mocked(tvsApi.listTvReports);
const listTvReportPages = vi.mocked(tvsApi.listTvReportPages);
const uploadTvImage = vi.mocked(tvsApi.uploadTvImage);
const getReportRls = vi.mocked(tvsApi.getReportRls);

const ITENS: tvsApi.TvItem[] = [
  { id: 1, kind: "report_page", seconds: 30, report_id: 7, report_name: "Vendas", collection_name: "Comercial", page_name: "P1", image_url: null, video_id: null, sound: false },
  { id: 2, kind: "youtube", seconds: 60, report_id: null, report_name: null, collection_name: null, page_name: null, image_url: null, video_id: "dQw4w9WgXcQ", sound: false },
];

/** O editor com estado de verdade, como a pagina usa: guarda a lista e devolve o que a pessoa ve */
function Editor({
  inicial = ITENS,
  readOnly = false,
  onChange,
  onRefreshImage,
}: {
  inicial?: tvsApi.TvItem[];
  readOnly?: boolean;
  onChange?: (d: DraftItem[]) => void;
  onRefreshImage?: (serverId: number) => void;
}) {
  const [drafts, setDrafts] = useState(() => draftsFromItems(inicial));
  return (
    <TvItemsEditor
      tvId={5}
      items={drafts}
      readOnly={readOnly}
      serverItems={inicial}
      onRefreshImage={onRefreshImage}
      onChange={(next) => {
        setDrafts(next);
        onChange?.(next);
      }}
    />
  );
}

const ordem = () => screen.getAllByRole("listitem").map((li) => li.querySelector("strong")?.textContent);

// Adicionar e um unico botao com uma janela solta: abre e escolhe o tipo
function adicionar(tipo: RegExp) {
  fireEvent.click(screen.getByRole("button", { name: /Adicionar$/ }));
  fireEvent.click(screen.getByRole("button", { name: tipo }));
}

// Cada item tem o proprio menu de tres pontinhos
function menuDoItem(numero: number, opcao: RegExp) {
  fireEvent.click(screen.getAllByRole("button", { name: "Mais opções" })[numero - 1]);
  fireEvent.click(screen.getByRole("button", { name: opcao }));
}

function editarItem(numero: number) {
  menuDoItem(numero, /^Editar$/);
}

beforeEach(() => {
  vi.resetAllMocks();
  getReportRls.mockResolvedValue({ rls: false, switch_on: false, roles: [] });
  listTvReports.mockResolvedValue([
    { id: 7, name: "Vendas", collection_id: 1, collection_name: "Comercial" },
    { id: 8, name: "Estoque", collection_id: 2, collection_name: "Logistica" },
  ]);
  listTvReportPages.mockResolvedValue([
    { name: "P1", title: "Resumo" },
    { name: "P2", title: "Detalhe" },
  ]);
});

describe("youtubeIdFromLink", () => {
  it.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ?t=3", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=x", "dQw4w9WgXcQ"],
    ["https://evil.com/watch?v=dQw4w9WgXcQ", null],
    ["javascript:alert(1)", null],
    ["https://youtu.be/curto", null],
    ["texto solto", null],
    ["", null],
  ])("%s", (link, esperado) => {
    expect(youtubeIdFromLink(link)).toBe(esperado);
  });
});

describe("TvItemsEditor - a lista", () => {
  it("mostra cada item com o nome, o detalhe e o tempo, e o total da volta completa", () => {
    render(<Editor />);

    expect(ordem()).toEqual(["Vendas", "Vídeo do YouTube"]);
    expect(screen.getByText("Comercial · página P1")).toBeTruthy();
    expect(screen.getByText(/^30 s na tela/)).toBeTruthy();
    expect(screen.getByText("2 itens, 1 min 30 s para dar a volta completa.")).toBeTruthy();
  });

  it("lista vazia explica o que fazer", () => {
    render(<Editor inicial={[]} />);

    expect(screen.getByText(/Nenhum item ainda/)).toBeTruthy();
  });

  it("sobe e desce itens pelo menu do item, e as opcoes das pontas ficam desligadas", () => {
    render(<Editor />);
    fireEvent.click(screen.getAllByRole("button", { name: "Mais opções" })[0]);
    expect((screen.getByRole("button", { name: "Subir" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Descer" }));

    expect(ordem()).toEqual(["Vídeo do YouTube", "Vendas"]);
    fireEvent.click(screen.getAllByRole("button", { name: "Mais opções" })[1]);
    expect((screen.getByRole("button", { name: "Descer" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("remove um item pelo menu", () => {
    render(<Editor />);

    menuDoItem(1, /^Remover$/);

    expect(ordem()).toEqual(["Vídeo do YouTube"]);
  });

  it("o tempo de cada item muda em Editar e fica entre 3 segundos e 1 hora", () => {
    render(<Editor />);
    editarItem(1);
    const campo = screen.getByLabelText("Tempo na tela (segundos)") as HTMLInputElement;

    fireEvent.change(campo, { target: { value: "45" } });
    expect(campo.value).toBe("45");
    fireEvent.change(campo, { target: { value: "1" } });
    fireEvent.blur(campo);
    expect(campo.value).toBe("3");
    fireEvent.change(campo, { target: { value: "99999" } });
    fireEvent.blur(campo);
    expect(campo.value).toBe("3600");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(screen.getByText(/^3600 s na tela/)).toBeTruthy();
  });

  it("Cancelar em Editar descarta o que foi mexido", () => {
    render(<Editor />);
    editarItem(1);

    fireEvent.change(screen.getByLabelText("Tempo na tela (segundos)"), { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.getByText(/^30 s na tela/)).toBeTruthy();
  });

  it("o som do video se liga e desliga em Editar", () => {
    render(<Editor />);
    editarItem(2);
    const som = screen.getByRole("checkbox", { name: "Tocar com som" }) as HTMLInputElement;
    expect(som.checked).toBe(false);

    fireEvent.click(som);
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(screen.getByText(/com som/)).toBeTruthy();
  });

  it("so ver: nada de menu nem de adicionar", () => {
    render(<Editor readOnly />);

    expect(screen.queryByRole("button", { name: "Mais opções" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Adicionar/ })).toBeNull();
    expect(screen.getByText(/^30 s na tela/)).toBeTruthy();
  });

  it("monta o que vai ser salvo: o link do youtube volta a ser um link e o resto segue igual", () => {
    const entrada = inputsFromDrafts(draftsFromItems(ITENS));

    expect(entrada).toEqual([
      // Item de antes da v1.57.1 (sem modo) volta como "live": salvar a lista nao muda sozinho como ele aparece na TV
      { kind: "report_page", seconds: 30, report_id: 7, page_name: "P1", image_url: null, video_url: null, sound: false, rls_role: null, display_mode: "live" },
      { kind: "youtube", seconds: 60, report_id: null, page_name: null, image_url: null, video_url: "https://youtu.be/dQw4w9WgXcQ", sound: false, rls_role: null },
    ]);
  });
});

describe("TvItemsEditor - adicionar", () => {
  it("pagina de relatorio: escolhe o relatorio (agrupado por colecao), a pagina e o tempo", async () => {
    render(<Editor inicial={[]} />);

    adicionar(/Página de relatório/);
    const relatorio = await screen.findByLabelText("Relatório");
    await waitFor(() => expect(within(relatorio).getAllByRole("option").length).toBeGreaterThan(1));
    expect(within(relatorio).getAllByRole("group").map((g) => g.getAttribute("label"))).toEqual(["Comercial", "Logistica"]);

    fireEvent.change(relatorio, { target: { value: "8" } });
    const pagina = await screen.findByLabelText("Página");
    await waitFor(() => expect(within(pagina).getAllByRole("option").length).toBe(3));
    expect((screen.getByRole("button", { name: "Adicionar à lista" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(pagina, { target: { value: "P2" } });
    fireEvent.change(screen.getByLabelText("Tempo na tela (segundos)"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar à lista" }));

    expect(ordem()).toEqual(["Estoque"]);
    expect(screen.getByText("Logistica · Detalhe")).toBeTruthy();
    expect(screen.getByText(/^45 s na tela/)).toBeTruthy();
  });

  it("relatorio de uma pagina so ja vem com a pagina escolhida", async () => {
    listTvReportPages.mockResolvedValue([{ name: "P1", title: "Resumo" }]);
    render(<Editor inicial={[]} />);

    adicionar(/Página de relatório/);
    fireEvent.change(await screen.findByLabelText("Relatório"), { target: { value: "7" } });

    await waitFor(() => expect((screen.getByLabelText("Página") as HTMLSelectElement).value).toBe("P1"));
    expect((screen.getByRole("button", { name: "Adicionar à lista" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("video do YouTube: valida o link, escolhe o som e o tempo", () => {
    render(<Editor inicial={[]} />);

    adicionar(/Vídeo do YouTube/);
    fireEvent.change(screen.getByLabelText("Link do vídeo"), { target: { value: "https://exemplo.com/x" } });
    expect(screen.getByText(/não parece ser de um vídeo do YouTube/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Adicionar à lista" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Link do vídeo"), { target: { value: "https://youtu.be/dQw4w9WgXcQ" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Tocar com som" }));
    fireEvent.click(screen.getByRole("button", { name: "Adicionar à lista" }));

    expect(ordem()).toEqual(["Vídeo do YouTube"]);
    expect(screen.getByText("60 s na tela · com som")).toBeTruthy();
  });

  it("imagem: envia o arquivo e entra na lista com o tempo escolhido", async () => {
    uploadTvImage.mockResolvedValue("/static/uploads/tv/abc.png");
    const mudou = vi.fn();
    render(<Editor inicial={[]} onChange={mudou} />);

    adicionar(/Imagem/);
    fireEvent.change(screen.getByLabelText("Tempo na tela (segundos)"), { target: { value: "20" } });
    const arquivo = new File(["x"], "capa.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText(/Imagem \(PNG, JPG, GIF ou WebP/), { target: { files: [arquivo] } });
    expect(uploadTvImage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Adicionar à lista" }));

    await waitFor(() => expect(ordem()).toEqual(["capa.png"]));
    expect(uploadTvImage).toHaveBeenCalledWith(5, arquivo);
    expect(mudou.mock.calls.at(-1)![0][0]).toMatchObject({ kind: "image", seconds: 20, image_url: "/static/uploads/tv/abc.png" });
  });

  it("imagem recusada pelo servidor mostra o motivo e nao entra na lista", async () => {
    uploadTvImage.mockRejectedValue({ response: { data: { detail: "Formato de imagem nao suportado" } } });
    render(<Editor inicial={[]} />);

    adicionar(/Imagem/);
    expect((screen.getByRole("button", { name: "Adicionar à lista" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Imagem \(PNG, JPG, GIF ou WebP/), { target: { files: [new File(["x"], "a.png")] } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar à lista" }));

    expect(await screen.findByText("Formato de imagem nao suportado")).toBeTruthy();
    expect(screen.getByText(/Nenhum item ainda/)).toBeTruthy();
  });
});

describe("TvItemsEditor - relatorio com RLS", () => {
  async function escolherRelatorio() {
    render(<Editor inicial={[]} />);
    adicionar(/Página de relatório/);
    fireEvent.change(await screen.findByLabelText("Relatório"), { target: { value: "8" } });
    const pagina = await screen.findByLabelText("Página");
    await waitFor(() => expect(within(pagina).getAllByRole("option").length).toBe(3));
    fireEvent.change(pagina, { target: { value: "P2" } });
  }

  it("com RLS, so deixa adicionar depois de escolher uma das funcoes que a pessoa tem, e grava a funcao", async () => {
    getReportRls.mockResolvedValue({ rls: true, switch_on: true, roles: ["Gerente", "Vendedor"] });
    await escolherRelatorio();
    const botao = screen.getByRole("button", { name: "Adicionar à lista" }) as HTMLButtonElement;
    await screen.findByLabelText(/Função de segurança da TV/);
    expect(botao.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/Função de segurança da TV/), { target: { value: "Vendedor" } });
    expect(botao.disabled).toBe(false);
    fireEvent.click(botao);

    expect(ordem()).toEqual(["Estoque"]);
    expect(screen.getByText("Logistica · Detalhe · função Vendedor")).toBeTruthy();
  });

  it("uma so funcao ja vem escolhida", async () => {
    getReportRls.mockResolvedValue({ rls: true, switch_on: true, roles: ["Gerente"] });
    await escolherRelatorio();

    await waitFor(() => expect((screen.getByLabelText(/Função de segurança da TV/) as HTMLSelectElement).value).toBe("Gerente"));
  });

  it("chave geral desligada: avisa e nao deixa adicionar", async () => {
    getReportRls.mockResolvedValue({ rls: true, switch_on: false, roles: [] });
    await escolherRelatorio();

    expect((await screen.findByRole("alert")).textContent).toMatch(/permitir a saída de relatório com RLS/);
    expect((screen.getByRole("button", { name: "Adicionar à lista" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("sem funcao nenhuma na pessoa: avisa e nao deixa adicionar", async () => {
    getReportRls.mockResolvedValue({ rls: true, switch_on: true, roles: [] });
    await escolherRelatorio();

    expect((await screen.findByRole("alert")).textContent).toMatch(/você não tem função de segurança nele/);
    expect((screen.getByRole("button", { name: "Adicionar à lista" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("relatorio sem RLS segue como sempre, sem funcao", async () => {
    getReportRls.mockResolvedValue({ rls: false, switch_on: false, roles: [] });
    await escolherRelatorio();

    await waitFor(() => expect((screen.getByRole("button", { name: "Adicionar à lista" }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByLabelText(/Função de segurança da TV/)).toBeNull();
  });

  it("o item salvo leva a funcao e a lista mostra qual e", () => {
    const itens: tvsApi.TvItem[] = [{ ...ITENS[0], rls_role: "Gerente" }];

    expect(inputsFromDrafts(draftsFromItems(itens))[0].rls_role).toBe("Gerente");
  });
});

const ITEM_IMAGEM: tvsApi.TvItem = {
  id: 11,
  kind: "report_page",
  seconds: 20,
  report_id: 7,
  report_name: "Vendas",
  collection_name: "Comercial",
  page_name: "P1",
  image_url: null,
  video_id: null,
  sound: false,
  display_mode: "image",
  image_state: "ready",
  image_updated_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
  image_error: null,
};

describe("TvItemsEditor - imagem ou ao vivo", () => {
  it("pagina nova nasce como imagem e vai assim para o servidor", async () => {
    const mudou = vi.fn();
    listTvReportPages.mockResolvedValue([{ name: "P1", title: "Resumo" }]);
    render(<Editor inicial={[]} onChange={mudou} />);

    adicionar(/Página de relatório/);
    fireEvent.change(await screen.findByLabelText("Relatório"), { target: { value: "7" } });
    await waitFor(() => expect((screen.getByLabelText("Página") as HTMLSelectElement).value).toBe("P1"));
    expect((screen.getByLabelText(/^Como aparece na TV/) as HTMLSelectElement).value).toBe("image");
    expect(screen.getByText(/Fica mais leve e as fontes não mudam/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Adicionar à lista" }));

    expect(inputsFromDrafts(mudou.mock.calls.at(-1)![0])[0]).toMatchObject({ kind: "report_page", display_mode: "image" });
  });

  it("da para escolher o relatorio ao vivo ao adicionar", async () => {
    const mudou = vi.fn();
    listTvReportPages.mockResolvedValue([{ name: "P1", title: "Resumo" }]);
    render(<Editor inicial={[]} onChange={mudou} />);

    adicionar(/Página de relatório/);
    fireEvent.change(await screen.findByLabelText("Relatório"), { target: { value: "7" } });
    await waitFor(() => expect((screen.getByLabelText("Página") as HTMLSelectElement).value).toBe("P1"));
    fireEvent.change(screen.getByLabelText(/^Como aparece na TV/), { target: { value: "live" } });
    expect(screen.getByText(/Gasta mais da TV/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Adicionar à lista" }));

    expect(inputsFromDrafts(mudou.mock.calls.at(-1)![0])[0]).toMatchObject({ display_mode: "live" });
  });

  it("item que ja existia aparece ao vivo e a troca para imagem entra na lista a salvar", () => {
    const mudou = vi.fn();
    render(<Editor onChange={mudou} />);
    editarItem(1);
    const seletor = screen.getByLabelText("Como aparece na TV") as HTMLSelectElement;
    expect(seletor.value).toBe("live");
    expect(screen.queryByText(/Imagem atualizada/)).toBeNull();

    fireEvent.change(seletor, { target: { value: "image" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(inputsFromDrafts(mudou.mock.calls.at(-1)![0])[0]).toMatchObject({ display_mode: "image" });
    // Trocou agora e ainda nao salvou: a imagem so e baixada depois de salvar
    expect(screen.getByText(/assim que você salvar a programação/)).toBeTruthy();
  });

  it("video e imagem enviada nao tem escolha de modo", () => {
    render(<Editor />);
    editarItem(2);

    expect(screen.queryByLabelText("Como aparece na TV")).toBeNull();
  });

  it("item salvo em imagem mostra ha quanto tempo a imagem foi baixada", () => {
    render(<Editor inicial={[ITEM_IMAGEM]} />);

    expect(screen.getByText("Imagem atualizada há 5 min")).toBeTruthy();
    expect(screen.queryByText(/assim que você salvar/)).toBeNull();
  });

  it("imagem ainda sendo baixada e imagem que nunca veio", () => {
    const { unmount } = render(<Editor inicial={[{ ...ITEM_IMAGEM, image_state: "pending", image_updated_at: null }]} />);
    expect(screen.getByText("Baixando a imagem do Power BI...")).toBeTruthy();
    unmount();

    render(<Editor inicial={[{ ...ITEM_IMAGEM, image_state: "failed", image_updated_at: null, image_error: "capacidade pausada" }]} />);
    expect(screen.getByText("Não foi possível baixar a imagem: capacidade pausada")).toBeTruthy();
  });

  it("falha na ultima tentativa avisa que a TV segue com a imagem anterior", () => {
    render(<Editor inicial={[{ ...ITEM_IMAGEM, image_error: "limite do Power BI" }]} />);

    expect(screen.getByText(/A última tentativa falhou \(limite do Power BI\); a TV segue com esta imagem/)).toBeTruthy();
  });

  it("Atualizar agora pede a imagem do item pelo id do servidor", () => {
    const pedir = vi.fn();
    render(<Editor inicial={[ITEM_IMAGEM]} onRefreshImage={pedir} />);

    menuDoItem(1, /Atualizar agora/);

    expect(pedir).toHaveBeenCalledWith(11);
  });

  it("so ver: sem Atualizar agora e o modo aparece so como texto", () => {
    render(<Editor inicial={[ITEM_IMAGEM]} readOnly onRefreshImage={vi.fn()} />);

    expect(screen.queryByRole("button", { name: /Atualizar agora/ })).toBeNull();
    expect(screen.getByText(/Imagem do relatório/)).toBeTruthy();
    expect(screen.getByText(/Imagem atualizada/)).toBeTruthy();
  });
});

describe("itemsFromDrafts (a lista em edicao para a previa)", () => {
  it("item salvo leva o estado da imagem do servidor; item novo recebe id negativo e nao tem imagem", () => {
    const salvos: tvsApi.TvItem[] = [{ ...ITENS[0], display_mode: "image", image_state: "ready", image_updated_at: "2026-12-07T10:00:00Z" }, ITENS[1]];
    const drafts = draftsFromItems(salvos);
    const novo: DraftItem = { ...drafts[1], key: "novo", server_id: null, saved_mode: null, kind: "report_page", report_id: 9, display_mode: "image", title: "Estoque" };

    const itens = itemsFromDrafts([drafts[0], novo], salvos);

    expect(itens[0]).toMatchObject({ id: salvos[0].id, image_state: "ready", image_updated_at: "2026-12-07T10:00:00Z" });
    expect(itens[1]).toMatchObject({ id: -2, report_name: "Estoque", image_state: null });
  });

  it("mudar o modo de um item salvo descarta o estado da imagem antiga, e a ordem e o tempo seguem a lista", () => {
    const salvos: tvsApi.TvItem[] = [{ ...ITENS[0], display_mode: "live", image_state: null }, ITENS[1]];
    const drafts = draftsFromItems(salvos);

    const itens = itemsFromDrafts([{ ...drafts[1], seconds: 5 }, { ...drafts[0], display_mode: "image" }], salvos);

    expect(itens.map((i) => i.id)).toEqual([salvos[1].id, salvos[0].id]);
    expect(itens[0].seconds).toBe(5);
    expect(itens[1].image_state).toBeNull();
  });
});
