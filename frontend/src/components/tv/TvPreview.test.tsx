import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as tvsApi from "../../api/tvs";
import type { TvDevice, TvItem } from "../../api/tvs";
import TvPreview from "./TvPreview";

vi.mock("../../api/tvs", () => ({ fetchTvItemPreview: vi.fn() }));
const fetchPreview = vi.mocked(tvsApi.fetchTvItemPreview);

beforeEach(() => {
  vi.resetAllMocks();
});

const agora = new Date().toISOString();
const ITEM = (patch: Partial<TvItem>): TvItem => ({
  id: 1,
  kind: "image",
  seconds: 30,
  report_id: null,
  report_name: null,
  collection_name: null,
  page_name: null,
  image_url: "/static/uploads/tv/a.png",
  video_id: null,
  sound: false,
  ...patch,
});
const DEVICE = (patch: Partial<TvDevice>): TvDevice => ({ id: 7, label: "Smart TV", connected_at: agora, last_seen_at: agora, online: true, current_item_id: null, ...patch });

describe("TvPreview", () => {
  it("sem aparelho em exibicao roda a simulacao da programacao e o botao Ao vivo fica desligado", () => {
    render(<TvPreview tvId={4} items={[ITEM({})]} devices={[DEVICE({ online: false })]} />);

    expect(screen.getByRole("img")).toBeTruthy();
    expect(screen.getByText(/Simulação da programação salva: item 1 de 1/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Ao vivo na TV" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("aparelho em exibicao que ainda nao informou o item segue na simulacao e avisa", () => {
    render(<TvPreview tvId={4} items={[ITEM({})]} devices={[DEVICE({ label: "Smart TV" })]} />);

    expect(screen.getByText(/Smart TV está conectado, mas ainda não informou o que mostra/)).toBeTruthy();
  });

  it("programacao vazia avisa em vez de mostrar uma tela em branco", () => {
    render(<TvPreview tvId={4} items={[]} devices={[]} />);

    expect(screen.getByText("Nenhum item na programação ainda")).toBeTruthy();
  });

  describe("simulacao", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    const duas = [ITEM({ id: 1, seconds: 10 }), ITEM({ id: 2, image_url: "/static/uploads/tv/b.png", seconds: 20 })];

    it("passa os itens na ordem e no tempo de cada um e volta ao primeiro no fim", () => {
      render(<TvPreview tvId={4} items={duas} devices={[]} />);
      expect((screen.getByRole("img") as HTMLImageElement).src).toContain("/a.png");

      act(() => {
        vi.advanceTimersByTime(10_000);
      });
      expect((screen.getByRole("img") as HTMLImageElement).src).toContain("/b.png");
      expect(screen.getByText(/item 2 de 2, 20s na tela/)).toBeTruthy();

      act(() => {
        vi.advanceTimersByTime(20_000);
      });
      expect((screen.getByRole("img") as HTMLImageElement).src).toContain("/a.png");
    });

    it("pausar segura o item e os botoes trocam de item na mao", () => {
      render(<TvPreview tvId={4} items={duas} devices={[]} />);

      fireEvent.click(screen.getByRole("button", { name: "Pausar a simulação" }));
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect((screen.getByRole("img") as HTMLImageElement).src).toContain("/a.png");

      fireEvent.click(screen.getByRole("button", { name: "Próximo item" }));
      expect((screen.getByRole("img") as HTMLImageElement).src).toContain("/b.png");
      fireEvent.click(screen.getByRole("button", { name: "Item anterior" }));
      expect((screen.getByRole("img") as HTMLImageElement).src).toContain("/a.png");
    });

    it("com um item so nao ha para onde ir: botoes desligados", () => {
      render(<TvPreview tvId={4} items={[ITEM({})]} devices={[]} />);

      expect((screen.getByRole("button", { name: "Próximo item" }) as HTMLButtonElement).disabled).toBe(true);
    });

    it("com mudancas nao salvas a simulacao usa a lista em edicao e avisa; o ao vivo continua com o salvo", () => {
      const salvos = [ITEM({ id: 1, seconds: 10 })];
      const emEdicao = [ITEM({ id: 1, seconds: 10 }), ITEM({ id: -2, image_url: "/static/uploads/tv/novo.png", seconds: 15 })];
      render(<TvPreview tvId={4} items={salvos} draftItems={emEdicao} devices={[]} />);

      expect(screen.getByText(/com as mudanças ainda não salvas\): item 1 de 2/)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Próximo item" }));
      expect((screen.getByRole("img") as HTMLImageElement).src).toContain("/novo.png");
    });

    it("pagina de relatorio nova, ainda nao salva, diz para salvar para ver a imagem real", () => {
      const nova = ITEM({ id: -1, kind: "report_page", image_url: null, report_name: "Estoque", display_mode: "image" });
      render(<TvPreview tvId={4} items={[]} draftItems={[nova]} devices={[]} />);

      expect(screen.getByText("Salve a programação para ver a imagem real desta página.")).toBeTruthy();
      expect(fetchPreview).not.toHaveBeenCalled();
    });

    it("com TV ao vivo da para voltar para a simulacao e de novo para o ao vivo", () => {
      render(<TvPreview tvId={4} items={duas} devices={[DEVICE({ current_item_id: 2 })]} />);
      expect((screen.getByRole("img") as HTMLImageElement).src).toContain("/b.png");
      expect(screen.getByText(/Ao vivo: item 2 de 2/)).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Simulação" }));
      expect((screen.getByRole("img") as HTMLImageElement).src).toContain("/a.png");
      fireEvent.click(screen.getByRole("button", { name: "Ao vivo na TV" }));

      expect((screen.getByRole("img") as HTMLImageElement).src).toContain("/b.png");
    });
  });

  it("mostra a imagem do item que o aparelho esta exibindo e a posicao dele na lista", () => {
    render(<TvPreview tvId={4} items={[ITEM({ id: 1 }), ITEM({ id: 2, image_url: "/static/uploads/tv/b.png", seconds: 45 })]} devices={[DEVICE({ current_item_id: 2 })]} />);

    expect((screen.getByRole("img") as HTMLImageElement).src).toContain("/static/uploads/tv/b.png");
    expect(screen.getByText(/Ao vivo: item 2 de 2, 45s na tela/)).toBeTruthy();
  });

  it("video do YouTube mostra a capa e pagina de relatorio mostra o cartao com nome e pagina", () => {
    const { rerender } = render(<TvPreview tvId={4} items={[ITEM({ id: 3, kind: "youtube", image_url: null, video_id: "dQw4w9WgXcQ" })]} devices={[DEVICE({ current_item_id: 3 })]} />);
    expect((screen.getByAltText("Capa do vídeo do YouTube") as HTMLImageElement).src).toContain("dQw4w9WgXcQ");

    rerender(
      <TvPreview
        tvId={4}
        items={[ITEM({ id: 4, kind: "report_page", image_url: null, report_name: "Vendas", collection_name: "Comercial", page_name: "Resumo", display_mode: "image" })]}
        devices={[DEVICE({ current_item_id: 4 })]}
      />,
    );
    expect(screen.getByText("Vendas")).toBeTruthy();
    expect(screen.getByText("Comercial · Resumo")).toBeTruthy();
    expect(screen.getByText("Aparece como imagem do relatório")).toBeTruthy();
  });

  it("sem escolha acompanha o primeiro aparelho que ja informou o item", () => {
    render(<TvPreview tvId={4} items={[ITEM({ id: 1 })]} devices={[DEVICE({ id: 7, label: "Chrome em Windows" }), DEVICE({ id: 8, label: "Smart TV", current_item_id: 1 })]} />);

    expect(screen.getByRole("img")).toBeTruthy();
    expect(screen.getByText(/Ao vivo: item 1 de 1/)).toBeTruthy();
  });

  it("a capa do video e a 16:9 de tamanho maximo e, se nao existir, cai na media (nunca a de faixas pretas)", () => {
    render(<TvPreview tvId={4} items={[ITEM({ id: 3, kind: "youtube", image_url: null, video_id: "dQw4w9WgXcQ" })]} devices={[DEVICE({ current_item_id: 3 })]} />);
    const capa = screen.getByAltText("Capa do vídeo do YouTube") as HTMLImageElement;
    expect(capa.src).toContain("/maxresdefault.jpg");
    expect(capa.src).not.toContain("hqdefault");

    fireEvent.error(capa);

    expect((screen.getByAltText("Capa do vídeo do YouTube") as HTMLImageElement).src).toContain("/mqdefault.jpg");
  });

  it("com varios aparelhos em exibicao deixa escolher qual acompanhar", () => {
    render(
      <TvPreview
        tvId={4}
        items={[ITEM({ id: 1 }), ITEM({ id: 2, image_url: "/static/uploads/tv/b.png" })]}
        devices={[DEVICE({ id: 7, label: "Chrome em Windows", current_item_id: 1 }), DEVICE({ id: 8, label: "Smart TV", current_item_id: 2 })]}
      />,
    );
    expect((screen.getByRole("img") as HTMLImageElement).src).toContain("a.png");

    fireEvent.click(screen.getByRole("button", { name: "Smart TV" }));

    expect((screen.getByRole("img") as HTMLImageElement).src).toContain("b.png");
  });

  it("pagina de relatorio em imagem pronta mostra a imagem real, buscada com o login de quem olha", async () => {
    fetchPreview.mockResolvedValue("blob:imagem-real");
    const item = ITEM({ id: 4, kind: "report_page", image_url: null, report_name: "Vendas", display_mode: "image", image_state: "ready", image_updated_at: "2026-12-07T10:00:00Z" });
    render(<TvPreview tvId={4} items={[item]} devices={[DEVICE({ current_item_id: 4 })]} />);

    await waitFor(() => expect((screen.getByRole("img") as HTMLImageElement).src).toBe("blob:imagem-real"));
    expect(fetchPreview).toHaveBeenCalledWith(4, 4, "2026-12-07T10:00:00Z");
  });

  it("sem acesso ao relatorio a imagem nao vem e o cartao explica o motivo", async () => {
    fetchPreview.mockRejectedValue({ response: { status: 403 } });
    const item = ITEM({ id: 4, kind: "report_page", image_url: null, report_name: "Vendas", display_mode: "image", image_state: "ready" });
    render(<TvPreview tvId={4} items={[item]} devices={[DEVICE({ current_item_id: 4 })]} />);

    expect(await screen.findByText(/só aparece para quem tem acesso a este relatório/)).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("Vendas")).toBeTruthy();
  });

  it("imagem ainda sendo baixada nem tenta buscar: fica o cartao", () => {
    const item = ITEM({ id: 4, kind: "report_page", image_url: null, report_name: "Vendas", display_mode: "image", image_state: "pending" });
    render(<TvPreview tvId={4} items={[item]} devices={[DEVICE({ current_item_id: 4 })]} />);

    expect(fetchPreview).not.toHaveBeenCalled();
    expect(screen.getByText("Aparece como imagem do relatório")).toBeTruthy();
  });
});
