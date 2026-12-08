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
vi.mock("../components/tv/TvGrantsEditor", () => ({ default: ({ tvName }: { tvName: string }) => <aside role="dialog" aria-label="Gerenciar permissões" data-testid="permissoes">{tvName}</aside> }));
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

// Abre o menu de tres pontinhos do topo e escolhe uma opcao (as janelas de acesso, aparelhos e permissoes ficam la)
function escolherNoMenu(opcao: RegExp) {
  fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
  fireEvent.click(screen.getByRole("button", { name: opcao }));
}

beforeEach(() => {
  vi.resetAllMocks();
  getTv.mockResolvedValue(TV());
});

describe("TvEditor - quem pode modificar", () => {
  it("mostra so o nome e a programacao; o resto fica no menu de tres pontinhos", async () => {
    abrir();

    expect(await screen.findByRole("heading", { name: "Recepcao" })).toBeTruthy();
    expect(screen.getByTestId("itens").getAttribute("data-readonly")).toBe("false");
    expect(screen.queryByLabelText("Endereço do painel")).toBeNull();
    expect(screen.queryByTestId("codigo")).toBeNull();
    expect(screen.queryByTestId("permissoes")).toBeNull();
    expect(screen.queryByRole("button", { name: /Excluir a TV/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    for (const opcao of [/^Editar/, /Aparelhos conectados/, /Acesso da TV/, /Gerenciar acesso/, /Excluir a TV/]) {
      expect(screen.getByRole("button", { name: opcao })).toBeTruthy();
    }
  });

  it("Acesso da TV abre uma janela com o codigo e sem o endereco do painel", async () => {
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });

    escolherNoMenu(/Acesso da TV/);

    const janela = within(screen.getByRole("dialog"));
    expect(janela.getByTestId("codigo")).toBeTruthy();
    expect(janela.queryByLabelText("Endereço do painel")).toBeNull();
    expect(janela.getByLabelText(/Tempo de conexão/)).toBeTruthy();
  });

  it("Gerenciar acesso abre a gaveta Gerenciar permissões, como a dos relatorios", async () => {
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });

    escolherNoMenu(/Gerenciar acesso/);

    expect(screen.getByRole("dialog").getAttribute("data-testid")).toBe("permissoes");
    expect(screen.getByTestId("permissoes").textContent).toBe("Recepcao");
  });

  it("o nome nao e mais um campo na pagina: Editar abre a janela e o Salvar so aparece quando o nome muda", async () => {
    updateTv.mockResolvedValue(TV({ name: "Sala nova" }));
    abrir();
    expect(await screen.findByRole("heading", { name: "Recepcao" })).toBeTruthy();
    expect(screen.queryByLabelText("Nome da TV")).toBeNull();

    escolherNoMenu(/^Editar/);
    const janela = within(screen.getByRole("dialog"));
    const campo = janela.getByLabelText("Nome da TV") as HTMLInputElement;
    expect(campo.value).toBe("Recepcao");
    expect(janela.queryByRole("button", { name: "Salvar" })).toBeNull();

    fireEvent.change(campo, { target: { value: "   " } });
    expect(janela.queryByRole("button", { name: "Salvar" })).toBeNull();
    expect(updateTv).not.toHaveBeenCalled();

    fireEvent.change(campo, { target: { value: "Sala nova" } });
    fireEvent.click(janela.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(updateTv).toHaveBeenCalledWith(4, { name: "Sala nova" }));
    expect(showToast).toHaveBeenCalledWith("Nome da TV salvo.");
    expect(await screen.findByRole("heading", { name: "Sala nova" })).toBeTruthy();
  });

  it("a atualizacao dos dados vem em 'Nao atualizar' e muda para o intervalo escolhido", async () => {
    updateTv.mockResolvedValue(TV({ refresh_minutes: 15 }));
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });
    escolherNoMenu(/Acesso da TV/);
    const campo = screen.getByLabelText(/Atualizar os dados/) as HTMLSelectElement;
    expect(campo.value).toBe("never");

    fireEvent.change(campo, { target: { value: "15" } });

    await waitFor(() => expect(updateTv).toHaveBeenCalledWith(4, { refresh_minutes: 15 }));
    expect(campo.value).toBe("15");
  });

  it("o tempo de conexao vem com 'Para sempre' marcado e muda para o escolhido", async () => {
    updateTv.mockResolvedValue(TV({ session_hours: 24 }));
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });
    escolherNoMenu(/Acesso da TV/);
    const campo = screen.getByLabelText(/Tempo de conexão/) as HTMLSelectElement;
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
    await screen.findByRole("heading", { name: "Recepcao" });
    escolherNoMenu(/Acesso da TV/);
    const campo = screen.getByLabelText(/Tempo de conexão/) as HTMLSelectElement;
    expect(campo.value).toBe("8");

    fireEvent.change(campo, { target: { value: "forever" } });

    await waitFor(() => expect(updateTv).toHaveBeenCalledWith(4, { session_hours: null }));
  });

  it("desconectar pede confirmacao e so desconecta depois dela", async () => {
    disconnectTv.mockResolvedValue(undefined);
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });
    escolherNoMenu(/Acesso da TV/);

    fireEvent.click(screen.getByRole("button", { name: /Desconectar a TV/ }));
    expect(disconnectTv).not.toHaveBeenCalled();
    const dialogos = screen.getAllByRole("dialog");
    fireEvent.click(within(dialogos[dialogos.length - 1]).getByRole("button", { name: "Desconectar" }));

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
    await screen.findByRole("heading", { name: "Recepcao" });
    escolherNoMenu(/Aparelhos conectados/);
    expect(screen.getAllByText("Em exibição agora").length).toBe(2);
    const lista = screen.getByRole("dialog");
    expect(within(lista).getByText("Chrome em Windows")).toBeTruthy();
    expect(within(lista).getByText("Smart TV (Chrome)")).toBeTruthy();
    expect(within(lista).getByText("Sem sinal há 20 min")).toBeTruthy();
  });

  it("mostra se o video da tela acesa esta tocando em cada aparelho", async () => {
    const agora = new Date().toISOString();
    const antes = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    getTv.mockResolvedValue(
      TV({
        status: "live",
        online: true,
        online_devices: 2,
        devices_count: 4,
        last_seen_at: agora,
        devices: [
          { id: 1, label: "TV da recepcao", connected_at: agora, last_seen_at: agora, online: true, keep_awake: "playing" },
          { id: 2, label: "TV do corredor", connected_at: agora, last_seen_at: agora, online: true, keep_awake: "blocked" },
          { id: 3, label: "TV antiga", connected_at: agora, last_seen_at: agora, online: true, keep_awake: null },
          { id: 4, label: "TV desligada", connected_at: agora, last_seen_at: antes, online: false, keep_awake: "blocked" },
        ],
      }),
    );
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });

    escolherNoMenu(/Aparelhos conectados/);

    const lista = screen.getByRole("dialog");
    expect(within(lista).getAllByText("Tela acesa: ativa").length).toBe(1);
    expect(within(lista).getAllByText(/Tela acesa: a TV bloqueou o vídeo/).length).toBe(1); // so o que esta em exibicao
  });

  it("sem aparelho conectado avisa em vez de mostrar uma lista vazia", async () => {
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });

    escolherNoMenu(/Aparelhos conectados/);

    expect(screen.getByText("Nenhum aparelho conectado agora.")).toBeTruthy();
  });

  it("desconectar um aparelho chama so ele e atualiza a lista", async () => {
    const agora = new Date().toISOString();
    const aparelho = { id: 7, label: "Chrome em Windows", connected_at: agora, last_seen_at: agora, online: true };
    getTv.mockResolvedValueOnce(TV({ status: "live", online: true, online_devices: 1, devices_count: 1, devices: [aparelho] }));
    getTv.mockResolvedValue(TV());
    disconnectTvDevice.mockResolvedValue(undefined);
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });
    escolherNoMenu(/Aparelhos conectados/);

    fireEvent.click(screen.getByRole("button", { name: "Desconectar Chrome em Windows" }));

    await waitFor(() => expect(disconnectTvDevice).toHaveBeenCalledWith(4, 7));
    expect(await screen.findByText("Nenhum aparelho conectado agora.")).toBeTruthy();
    expect(showToast).toHaveBeenCalledWith("Aparelho desconectado. Para voltar, ele precisa do código.");
  });

  it("nao existe mais o botao de trocar o link", async () => {
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });

    expect(screen.queryByRole("button", { name: /Trocar o link/ })).toBeNull();
  });

  it("excluir pede confirmacao, apaga e volta para a lista", async () => {
    deleteTv.mockResolvedValue(undefined);
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });

    escolherNoMenu(/Excluir a TV/);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Excluir" }));

    expect(await screen.findByTestId("lista")).toBeTruthy();
    expect(deleteTv).toHaveBeenCalledWith(4);
  });

  it("o Salvar da programacao so aparece (flutuante) quando algo mudou, e some depois de salvar", async () => {
    replaceTvItems.mockResolvedValue(TV({ items: [{ ...ITEM, id: 2, video_id: "aaaaaaaaaaa" }] }));
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });
    expect(screen.queryByRole("button", { name: "Salvar programação" })).toBeNull();

    fireEvent.click(screen.getByText("tirar primeiro"));
    const barra = screen.getByRole("region", { name: "Salvar alterações" });
    expect(within(barra).getByText("Há mudanças ainda não salvas.")).toBeTruthy();
    fireEvent.click(within(barra).getByRole("button", { name: "Salvar programação" }));

    await waitFor(() => expect(replaceTvItems).toHaveBeenCalledTimes(1));
    expect(replaceTvItems.mock.calls[0][1]).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Salvar alterações" })).toBeNull());
  });

  it("a previa acompanha a lista em edicao antes de salvar e volta ao salvo ao descartar", async () => {
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });
    expect(screen.getByText(/Simulação da programação salva: item 1 de 2/)).toBeTruthy();

    fireEvent.click(screen.getByText("tirar primeiro"));

    expect(screen.getByText(/com as mudanças ainda não salvas\): item 1 de 1/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Descartar" }));
    expect(screen.getByText(/Simulação da programação salva: item 1 de 2/)).toBeTruthy();
  });

  it("Descartar na barra volta a programacao ao que esta salvo", async () => {
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });
    fireEvent.click(screen.getByText("tirar primeiro"));

    fireEvent.click(screen.getByRole("button", { name: "Descartar" }));

    expect(screen.queryByRole("region", { name: "Salvar alterações" })).toBeNull();
    expect(replaceTvItems).not.toHaveBeenCalled();
  });

  it("erro ao salvar a programacao mostra o motivo e mantem as mudancas e a barra", async () => {
    replaceTvItems.mockRejectedValue({ response: { data: { detail: "O relatorio Vendas tem seguranca por linha (RLS) e nao pode passar na TV." } } });
    abrir();
    await screen.findByRole("heading", { name: "Recepcao" });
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

  it("ve a programacao em leitura, ve o codigo e desconecta, mas nao edita, nao ve permissoes nem exclui", async () => {
    abrir();

    expect(await screen.findByRole("heading", { name: "Recepcao" })).toBeTruthy();
    expect(screen.queryByLabelText("Nome da TV")).toBeNull();
    expect(screen.getByTestId("itens").getAttribute("data-readonly")).toBe("true");
    expect(screen.queryByRole("button", { name: "Salvar programação" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    expect(screen.getByRole("button", { name: /Aparelhos conectados/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Editar/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Gerenciar acesso/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Excluir a TV/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Acesso da TV/ }));

    expect(screen.getByTestId("codigo")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Desconectar a TV/ })).toBeTruthy();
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
    await screen.findByRole("heading", { name: "Recepcao" });

    escolherNoMenu(/Acesso da TV/);

    expect(screen.getByText(/relatórios ao vivo buscam os dados novos/)).toBeTruthy();
    expect(screen.getByText(/itens em imagem se atualizam sozinhos/)).toBeTruthy();
  });
});
