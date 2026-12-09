import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import KebabMenu from "./KebabMenu";

function abrirComBotaoEm(top: number, bottom: number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    top,
    bottom,
    left: 0,
    right: 100,
    width: 28,
    height: 28,
    x: 0,
    y: top,
    toJSON: () => ({}),
  });
  render(<KebabMenu floating>{() => <button type="button">Editar</button>}</KebabMenu>);
  fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
  return screen.getByText("Editar").parentElement as HTMLElement;
}

describe("KebabMenu flutuante", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("abre para baixo quando ha espaco, com top e sem bottom", () => {
    window.innerHeight = 900;
    const menu = abrirComBotaoEm(100, 128);
    expect(menu.style.top).toBe("132px");
    expect(menu.style.bottom).toBe("");
  });

  it("abre para cima perto do rodape e zera o top do CSS da classe", () => {
    window.innerHeight = 639;
    const menu = abrirComBotaoEm(496, 524);
    // sem top auto, o top da classe somado ao bottom jogava a janela para fora da tela
    expect(menu.style.top).toBe("auto");
    expect(menu.style.bottom).toBe("147px");
  });
});
