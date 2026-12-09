import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../../api/alerts";
import type { Alert } from "../../api/alerts";
import AlertsTab from "./AlertsTab";

vi.mock("../../api/alerts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/alerts")>()),
  listAllAlerts: vi.fn(),
  listReportsForNewAlert: vi.fn(),
  listReportMeasures: vi.fn(),
  createAlert: vi.fn(),
  updateAlert: vi.fn(),
  deleteAlert: vi.fn(),
}));
vi.mock("../../context/BrandingContext", () => ({ useBranding: () => ({ settings: { timezone: "UTC" } }) }));
vi.mock("../../context/AuthContext", () => ({ useAuth: () => ({ user: { id: 1, name: "Eu", email: "eu@empresa.com" } }) }));
vi.mock("../../api/accessPanel", () => ({ searchSubjects: vi.fn().mockResolvedValue([]) }));

const listar = vi.mocked(api.listAllAlerts);
const relatorios = vi.mocked(api.listReportsForNewAlert);
const medidas = vi.mocked(api.listReportMeasures);
const criar = vi.mocked(api.createAlert);
const atualizar = vi.mocked(api.updateAlert);
const excluir = vi.mocked(api.deleteAlert);

function alerta(extra: Partial<Alert> = {}): Alert {
  return {
    id: 5,
    report_id: 34,
    report_name: "Vendas Mensal",
    collection_id: 3,
    collection_name: "Comercial",
    created_by_name: "Armando",
    name: "Meta batida",
    measure_name: "Total",
    table_name: null,
    condition: ">",
    threshold: 10,
    recipients: ["a@empresa.com"],
    subject: null,
    message: null,
    check_interval_minutes: 60,
    cooldown_hours: 24,
    enabled: true,
    last_checked_at: null,
    last_triggered_at: null,
    last_value: null,
    last_status: null,
    last_message: null,
    created_at: "2026-11-04T10:00:00Z",
    can_edit: true,
    can_delete: true,
    ...extra,
  };
}

/** Abre o menu dos 3 pontinhos da linha que traz o texto dado */
function abrirMenu(textoDaLinha: string) {
  const linha = screen.getByText(textoDaLinha).closest("tr") as HTMLElement;
  fireEvent.click(within(linha).getByRole("button", { name: "Mais opções" }));
}

const ESCOLHA = { report_id: 34, report_name: "Vendas Mensal", collection_id: 3, collection_name: "Comercial" };

beforeEach(() => {
  vi.resetAllMocks();
  listar.mockResolvedValue([alerta()]);
  relatorios.mockResolvedValue([ESCOLHA]);
  medidas.mockResolvedValue([{ measure_name: "Total", table_name: "Vendas" }]);
});

