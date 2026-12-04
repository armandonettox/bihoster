import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as settingsApi from "../../api/settings";
import type { AppSettings } from "../../api/settings";
import GeneralTab from "./GeneralTab";

const mocks = vi.hoisted(() => ({
  showToast: vi.fn(),
  settings: null as unknown,
  reload: vi.fn(),
}));

vi.mock("../../context/ToastContext", () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock("../../context/BrandingContext", () => ({
  useBranding: () => ({ settings: mocks.settings, reload: mocks.reload }),
}));
vi.mock("../../components/PowerBiConnectionsSection", () => ({ default: () => null }));
vi.mock("../../api/settings", () => ({ updateSettings: vi.fn() }));

const updateSettings = vi.mocked(settingsApi.updateSettings);

const BASE = {
  company_name: "BIHoster",
  site_url: "https://bi.exemplo.com",
  support_email: "suporte@exemplo.com",
  force_https: false,
  timezone: "America/Sao_Paulo",
} as unknown as AppSettings;

const nome = () => screen.getByLabelText(/Nome do site/) as HTMLInputElement;
const url = () => screen.getByLabelText(/URL do site/) as HTMLInputElement;
const email = () => screen.getByLabelText(/E-mail de suporte/) as HTMLInputElement;
const fuso = () => screen.getByLabelText(/Fuso horário/) as HTMLSelectElement;
const https = () => screen.getByLabelText(/Redirecionar para HTTPS/) as HTMLInputElement;
const salvar = () => screen.getByRole("button", { name: /^Salvar/ }) as HTMLButtonElement;
const editar = (nomeDaLinha: string) => fireEvent.click(screen.getByRole("button", { name: `Editar ${nomeDaLinha}` }));
const linha = (nomeDaLinha: string) => screen.getByText(nomeDaLinha).closest("li") as HTMLElement;

async function abrir(settings: Partial<AppSettings> = {}) {
  mocks.settings = { ...BASE, ...settings };
  render(<GeneralTab />);
}

beforeEach(() => {
  mocks.showToast.mockClear();
  mocks.settings = { ...BASE };
  mocks.reload.mockReset();
  mocks.reload.mockResolvedValue(undefined);
  // Recarregar a marca devolve o que acabou de ser salvo, como o servidor faz
  updateSettings.mockReset();
  updateSettings.mockImplementation(async (data) => {
    mocks.settings = { ...(mocks.settings as object), ...data };
    return mocks.settings as AppSettings;
  });
});

describe("GeneralTab - a lista", () => {
  it("tem uma linha para cada parte, com o botão de editar, e nada aberto", async () => {
    await abrir();

    for (const nomeDaLinha of ["Dados do aplicativo", "Acesso seguro (HTTPS)"]) {
      expect(within(linha(nomeDaLinha)).getByRole("button", { name: `Editar ${nomeDaLinha}` })).toBeTruthy();
    }
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cada linha mostra o estado atual", async () => {
    await abrir();

    expect(within(linha("Dados do aplicativo")).getByText(/BIHoster · UTC−03:00|BIHoster · UTC-03:00/)).toBeTruthy();
    expect(within(linha("Acesso seguro (HTTPS)")).getByText("Desligado")).toBeTruthy();
    expect(screen.queryByText("Homepage")).toBeNull();
  });

  it("com HTTPS ligado a linha mostra Ligado", async () => {
    await abrir({ force_https: true });

    expect(within(linha("Acesso seguro (HTTPS)")).getByText("Ligado")).toBeTruthy();
  });

  it("sem a marca carregada os botões de editar ficam desligados", async () => {
    mocks.settings = null;
    render(<GeneralTab />);

    expect((screen.getByRole("button", { name: "Editar Dados do aplicativo" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("os textos da aba têm acento", async () => {
    await abrir();

    expect(screen.getByText("Configuração do aplicativo")).toBeTruthy();
    expect(screen.getByText("Dados do aplicativo")).toBeTruthy();
  });
});

describe("GeneralTab - dados do aplicativo", () => {
  it("abre com o que está salvo e o Salvar desligado", async () => {
    await abrir();
    editar("Dados do aplicativo");

    expect(nome().value).toBe("BIHoster");
    expect(url().value).toBe("https://bi.exemplo.com");
    expect(email().value).toBe("suporte@exemplo.com");
    expect(fuso().value).toBe("America/Sao_Paulo");
    expect(salvar().disabled).toBe(true);
  });

  it("mudar um campo liga o Salvar e voltar ao valor salvo desliga de novo", async () => {
    await abrir();
    editar("Dados do aplicativo");

    fireEvent.change(nome(), { target: { value: "Portal Best" } });
    expect(salvar().disabled).toBe(false);
    fireEvent.change(nome(), { target: { value: "BIHoster" } });
    expect(salvar().disabled).toBe(true);
  });

  it("Salvar manda os quatro campos, recarrega, avisa e fecha a janela", async () => {
    await abrir();
    editar("Dados do aplicativo");

    fireEvent.change(nome(), { target: { value: "Portal Best" } });
    fireEvent.change(fuso(), { target: { value: "UTC" } });
    fireEvent.click(salvar());

    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith({
        company_name: "Portal Best",
        site_url: "https://bi.exemplo.com",
        support_email: "suporte@exemplo.com",
        timezone: "UTC",
      }),
    );
    expect(mocks.reload).toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith("Configurações salvas.");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("campos opcionais vazios vão como nulo", async () => {
    await abrir();
    editar("Dados do aplicativo");

    fireEvent.change(url(), { target: { value: "" } });
    fireEvent.change(email(), { target: { value: "" } });
    fireEvent.click(salvar());

    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith(expect.objectContaining({ site_url: null, support_email: null })));
  });

  it("falha ao salvar mostra o erro na janela, mantém o que foi digitado e deixa o Salvar ligado", async () => {
    await abrir();
    editar("Dados do aplicativo");
    updateSettings.mockRejectedValueOnce({ response: { data: { detail: "Fuso inválido" } } });

    fireEvent.change(nome(), { target: { value: "Portal Best" } });
    fireEvent.click(salvar());

    expect((await screen.findByRole("alert")).textContent).toBe("Fuso inválido");
    expect(nome().value).toBe("Portal Best");
    expect(salvar().disabled).toBe(false);
  });

  it("falha sem mensagem do servidor mostra um aviso padrão", async () => {
    await abrir();
    editar("Dados do aplicativo");
    updateSettings.mockRejectedValueOnce(new Error("rede"));

    fireEvent.change(nome(), { target: { value: "Portal Best" } });
    fireEvent.click(salvar());

    expect((await screen.findByRole("alert")).textContent).toBe("Não foi possível salvar as configurações.");
  });

  it("Cancelar fecha sem gravar", async () => {
    await abrir();
    editar("Dados do aplicativo");

    fireEvent.change(nome(), { target: { value: "Portal Best" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("a dica do fuso mostra o deslocamento do fuso escolhido e os fusos têm o nome correto", async () => {
    await abrir();
    editar("Dados do aplicativo");

    expect(within(fuso()).getByText(/Brasília, São Paulo/)).toBeTruthy();
    fireEvent.change(fuso(), { target: { value: "UTC" } });

    expect(screen.getByText(/Atual: UTC\+00:00\./)).toBeTruthy();
  });

  it("todo campo tem rótulo e dica ligados, e nenhum rótulo fica dentro de outro", async () => {
    await abrir();
    editar("Dados do aplicativo");

    for (const campo of [nome(), url(), email(), fuso()]) {
      expect(document.querySelector(`label[for="${campo.id}"]`)).not.toBeNull();
      expect(document.getElementById(campo.getAttribute("aria-describedby") ?? "")).not.toBeNull();
    }
    expect(document.querySelectorAll("label label")).toHaveLength(0);
  });
});

describe("GeneralTab - ligar o HTTPS", () => {
  it("o interruptor é do tipo switch, com nome e dica ligados por aria", async () => {
    await abrir();
    editar("Acesso seguro (HTTPS)");

    expect(https().getAttribute("role")).toBe("switch");
    expect(https().getAttribute("aria-labelledby")).toContain("general-force-https-label");
    expect(document.getElementById(https().getAttribute("aria-describedby") ?? "")?.textContent?.length).toBeGreaterThan(20);
  });

  it("ligar o HTTPS e salvar pede confirmação antes de gravar", async () => {
    await abrir();
    editar("Acesso seguro (HTTPS)");

    fireEvent.click(https());
    fireEvent.click(salvar());

    expect(screen.getByText("Ligar o redirecionamento para HTTPS?")).toBeTruthy();
    expect(screen.getByText(/pode ficar fora do ar/)).toBeTruthy();
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("cancelar a confirmação não grava e mantém o que estava marcado", async () => {
    await abrir();
    editar("Acesso seguro (HTTPS)");

    fireEvent.click(https());
    fireEvent.click(salvar());
    const cancelar = screen.getAllByText("Cancelar");
    fireEvent.click(cancelar[cancelar.length - 1]);

    expect(screen.queryByText("Ligar o redirecionamento para HTTPS?")).toBeNull();
    expect(updateSettings).not.toHaveBeenCalled();
    expect(https().checked).toBe(true);
    expect(salvar().disabled).toBe(false);
  });

  it("confirmar grava só o HTTPS ligado e fecha a janela", async () => {
    await abrir();
    editar("Acesso seguro (HTTPS)");

    fireEvent.click(https());
    fireEvent.click(salvar());
    fireEvent.click(screen.getByText("Ligar e salvar"));

    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith({ force_https: true }));
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith("Configurações salvas."));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("desligar o HTTPS salva sem pedir confirmação", async () => {
    await abrir({ force_https: true });
    editar("Acesso seguro (HTTPS)");

    fireEvent.click(https());
    fireEvent.click(salvar());

    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith({ force_https: false }));
    expect(screen.queryByText("Ligar o redirecionamento para HTTPS?")).toBeNull();
  });
});

describe("GeneralTab - saida de relatorio com RLS", () => {
  it("vem desligada e a linha mostra o estado", async () => {
    await abrir();

    expect(within(linha("Saída de relatório com RLS")).getByText("Desligado")).toBeTruthy();
  });

  it("ligar pede confirmacao e so depois grava", async () => {
    updateSettings.mockResolvedValue({ ...BASE, rls_output_enabled: true } as AppSettings);
    await abrir();

    editar("Saída de relatório com RLS");
    fireEvent.click(screen.getByLabelText(/Permitir saída de relatório com RLS/));
    fireEvent.click(salvar());
    expect(updateSettings).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Permitir e salvar" }));

    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith({ rls_output_enabled: true }));
  });

  it("desligar grava direto, sem confirmacao", async () => {
    updateSettings.mockResolvedValue({ ...BASE, rls_output_enabled: false } as AppSettings);
    await abrir({ rls_output_enabled: true });

    editar("Saída de relatório com RLS");
    fireEvent.click(screen.getByLabelText(/Permitir saída de relatório com RLS/));
    fireEvent.click(salvar());

    await waitFor(() => expect(updateSettings).toHaveBeenCalledWith({ rls_output_enabled: false }));
  });
});

