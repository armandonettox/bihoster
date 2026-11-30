import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { Group } from "../api/groups";
import { ADMIN_ACCESS, AccessContext, buildAccess } from "../context/AccessContext";
import GroupsPermissionsView from "./GroupsPermissionsView";

vi.mock("../context/ToastContext", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("../context/BrandingContext", () => ({ useBranding: () => ({ settings: { timezone: "America/Sao_Paulo" } }) }));
vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: { id: 1 } }) }));

const nomeDoGrupo = (n: number) => `Grupo ${String(n).padStart(2, "0")}`;

function grupos(quantidade: number): Group[] {
  return Array.from({ length: quantidade }, (_, i) => ({
    id: i + 1,
    name: nomeDoGrupo(i + 1),
    is_default: false,
    is_admin_group: false,
  }));
}

function abrir(quantidade: number, filter = "") {
  const props = { users: [], invites: [], grants: [], onChanged: vi.fn(), creating: false, onCloseCreate: vi.fn() };
  const montar = (texto: string) => (
    <AccessContext.Provider value={buildAccess(ADMIN_ACCESS)}>
      <MemoryRouter>
        <GroupsPermissionsView {...props} groups={grupos(quantidade)} filter={texto} />
      </MemoryRouter>
    </AccessContext.Provider>
  );
  const resultado = render(montar(filter));
  return { ...resultado, buscar: (texto: string) => resultado.rerender(montar(texto)) };
}

describe("GroupsPermissionsView - paginacao", () => {
  it("mostra 20 grupos por pagina e leva o resto para a segunda", () => {
    abrir(25);

    expect(screen.getByText(nomeDoGrupo(1))).toBeTruthy();
    expect(screen.getByText(nomeDoGrupo(20))).toBeTruthy();
    expect(screen.queryByText(nomeDoGrupo(21))).toBeNull();
    expect(screen.getByText("1-20 de 25")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Página 2" }));

    expect(screen.getByText(nomeDoGrupo(21))).toBeTruthy();
    expect(screen.getByText(nomeDoGrupo(25))).toBeTruthy();
    expect(screen.queryByText(nomeDoGrupo(1))).toBeNull();
    expect(screen.getByText("21-25 de 25")).toBeTruthy();
  });

  it("deixa escolher quantas linhas ver", () => {
    abrir(25);

    fireEvent.change(screen.getByLabelText("Linhas por página"), { target: { value: "10" } });

    expect(screen.getByText(nomeDoGrupo(10))).toBeTruthy();
    expect(screen.queryByText(nomeDoGrupo(11))).toBeNull();
    expect(screen.getByText("1-10 de 25")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Linhas por página"), { target: { value: "50" } });

    expect(screen.getByText(nomeDoGrupo(25))).toBeTruthy();
    expect(screen.getByText("1-25 de 25")).toBeTruthy();
  });

  it("a busca filtra todos os grupos e volta para a primeira pagina", () => {
    const { buscar } = abrir(25);
    fireEvent.click(screen.getByRole("button", { name: "Página 2" }));
    expect(screen.getByText(nomeDoGrupo(25))).toBeTruthy();

    buscar("Grupo 2");

    // Do Grupo 20 ao Grupo 25: 6 resultados, todos numa pagina so
    expect(screen.getByText(nomeDoGrupo(20))).toBeTruthy();
    expect(screen.getByText(nomeDoGrupo(25))).toBeTruthy();
    expect(screen.queryByText(nomeDoGrupo(1))).toBeNull();
    expect(screen.getByText("1-6 de 6")).toBeTruthy();
  });
});
