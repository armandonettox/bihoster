import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as deliveryApi from "../../api/reportDelivery";
import * as api from "../../api/subscriptions";
import type { Subscription } from "../../api/subscriptions";
import { ToastProvider } from "../../context/ToastContext";
import { makeReport } from "../../test-fixtures";
import * as accessApi from "../../api/accessPanel";
import * as powerbiApi from "../../api/powerbi";
import ReportSubscriptionsDrawer from "./ReportSubscriptionsDrawer";

vi.mock("../../api/subscriptions");
vi.mock("../../api/reportDelivery", () => ({ getDeliveryStatus: vi.fn() }));
vi.mock("../../api/powerbi", () => ({ listPowerBIPages: vi.fn() }));
vi.mock("../../api/accessPanel", () => ({ searchSubjects: vi.fn() }));

const listar = vi.mocked(api.listReportSubscriptions);
const criar = vi.mocked(api.createSubscription);
const atualizar = vi.mocked(api.updateSubscription);
const excluir = vi.mocked(api.deleteSubscription);
const enviarAgora = vi.mocked(api.runSubscriptionNow);
const historico = vi.mocked(api.listSubscriptionRuns);
const andamento = vi.mocked(deliveryApi.getDeliveryStatus);
const RELATORIO = makeReport(34, { name: "Vendas Mensal" });

function assinatura(extra: Partial<Subscription> = {}): Subscription {
  return {
    id: 7,
    report_id: 34,
    report_name: "Vendas Mensal",
    collection_id: 3,
    collection_name: "Comercial",
    name: "Resumo da manha",
    recipients: ["a@empresa.com", "b@empresa.com"],
    format: "PDF",
    days: [0, 2, 4],
    times: ["08:00"],
    frequency: "weekly",
    month_day: null,
    include_ai_summary: false,
    grant_view_access: false,
    schedule_text: "seg, qua, sex as 08:00",
    timezone: "America/Sao_Paulo",
    start_date: null,
    end_date: null,
    subject: null,
    message: null,
    page_names: [],
    enabled: true,
    next_run_at: "2026-11-05T11:00:00Z",
    last_run_at: null,
    last_status: null,
    last_message: null,
    consecutive_failures: 0,
    created_by_name: "Armando",
    created_at: "2026-11-04T10:00:00Z",
    include_link: false,
    include_preview: false,
    ...extra,
  };
}

function abrir(props: Partial<React.ComponentProps<typeof ReportSubscriptionsDrawer>> = {}) {
  const onClose = vi.fn();
  render(
    <ToastProvider>
      <ReportSubscriptionsDrawer report={RELATORIO} workspaceId={3} allowedDomains={[]} onClose={onClose} {...props} />
    </ToastProvider>,
  );
  return onClose;
}

const botao = (nome: string | RegExp) => screen.queryByRole("button", { name: nome });

beforeEach(() => {
  vi.resetAllMocks();
  listar.mockResolvedValue([]);
  vi.mocked(powerbiApi.listPowerBIPages).mockResolvedValue([]);
  vi.mocked(accessApi.searchSubjects).mockResolvedValue([]);
});

