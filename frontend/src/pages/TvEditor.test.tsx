import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as tvsApi from "../api/tvs";
import TvEditor from "./TvEditor";

vi.mock("../api/tvs", async () => ({
  ...(await vi.importActual<typeof import("../api/tvs")>("../api/tvs")),
  getTv: vi.fn(),
  updateTv: vi.fn(),
  deleteTv: vi.fn(),
  disconnectTv: vi.fn(),
  disconnectTvDevice: vi.fn(),
  replaceTvItems: vi.fn(),
  refreshTvItemImage: vi.fn(),
}));
vi.mock("../components/tv/TvCodePanel", () => ({ default: () => <div data-testid="codigo">123 456</div> }));
vi.mock("../components/tv/TvGrantsEditor", () => ({ default: () => <div data-testid="permissoes" /> }));
vi.mock("../components/tv/TvItemsEditor", async () => {
  const real = await vi.importActual<typeof import("../components/tv/TvItemsEditor")>("../components/tv/TvItemsEditor");
  return {
    ...real,
    default: ({
      items,
      onChange,
      readOnly,
      serverItems,
      onRefreshImage,
    }: {
      items: { key: string; title: string }[];
      onChange: (n: never[]) => void;
      readOnly: boolean;
      serverItems?: { image_state?: string | null }[];
      onRefreshImage?: (id: number) => void;
    }) => (
      <div data-testid="itens" data-readonly={String(readOnly)} data-estados={(serverItems ?? []).map((i) => i.image_state ?? "-").join(",")}>
        {items.map((i) => i.title).join(",")}
        <button onClick={() => onChange(items.slice(1) as never[])}>tirar primeiro</button>
        <button onClick={() => onRefreshImage?.(9)}>atualizar imagem</button>
      </div>
    ),
  };
});
const showToast = vi.fn();
vi.mock("../context/ToastContext", () => ({ useToast: () => ({ showToast }) }));
vi.mock("../utils/clipboard", () => ({ copyText: vi.fn().mockResolvedValue(undefined) }));

const getTv = vi.mocked(tvsApi.getTv);
const updateTv = vi.mocked(tvsApi.updateTv);
const deleteTv = vi.mocked(tvsApi.deleteTv);
const disconnectTv = vi.mocked(tvsApi.disconnectTv);
const disconnectTvDevice = vi.mocked(tvsApi.disconnectTvDevice);
const replaceTvItems = vi.mocked(tvsApi.replaceTvItems);
const refreshTvItemImage = vi.mocked(tvsApi.refreshTvItemImage);

const ITEM: tvsApi.TvItem = { id: 1, kind: "youtube", seconds: 60, report_id: null, report_name: null, collection_name: null, page_name: null, image_url: null, video_id: "dQw4w9WgXcQ", sound: false };
const TV = (patch: Partial<tvsApi.TvDetail> = {}): tvsApi.TvDetail => ({
  id: 4,
  name: "Recepcao",
  level: "modificar",
  items_count: 2,
  total_seconds: 120,
  session_hours: null,
  refresh_minutes: null,
  online: false,
  status: "never",
  online_devices: 0,
  devices_count: 0,
  last_seen_at: null,
  devices: [],
  items: [ITEM, { ...ITEM, id: 2, video_id: "aaaaaaaaaaa" }],
  ...patch,
});

