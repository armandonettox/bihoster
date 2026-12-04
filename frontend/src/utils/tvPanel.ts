import type { AppSettings } from "../api/settings";
import { assetUrl } from "../api/client";

/** Os textos da tela /painel (onde a TV digita o codigo) quando a marca nao personalizou nada. */
export const DEFAULT_TV_PANEL_TEXTS = {
  title: "Conectar esta TV",
  message: "Digite o código de acesso que aparece no módulo Modo TV, no cadastro desta TV.",
  button: "Conectar",
  endedTitle: "Conexão encerrada",
  endedMessage: "A conexão desta TV acabou. Digite o código para conectar de novo.",
};

export type TvPanelTexts = typeof DEFAULT_TV_PANEL_TEXTS;

/** O fundo padrao do painel: preto, como a TV sempre foi. */
export const DEFAULT_TV_PANEL_BG = "#000000";
const FALLBACK_ACCENT = "#1E3A6B";

/** O que o painel mostra, ja com o texto padrao onde a marca deixou em branco. */
export interface TvPanelLook {
  texts: TvPanelTexts;
  logoUrl: string | null;
  bgColor: string;
  bgUrl: string | null;
  accent: string;
}

function custom(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  return text === "" ? null : text;
}

export function tvPanelLook(settings: AppSettings | null): TvPanelLook {
  const d = DEFAULT_TV_PANEL_TEXTS;
  return {
    texts: {
      title: custom(settings?.tv_panel_title) ?? d.title,
      message: custom(settings?.tv_panel_message) ?? d.message,
      button: custom(settings?.tv_panel_button) ?? d.button,
      endedTitle: custom(settings?.tv_panel_ended_title) ?? d.endedTitle,
      endedMessage: custom(settings?.tv_panel_ended_message) ?? d.endedMessage,
    },
    logoUrl: settings?.logo_url ? assetUrl(settings.logo_url) : null,
    bgColor: settings?.tv_panel_bg_color || DEFAULT_TV_PANEL_BG,
    bgUrl: settings?.tv_panel_bg_url ? assetUrl(settings.tv_panel_bg_url) : null,
    accent: settings?.primary_color || FALLBACK_ACCENT,
  };
}

/** O painel foi personalizado em algo (para a linha da lista da Marca dizer "Personalizado")? */
export function isTvPanelCustomized(settings: AppSettings | null): boolean {
  if (!settings) return false;
  return [
    settings.tv_panel_title,
    settings.tv_panel_message,
    settings.tv_panel_button,
    settings.tv_panel_ended_title,
    settings.tv_panel_ended_message,
    settings.tv_panel_bg_color,
    settings.tv_panel_bg_url,
  ].some((value) => custom(value) !== null);
}

/** Contraste entre duas cores hexadecimais (1 a 21): abaixo de 3 uma some na outra. */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

function luminance(hex: string): number {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return 0;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(match[1].slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Preto ou branco, o que ler melhor em cima da cor dada. */
export function readableOn(hex: string): "#000000" | "#ffffff" {
  return luminance(hex) > 0.4 ? "#000000" : "#ffffff";
}

/** As cores do painel: com imagem de fundo o texto e sempre claro (a imagem ganha uma pelicula escura); sem imagem,
 * o texto acompanha o fundo escolhido. */
export function tvPanelColors(look: TvPanelLook): { fg: string; muted: string; line: string; veil: string | null; buttonBg: string; buttonText: string } {
  const light = look.bgUrl ? true : readableOn(look.bgColor) === "#ffffff";
  const fg = light ? "#ffffff" : "#111827";
  // O botao usa a cor da marca; se ela some no fundo escolhido (contraste baixo), ele passa a usar a cor do texto
  const base = look.bgUrl ? "#000000" : look.bgColor;
  const lost = contrastRatio(look.accent, base) < 3;
  const buttonBg = lost ? fg : look.accent;
  return {
    fg,
    muted: light ? "rgba(255, 255, 255, 0.78)" : "rgba(17, 24, 39, 0.75)",
    line: light ? "rgba(255, 255, 255, 0.45)" : "rgba(17, 24, 39, 0.4)",
    veil: look.bgUrl ? "rgba(0, 0, 0, 0.5)" : null,
    buttonBg,
    buttonText: readableOn(buttonBg),
  };
}
