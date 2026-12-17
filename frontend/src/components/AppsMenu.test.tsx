import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MyService } from "../api/services";
import AppsMenu from "./AppsMenu";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  listMyServices: vi.fn(),
}));

vi.mock("react-router-dom", () => ({ useNavigate: () => mocks.navigate }));
vi.mock("../api/services", () => ({ listMyServices: mocks.listMyServices }));

function servico(extra: Partial<MyService> = {}): MyService {
  return {
    id: 1,
    name: "n8n",
    slug: "n8n",
    description: "Automacoes",
    icon: "hub",
    open_in_new_tab: true,
    url: "https://n8n.app.exemplo.com",
    ...extra,
  };
}

async function renderMenu(servicos: MyService[]) {
  mocks.listMyServices.mockResolvedValue(servicos);
  const result = render(<AppsMenu />);
  // Espera a busca terminar: o botao aparece so se houver servico
  await waitFor(() => expect(mocks.listMyServices).toHaveBeenCalled());
  await Promise.resolve();
  return result;
}

const botao = () => screen.queryByRole("button", { name: "Serviços" });

beforeEach(() => {
  mocks.navigate.mockReset();
  mocks.listMyServices.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AppsMenu - lancador de servicos", () => {
  it("sem nenhum servico, o botao nem aparece", async () => {
    await renderMenu([]);
    expect(botao()).toBeNull();
  });

  it("se a busca falhar, o botao nao aparece", async () => {
    mocks.listMyServices.mockRejectedValue(new Error("falhou"));
    render(<AppsMenu />);
    await waitFor(() => expect(mocks.listMyServices).toHaveBeenCalled());
    await Promise.resolve();
    expect(botao()).toBeNull();
  });

  it("com servicos, o botao aparece e a lista traz o nome de cada um e o Ver todos", async () => {
    await renderMenu([servico(), servico({ id: 2, name: "Grafana", slug: "grafana", icon: null, url: "https://grafana.app.exemplo.com" })]);
    fireEvent.click(await screen.findByRole("button", { name: "Serviços" }));

    expect(screen.getByRole("button", { name: /n8n/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Grafana/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Ver todos/ })).toBeTruthy();
  });

  it("os modulos do sistema nao ficam mais aqui: so na barra lateral", async () => {
    await renderMenu([servico()]);
    fireEvent.click(await screen.findByRole("button", { name: "Serviços" }));

    for (const nome of ["Administração", "Gerenciar usuários", "Coleções", "Assinaturas", "Alertas", "Relatórios", "Modo TV", "Auditoria", "Chat de IA"]) {
      expect(screen.queryByRole("button", { name: nome })).toBeNull();
    }
  });

  it("servico marcado para nova aba abre em outra aba, sem passar o endereco da pagina para ele", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await renderMenu([servico()]);
    fireEvent.click(await screen.findByRole("button", { name: "Serviços" }));
    fireEvent.click(screen.getByRole("button", { name: /n8n/ }));

    expect(open).toHaveBeenCalledWith("https://n8n.app.exemplo.com", "_blank", "noopener,noreferrer");
    expect(screen.queryByRole("button", { name: /Ver todos/ })).toBeNull(); // o menu fechou
  });

  it("servico marcado para a mesma aba troca a pagina atual", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await renderMenu([servico({ open_in_new_tab: false })]);
    fireEvent.click(await screen.findByRole("button", { name: "Serviços" }));
    fireEvent.click(screen.getByRole("button", { name: /n8n/ }));

    expect(assign).toHaveBeenCalledWith("https://n8n.app.exemplo.com");
    expect(open).not.toHaveBeenCalled();
  });

  it("servico sem endereco https nao abre", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await renderMenu([servico({ url: "http://n8n.app.exemplo.com" }), servico({ id: 2, name: "Sem endereco", url: null })]);
    fireEvent.click(await screen.findByRole("button", { name: "Serviços" }));
    fireEvent.click(screen.getByRole("button", { name: /n8n/ }));
    // O menu fecha ao escolher um item: abre de novo para tentar o outro
    fireEvent.click(screen.getByRole("button", { name: "Serviços" }));
    fireEvent.click(screen.getByRole("button", { name: /Sem endereco/ }));

    expect(open).not.toHaveBeenCalled();
  });

  it("Ver todos leva ao catalogo de servicos", async () => {
    await renderMenu([servico()]);
    fireEvent.click(await screen.findByRole("button", { name: "Serviços" }));
    fireEvent.click(screen.getByRole("button", { name: /Ver todos/ }));

    expect(mocks.navigate).toHaveBeenCalledWith("/services");
  });
});
