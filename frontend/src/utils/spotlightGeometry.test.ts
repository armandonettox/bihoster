import { describe, expect, it } from "vitest";
import { pageDimensions, spotlightRect } from "./spotlightGeometry";

describe("pageDimensions", () => {
  it("usa largura e altura quando vêm", () => {
    expect(pageDimensions({ type: 4, width: 1920, height: 1080 })).toEqual({ width: 1920, height: 1080 });
  });

  it("tamanho predefinido vem sem largura e altura", () => {
    expect(pageDimensions({ type: 0 })).toEqual({ width: 1280, height: 720 });
    expect(pageDimensions({ type: 1 })).toEqual({ width: 960, height: 720 });
    expect(pageDimensions({ type: 3 })).toEqual({ width: 816, height: 1056 });
  });

  it("personalizado sem medida, celular e vazio não têm como calcular", () => {
    expect(pageDimensions({ type: 4 })).toBeNull();
    expect(pageDimensions({ type: 5 })).toBeNull();
    expect(pageDimensions(undefined)).toBeNull();
  });
});

describe("spotlightRect", () => {
  const page = { width: 1280, height: 720 };
  const visual = { x: 128, y: 72, width: 256, height: 144 };

  it("ajustar à página: escala pelo menor lado e centraliza nos dois eixos", () => {
    // Área 1280 x 1000: escala 1, sobra 280 na altura, 140 em cima
    expect(spotlightRect(page, visual, { width: 1280, height: 1000 }, 0)).toEqual({ left: 128, top: 212, width: 256, height: 144 });
    // Sem modo informado vale o mesmo
    expect(spotlightRect(page, visual, { width: 640, height: 360 }, undefined)).toEqual({ left: 64, top: 36, width: 128, height: 72 });
  });

  it("ajustar à largura: escala pela largura e começa no topo", () => {
    expect(spotlightRect(page, visual, { width: 640, height: 300 }, 1)).toEqual({ left: 64, top: 36, width: 128, height: 72 });
  });

  it("tamanho real não é calculado", () => {
    expect(spotlightRect(page, visual, { width: 1280, height: 720 }, 2)).toBeNull();
  });

  it("visual que cai fora da área ou área vazia: sem caixa", () => {
    expect(spotlightRect(page, { x: 100, y: 600, width: 200, height: 300 }, { width: 1280, height: 720 }, 0)).toBeNull();
    expect(spotlightRect(page, visual, { width: 0, height: 0 }, 0)).toBeNull();
  });
});
