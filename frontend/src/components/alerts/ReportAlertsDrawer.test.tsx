import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as accessApi from "../../api/accessPanel";
import * as api from "../../api/alerts";
import type { Alert } from "../../api/alerts";
import { ToastProvider } from "../../context/ToastContext";
import { makeReport } from "../../test-fixtures";
import ReportAlertsDrawer from "./ReportAlertsDrawer";

vi.mock("../../api/alerts");
vi.mock("../../api/accessPanel", () => ({ searchSubjects: vi.fn() }));
vi.mock("../../context/AuthContext", () => ({ useAuth: () => ({ user: { id: 1, name: "Eu", email: "Eu@Empresa.com" } }) }));

const listar = vi.mocked(api.listReportAlerts);
const criar = vi.mocked(api.createAlert);
const atualizar = vi.mocked(api.updateAlert);
const excluir = vi.mocked(api.deleteAlert);
const verificar = vi.mocked(api.checkAlertNow);
const medidasDoModelo = vi.mocked(api.listReportMeasures);
const RELATORIO = makeReport(34, { name: "Vendas Mensal" });

function alerta(extra: Partial<Alert> = {}): Alert {
  return {
    id: 5,
    report_id: 34,
    report_name: "Vendas Mensal",
    collection_id: 3,
    collection_name: "Comercial",
    created_by_name: "Armando",
    name: "TOTAL DE CHAMADOS Alerta",
    measure_name: "Total",
    table_name: "Chamados",
    condition: "changes",
    threshold: 0,
    recipients: ["eu@empresa.com"],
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
    created_at: "2026-12-09T10:00:00Z",
    ...extra,
  };
}

type MedidaDeVisual = { table_name: string; measure_name: string; visual_title: string };
type VisualDaPagina = { name: string; title: string; type: string; label: string };

// O relatorio de mentira: guarda quem escuta o clique para o teste poder "clicar" num visual
let clicar: (visual: { name: string; title: string }) => void = () => {};
const medidasPorVisual = vi.fn();
const destacar = vi.fn().mockResolvedValue(undefined);
const lerFiltros = vi.fn();

function embed(visuais: VisualDaPagina[]) {
  return {
    current: {
      listPageVisuals: vi.fn().mockResolvedValue(visuais),
      spotlightVisual: destacar,
      getAlertFilters: lerFiltros,
      getVisualMeasures: medidasPorVisual,
      onVisualClick: vi.fn((listener: typeof clicar) => {
        clicar = listener;
        return () => {};
      }),
    },
  } as never;
}

const VISUAIS: VisualDaPagina[] = [
  { name: "v1", title: "TOTAL DE CHAMADOS", type: "card", label: "TOTAL DE CHAMADOS" },
  { name: "v2", title: "Resumo", type: "multiRowCard", label: "Resumo" },
  { name: "v3", title: "", type: "card", label: "card 1" },
];

const TOTAL: MedidaDeVisual = { table_name: "Chamados", measure_name: "Total", visual_title: "" };
const MEDIA: MedidaDeVisual = { table_name: "Chamados", measure_name: "Media", visual_title: "" };

function abrir(props: Partial<React.ComponentProps<typeof ReportAlertsDrawer>> = {}) {
  const onClose = vi.fn();
  render(
    <ToastProvider>
      <ReportAlertsDrawer report={RELATORIO} workspaceId={3} embedRef={embed(VISUAIS)} onClose={onClose} {...props} />
    </ToastProvider>,
  );
  return onClose;
}

const botao = (nome: string | RegExp) => screen.queryByRole("button", { name: nome });

beforeEach(() => {
  vi.resetAllMocks();
  destacar.mockResolvedValue(undefined);
  lerFiltros.mockResolvedValue({ filters: [], skipped: 0 });
  medidasPorVisual.mockResolvedValue([]);
  listar.mockResolvedValue([]);
  medidasDoModelo.mockResolvedValue([]);
  vi.mocked(accessApi.searchSubjects).mockResolvedValue([]);
});

