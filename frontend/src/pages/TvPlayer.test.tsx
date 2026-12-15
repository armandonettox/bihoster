import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as playerApi from "../api/tvPlayer";
import type { PlayerItem } from "../api/tvPlayer";
import TvPlayer from "./TvPlayer";

vi.mock("../api/tvPlayer", () => ({
  connectTv: vi.fn(),
  fetchPlaylist: vi.fn(),
  fetchItemEmbed: vi.fn(),
  fetchItemImage: vi.fn(),
  peekItemImage: vi.fn(() => null),
  savedTvToken: vi.fn(),
  forgetTvToken: vi.fn(),
  sendHeartbeat: vi.fn(),
}));
const marca = vi.hoisted(() => ({ settings: null as unknown }));
vi.mock("../context/BrandingContext", () => ({ useBranding: () => ({ settings: marca.settings, loaded: true, reload: vi.fn() }) }));
const embedMontagens = vi.hoisted(() => ({ count: 0, refresh: (() => {}) as () => void }));
vi.mock("../components/ReportEmbed", async () => {
  const React = await import("react");
  return {
    default: React.forwardRef(function Embed({ forcePage, reportId }: { forcePage?: string; reportId: number }, ref: any) {
      React.useEffect(() => {
        embedMontagens.count += 1;
      }, []);
      React.useImperativeHandle(ref, () => ({ refreshData: async () => embedMontagens.refresh() }));
      return <div data-testid="embed">{`embed ${reportId} pagina ${forcePage}`}</div>;
    }),
  };
});

const sendHeartbeat = vi.mocked(playerApi.sendHeartbeat);
const connectTv = vi.mocked(playerApi.connectTv);
const fetchPlaylist = vi.mocked(playerApi.fetchPlaylist);
const savedTvToken = vi.mocked(playerApi.savedTvToken);
const forgetTvToken = vi.mocked(playerApi.forgetTvToken);
const fetchItemImage = vi.mocked(playerApi.fetchItemImage);
const peekItemImage = vi.mocked(playerApi.peekItemImage);

const RELATORIO: PlayerItem = {
  id: 10,
  report_id: 7,
  kind: "report_page",
  seconds: 20,
  report_name: "Vendas",
  page_name: "ReportSection2",
  image_url: null,
  video_id: null,
  sound: false,
};
const IMAGEM: PlayerItem = { id: 11, report_id: null, kind: "image", seconds: 5, report_name: null, page_name: null, image_url: "/static/uploads/tv/a.png", video_id: null, sound: false };
const VIDEO: PlayerItem = { id: 12, report_id: null, kind: "youtube", seconds: 40, report_name: null, page_name: null, image_url: null, video_id: "dQw4w9WgXcQ", sound: true };

