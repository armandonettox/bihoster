import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PermissionLevelsHelp from "./PermissionLevelsHelp";

describe("PermissionLevelsHelp", () => {
  it("fica fechada e abre ao passar o mouse, fechando ao sair", () => {
    render(<PermissionLevelsHelp kind="report" />);
    expect(screen.queryByRole("tooltip")).toBeNull();

    const trigger = screen.getByRole("button", { name: "Entenda os níveis de permissão" });
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement);
    expect(screen.getByRole("tooltip").textContent).toContain("Ver e exportar");

    fireEvent.mouseLeave(trigger.parentElement as HTMLElement);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("o clique fixa a explicacao aberta e outro clique fecha", () => {
    render(<PermissionLevelsHelp kind="report" />);
    const trigger = screen.getByRole("button", { name: "Entenda os níveis de permissão" });

    fireEvent.click(trigger);
    expect(screen.getByRole("tooltip").textContent).toContain("Gerenciar");

    fireEvent.click(trigger);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("explica os niveis do tipo de item aberto", () => {
    render(<PermissionLevelsHelp kind="dataset" />);
    fireEvent.click(screen.getByRole("button", { name: "Entenda os níveis de permissão" }));

    const texto = screen.getByRole("tooltip").textContent ?? "";
    expect(texto).toContain("Ver e atualizar");
    expect(texto).not.toContain("Ver e exportar");
  });
});
