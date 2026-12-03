import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import PermissionChecklist from "./PermissionChecklist";

const ITEMS = [
  { key: "relatorio.ver", label: "Ver o relatório", description: "Abrir o relatório." },
  { key: "relatorio.excluir", label: "Excluir relatório", description: "Apagar." },
  { key: "assinatura.criar", label: "Criar assinaturas", description: "" },
  { key: "assinatura.ver", label: "Ver as minhas assinaturas", description: "" },
  { key: "alerta.criar", label: "Criar alertas", description: "" },
];

function setup(selected: string[] = ["relatorio.ver"]) {
  const onChange = vi.fn();
  render(<PermissionChecklist items={ITEMS} selected={selected} busy={false} onChange={onChange} ariaLabel="Itens" />);
  return onChange;
}

describe("PermissionChecklist", () => {
  it("agrupa por assunto, com contador, e so a primeira secao vem aberta", () => {
    setup();

    expect(screen.getByRole("button", { name: /Relatório\s*1 de 2/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Assinaturas\s*0 de 2/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Alertas\s*0 de 1/ })).toBeTruthy();
    expect(screen.getByLabelText(/Ver o relatório/)).toBeTruthy();
    expect(screen.queryByLabelText(/Criar assinaturas/)).toBeNull();
  });

  it("abrir uma secao mostra os itens dela", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Assinaturas/ }));

    expect(screen.getByLabelText(/Criar assinaturas/)).toBeTruthy();
  });

  it("marcar um item entrega a lista nova", () => {
    const onChange = setup();
    fireEvent.click(screen.getByLabelText(/Excluir relatório/));

    expect(onChange).toHaveBeenCalledWith(["relatorio.ver", "relatorio.excluir"]);
  });

  it("Marcar todos e Limpar valem so para a secao aberta", () => {
    const onChange = setup(["relatorio.ver", "assinatura.criar"]);

    fireEvent.click(screen.getByRole("button", { name: "Marcar todos" }));
    expect(onChange).toHaveBeenLastCalledWith(["assinatura.criar", "relatorio.ver", "relatorio.excluir"]);

    fireEvent.click(screen.getByRole("button", { name: "Limpar" }));
    expect(onChange).toHaveBeenLastCalledWith(["assinatura.criar"]);
  });
});