function abrir() {
  return render(
    <MemoryRouter initialEntries={["/painel"]}>
      <Routes>
        <Route path="/painel" element={<TvPlayer />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** A imagem da programacao (tem alt vazio, entao nao aparece como "img" para o leitor de tela) */
const imagem = () => document.querySelector("img.tv-player-image") as HTMLImageElement;
const digitar = (valor: string) => fireEvent.change(screen.getByLabelText("Código de acesso"), { target: { value: valor } });
const enviar = () => fireEvent.click(screen.getByRole("button", { name: "Conectar" }));

beforeEach(() => {
  vi.resetAllMocks();
  embedMontagens.count = 0;
  embedMontagens.refresh = () => {};
  savedTvToken.mockReturnValue(null);
  sendHeartbeat.mockResolvedValue(undefined);
  peekItemImage.mockReturnValue(null);
  marca.settings = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TvPlayer - entrar", () => {
  it("sem conexao guardada, pede o codigo", async () => {
    abrir();

    expect(await screen.findByRole("heading", { name: "Conectar esta TV" })).toBeTruthy();
    expect(fetchPlaylist).not.toHaveBeenCalled();
  });

  it("so deixa conectar com os 6 digitos e ignora o que nao e numero", async () => {
    abrir();
    await screen.findByLabelText("Código de acesso");

    digitar("12ab3");
    expect((screen.getByLabelText("Código de acesso") as HTMLInputElement).value).toBe("123");
    expect((screen.getByRole("button", { name: "Conectar" }) as HTMLButtonElement).disabled).toBe(true);

    digitar("1234567");
    expect((screen.getByLabelText("Código de acesso") as HTMLInputElement).value).toBe("123456");
    expect((screen.getByRole("button", { name: "Conectar" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("codigo errado mostra o aviso e limpa o campo", async () => {
    connectTv.mockRejectedValue({ response: { status: 403 } });
    abrir();
    await screen.findByLabelText("Código de acesso");

    digitar("111111");
    enviar();

    expect((await screen.findByRole("alert")).textContent).toContain("Código incorreto");
    expect((screen.getByLabelText("Código de acesso") as HTMLInputElement).value).toBe("");
  });

  it("muitas tentativas erradas avisa para esperar", async () => {
    connectTv.mockRejectedValue({ response: { status: 429 } });
    abrir();
    await screen.findByLabelText("Código de acesso");

    digitar("111111");
    enviar();

    expect((await screen.findByRole("alert")).textContent).toContain("Muitas tentativas");
  });

  it("codigo de duas TVs ao mesmo tempo avisa para esperar o proximo", async () => {
    connectTv.mockRejectedValue({ response: { status: 409 } });
    abrir();
    await screen.findByLabelText("Código de acesso");

    digitar("111111");
    enviar();

    expect((await screen.findByRole("alert")).textContent).toContain("mais de uma TV");
  });

  it("a tela do codigo usa os textos, a cor e a imagem da marca", async () => {
    marca.settings = {
      primary_color: "#252D65",
      logo_url: "/static/uploads/logo.png",
      tv_panel_title: "Painel da Best",
      tv_panel_message: "Digite o código da sua TV.",
      tv_panel_button: "Entrar",
      tv_panel_bg_color: "#FFFFFF",
      tv_panel_bg_url: "/static/uploads/fundo.png",
    };
    abrir();

    expect(await screen.findByRole("heading", { name: "Painel da Best" })).toBeTruthy();
    expect(screen.getByText("Digite o código da sua TV.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Entrar" })).toBeTruthy();
    expect(document.querySelector("img.tv-panel-logo")?.getAttribute("src")).toContain("logo.png");
    expect((screen.getByTestId("tv-panel") as HTMLElement).style.backgroundImage).toContain("fundo.png");
  });

  it("a tela de conexao encerrada usa o titulo e a mensagem da marca", async () => {
    marca.settings = { tv_panel_ended_title: "Sessão acabou", tv_panel_ended_message: "Peça um código novo." };
    savedTvToken.mockReturnValue("token-velho");
    fetchPlaylist.mockRejectedValue({ response: { status: 401 } });
    abrir();

    expect(await screen.findByRole("heading", { name: "Sessão acabou" })).toBeTruthy();
    expect(screen.getByText("Peça um código novo.")).toBeTruthy();
  });

  it("codigo certo conecta e passa o primeiro item", async () => {
    connectTv.mockResolvedValue("token-novo");
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [RELATORIO] });
    abrir();
    await screen.findByLabelText("Código de acesso");

    digitar("123456");
    enviar();

    expect((await screen.findByTestId("embed")).textContent).toBe("embed 7 pagina ReportSection2");
    expect(connectTv).toHaveBeenCalledWith("123456");
    expect(fetchPlaylist).toHaveBeenCalledWith("token-novo");
  });

  it("com a conexao guardada, entra direto sem pedir codigo", async () => {
    savedTvToken.mockReturnValue("token-guardado");
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [IMAGEM] });
    abrir();

    await waitFor(() => expect(imagem()).not.toBeNull());
    expect(screen.queryByLabelText("Código de acesso")).toBeNull();
  });

  it("conexao guardada que o servidor recusou: esquece e pede o codigo de novo", async () => {
    savedTvToken.mockReturnValue("token-velho");
    fetchPlaylist.mockRejectedValue({ response: { status: 401 } });
    abrir();

    expect(await screen.findByText(/A conexão desta TV acabou/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Conexão encerrada" })).toBeTruthy();
    expect(forgetTvToken).toHaveBeenCalled();
    expect(screen.getByLabelText("Código de acesso")).toBeTruthy();
  });

  it("sem rede ao abrir, nao pede o codigo a toa: segue tentando com a conexao guardada", async () => {
    savedTvToken.mockReturnValue("token-guardado");
    fetchPlaylist.mockRejectedValue(new Error("Network Error"));
    abrir();

    expect(await screen.findByText("Nada para mostrar ainda")).toBeTruthy();
    expect(screen.queryByLabelText("Código de acesso")).toBeNull();
    expect(forgetTvToken).not.toHaveBeenCalled();
  });
});

describe("TvPlayer - passar a programacao", () => {
  beforeEach(() => {
    savedTvToken.mockReturnValue("tk");
  });

  async function comItens(items: PlayerItem[], refreshMinutes: number | null = null) {
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items, refresh_minutes: refreshMinutes });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    abrir();
    await waitFor(() => expect(fetchPlaylist).toHaveBeenCalled());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
  const avancar = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it("cada item fica o tempo dele e depois passa para o proximo, voltando ao primeiro no fim", async () => {
    await comItens([RELATORIO, IMAGEM, VIDEO]);
    expect(screen.getByTestId("embed")).toBeTruthy();

    await avancar(19_000);
    expect(screen.getByTestId("embed")).toBeTruthy();
    await avancar(1_500);
    expect(imagem()).not.toBeNull(); // imagem: 5 s

    await avancar(5_200);
    expect(document.querySelector("iframe")).not.toBeNull(); // video: 40 s

    await avancar(40_200);
    expect(screen.getByTestId("embed")).toBeTruthy(); // voltou ao primeiro
  });

  it("paginas seguidas do mesmo relatorio trocam so a pagina, sem abrir o relatorio de novo", async () => {
    const outraPagina = { ...RELATORIO, id: 13, page_name: "ReportSection3" };
    await comItens([RELATORIO, outraPagina]);
    expect(screen.getByTestId("embed").textContent).toContain("ReportSection2");

    await avancar(20_500);

    expect(screen.getByTestId("embed").textContent).toContain("ReportSection3");
    expect(embedMontagens.count).toBe(1);
  });

  it("relatorios diferentes abrem cada um o seu", async () => {
    const outro = { ...RELATORIO, id: 14, report_id: 8 };
    await comItens([RELATORIO, outro]);

    await avancar(20_500);

    expect(embedMontagens.count).toBe(2);
  });

  it("atualiza os dados do relatorio no intervalo configurado, sem recarregar", async () => {
    const atualizar = vi.fn();
    embedMontagens.refresh = atualizar;
    await comItens([RELATORIO], 5);

    await avancar(4 * 60_000);
    expect(atualizar).not.toHaveBeenCalled();
    await avancar(70_000);

    expect(atualizar).toHaveBeenCalledTimes(1);
    expect(embedMontagens.count).toBe(1);
  });

  it("sem intervalo configurado nao atualiza sozinha", async () => {
    const atualizar = vi.fn();
    embedMontagens.refresh = atualizar;
    await comItens([RELATORIO], null);

    await avancar(30 * 60_000);

    expect(atualizar).not.toHaveBeenCalled();
  });

  it("o video do YouTube toca mudo ou com som conforme a configuracao do item", async () => {
    await comItens([{ ...VIDEO, sound: false }]);
    expect(document.querySelector("iframe")!.getAttribute("src")).toContain("mute=1");
  });

  it("video com som pedido nao vai mudo", async () => {
    await comItens([VIDEO]);

    const src = document.querySelector("iframe")!.getAttribute("src")!;

    expect(src).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(src).toContain("mute=0");
    expect(src).toContain("autoplay=1");
  });

  it("a pagina do relatorio abre exatamente a pagina do item", async () => {
    await comItens([RELATORIO]);

    expect(screen.getByTestId("embed").textContent).toContain("ReportSection2");
  });

  it("as setas trocam de item e o espaco pausa a rotacao", async () => {
    await comItens([RELATORIO, IMAGEM]);

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(imagem()).not.toBeNull();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByTestId("embed")).toBeTruthy();

    fireEvent.keyDown(window, { key: " " });
    await avancar(60_000);
    expect(screen.getByTestId("embed")).toBeTruthy(); // pausado: nao trocou
  });

  it("com um item so, nao troca nem mostra a barra de progresso", async () => {
    await comItens([IMAGEM]);

    await avancar(30_000);

    expect(imagem()).not.toBeNull();
    expect(document.querySelector(".slideshow-progress")).toBeNull();
  });

  it("lista vazia avisa que nao ha nada para mostrar", async () => {
    await comItens([]);

    expect(screen.getByText("Nada para mostrar ainda")).toBeTruthy();
  });

  it("confere a lista de tempos em tempos e passa a mostrar o que mudou", async () => {
    await comItens([IMAGEM]);
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [{ ...IMAGEM, image_url: "/static/uploads/tv/nova.png" }] });

    await avancar(3 * 60 * 1000 + 500);

    await waitFor(() => expect(imagem().getAttribute("src")).toContain("nova.png"));
  });

  it("se o servidor encerrar a conexao na conferencia, volta para a tela do codigo", async () => {
    await comItens([IMAGEM]);
    fetchPlaylist.mockRejectedValue({ response: { status: 401 } });

    await avancar(3 * 60 * 1000 + 500);

    expect(await screen.findByText(/A conexão desta TV acabou/)).toBeTruthy();
    expect(forgetTvToken).toHaveBeenCalled();
  });

  it("falha de rede na conferencia nao derruba a tela: segue mostrando o que ja tem", async () => {
    await comItens([IMAGEM]);
    fetchPlaylist.mockRejectedValue(new Error("Network Error"));

    await avancar(3 * 60 * 1000 + 500);

    expect(imagem()).not.toBeNull();
    expect(forgetTvToken).not.toHaveBeenCalled();
  });
});

/** O video mudo que segura a TV acordada (o jsdom nao toca video: cada teste diz o que o play() faz) */
const videoAcordado = () => document.querySelector("video.tv-player-keep-awake") as HTMLVideoElement | null;

function jsdomToca(comportamento: "toca" | "recusa") {
  let pausado = true;
  Object.defineProperty(HTMLMediaElement.prototype, "paused", { configurable: true, get: () => pausado });
  HTMLMediaElement.prototype.play = vi.fn(() => {
    if (comportamento === "recusa") return Promise.reject(new Error("NotAllowedError"));
    pausado = false;
    return Promise.resolve();
  });
  return {
    pausar: () => {
      pausado = true;
    },
  };
}

describe("TvPlayer - tela acesa", () => {
  afterEach(() => {
    // volta ao comportamento do jsdom para os outros testes
    delete (HTMLMediaElement.prototype as any).paused;
    delete (HTMLMediaElement.prototype as any).play;
  });

  it("o video que segura a tela acesa existe ja na tela do codigo", async () => {
    abrir();

    expect(await screen.findByRole("heading", { name: "Conectar esta TV" })).toBeTruthy();
    expect(videoAcordado()).not.toBeNull();
  });

  it("e continua o mesmo elemento quando o painel passa a tocar", async () => {
    savedTvToken.mockReturnValue(null);
    connectTv.mockResolvedValue("novo-token");
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [IMAGEM] });
    abrir();
    await screen.findByLabelText("Código de acesso");
    const antes = videoAcordado();

    digitar("123456");
    enviar();
    await waitFor(() => expect(imagem()).not.toBeNull());

    expect(videoAcordado()).toBe(antes);
  });

  it("o sinal de vida diz que o video esta tocando", async () => {
    jsdomToca("toca");
    savedTvToken.mockReturnValue("token-guardado");
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [IMAGEM] });
    abrir();

    await waitFor(() => expect(sendHeartbeat).toHaveBeenCalledWith("token-guardado", IMAGEM.id, "playing"));
  });

  it("o sinal de vida diz que a TV recusou o video", async () => {
    jsdomToca("recusa");
    savedTvToken.mockReturnValue("token-guardado");
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [IMAGEM] });
    abrir();

    await waitFor(() => expect(sendHeartbeat).toHaveBeenCalledWith("token-guardado", IMAGEM.id, "blocked"));
  });

  it("religa o video na hora quando a TV o pausa", async () => {
    const tv = jsdomToca("toca");
    abrir();
    await screen.findByRole("heading", { name: "Conectar esta TV" });
    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1));

    tv.pausar();
    fireEvent(videoAcordado() as HTMLVideoElement, new Event("pause"));

    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2));
  });

  /** Abre o painel ja tocando, com o relogio falso, e devolve o video que segura a tela */
  async function abrirTocando() {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    jsdomToca("toca");
    savedTvToken.mockReturnValue("token-guardado");
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [IMAGEM] });
    abrir();
    await waitFor(() => expect(imagem()).not.toBeNull());
    return videoAcordado() as HTMLVideoElement;
  }

  const passar = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it("troca o video por um novo e avisa que esta bloqueado quando a TV da erro de decodificacao", async () => {
    const antes = await abrirTocando();
    Object.defineProperty(antes, "error", { configurable: true, value: { code: 3 } });

    await passar(30_000 + 100);

    expect(videoAcordado()).not.toBe(antes);
    await waitFor(() => expect(sendHeartbeat).toHaveBeenCalledWith("token-guardado", IMAGEM.id, "blocked"));
  });

  it("troca o video quando ele diz que toca mas o tempo nao anda", async () => {
    const antes = await abrirTocando();
    Object.defineProperty(antes, "readyState", { configurable: true, value: 4 });

    await passar(30_000 + 100);

    expect(videoAcordado()).not.toBe(antes);
    await waitFor(() => expect(sendHeartbeat).toHaveBeenCalledWith("token-guardado", IMAGEM.id, "blocked"));
  });

  it("volta a dizer que toca quando o tempo do video novo anda", async () => {
    const antes = await abrirTocando();
    Object.defineProperty(antes, "readyState", { configurable: true, value: 4 });
    await passar(30_000 + 100);
    const novo = videoAcordado() as HTMLVideoElement;
    expect(novo).not.toBe(antes);
    sendHeartbeat.mockClear();

    Object.defineProperty(novo, "currentTime", { configurable: true, value: 1.5 });
    fireEvent(novo, new Event("timeupdate"));

    await waitFor(() => expect(sendHeartbeat).toHaveBeenCalledWith("token-guardado", IMAGEM.id, "playing"));
  });

  it("nao troca o video quando o tempo esta andando", async () => {
    const antes = await abrirTocando();
    Object.defineProperty(antes, "readyState", { configurable: true, value: 4 });
    Object.defineProperty(antes, "currentTime", { configurable: true, value: 0.8 });
    fireEvent(antes, new Event("timeupdate"));

    await passar(30_000 + 100);

    expect(videoAcordado()).toBe(antes);
  });

  it("com o decodificador quebrado, troca o video no maximo uma vez a cada 30 segundos", async () => {
    const antes = await abrirTocando();
    Object.defineProperty(antes, "error", { configurable: true, value: { code: 3 } });
    await passar(30_000 + 100);
    const segundo = videoAcordado() as HTMLVideoElement;
    Object.defineProperty(segundo, "error", { configurable: true, value: { code: 3 } });

    await passar(10_000);
    expect(videoAcordado()).toBe(segundo);

    await passar(20_000 + 100);
    expect(videoAcordado()).not.toBe(segundo);
  });
});

