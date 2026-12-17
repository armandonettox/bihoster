import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GatewayAuthorize from "./GatewayAuthorize";

const mocks = vi.hoisted(() => ({ authorizeGateway: vi.fn(), replace: vi.fn() }));

vi.mock("../api/services", () => ({ authorizeGateway: mocks.authorizeGateway }));

const STATE = "abcdefghijklmnopqrstuvwxyz012345";

function renderAt(query: string) {
  return render(
    <MemoryRouter initialEntries={[`/gateway/authorize${query}`]}>
      <GatewayAuthorize />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.authorizeGateway.mockReset();
  mocks.replace.mockReset();
  vi.stubGlobal("location", { replace: mocks.replace });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GatewayAuthorize", () => {
  it("pede o codigo com o servico, o state e o destino, e leva o navegador de volta ao servico", async () => {
    mocks.authorizeGateway.mockResolvedValue("https://n8n.app.exemplo.com/__gw/callback?code=abc");
    renderAt(`?service=n8n&state=${STATE}&next=%2Fworkflows`);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("https://n8n.app.exemplo.com/__gw/callback?code=abc"));
    expect(mocks.authorizeGateway).toHaveBeenCalledTimes(1);
    expect(mocks.authorizeGateway).toHaveBeenCalledWith("n8n", STATE, "/workflows");
  });

  it("sem destino, usa a raiz do servico", async () => {
    mocks.authorizeGateway.mockResolvedValue("https://n8n.app.exemplo.com/__gw/callback?code=abc");
    renderAt(`?service=n8n&state=${STATE}`);

    await waitFor(() => expect(mocks.authorizeGateway).toHaveBeenCalledWith("n8n", STATE, "/"));
  });

  it.each([["?state=" + STATE], ["?service=n8n"], [""]])("link incompleto (%j) mostra o aviso e nao pede codigo", (query) => {
    renderAt(query);

    expect(screen.getByRole("alert").textContent).toMatch(/incompleto/);
    expect(mocks.authorizeGateway).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("sem permissao (403), avisa e nao sai da pagina", async () => {
    mocks.authorizeGateway.mockRejectedValue({ response: { status: 403, data: { detail: "Voce nao tem acesso a este servico" } } });
    renderAt(`?service=n8n&state=${STATE}`);

    expect((await screen.findByRole("alert")).textContent).toMatch(/não tem acesso/);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("portao nao configurado (503) tem aviso proprio", async () => {
    mocks.authorizeGateway.mockRejectedValue({ response: { status: 503 } });
    renderAt(`?service=n8n&state=${STATE}`);

    expect((await screen.findByRole("alert")).textContent).toMatch(/não foi configurado/);
  });

  it("erro inesperado mostra mensagem generica", async () => {
    mocks.authorizeGateway.mockRejectedValue(new Error("rede"));
    renderAt(`?service=n8n&state=${STATE}`);

    expect((await screen.findByRole("alert")).textContent).toMatch(/Tente de novo/);
  });

  it.each(["http://n8n.app.exemplo.com/__gw/callback?code=abc", "javascript:alert(1)", "https://u:p@n8n.app.exemplo.com/x"])(
    "nunca segue um endereco que nao seja https limpo (%s)",
    async (url) => {
      mocks.authorizeGateway.mockResolvedValue(url);
      renderAt(`?service=n8n&state=${STATE}`);

      expect((await screen.findByRole("alert")).textContent).toMatch(/com segurança/);
      expect(mocks.replace).not.toHaveBeenCalled();
    },
  );
});
