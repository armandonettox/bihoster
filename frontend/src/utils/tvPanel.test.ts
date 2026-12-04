import { beforeEach, describe, expect, it } from "vitest";
import type { AppSettings } from "../api/settings";
import { adoptLegacyToken, forgetTvToken, savedTvToken } from "../api/tvPlayer";
import { DEFAULT_TV_PANEL_TEXTS, contrastRatio, isTvPanelCustomized, readableOn, tvPanelColors, tvPanelLook } from "./tvPanel";
import { formatAgo, tvStatusText } from "./tvTime";

const settings = (patch: Partial<AppSettings> = {}) => ({ primary_color: "#1E3A6B", logo_url: null, ...patch }) as unknown as AppSettings;

describe("tvPanelLook - o que o painel mostra", () => {
  it("sem marca carregada ou sem nada personalizado, vale o padrao", () => {
    expect(tvPanelLook(null).texts).toEqual(DEFAULT_TV_PANEL_TEXTS);
    const look = tvPanelLook(settings());
    expect(look.texts).toEqual(DEFAULT_TV_PANEL_TEXTS);
    expect(look.bgColor).toBe("#000000");
    expect(look.bgUrl).toBeNull();
    expect(look.logoUrl).toBeNull();
  });

  it("texto da marca vale; em branco ou so com espacos volta ao padrao", () => {
    const look = tvPanelLook(settings({ tv_panel_title: "Painel da Best", tv_panel_message: "   ", tv_panel_button: null } as Partial<AppSettings>));

    expect(look.texts.title).toBe("Painel da Best");
    expect(look.texts.message).toBe(DEFAULT_TV_PANEL_TEXTS.message);
    expect(look.texts.button).toBe(DEFAULT_TV_PANEL_TEXTS.button);
  });

  it("o botao usa a cor principal da marca e o fundo, a cor e a imagem escolhidas", () => {
    const look = tvPanelLook(settings({ primary_color: "#252D65", tv_panel_bg_color: "#FFFFFF", tv_panel_bg_url: "/static/uploads/f.png", logo_url: "/static/uploads/l.png" } as Partial<AppSettings>));

    expect(look.accent).toBe("#252D65");
    expect(look.bgColor).toBe("#FFFFFF");
    expect(look.bgUrl).toContain("/static/uploads/f.png");
    expect(look.logoUrl).toContain("/static/uploads/l.png");
  });
});

describe("isTvPanelCustomized", () => {
  it("so e personalizado quando algum campo do painel tem valor", () => {
    expect(isTvPanelCustomized(null)).toBe(false);
    expect(isTvPanelCustomized(settings())).toBe(false);
    expect(isTvPanelCustomized(settings({ tv_panel_title: "   " } as Partial<AppSettings>))).toBe(false);
    expect(isTvPanelCustomized(settings({ tv_panel_bg_color: "#FFFFFF" } as Partial<AppSettings>))).toBe(true);
    expect(isTvPanelCustomized(settings({ tv_panel_bg_url: "/static/uploads/f.png" } as Partial<AppSettings>))).toBe(true);
    expect(isTvPanelCustomized(settings({ tv_panel_ended_message: "Digite de novo" } as Partial<AppSettings>))).toBe(true);
  });
});

