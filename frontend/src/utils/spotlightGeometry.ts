/** Onde o visual escolhido cai na area do relatorio, a partir do tamanho da pagina e do modo de exibicao dela. So devolve uma
 * caixa quando a conta fecha com certeza: destaque no lugar errado e pior que sem destaque. */

export interface PageSizeInfo {
  type?: number;
  width?: number;
  height?: number;
}

export interface SpotlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

// Valores de models.PageSizeType e models.DisplayOption do powerbi-client
const SIZE_WIDESCREEN = 0;
const SIZE_STANDARD = 1;
const SIZE_LETTER = 3;
const DISPLAY_FIT_TO_PAGE = 0;
const DISPLAY_FIT_TO_WIDTH = 1;

/** Tamanho da pagina em pixels do relatorio. Tamanho predefinido (16:9, 4:3, Carta) vem sem largura e altura. */
export function pageDimensions(size: PageSizeInfo | undefined | null): { width: number; height: number } | null {
  if (!size) return null;
  if (size.width && size.height && size.width > 0 && size.height > 0) return { width: size.width, height: size.height };
  if (size.type === SIZE_WIDESCREEN) return { width: 1280, height: 720 };
  if (size.type === SIZE_STANDARD) return { width: 960, height: 720 };
  if (size.type === SIZE_LETTER) return { width: 816, height: 1056 };
  return null;
}

export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Enfeites que podem ficar atras ou na frente de um visual de dados sem indicar nada
const DECORATIVE_TYPES = ["shape", "basicShape", "image", "textbox", "actionButton"];

function overlapRatio(a: LayoutBox, b: LayoutBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  return (width * height) / Math.min(a.width * a.height, b.width * b.height);
}

/** A API de visuais do Power BI nao informa o grupo de cada visual, e a posicao de quem esta num grupo vem relativa ao canto
 * do grupo (nao da pagina). Dois visuais de dados nunca ficam um sobre o outro numa pagina normal: se ficarem, as coordenadas
 * sao relativas a grupos e a posicao na pagina e desconhecida. Nesse caso e melhor nao destacar que destacar no lugar errado. */
export function placementIsReliable(target: { name: string } & LayoutBox, visuals: { name: string; type: string; layout?: Partial<LayoutBox> }[]): boolean {
  for (const other of visuals) {
    const l = other.layout;
    if (other.name === target.name || DECORATIVE_TYPES.includes(other.type)) continue;
    if (l?.x == null || l.y == null || !l.width || !l.height) continue;
    if (overlapRatio(target, { x: l.x, y: l.y, width: l.width, height: l.height }) > 0.1) return false;
  }
  return true;
}

export function spotlightRect(
  page: { width: number; height: number },
  visual: { x: number; y: number; width: number; height: number },
  frame: { width: number; height: number },
  displayOption: number | undefined,
): SpotlightRect | null {
  if (frame.width <= 0 || frame.height <= 0) return null;
  let scale: number;
  let offsetX: number;
  let offsetY: number;
  if (displayOption === undefined || displayOption === DISPLAY_FIT_TO_PAGE) {
    // A pagina cabe inteira na area e fica centralizada
    scale = Math.min(frame.width / page.width, frame.height / page.height);
    offsetX = (frame.width - page.width * scale) / 2;
    offsetY = (frame.height - page.height * scale) / 2;
  } else if (displayOption === DISPLAY_FIT_TO_WIDTH) {
    // Ocupa a largura e comeca no topo; o que passa da altura rola, e a rolagem nao e conhecida
    scale = frame.width / page.width;
    offsetX = 0;
    offsetY = 0;
  } else {
    // Tamanho real: depende da rolagem e do alinhamento do relatorio
    return null;
  }
  const rect = { left: offsetX + visual.x * scale, top: offsetY + visual.y * scale, width: visual.width * scale, height: visual.height * scale };
  const outside = rect.left < -2 || rect.top < -2 || rect.left + rect.width > frame.width + 2 || rect.top + rect.height > frame.height + 2;
  return outside ? null : rect;
}