describe("ReportSubscriptionsDrawer - lista e estado vazio", () => {
  it("mostra o estado vazio com o botao de criar", async () => {
    abrir();

    expect(await screen.findByText("Ainda não há assinaturas")).toBeTruthy();
    expect(listar).toHaveBeenCalledWith(3, 34);
    expect(botao("Criar uma assinatura")).not.toBeNull();
  });

  it("sem permissao de criar, avisa e nao mostra os botoes de criar", async () => {
    abrir({ can: { create: false, edit: true, delete: true, run: true } });

    expect(await screen.findByText(/Você não tem permissão para criar/)).toBeTruthy();
    expect(botao("Criar uma assinatura")).toBeNull();
    expect(botao("Nova assinatura")).toBeNull();
  });

  it("lista cada assinatura numa sanfona fechada, com o nome", async () => {
    listar.mockResolvedValue([assinatura()]);
    abrir();

    expect(await screen.findByText("Resumo da manha")).toBeTruthy();
    expect(screen.queryByText("Destinatários")).toBeNull();
  });

  it("abrir a sanfona mostra destinatarios, anexo, frase da agenda e proximo envio", async () => {
    listar.mockResolvedValue([assinatura({ include_link: true })]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Resumo da manha" }));

    expect(screen.getByText("a@empresa.com, b@empresa.com")).toBeTruthy();
    expect(screen.getByText("PDF")).toBeTruthy();
    expect(screen.getByText(/Próximo envio/)).toBeTruthy();
    expect(screen.getByText("Botão para abrir o relatório")).toBeTruthy();
  });

  it("mostra o motivo quando o ultimo envio falhou", async () => {
    listar.mockResolvedValue([assinatura({ last_status: "error", last_message: "O servidor recusou a senha" })]);
    abrir();

    expect(await screen.findByText(/Último envio falhou: O servidor recusou a senha/)).toBeTruthy();
  });

  it("mostra o erro quando a lista nao carrega", async () => {
    listar.mockRejectedValue(new Error("rede"));
    abrir();

    expect(await screen.findByText("Não foi possível carregar as assinaturas.")).toBeTruthy();
  });
});

describe("ReportSubscriptionsDrawer - criar", { timeout: 20_000 }, () => {
  async function novaPadrao() {
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Criar uma assinatura" }));
    fireEvent.click(screen.getByRole("button", { name: /Padrão/ }));
  }

  it("escolhe o tipo antes de abrir o formulario", async () => {
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Criar uma assinatura" }));

    expect(screen.getByText("Escolher um tipo de assinatura")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Dinâmico por destinatário/ }));

    expect(screen.getByRole("note").textContent).toContain("RLS");
  });

  it("o botao Salvar so liga com alteracao valida", async () => {
    await novaPadrao();
    const salvar = screen.getByRole("button", { name: "Salvar" }) as HTMLButtonElement;
    expect(salvar.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/Nome da assinatura/), { target: { value: "Outro nome" } });
    expect(await screen.findByText("Alterações não salvas")).toBeTruthy();
    expect(screen.getByText("Contém erros")).toBeTruthy();
    expect(salvar.disabled).toBe(true);

    const campo = screen.getByPlaceholderText("Insira os endereços de e-mail");
    fireEvent.change(campo, { target: { value: "a@empresa.com," } });
    expect(screen.getByText("a@empresa.com")).toBeTruthy();
    expect(screen.queryByText("Contém erros")).toBeNull();
    expect(salvar.disabled).toBe(false);
  });

  it("cria com destinatarios em etiquetas e horario em 12 horas", async () => {
    criar.mockResolvedValue(assinatura());
    await novaPadrao();
    const campo = screen.getByPlaceholderText("Insira os endereços de e-mail");
    fireEvent.change(campo, { target: { value: "A@Empresa.com;b@empresa.com " } });
    fireEvent.change(screen.getByLabelText("Hora 1"), { target: { value: "9" } });
    fireEvent.change(screen.getByLabelText("Minuto 1"), { target: { value: "30" } });

    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(criar).toHaveBeenCalledTimes(1));
    const [ws, rel, entrada] = criar.mock.calls[0];
    expect([ws, rel]).toEqual([3, 34]);
    expect(entrada.recipients).toEqual(["a@empresa.com", "b@empresa.com"]);
    expect(entrada.times).toEqual(["09:30"]);
    expect(entrada.format).toBe("PDF");
    expect(entrada.include_link).toBe(true);
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(2));
  });

  it("dominio fora da lista marca erro e nao deixa salvar", async () => {
    abrir({ allowedDomains: ["empresa.com"] });
    fireEvent.click(await screen.findByRole("button", { name: "Criar uma assinatura" }));
    fireEvent.click(screen.getByRole("button", { name: /Padrão/ }));
    fireEvent.change(screen.getByPlaceholderText("Insira os endereços de e-mail"), { target: { value: "x@fora.com," } });

    expect(screen.getByRole("alert").textContent).toContain("fora dos domínios");
    expect((screen.getByRole("button", { name: "Salvar" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("mostra o erro do servidor e continua no formulario", async () => {
    criar.mockRejectedValue({ response: { data: { detail: "Relatorio com RLS nao pode ser assinado" } } });
    await novaPadrao();
    fireEvent.change(screen.getByPlaceholderText("Insira os endereços de e-mail"), { target: { value: "a@empresa.com," } });

    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect((await screen.findByRole("alert")).textContent).toContain("RLS");
    expect(screen.getByLabelText(/Nome da assinatura/)).toBeTruthy();
  });

  it("a frase-resumo acompanha a frequencia", async () => {
    await novaPadrao();

    expect(document.querySelector(".sub-summary")?.textContent).toMatch(/diariamente/i);
    fireEvent.change(screen.getByLabelText(/Frequência/), { target: { value: "weekdays" } });
    expect(document.querySelector(".sub-summary")?.textContent).toMatch(/segunda/i);
  });

  it("anexo Nenhum esconde o nome do anexo na previa do e-mail", async () => {
    await novaPadrao();
    fireEvent.change(screen.getByLabelText("Anexar o relatório completo"), { target: { value: "NONE" } });
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    fireEvent.click(screen.getByRole("button", { name: "Ver como o e-mail vai chegar" }));

    expect(screen.queryByText("Anexo:")).toBeNull();
    expect(screen.getByText(/Atualização do relatório Vendas Mensal/)).toBeTruthy();
  });
});

describe("ReportSubscriptionsDrawer - gerenciar", () => {
  it("editar abre o formulario preenchido e salva so o que mudou", async () => {
    listar.mockResolvedValue([assinatura()]);
    atualizar.mockResolvedValue(assinatura());
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: /Editar/ }));

    expect((screen.getByLabelText(/Nome da assinatura/) as HTMLInputElement).value).toBe("Resumo da manha");
    fireEvent.change(screen.getByLabelText("Hora 1"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(atualizar).toHaveBeenCalledTimes(1));
    expect(atualizar.mock.calls[0][0]).toBe(3);
    expect(atualizar.mock.calls[0][1]).toBe(7);
    expect(atualizar.mock.calls[0][2]?.times).toEqual(["10:00"]);
  });

  it("cancelar com alteracao pede para descartar", async () => {
    listar.mockResolvedValue([assinatura()]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: /Editar/ }));
    fireEvent.change(screen.getByLabelText(/Nome da assinatura/), { target: { value: "Mudei" } });

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    const dialogo = screen.getAllByRole("dialog").at(-1) as HTMLElement;
    expect(within(dialogo).getByText(/alterações não salvas/i)).toBeTruthy();
    fireEvent.click(within(dialogo).getByRole("button", { name: "Descartar" }));
    expect(screen.queryByLabelText(/Nome da assinatura/)).toBeNull();
  });

  it("o interruptor pausa e recarrega", async () => {
    listar.mockResolvedValue([assinatura()]);
    atualizar.mockResolvedValue(assinatura({ enabled: false }));
    abrir();

    fireEvent.click(await screen.findByRole("switch", { name: /Pausar/ }));

    await waitFor(() => expect(atualizar).toHaveBeenCalledWith(3, 7, { enabled: false }));
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(2));
  });

  it("reativar mostra o motivo quando o servidor recusa", async () => {
    listar.mockResolvedValue([assinatura({ enabled: false })]);
    atualizar.mockRejectedValue({ response: { data: { detail: "O relatorio agora usa RLS" } } });
    abrir();

    fireEvent.click(await screen.findByRole("switch", { name: /Reativar/ }));

    expect((await screen.findByRole("alert")).textContent).toContain("RLS");
  });

  it("excluir pede confirmacao e so apaga depois dela", async () => {
    listar.mockResolvedValue([assinatura()]);
    excluir.mockResolvedValue();
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: /Excluir Resumo/ }));

    expect(excluir).not.toHaveBeenCalled();
    const dialogo = screen.getAllByRole("dialog").at(-1) as HTMLElement;
    fireEvent.click(within(dialogo).getByRole("button", { name: "Excluir assinatura" }));

    await waitFor(() => expect(excluir).toHaveBeenCalledWith(3, 7));
  });

  it("cancelar a exclusao nao apaga nada", async () => {
    listar.mockResolvedValue([assinatura()]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: /Excluir Resumo/ }));
    const dialogo = screen.getAllByRole("dialog").at(-1) as HTMLElement;

    fireEvent.click(within(dialogo).getByRole("button", { name: "Cancelar" }));

    expect(excluir).not.toHaveBeenCalled();
  });

  it("o historico lista os envios com o motivo das falhas", async () => {
    listar.mockResolvedValue([assinatura()]);
    historico.mockResolvedValue([
      { id: 2, started_at: "2026-11-04T11:00:00Z", finished_at: null, status: "error", trigger: "schedule", attempts: 3, message: "Servidor de e-mail fora do ar", recipients_count: 2 },
      { id: 1, started_at: "2026-11-03T11:00:00Z", finished_at: null, status: "ok", trigger: "manual", attempts: 1, message: null, recipients_count: 2 },
    ]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Resumo da manha" }));

    fireEvent.click(screen.getByRole("button", { name: "Histórico" }));

    expect(await screen.findByText(/Falhou: Servidor de e-mail fora do ar/)).toBeTruthy();
    expect(screen.getByText(/Enviado \(manual\)/)).toBeTruthy();
    expect(historico).toHaveBeenCalledWith(3, 7);
  });
});