describe("ReportAlertsDrawer - criar alerta", () => {
  it("sem alertas abre em Criar alerta, com a apresentacao e a lista de visuais pelo titulo", async () => {
    abrir();

    const select = await screen.findByLabelText("Escolha na lista");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));
    expect(screen.getByRole("tab", { name: "Criar alerta" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Nunca perca uma alteração importante")).toBeTruthy();
    expect(screen.getByText("Clique em um visual no relatório")).toBeTruthy();
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["Selecione um visual...", "TOTAL DE CHAMADOS", "Resumo", "card 1"]);
  });

  it("escolher o visual na lista le as medidas, destaca o visual e mostra Criar, que ja grava o alerta", async () => {
    medidasPorVisual.mockResolvedValue([TOTAL]);
    criar.mockResolvedValue(alerta({ id: 9 }));
    listar.mockResolvedValueOnce([]).mockResolvedValue([alerta({ id: 9 })]);
    abrir();
    const select = await screen.findByLabelText("Escolha na lista");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));

    expect(botao("Criar")).toBeNull();
    fireEvent.change(select, { target: { value: "v1" } });
    expect(await screen.findByText("Criar um alerta para")).toBeTruthy();
    expect(medidasPorVisual).toHaveBeenCalledWith({ name: "v1", title: "TOTAL DE CHAMADOS" });
    expect(destacar).toHaveBeenCalledWith("v1");
    expect(screen.getByText("Visual selecionado. Clique em outro visual para alternar.")).toBeTruthy();
    expect((screen.getByLabelText("Visual selecionado") as HTMLSelectElement).value).toBe("v1");
    fireEvent.click(await screen.findByRole("button", { name: "Criar" }));

    await waitFor(() => expect(criar).toHaveBeenCalledTimes(1));
    expect(criar).toHaveBeenCalledWith(3, 34, {
      name: "Total Alerta",
      measure_name: "Total",
      table_name: "Chamados",
      condition: "changes",
      threshold: null,
      recipients: ["eu@empresa.com"],
    });
    // Vai para Gerenciar alertas com o alerta novo aberto, e o destaque sai do relatorio
    expect(await screen.findByRole("tab", { name: /Gerenciar alertas \(1\)/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Alterações/ })).toBeTruthy();
    expect(destacar).toHaveBeenLastCalledWith(null);
  });

  it("o alerta leva os filtros que o relatorio mostra agora", async () => {
    const filtro = { kind: "basic", table: "Carteira", column: "hub", operator: "In", values: ["ES"] };
    medidasPorVisual.mockResolvedValue([TOTAL]);
    lerFiltros.mockResolvedValue({ filters: [filtro], skipped: 0 });
    criar.mockResolvedValue(alerta({ id: 9 }));
    abrir();
    const select = await screen.findByLabelText("Escolha na lista");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));
    fireEvent.change(select, { target: { value: "v1" } });
    fireEvent.click(await screen.findByRole("button", { name: "Criar" }));

    await waitFor(() => expect(criar).toHaveBeenCalledTimes(1));
    expect(lerFiltros).toHaveBeenCalledWith("v1");
    expect(criar.mock.calls[0][2]).toMatchObject({ filters: [filtro] });
  });

  it("avisa quando algum filtro do relatorio nao pode ir junto, e cria o alerta mesmo assim", async () => {
    medidasPorVisual.mockResolvedValue([TOTAL]);
    lerFiltros.mockResolvedValue({ filters: [], skipped: 2 });
    criar.mockResolvedValue(alerta({ id: 9 }));
    abrir();
    const select = await screen.findByLabelText("Escolha na lista");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));
    fireEvent.change(select, { target: { value: "v1" } });
    fireEvent.click(await screen.findByRole("button", { name: "Criar" }));

    expect(await screen.findByText(/2 filtro\(s\) do relatório não puderam ser aplicados/)).toBeTruthy();
    expect(criar.mock.calls[0][2]).not.toHaveProperty("filters");
  });

  it("se o relatorio nao responde a leitura dos filtros, cria o alerta sem filtros e avisa", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      medidasPorVisual.mockResolvedValue([TOTAL]);
      lerFiltros.mockReturnValue(new Promise(() => {}));
      criar.mockResolvedValue(alerta({ id: 9 }));
      abrir();
      const select = await screen.findByLabelText("Escolha na lista");
      await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));
      fireEvent.change(select, { target: { value: "v1" } });
      fireEvent.click(await screen.findByRole("button", { name: "Criar" }));

      await vi.advanceTimersByTimeAsync(8_500);

      await waitFor(() => expect(criar).toHaveBeenCalledTimes(1));
      expect(criar.mock.calls[0][2]).not.toHaveProperty("filters");
      expect(await screen.findByText(/1 filtro\(s\) do relatório não puderam ser aplicados/)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clicar num visual do relatorio escolhe esse visual", async () => {
    medidasPorVisual.mockResolvedValue([TOTAL]);
    abrir();
    const select = (await screen.findByLabelText("Escolha na lista")) as HTMLSelectElement;
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));

    clicar({ name: "v1", title: "TOTAL DE CHAMADOS" });

    expect(await screen.findByText("Visual selecionado. Clique em outro visual para alternar.")).toBeTruthy();
    expect(medidasPorVisual).toHaveBeenCalledWith({ name: "v1", title: "TOTAL DE CHAMADOS" });
    expect((screen.getByLabelText("Visual selecionado") as HTMLSelectElement).value).toBe("v1");
    expect(await screen.findByText("Criar um alerta para")).toBeTruthy();
    expect(destacar).toHaveBeenCalledWith("v1");
  });

  it("visual com varias medidas mostra uma linha Criar para cada uma", async () => {
    medidasPorVisual.mockResolvedValue([TOTAL, MEDIA]);
    criar.mockResolvedValue(alerta({ id: 9, measure_name: "Media" }));
    abrir();
    const select = await screen.findByLabelText("Escolha na lista");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));

    clicar({ name: "v2", title: "Resumo" });

    await screen.findByText("Criar um alerta para");
    expect(await screen.findAllByRole("button", { name: "Criar" })).toHaveLength(2);
    expect(screen.getByText("Total")).toBeTruthy();
    expect(screen.getByText("Media")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Criar" })[1]);
    await waitFor(() => expect(criar).toHaveBeenCalledTimes(1));
    expect(criar.mock.calls[0][2]).toMatchObject({ measure_name: "Media" });
  });

  it("visual sem valor avisa; Cancelar limpa a escolha e o destaque", async () => {
    medidasPorVisual.mockResolvedValueOnce([]).mockResolvedValue([TOTAL]);
    abrir();
    const select = await screen.findByLabelText("Escolha na lista");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));

    clicar({ name: "imagem", title: "" });
    expect(await screen.findByText("Este visual não tem um valor para acompanhar.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Criar" })).toBeNull();

    clicar({ name: "v1", title: "" });
    expect(await screen.findByRole("button", { name: "Criar" })).toBeTruthy();
    expect(screen.queryByText("Este visual não tem um valor para acompanhar.")).toBeNull();
    fireEvent.click(botao("Cancelar")!);
    expect(screen.queryByText("Criar um alerta para")).toBeNull();
    expect(screen.getByText("Clique em um visual no relatório")).toBeTruthy();
    expect(destacar).toHaveBeenLastCalledWith(null);
  });

  it("com a lista do modelo, esconde colunas e campos que nao sao medida", async () => {
    medidasDoModelo.mockResolvedValue([{ measure_name: "Total", table_name: "Chamados" }]);
    medidasPorVisual.mockResolvedValue([
      { table_name: "", measure_name: "Total", visual_title: "" },
      { table_name: "", measure_name: "atendente", visual_title: "" },
    ]);
    abrir();
    const select = await screen.findByLabelText("Escolha na lista");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));

    fireEvent.change(select, { target: { value: "v1" } });

    expect(await screen.findAllByRole("button", { name: "Criar" })).toHaveLength(1);
    expect(screen.getByText("Total")).toBeTruthy();
    expect(screen.queryByText("atendente")).toBeNull();
  });

  it("o rotulo do visual ('Vidas ativas') acha a medida do modelo (vidas_ativas)", async () => {
    medidasDoModelo.mockResolvedValue([{ measure_name: "vidas_ativas", table_name: "Carteira" }]);
    medidasPorVisual.mockResolvedValue([{ table_name: "", measure_name: "Vidas ativas", visual_title: "Cartão" }]);
    criar.mockResolvedValue(alerta({ id: 9, measure_name: "vidas_ativas" }));
    abrir();
    const select = await screen.findByLabelText("Escolha na lista");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));

    clicar({ name: "v1", title: "" });
    expect(await screen.findByText("vidas_ativas")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Criar" }));

    await waitFor(() => expect(criar).toHaveBeenCalledTimes(1));
    expect(criar.mock.calls[0][2]).toMatchObject({ measure_name: "vidas_ativas", table_name: "Carteira" });
  });

  it("cartao cujo nome nao casa com o modelo oferece as medidas do modelo para escolher", async () => {
    medidasDoModelo.mockResolvedValue([
      { measure_name: "mrr_ativo", table_name: "_Medidas" },
      { measure_name: "vidas_ativas", table_name: "_Medidas" },
    ]);
    medidasPorVisual.mockResolvedValue([{ table_name: "", measure_name: "Receita mensal ativa", visual_title: "", visual_type: "card" }]);
    criar.mockResolvedValue(alerta({ id: 9, measure_name: "mrr_ativo" }));
    abrir();
    const select = await screen.findByLabelText("Escolha na lista");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));

    clicar({ name: "v1", title: "" });

    expect(await screen.findByText(/Não achei a medida "Receita mensal ativa"/)).toBeTruthy();
    expect(await screen.findAllByRole("button", { name: "Criar" })).toHaveLength(2);
    // "ativa" casa com as duas, entao a ordem e a do empate (mais curta, depois alfabetica): clicar pela linha da medida certa
    const linha = screen.getByText("mrr_ativo").closest(".alr-create-row") as HTMLElement;
    fireEvent.click(within(linha).getByRole("button", { name: "Criar" }));
    await waitFor(() => expect(criar).toHaveBeenCalledTimes(1));
    expect(criar.mock.calls[0][2]).toMatchObject({ measure_name: "mrr_ativo", table_name: "_Medidas" });
  });

  it("na lista do modelo, a medida que mais se parece com o nome do cartao vem primeiro", async () => {
    medidasDoModelo.mockResolvedValue([
      { measure_name: "base_inicio_periodo", table_name: "_Medidas" },
      { measure_name: "idade_media_ativos", table_name: "_Medidas" },
      { measure_name: "receita_mensal_ativos", table_name: "_Medidas" },
    ]);
    medidasPorVisual.mockResolvedValue([{ table_name: "", measure_name: "Receita dos ativos", visual_title: "", visual_type: "cardVisual" }]);
    criar.mockResolvedValue(alerta({ id: 9, measure_name: "receita_mensal_ativos" }));
    abrir();
    const select = await screen.findByLabelText("Escolha na lista");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));

    clicar({ name: "v1", title: "" });

    expect(await screen.findByText(/Não achei a medida "Receita dos ativos"/)).toBeTruthy();
    fireEvent.click((await screen.findAllByRole("button", { name: "Criar" }))[0]);
    await waitFor(() => expect(criar).toHaveBeenCalledTimes(1));
    expect(criar.mock.calls[0][2]).toMatchObject({ measure_name: "receita_mensal_ativos" });
  });

  it("segmentacao que nao casa com o modelo continua sem valor para acompanhar", async () => {
    medidasDoModelo.mockResolvedValue([{ measure_name: "mrr_ativo", table_name: "_Medidas" }]);
    medidasPorVisual.mockResolvedValue([{ table_name: "", measure_name: "Estado", visual_title: "", visual_type: "slicer" }]);
    abrir();
    const select = await screen.findByLabelText("Escolha na lista");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(4));

    clicar({ name: "v1", title: "" });

    expect(await screen.findByText("Este visual não tem um valor para acompanhar.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Criar" })).toBeNull();
  });

  it("sem visual na pagina, lista as medidas do modelo", async () => {
    medidasDoModelo.mockResolvedValue([{ measure_name: "Receita", table_name: "Vendas" }]);
    abrir({ embedRef: embed([]) });

    const select = await screen.findByLabelText("Escolha na lista");
    expect(await within(select).findByRole("option", { name: "Receita" })).toBeTruthy();
    fireEvent.change(select, { target: { value: "medida:Vendas\u0001Receita" } });
    expect(await screen.findByRole("button", { name: "Criar" })).toBeTruthy();
  });

  it("se a pagina demora demais para responder, lista as medidas do modelo", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      medidasDoModelo.mockResolvedValue([{ measure_name: "Receita", table_name: "Vendas" }]);
      const travado = {
        current: {
          listPageVisuals: vi.fn().mockReturnValue(new Promise(() => {})),
          spotlightVisual: destacar,
          getVisualMeasures: medidasPorVisual,
          onVisualClick: vi.fn(() => () => {}),
        },
      } as never;
      abrir({ embedRef: travado });
      expect(await screen.findByText("Carregando visuais...")).toBeTruthy();

      await vi.advanceTimersByTimeAsync(10_500);

      expect(await screen.findByRole("option", { name: "Receita" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("sem permissao de criar, avisa e nao mostra a lista", async () => {
    abrir({ can: { create: false, edit: true, delete: true } });

    expect(await screen.findByText(/Você não tem permissão para criar alertas/)).toBeTruthy();
    expect(screen.queryByLabelText("Escolha na lista")).toBeNull();
  });
});

describe("ReportAlertsDrawer - gerenciar alertas", () => {
  it("com alertas abre em Gerenciar, com o contador e o cartao de cada alerta", async () => {
    listar.mockResolvedValue([alerta(), alerta({ id: 6, name: "Outro" })]);
    abrir();

    expect(await screen.findByRole("tab", { name: "Gerenciar alertas (2)" })).toBeTruthy();
    expect(await screen.findByText("Selecione um alerta para modificar ou remover:")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Outro" })).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("abrir o cartao mostra Alteracoes e Torna-se, e o bloco de notificacao por e-mail", async () => {
    listar.mockResolvedValue([alerta()]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" }));

    expect((screen.getByRole("radio", { name: /Alterações/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("radio", { name: /Torna-se/ })).toBeTruthy();
    expect(screen.getByText("Enviar notificação")).toBeTruthy();
    expect((screen.getByLabelText("Por meio de") as HTMLSelectElement).value).toBe("email");
    expect(screen.getByText("eu@empresa.com")).toBeTruthy();
    expect((botao("Aplicar") as HTMLButtonElement).disabled).toBe(true);
  });

  it("Torna-se pede a condicao e o valor, com Valor invalido ate digitar", async () => {
    listar.mockResolvedValue([alerta()]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" }));
    fireEvent.click(screen.getByRole("radio", { name: /Torna-se/ }));

    const condicao = screen.getByLabelText("Condição");
    expect(within(condicao).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Maior que",
      "Maior ou igual a",
      "Menor que",
      "Menor ou igual a",
      "Igual a",
      "Não é igual a",
      "Dentro do intervalo",
      "Fora do intervalo",
    ]);
    expect(screen.getByText("Valor inválido.")).toBeTruthy();
    expect((botao("Aplicar") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Contém erros")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "500" } });
    expect((botao("Aplicar") as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText("Alterações não salvas")).toBeTruthy();

    atualizar.mockResolvedValue(alerta());
    fireEvent.click(botao("Aplicar")!);
    await waitFor(() => expect(atualizar).toHaveBeenCalledTimes(1));
    expect(atualizar).toHaveBeenCalledWith(3, 5, expect.objectContaining({ condition: ">", threshold: 500, threshold_max: null, value_is_percent: false }));
  });

  it("Dentro do intervalo mostra Min e Max, cada um com Incluir", async () => {
    listar.mockResolvedValue([alerta()]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" }));
    fireEvent.click(screen.getByRole("radio", { name: /Torna-se/ }));
    fireEvent.change(screen.getByLabelText("Condição"), { target: { value: "between" } });

    expect(screen.getByLabelText("Mín")).toBeTruthy();
    expect(screen.getByLabelText("Máx")).toBeTruthy();
    expect(screen.getAllByRole("checkbox", { name: "Incluir" })).toHaveLength(2);

    fireEvent.change(screen.getByLabelText("Mín"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Máx"), { target: { value: "2" } });
    expect(screen.getByText("O mínimo não pode ser maior que o máximo.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Máx"), { target: { value: "10" } });
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Incluir" })[1]);

    atualizar.mockResolvedValue(alerta());
    fireEvent.click(botao("Aplicar")!);
    await waitFor(() => expect(atualizar).toHaveBeenCalledTimes(1));
    expect(atualizar).toHaveBeenCalledWith(
      3,
      5,
      expect.objectContaining({ condition: "between", threshold: 5, threshold_max: 10, include_min: true, include_max: false }),
    );
  });

  it("Aumenta em pede o valor e a caixa de porcentagem", async () => {
    listar.mockResolvedValue([alerta()]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" }));

    const quando = screen.getByLabelText("Quando");
    expect(within(quando).getAllByRole("option").map((o) => o.textContent)).toEqual(["Alterações", "Altera por", "Aumenta em", "Diminui em"]);
    expect(screen.queryByLabelText("Por")).toBeNull();
    fireEvent.change(quando, { target: { value: "increases_by" } });
    fireEvent.change(screen.getByLabelText("Por"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Porcentagem (%)" }));

    atualizar.mockResolvedValue(alerta());
    fireEvent.click(botao("Aplicar")!);
    await waitFor(() => expect(atualizar).toHaveBeenCalledTimes(1));
    expect(atualizar).toHaveBeenCalledWith(3, 5, expect.objectContaining({ condition: "increases_by", threshold: 15, value_is_percent: true }));
  });

  it("Mais opcoes guarda assunto, mensagem, intervalo e intervalo entre disparos", async () => {
    listar.mockResolvedValue([alerta()]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" }));

    expect(screen.queryByLabelText("Assunto do e-mail")).toBeNull();
    fireEvent.click(document.querySelector(".sub-more-toggle") as HTMLElement);
    expect((screen.getByLabelText("Verificar a cada (minutos)") as HTMLInputElement).value).toBe("60");
    expect((screen.getByLabelText("Intervalo entre disparos (horas)") as HTMLInputElement).value).toBe("24");
    fireEvent.change(screen.getByLabelText("Assunto do e-mail"), { target: { value: "Mudou" } });

    atualizar.mockResolvedValue(alerta());
    fireEvent.click(botao("Aplicar")!);
    await waitFor(() => expect(atualizar).toHaveBeenCalledWith(3, 5, expect.objectContaining({ subject: "Mudou" })));
  });
});

describe("ReportAlertsDrawer - filtros nos detalhes", () => {
  it("Exibir detalhes lista os filtros guardados no alerta", async () => {
    listar.mockResolvedValue([alerta({ filters: [{ kind: "basic", table: "Carteira", column: "hub", operator: "In", values: ["ES", "CE"] }] })]);
    abrir();
    await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" });
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    fireEvent.click(screen.getByRole("button", { name: "Exibir detalhes" }));

    expect(await screen.findByText("hub em ES, CE")).toBeTruthy();
  });

  it("sem filtros, os detalhes dizem que vale o valor total da medida", async () => {
    listar.mockResolvedValue([alerta()]);
    abrir();
    await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" });
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    fireEvent.click(screen.getByRole("button", { name: "Exibir detalhes" }));

    expect(await screen.findByText(/Nenhum: o alerta confere o valor total da medida/)).toBeTruthy();
  });
});

describe("ReportAlertsDrawer - verificacao com erro", () => {
  it("mostra uma frase curta e deixa o texto do servidor em Detalhes", async () => {
    listar.mockResolvedValue([
      alerta({ last_status: "error", last_message: 'Falha ao consultar medida: Falha ao executar query DAX: HTTP 400 -- {"error":{"code":"DatasetExecuteQueriesError"}}' }),
    ]);
    abrir();

    expect(await screen.findByText(/Não foi possível consultar a medida no Power BI/)).toBeTruthy();
    expect(screen.getByText("Detalhes")).toBeTruthy();
    expect(screen.getByText(/DatasetExecuteQueriesError/)).toBeTruthy();
  });
});

describe("ReportAlertsDrawer - excluir, pausar e detalhes", () => {
  it("excluir pede a confirmacao do Power BI e so exclui ao confirmar", async () => {
    listar.mockResolvedValue([alerta()]);
    excluir.mockResolvedValue(undefined);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Excluir TOTAL DE CHAMADOS Alerta" }));

    expect(screen.getByText("Isso removerá o alerta permanentemente e nenhuma outra mensagem será enviada.")).toBeTruthy();
    expect(excluir).not.toHaveBeenCalled();
    fireEvent.click(botao("Confirmar")!);

    await waitFor(() => expect(excluir).toHaveBeenCalledWith(3, 5));
  });

  it("o interruptor pausa o alerta", async () => {
    listar.mockResolvedValue([alerta()]);
    atualizar.mockResolvedValue(alerta({ enabled: false }));
    abrir();
    fireEvent.click(await screen.findByRole("switch", { name: "Pausar TOTAL DE CHAMADOS Alerta" }));

    await waitFor(() => expect(atualizar).toHaveBeenCalledWith(3, 5, { enabled: false }));
  });

  it("Renomear alerta grava o nome novo", async () => {
    listar.mockResolvedValue([alerta()]);
    atualizar.mockResolvedValue(alerta({ name: "Meta" }));
    abrir();
    await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" });
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    fireEvent.click(screen.getByRole("button", { name: "Renomear alerta" }));
    const campo = screen.getByLabelText("Nome do alerta");
    fireEvent.change(campo, { target: { value: "Meta" } });
    fireEvent.keyDown(campo, { key: "Enter" });

    await waitFor(() => expect(atualizar).toHaveBeenCalledWith(3, 5, { name: "Meta" }));
  });

  it("Verificar agora chama o servidor e mostra o valor encontrado", async () => {
    listar.mockResolvedValue([alerta({ condition: ">", threshold: 500 })]);
    verificar.mockResolvedValue(alerta({ condition: ">", threshold: 500, last_value: 612, last_status: "triggered" }));
    abrir();
    await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" });
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    fireEvent.click(screen.getByRole("button", { name: "Verificar agora" }));

    await waitFor(() => expect(verificar).toHaveBeenCalledWith(3, 5));
    expect(await screen.findByText("Verificado: 612. A regra foi satisfeita.")).toBeTruthy();
    // Recarrega a lista para o cartao mostrar o ultimo valor gravado
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(2));
  });

  it("Verificar agora, com regra nao satisfeita, diz que nao foi satisfeita", async () => {
    listar.mockResolvedValue([alerta()]);
    verificar.mockResolvedValue(alerta({ last_value: 7, last_status: "ok" }));
    abrir();
    await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" });
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    fireEvent.click(screen.getByRole("button", { name: "Verificar agora" }));

    expect(await screen.findByText("Verificado: 7. A regra não foi satisfeita.")).toBeTruthy();
  });

  it("Verificar agora que falha no Power BI mostra o motivo curto, sem toast de sucesso", async () => {
    listar.mockResolvedValue([alerta()]);
    verificar.mockResolvedValue(alerta({ last_status: "error", last_message: "Falha ao consultar medida: DatasetExecuteQueriesError" }));
    abrir();
    await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" });
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    fireEvent.click(screen.getByRole("button", { name: "Verificar agora" }));

    expect(await screen.findByText(/A verificação falhou: Não foi possível consultar a medida no Power BI/)).toBeTruthy();
    expect(screen.queryByText(/^Verificado:/)).toBeNull();
  });

  it("Exibir detalhes mostra a regra, os destinatarios e o ultimo valor", async () => {
    listar.mockResolvedValue([alerta({ condition: ">", threshold: 500, last_value: 612, last_status: "triggered", last_checked_at: "2026-12-09T12:00:00Z" })]);
    abrir();
    await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" });
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    fireEvent.click(screen.getByRole("button", { name: "Exibir detalhes" }));

    expect(await screen.findByText("O valor torna-se maior que 500")).toBeTruthy();
    expect(screen.getByText("eu@empresa.com")).toBeTruthy();
    expect(screen.getByText(/612/)).toBeTruthy();
    fireEvent.click(botao("Concluído")!);
    expect(screen.queryByText("O valor torna-se maior que 500")).toBeNull();
  });
});

describe("ReportAlertsDrawer - o que cada alerta permite a quem olha", () => {
  it("sem permissao de excluir nao mostra a lixeira", async () => {
    listar.mockResolvedValue([alerta()]);
    abrir({ can: { create: true, edit: true, delete: false } });
    await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" });

    expect(botao(/^Excluir/)).toBeNull();
  });

  it("sem permissao de editar nao oferece Verificar agora", async () => {
    listar.mockResolvedValue([alerta({ can_edit: false })]);
    abrir();
    await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" });
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));

    expect(botao("Verificar agora")).toBeNull();
    expect(botao("Exibir detalhes")).not.toBeNull();
  });

  it("alerta de outra pessoa, sem as permissoes de outras, abre so para leitura", async () => {
    listar.mockResolvedValue([alerta({ can_edit: false, can_delete: false })]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" }));

    expect(screen.getByText("Você não tem permissão para alterar este alerta.")).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(botao(/^Excluir/)).toBeNull();
    expect((screen.getByRole("switch") as HTMLInputElement).disabled).toBe(true);
  });
});

describe("ReportAlertsDrawer - alteracoes nao salvas", () => {
  it("fechar com alteracao pendente pergunta antes de descartar", async () => {
    listar.mockResolvedValue([alerta()]);
    const onClose = abrir();
    fireEvent.click(await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" }));
    fireEvent.click(screen.getByRole("radio", { name: /Torna-se/ }));
    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "5" } });

    fireEvent.click(botao("Fechar")!);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText(/alterações não salvas neste alerta/)).toBeTruthy();
    fireEvent.click(botao("Descartar")!);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("fechar sem alteracao fecha direto", async () => {
    listar.mockResolvedValue([alerta()]);
    const onClose = abrir();
    await screen.findByRole("button", { name: "TOTAL DE CHAMADOS Alerta" });

    fireEvent.click(botao("Fechar")!);

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("ReportAlertsDrawer - ajuda", () => {
  it("o icone de ajuda e o Saiba mais do rodape abrem a explicacao", async () => {
    listar.mockResolvedValue([]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Ajuda sobre alertas" }));
    expect(await screen.findByText(/avisam por e-mail quando o valor de uma medida/)).toBeTruthy();

  });

  it("o menu do rodape tem Saiba mais", async () => {
    listar.mockResolvedValue([]);
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Mais opções do rodapé" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Saiba mais" }));
    expect(await screen.findByText("Sobre os alertas")).toBeTruthy();
  });
});