describe("TvPlayer - sinal de vida", () => {
  it("manda o sinal ao entrar em exibicao e de minuto em minuto", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    savedTvToken.mockReturnValue("token-guardado");
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [IMAGEM] });
    abrir();
    await waitFor(() => expect(imagem()).not.toBeNull());
    await waitFor(() => expect(sendHeartbeat).toHaveBeenCalled());
    expect(sendHeartbeat.mock.calls[0][0]).toBe("token-guardado");
    const antes = sendHeartbeat.mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000 + 100);
    });

    expect(sendHeartbeat.mock.calls.length).toBeGreaterThan(antes);
  });

  it("o sinal leva o item que esta na tela", async () => {
    savedTvToken.mockReturnValue("token-guardado");
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [IMAGEM] });
    abrir();
    await waitFor(() => expect(imagem()).not.toBeNull());

    await waitFor(() => expect(sendHeartbeat).toHaveBeenCalledWith("token-guardado", IMAGEM.id, expect.anything()));
  });

  it("o servidor recusar o sinal (aparelho desconectado) volta para a tela do codigo", async () => {
    savedTvToken.mockReturnValue("token-guardado");
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [IMAGEM] });
    sendHeartbeat.mockRejectedValue({ response: { status: 401 } });
    abrir();

    expect(await screen.findByText(/A conexão desta TV acabou/)).toBeTruthy();
    expect(forgetTvToken).toHaveBeenCalled();
  });

  it("falha de rede no sinal nao derruba a tela", async () => {
    savedTvToken.mockReturnValue("token-guardado");
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [IMAGEM] });
    sendHeartbeat.mockRejectedValue(new Error("Network Error"));
    abrir();

    await waitFor(() => expect(imagem()).not.toBeNull());
    expect(forgetTvToken).not.toHaveBeenCalled();
  });
});

