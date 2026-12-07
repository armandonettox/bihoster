import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import FloatingSaveBar from "./FloatingSaveBar";

describe("FloatingSaveBar", () => {
  it("nao mostra nada quando nao ha o que salvar", () => {
    render(<FloatingSaveBar visible={false} onSave={vi.fn()} />);

    expect(screen.queryByRole("region", { name: "Salvar alterações" })).toBeNull();
  });

  it("mostra o aviso e salva ao clicar", () => {
    const onSave = vi.fn();
    render(<FloatingSaveBar visible onSave={onSave} />);

    expect(screen.getByText("Há mudanças ainda não salvas.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("Descartar so existe quando a tela passa onDiscard, e salvando trava os botoes", () => {
    const onDiscard = vi.fn();
    const { rerender } = render(<FloatingSaveBar visible onSave={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Descartar" })).toBeNull();

    rerender(<FloatingSaveBar visible saving onSave={vi.fn()} onDiscard={onDiscard} />);

    expect((screen.getByRole("button", { name: "Descartar" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Salvando..." }) as HTMLButtonElement).disabled).toBe(true);
  });
});