function abrir(id = "4") {
  return render(
    <MemoryRouter initialEntries={[`/tv/${id}`]}>
      <Routes>
        <Route path="/tv/:tvId" element={<TvEditor />} />
        <Route path="/tv" element={<div data-testid="lista" />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  getTv.mockResolvedValue(TV());
});

describe("TvEditor - quem pode modificar", () => {
  it("mostra o nome, o endereco do painel, o codigo, a programacao, as permissoes e o excluir", async () => {
    abrir();

    expect(((await screen.findByLabelText("Nome da TV")) as HTMLInputElement).value).toBe("Recepcao");
    expect((screen.getByLabelText("Endereço do painel") as HTMLInputElement).value).toBe(`${window.location.origin}/painel`);
    expect(screen.getByTestId("codigo")).toBeTruthy();
    expect(screen.getByTestId("itens").getAttribute("data-readonly")).toBe("false");
    expect(screen.getByTestId("permissoes")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Excluir a TV/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Trocar o link/ })).toBeNull();
  });

  it("o endereco do painel abre em outra aba, de forma segura", async () => {
    abrir();

    const link = (await screen.findByRole("link", { name: /Abrir em outra aba/ })) as HTMLAnchorElement;

    expect(link.getAttribute("href")).toBe(`${window.location.origin}/painel`);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("copia o endereco do painel", async () => {
    const { copyText } = await import("../utils/clipboard");
    abrir();
    await screen.findByLabelText("Nome da TV");

    fireEvent.click(screen.getByRole("button", { name: /Copiar/ }));

    await waitFor(() => expect(copyText).toHaveBeenCalledWith(`${window.location.origin}/painel`));
    expect(showToast).toHaveBeenCalledWith("Endereço do painel copiado.");
  });

  it("salva o nome ao sair do campo, e nome vazio volta ao anterior sem chamar o servidor", async () => {
    updateTv.mockResolvedValue(TV({ name: "Sala nova" }));
    abrir();
    const campo = (await screen.findByLabelText("Nome da TV")) as HTMLInputElement;

    fireEvent.change(campo, { target: { value: "   " } });
    fireEvent.blur(campo);
    expect(campo.value).toBe("Recepcao");
    expect(updateTv).not.toHaveBeenCalled();

    fireEvent.change(campo, { target: { value: "Sala nova" } });
    fireEvent.blur(campo);

    await waitFor(() => expect(updateTv).toHaveBeenCalledWith(4, { name: "Sala nova" }));
    expect(showToast).toHaveBeenCalledWith("Nome da TV salvo.");
  });

  it("a atualizacao dos dados vem em 'Nao atualizar' e muda para o intervalo escolhido", async () => {
    updateTv.mockResolvedValue(TV({ refresh_minutes: 15 }));
    abrir();
    const campo = (await screen.findByLabelText(/Atualizar os dados/)) as HTMLSelectElement;
    expect(campo.value).toBe("never");

    fireEvent.change(campo, { target: { value: "15" } });

    await waitFor(() => expect(updateTv).toHaveBeenCalledWith(4, { refresh_minutes: 15 }));
    expect(campo.value).toBe("15");
  });

  it("o tempo de conexao vem com 'Para sempre' marcado e muda para o escolhido", async () => {
    updateTv.mockResolvedValue(TV({ session_hours: 24 }));
    abrir();
    const campo = (await screen.findByLabelText(/Tempo de conexão/)) as HTMLSelectElement;
    expect(campo.value).toBe("forever");
    expect(within(campo).getAllByRole("option").map((o) => o.textContent)).toContain("Para sempre");

    fireEvent.change(campo, { target: { value: "24" } });

    await waitFor(() => expect(updateTv).toHaveBeenCalledWith(4, { session_hours: 24 }));
    expect(campo.value).toBe("24");
  });

  it("voltar para 'Para sempre' manda vazio", async () => {
    getTv.mockResolvedValue(TV({ session_hours: 8 }));
    updateTv.mockResolvedValue(TV({ session_hours: null }));
    abrir();
    const campo = (await screen.findByLabelText(/Tempo de conexão/)) as HTMLSelectElement;
    expect(campo.value).toBe("8");

    fireEvent.change(campo, { target: { value: "forever" } });

    await waitFor(() => expect(updateTv).toHaveBeenCalledWith(4, { session_hours: null }));
  });

  it("desconectar pede confirmacao e so desconecta depois dela", async () => {
    disconnectTv.mockResolvedValue(undefined);
    abrir();
    await screen.findByLabelText("Nome da TV");

    fireEvent.click(screen.getByRole("button", { name: /Desconectar a TV/ }));
    expect(disconnectTv).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Desconectar" }));

    await waitFor(() => expect(disconnectTv).toHaveBeenCalledWith(4));
    expect(showToast).toHaveBeenCalledWith("TV desconectada. Para voltar, ela precisa do código.");
  });

  it("mostra o estado de uso da TV e os aparelhos conectados", async () => {
    const agora = new Date().toISOString();
    getTv.mockResolvedValue(
      TV({
        status: "live",
        online: true,
        online_devices: 1,
        devices_count: 2,
        last_seen_at: agora,
        devices: [
          { id: 7, label: "Chrome em Windows", connected_at: agora, last_seen_at: agora, online: true },
          { id: 8, label: "Smart TV (Chrome)", connected_at: agora, last_seen_at: new Date(Date.now() - 20 * 60 * 1000).toISOString(), online: false },
        ],
      }),
    );
    abrir();

    // O mesmo texto aparece no topo (a TV) e no aparelho que esta em exibicao
    expect((await screen.findAllByText("Em exibição agora")).length).toBe(2);
    const lista = screen.getByRole("heading", { name: "Aparelhos conectados" }).closest("section") as HTMLElement;
    expect(within(lista).getByText("Chrome em Windows")).toBeTruthy();
    expect(within(lista).getByText("Smart TV (Chrome)")).toBeTruthy();
    expect(within(lista).getByText("Sem sinal há 20 min")).toBeTruthy();
  });

  it("sem aparelho conectado avisa em vez de mostrar uma lista vazia", async () => {
    abrir();

    expect(await screen.findByText("Nenhum aparelho conectado agora.")).toBeTruthy();
  });

  it("desconectar um aparelho chama so ele e atualiza a lista", async () => {
    const agora = new Date().toISOString();
    const aparelho = { id: 7, label: "Chrome em Windows", connected_at: agora, last_seen_at: agora, online: true };
    getTv.mockResolvedValueOnce(TV({ status: "live", online: true, online_devices: 1, devices_count: 1, devices: [aparelho] }));
    getTv.mockResolvedValue(TV());
    disconnectTvDevice.mockResolvedValue(undefined);
    abrir();

    fireEvent.click(await screen.findByRole("button", { name: "Desconectar Chrome em Windows" }));

    await waitFor(() => expect(disconnectTvDevice).toHaveBeenCalledWith(4, 7));
    expect(await screen.findByText("Nenhum aparelho conectado agora.")).toBeTruthy();
    expect(showToast).toHaveBeenCalledWith("Aparelho desconectado. Para voltar, ele precisa do código.");
  });

  it("nao existe mais o botao de trocar o link", async () => {
    abrir();
    await screen.findByLabelText("Nome da TV");

    expect(screen.queryByRole("button", { name: /Trocar o link/ })).toBeNull();
  });

  it("excluir pede confirmacao, apaga e volta para a lista", async () => {
    deleteTv.mockResolvedValue(undefined);
    abrir();
    await screen.findByLabelText("Nome da TV");

    fireEvent.click(screen.getByRole("button", { name: /Excluir a TV/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Excluir" }));

    expect(await screen.findByTestId("lista")).toBeTruthy();
    expect(deleteTv).toHaveBeenCalledWith(4);
  });

  it("a programacao so salva quando mudou, e depois de salvar o botao desliga de novo", async () => {
    replaceTvItems.mockResolvedValue(TV({ items: [{ ...ITEM, id: 2, video_id: "aaaaaaaaaaa" }] }));
    abrir();
    await screen.findByLabelText("Nome da TV");
    const salvar = screen.getByRole("button", { name: "Salvar programação" }) as HTMLButtonElement;
    expect(salvar.disabled).toBe(true);

    fireEvent.click(screen.getByText("tirar primeiro"));
    expect(salvar.disabled).toBe(false);
    expect(screen.getByText("Há mudanças ainda não salvas.")).toBeTruthy();
    fireEvent.click(salvar);

    await waitFor(() => expect(replaceTvItems).toHaveBeenCalledTimes(1));
    expect(replaceTvItems.mock.calls[0][1]).toHaveLength(1);
    await waitFor(() => expect((screen.getByRole("button", { name: "Salvar programação" }) as HTMLButtonElement).disabled).toBe(true));
  });

  it("erro ao salvar a programacao mostra o motivo e mantem as mudancas", async () => {
    replaceTvItems.mockRejectedValue({ response: { data: { detail: "O relatorio Vendas tem seguranca por linha (RLS) e nao pode passar na TV." } } });
    abrir();
    await screen.findByLabelText("Nome da TV");
    fireEvent.click(screen.getByText("tirar primeiro"));

    fireEvent.click(screen.getByRole("button", { name: "Salvar programação" }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith("O relatorio Vendas tem seguranca por linha (RLS) e nao pode passar na TV.", "error"));
    expect((screen.getByRole("button", { name: "Salvar programação" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("TvEditor - quem so pode ver", () => {
  beforeEach(() => {
    getTv.mockResolvedValue(TV({ level: "ver" }));
  });

  it("ve tudo em leitura, abre o painel, ve o codigo e desconecta, mas nao edita nem exclui", async () => {
    abrir();

    expect(await screen.findByRole("heading", { name: "Recepcao" })).toBeTruthy();
    expect(screen.queryByLabelText("Nome da TV")).toBeNull();
    expect(screen.getByTestId("itens").getAttribute("data-readonly")).toBe("true");
    expect(screen.getByTestId("codigo")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Abrir em outra aba/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Desconectar a TV/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Excluir a TV/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Salvar programação" })).toBeNull();
    expect(screen.queryByTestId("permissoes")).toBeNull();
    expect((screen.getByLabelText(/Tempo de conexão/) as HTMLSelectElement).disabled).toBe(true);
  });
});

describe("TvEditor - erros", () => {
  it("TV que nao existe ou sem acesso mostra o aviso e o caminho de volta", async () => {
    getTv.mockRejectedValue({ response: { data: { detail: "TV nao encontrada" } } });
    abrir();

    expect(await screen.findByText("TV nao encontrada")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Voltar ao Modo TV" })).toBeTruthy();
  });

  it("endereco com id que nao e numero nem chega a consultar", async () => {
    abrir("abc");

    expect(await screen.findByText(/TV nao encontrada ou voce nao tem acesso/)).toBeTruthy();
    expect(getTv).not.toHaveBeenCalled();
  });
});

describe("TvEditor - imagens dos relatorios", () => {
  it("Atualizar agora pede a imagem do item ao servidor e avisa", async () => {
    refreshTvItemImage.mockResolvedValue(undefined);
    abrir();
    await screen.findByTestId("itens");

    fireEvent.click(screen.getByRole("button", { name: "atualizar imagem" }));

    await waitFor(() => expect(refreshTvItemImage).toHaveBeenCalledWith(4, 9));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("Baixando a imagem de novo. Ela aparece aqui em instantes."));
  });

  it("se o servidor recusar, mostra o motivo", async () => {
    refreshTvItemImage.mockRejectedValue({ response: { data: { detail: "Este item mostra o relatorio ao vivo, nao uma imagem." } } });
    abrir();
    await screen.findByTestId("itens");

    fireEvent.click(screen.getByRole("button", { name: "atualizar imagem" }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith("Este item mostra o relatorio ao vivo, nao uma imagem.", "error"));
  });

  it("o estado das imagens e conferido sozinho, sem mexer na lista em edicao", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const pendente: tvsApi.TvItem = { ...ITEM, id: 9, kind: "report_page", report_id: 7, page_name: "P1", display_mode: "image", image_state: "pending" };
      getTv.mockResolvedValueOnce(TV({ items: [pendente] }));
      abrir();
      const itens = await screen.findByTestId("itens");
      expect(itens.getAttribute("data-estados")).toBe("pending");

      getTv.mockResolvedValue(TV({ items: [{ ...pendente, image_state: "ready" }] }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(31_000);
      });

      expect(screen.getByTestId("itens").getAttribute("data-estados")).toBe("ready");
    } finally {
      vi.useRealTimers();
    }
  });

  it("explica que Atualizar os dados e dos itens ao vivo", async () => {
    abrir();

    expect(await screen.findByText(/relatórios ao vivo buscam os dados novos/)).toBeTruthy();
    expect(screen.getByText(/itens em imagem se atualizam sozinhos/)).toBeTruthy();
  });
});