describe("TvPlayer - pagina de relatorio como imagem", () => {
  const COMO_IMAGEM: PlayerItem = { ...RELATORIO, display_mode: "image", image_version: "2026-12-04T10:00:00+00:00" };

  beforeEach(() => {
    savedTvToken.mockReturnValue("tk");
  });

  async function comItens(items: PlayerItem[]) {
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items, refresh_minutes: null });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    abrir();
    await waitFor(() => expect(fetchPlaylist).toHaveBeenCalled());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
  const avancar = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it("mostra a imagem baixada do relatorio, sem abrir o relatorio ao vivo", async () => {
    fetchItemImage.mockResolvedValue("blob:imagem-1");

    await comItens([COMO_IMAGEM]);

    expect(fetchItemImage).toHaveBeenCalledWith("tk", 10, "2026-12-04T10:00:00+00:00");
    const img = await screen.findByAltText("Vendas");
    expect(img.getAttribute("src")).toBe("blob:imagem-1");
    expect(screen.queryByTestId("embed")).toBeNull();
    expect(embedMontagens.count).toBe(0);
  });

  it("baixa de antemao a imagem dos proximos itens, para a troca ser direta", async () => {
    fetchItemImage.mockResolvedValue("blob:x");
    await comItens([COMO_IMAGEM, { ...COMO_IMAGEM, id: 11, image_version: "v9" }]);

    expect(fetchItemImage).toHaveBeenCalledWith("tk", 11, "v9");
  });

  it("imagem ja guardada entra na tela direto, sem Preparando", async () => {
    peekItemImage.mockReturnValue("blob:guardada");
    fetchItemImage.mockImplementation(() => new Promise(() => {}));
    await comItens([COMO_IMAGEM]);

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByAltText("Vendas").getAttribute("src")).toBe("blob:guardada");
  });

  it("a imagem do relatorio ocupa a tela toda (sem faixas pretas)", async () => {
    fetchItemImage.mockResolvedValue("blob:imagem-1");
    await comItens([COMO_IMAGEM]);

    expect((await screen.findByAltText("Vendas")).className).toContain("tv-player-shot");
  });

  it("as imagens ficam todas na tela, so a da vez visivel: a troca nao passa por tela vazia", async () => {
    fetchItemImage.mockImplementation(async (_t, id) => `blob:img-${id}`);
    await comItens([COMO_IMAGEM, { ...COMO_IMAGEM, id: 11, report_name: "Custos" }]);
    const container = document.body;

    const imagens = container.querySelectorAll("img.tv-player-shot");
    expect(imagens.length).toBe(2);
    expect(imagens[0].className).not.toContain("tv-player-shot-hidden");
    expect(imagens[1].className).toContain("tv-player-shot-hidden");

    await avancar(COMO_IMAGEM.seconds * 1000 + 100);

    expect(screen.queryByRole("status")).toBeNull();
    const depois = container.querySelectorAll("img.tv-player-shot");
    expect(depois[0].className).toContain("tv-player-shot-hidden");
    expect(depois[1].className).not.toContain("tv-player-shot-hidden");
  });

  it("sem imagem ainda mostra Preparando e nao busca nada", async () => {
    await comItens([{ ...COMO_IMAGEM, image_version: null }]);

    expect(screen.getByRole("status").textContent).toContain("Preparando o relatório");
    expect(screen.getByRole("status").textContent).toContain("Vendas");
    expect(fetchItemImage).not.toHaveBeenCalled();
    expect(screen.queryByTestId("embed")).toBeNull();
  });

  it("imagem nova na lista troca sozinha, e a anterior fica ate a nova chegar", async () => {
    fetchItemImage.mockResolvedValueOnce("blob:imagem-1");
    await comItens([COMO_IMAGEM]);
    expect((await screen.findByAltText("Vendas")).getAttribute("src")).toBe("blob:imagem-1");

    fetchItemImage.mockImplementationOnce(() => new Promise(() => {})); // a nova demora
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [{ ...COMO_IMAGEM, image_version: "v2" }], refresh_minutes: null });
    await avancar(61_000);

    expect(fetchItemImage).toHaveBeenLastCalledWith("tk", 10, "v2");
    expect(screen.getByAltText("Vendas").getAttribute("src")).toBe("blob:imagem-1");

    fetchItemImage.mockResolvedValueOnce("blob:imagem-2");
    fetchPlaylist.mockResolvedValue({ name: "Recepcao", items: [{ ...COMO_IMAGEM, image_version: "v3" }], refresh_minutes: null });
    await avancar(61_000);

    expect(screen.getByAltText("Vendas").getAttribute("src")).toBe("blob:imagem-2");
  });

  it("conexao encerrada ao buscar a imagem volta para a tela do codigo", async () => {
    fetchItemImage.mockRejectedValue({ response: { status: 401 } });

    await comItens([COMO_IMAGEM]);

    expect(await screen.findByLabelText("Código de acesso")).toBeTruthy();
    expect(forgetTvToken).toHaveBeenCalled();
  });

  it("falha de rede ao buscar a imagem segue em Preparando, sem pedir o codigo", async () => {
    fetchItemImage.mockRejectedValue(new Error("Network Error"));

    await comItens([COMO_IMAGEM]);

    expect(screen.getByRole("status").textContent).toContain("Preparando o relatório");
    expect(screen.queryByLabelText("Código de acesso")).toBeNull();
    expect(forgetTvToken).not.toHaveBeenCalled();
  });

  it("item ao vivo continua abrindo o relatorio de verdade", async () => {
    await comItens([{ ...RELATORIO, display_mode: "live" }]);

    expect(screen.getByTestId("embed")).toBeTruthy();
    expect(fetchItemImage).not.toHaveBeenCalled();
  });

  it("imagem e ao vivo na mesma lista: cada um do seu jeito", async () => {
    fetchItemImage.mockResolvedValue("blob:imagem-1");
    await comItens([COMO_IMAGEM, { ...RELATORIO, id: 20, report_id: 9, display_mode: "live" }]);
    expect(await screen.findByAltText("Vendas")).toBeTruthy();

    await avancar(20_500);

    expect(screen.getByTestId("embed").textContent).toContain("embed 9");
    expect(screen.queryByAltText("Vendas")).toBeNull();
  });
});