describe("cores legiveis", () => {
  it("fundo escuro leva texto claro e fundo claro leva texto escuro", () => {
    expect(readableOn("#000000")).toBe("#ffffff");
    expect(readableOn("#252D65")).toBe("#ffffff");
    expect(readableOn("#FFFFFF")).toBe("#000000");
    expect(readableOn("#FDE68A")).toBe("#000000");
  });

  it("cor que nao e hexadecimal nao quebra", () => {
    expect(readableOn("azul")).toBe("#ffffff");
  });

  it("com imagem de fundo o texto e sempre claro e a imagem ganha uma pelicula escura", () => {
    const colors = tvPanelColors(tvPanelLook(settings({ tv_panel_bg_color: "#FFFFFF", tv_panel_bg_url: "/static/uploads/f.png" } as Partial<AppSettings>)));

    expect(colors.fg).toBe("#ffffff");
    expect(colors.veil).not.toBeNull();
  });

  it("sem imagem o texto acompanha o fundo e nao ha pelicula", () => {
    const claro = tvPanelColors(tvPanelLook(settings({ tv_panel_bg_color: "#FFFFFF" } as Partial<AppSettings>)));
    const escuro = tvPanelColors(tvPanelLook(settings()));

    expect(claro.fg).toBe("#111827");
    expect(escuro.fg).toBe("#ffffff");
    expect(claro.veil).toBeNull();
  });

  it("o texto do botao e legivel sobre a cor da marca", () => {
    const claro = { tv_panel_bg_color: "#FFFFFF" } as Partial<AppSettings>;
    expect(tvPanelColors(tvPanelLook(settings({ primary_color: "#252D65", ...claro }))).buttonText).toBe("#ffffff");
    expect(tvPanelColors(tvPanelLook(settings({ primary_color: "#FDE68A" }))).buttonText).toBe("#000000");
  });

  it("o botao usa a cor da marca, mas passa a usar a cor do texto quando a marca some no fundo escolhido", () => {
    const visivel = tvPanelColors(tvPanelLook(settings({ primary_color: "#00AFAA" })));
    const sumido = tvPanelColors(tvPanelLook(settings({ primary_color: "#1E3A6B", tv_panel_bg_color: "#252D65" } as Partial<AppSettings>)));

    expect(visivel.buttonBg).toBe("#00AFAA");
    expect(sumido.buttonBg).toBe("#ffffff");
    // Sem personalizar nada (fundo preto), a marca escura tambem some: o botao fica branco, como a TV sempre foi
    expect(tvPanelColors(tvPanelLook(settings({ primary_color: "#1E3A6B" }))).buttonBg).toBe("#ffffff");
    expect(sumido.buttonText).toBe("#000000");
  });

  it("contraste: cores iguais valem 1 e preto no branco vale 21", () => {
    expect(contrastRatio("#252D65", "#252D65")).toBeCloseTo(1, 5);
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 0);
  });
});

describe("formatAgo e tvStatusText", () => {
  const agora = new Date("2026-12-03T12:00:00Z").getTime();
  const atras = (segundos: number) => new Date(agora - segundos * 1000).toISOString();

  it("escreve ha quanto tempo em palavras curtas", () => {
    expect(formatAgo(atras(20), agora)).toBe("agora");
    expect(formatAgo(atras(5 * 60), agora)).toBe("há 5 min");
    expect(formatAgo(atras(3 * 3600), agora)).toBe("há 3 h");
    expect(formatAgo(atras(24 * 3600), agora)).toBe("há 1 dia");
    expect(formatAgo(atras(3 * 24 * 3600), agora)).toBe("há 3 dias");
    expect(formatAgo(null, agora)).toBe("");
  });

  it("diz se a TV esta em exibicao, sem sinal ou nunca foi conectada", () => {
    expect(tvStatusText({ status: "live", online_devices: 1, last_seen_at: null }, agora)).toBe("Em exibição agora");
    expect(tvStatusText({ status: "live", online_devices: 3, last_seen_at: null }, agora)).toBe("Em exibição agora, em 3 aparelhos");
    expect(tvStatusText({ status: "silent", online_devices: 0, last_seen_at: atras(600) }, agora)).toBe("Sem sinal há 10 min");
    expect(tvStatusText({ status: "silent", online_devices: 0, last_seen_at: null }, agora)).toBe("Sem sinal");
    expect(tvStatusText({ status: "never", online_devices: 0, last_seen_at: null }, agora)).toBe("Nunca conectada");
  });
});

describe("token da TV guardado no aparelho", () => {
  beforeEach(() => localStorage.clear());

  it("o /painel guarda um token so por aparelho e esquece quando pedido", () => {
    expect(savedTvToken()).toBeNull();
    localStorage.setItem("tv_token", "abc");
    expect(savedTvToken()).toBe("abc");

    forgetTvToken();

    expect(savedTvToken()).toBeNull();
  });

  it("quem abre o link antigo leva a conexao que ja tinha para o painel novo", () => {
    localStorage.setItem("tv_token_segredo123", "token-antigo");

    expect(adoptLegacyToken("segredo123")).toBe(true);

    expect(savedTvToken()).toBe("token-antigo");
    expect(localStorage.getItem("tv_token_segredo123")).toBeNull();
  });

  it("link antigo sem conexao guardada nao inventa token", () => {
    expect(adoptLegacyToken("segredo123")).toBe(false);
    expect(savedTvToken()).toBeNull();
  });
});