describe("ReportSubscriptionsDrawer - enviar agora", () => {
  beforeEach(() => {
    listar.mockResolvedValue([assinatura()]);
    enviarAgora.mockResolvedValue("job-9");
    andamento.mockResolvedValue({ status: "exporting", message: "Exportando o relatorio no Power BI...", progress: 20 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("acompanha o andamento e recarrega a lista quando termina", async () => {
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Resumo da manha" }));
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Enviar agora" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(enviarAgora).toHaveBeenCalledWith(3, 7);
    expect(screen.getByRole("status").textContent).toBe("Exportando o relatorio no Power BI...");

    andamento.mockResolvedValue({ status: "done", message: "Enviado", progress: 100 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(screen.queryByRole("status")).toBeNull();
    expect(listar).toHaveBeenCalledTimes(2);
  });

  it("mostra o erro quando o servidor recusa o envio", async () => {
    enviarAgora.mockRejectedValue({ response: { data: { detail: "Esta assinatura ja esta sendo enviada" } } });
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Resumo da manha" }));

    fireEvent.click(screen.getByRole("button", { name: "Enviar agora" }));

    expect((await screen.findByRole("alert")).textContent).toContain("ja esta sendo enviada");
  });
});

describe("ReportSubscriptionsDrawer - permissoes por item", () => {
  it("sem as permissoes do item, nao mostra editar, excluir nem enviar agora", async () => {
    listar.mockResolvedValue([assinatura({ can_edit: false, can_delete: false, can_run: false })]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Resumo da manha" }));

    expect(botao(/Editar/)).toBeNull();
    expect(botao(/Excluir/)).toBeNull();
    expect(botao("Enviar agora")).toBeNull();
    expect(botao("Histórico")).not.toBeNull();
    expect((screen.getByRole("switch") as HTMLInputElement).disabled).toBe(true);
  });

  it("quem criou a assinatura aparece na sanfona", async () => {
    listar.mockResolvedValue([assinatura({ created_by_name: "MARIA DA SILVA" })]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Resumo da manha" }));

    expect(screen.getByText(/Criada por Maria da Silva/)).toBeTruthy();
  });
});