describe("modulo Alertas", () => {
  it("lista os alertas de todas as colecoes com o resumo", async () => {
    listar.mockResolvedValue([alerta(), alerta({ id: 6, name: "Outro", enabled: false, collection_name: "RH" })]);
    render(<AlertsTab />);

    expect(await screen.findByText("Meta batida")).toBeTruthy();
    expect(screen.getByText("RH")).toBeTruthy();
    expect(screen.getByText(/2 alerta\(s\), 1 ativo\(s\)/)).toBeTruthy();
  });

  it("filtra pelo texto digitado", async () => {
    listar.mockResolvedValue([alerta(), alerta({ id: 6, name: "Outro", collection_name: "RH" })]);
    render(<AlertsTab />);
    await screen.findByText("Meta batida");

    fireEvent.change(screen.getByPlaceholderText(/Filtrar/), { target: { value: "RH" } });

    expect(screen.queryByText("Meta batida")).toBeNull();
    expect(screen.getByText("Outro")).toBeTruthy();
  });

  it("so mostra editar e excluir quando o servidor permite", async () => {
    listar.mockResolvedValue([alerta({ can_edit: false, can_delete: false })]);
    render(<AlertsTab />);
    await screen.findByText("Meta batida");

    expect(screen.queryByRole("button", { name: "Mais opções" })).toBeNull();
  });

  it("pausa um alerta pela colecao dele e recarrega a lista", async () => {
    atualizar.mockResolvedValue(alerta({ enabled: false }));
    render(<AlertsTab />);
    await screen.findByText("Meta batida");

    abrirMenu("Meta batida");
    fireEvent.click(screen.getByRole("button", { name: "Pausar" }));

    await waitFor(() => expect(atualizar).toHaveBeenCalledWith(3, 5, { enabled: false }));
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(2));
  });

  it("exclui so depois de confirmar", async () => {
    excluir.mockResolvedValue();
    render(<AlertsTab />);
    await screen.findByText("Meta batida");

    abrirMenu("Meta batida");
    fireEvent.click(screen.getByRole("button", { name: "Excluir" }));
    expect(excluir).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Excluir" }));

    await waitFor(() => expect(excluir).toHaveBeenCalledWith(3, 5));
  });

  it("edita um alerta: abre o formulario com os dados e salva pela colecao", async () => {
    atualizar.mockResolvedValue(alerta());
    render(<AlertsTab />);
    await screen.findByText("Meta batida");

    abrirMenu("Meta batida");
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    await screen.findByText("Editar alerta");
    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(atualizar).toHaveBeenCalledTimes(1));
    expect(atualizar.mock.calls[0][0]).toBe(3);
    expect(atualizar.mock.calls[0][1]).toBe(5);
    expect(atualizar.mock.calls[0][2]).toMatchObject({ threshold: 99, measure_name: "Total" });
  });

  it("cria um alerta novo: escolhe o relatorio, preenche e envia para a colecao dele", async () => {
    criar.mockResolvedValue(alerta());
    render(<AlertsTab />);
    await screen.findByText("Meta batida");

    fireEvent.click(screen.getByRole("button", { name: "Novo alerta" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "34" } });
    await waitFor(() => expect(medidas).toHaveBeenCalledWith(3, 34));
    await screen.findByText("Vendas / Total");
    // Quem cria ja vem como destinatario; mais uma pessoa entra pelo campo "Enviar para"
    const destinatarios = screen.getByRole("combobox", { name: "Enviar para" });
    fireEvent.change(destinatarios, { target: { value: "gestor@empresa.com" } });
    fireEvent.keyDown(destinatarios, { key: "Enter" });
    fireEvent.click(screen.getByRole("radio", { name: /Torna-se/ }));
    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar alerta" }));

    await waitFor(() => expect(criar).toHaveBeenCalledTimes(1));
    expect(criar.mock.calls[0][0]).toBe(3);
    expect(criar.mock.calls[0][1]).toBe(34);
    expect(criar.mock.calls[0][2]).toMatchObject({
      measure_name: "Total",
      condition: ">",
      threshold: 10,
      recipients: ["eu@empresa.com", "gestor@empresa.com"],
    });
  });

  it("sem como listar as medidas, deixa digitar o nome da medida", async () => {
    medidas.mockRejectedValue(new Error("falhou"));
    criar.mockResolvedValue(alerta());
    render(<AlertsTab />);
    await screen.findByText("Meta batida");

    fireEvent.click(screen.getByRole("button", { name: "Novo alerta" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "34" } });
    const campo = await screen.findByLabelText("Nome da medida");
    fireEvent.change(campo, { target: { value: "Faturamento" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar alerta" }));

    await waitFor(() => expect(criar).toHaveBeenCalledTimes(1));
    expect(criar.mock.calls[0][2]).toMatchObject({ measure_name: "Faturamento", condition: "changes", recipients: ["eu@empresa.com"] });
  });

  it("sem relatorio onde criar, o botao Novo alerta nao aparece", async () => {
    relatorios.mockResolvedValue([]);
    render(<AlertsTab />);
    await screen.findByText("Meta batida");

    expect(screen.queryByRole("button", { name: "Novo alerta" })).toBeNull();
  });

  it("mostra a mensagem quando a lista nao carrega", async () => {
    listar.mockRejectedValue(new Error("falhou"));
    render(<AlertsTab />);

    expect(await screen.findByText("Não foi possível carregar os alertas.")).toBeTruthy();
  });
});

describe("Alertas paginadas", () => {
  const muitas = () =>
    Array.from({ length: 25 }, (_, i) => alerta({ id: i + 1, report_name: `Relatorio ${String(i + 1).padStart(2, "0")}` }));

  it("mostra 20 por pagina e leva o resto para a segunda", async () => {
    listar.mockResolvedValue(muitas());
    render(<AlertsTab />);

    expect(await screen.findByText("Relatorio 01")).toBeTruthy();
    expect(screen.getByText("Relatorio 20")).toBeTruthy();
    expect(screen.queryByText("Relatorio 21")).toBeNull();
    expect(screen.getByText("1-20 de 25")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Página 2" }));

    expect(screen.getByText("Relatorio 21")).toBeTruthy();
    expect(screen.getByText("Relatorio 25")).toBeTruthy();
    expect(screen.queryByText("Relatorio 01")).toBeNull();
    expect(screen.getByText("21-25 de 25")).toBeTruthy();
  });

  it("deixa escolher quantas linhas ver e volta para a primeira pagina", async () => {
    listar.mockResolvedValue(muitas());
    render(<AlertsTab />);
    await screen.findByText("Relatorio 01");

    fireEvent.click(screen.getByRole("button", { name: "Página 2" }));
    fireEvent.change(screen.getByLabelText("Linhas por página"), { target: { value: "50" } });

    expect(screen.getByText("Relatorio 01")).toBeTruthy();
    expect(screen.getByText("Relatorio 25")).toBeTruthy();
    expect(screen.getByText("1-25 de 25")).toBeTruthy();
  });
});
