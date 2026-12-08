import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AccessContext, buildAccess } from "../../context/AccessContext";
import type { MyAccess } from "../../api/access";
import { emptyDraft, type Draft } from "../../utils/subscriptionDraft";
import SubscriptionEditor from "./SubscriptionEditor";

vi.mock("../../api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/access")>()),
  searchSubjects: vi.fn().mockResolvedValue([]),
}));

function abrir(draft: Draft, access: MyAccess | null = null) {
  const onChange = vi.fn();
  const editor = (
    <SubscriptionEditor
      draft={draft}
      onChange={onChange}
      errors={{}}
      showErrors={false}
      allowedDomains={[]}
      availablePages={[]}
      reportName="Vendas"
      reportId={34}
      workspaceId={3}
    />
  );
  render(access ? <AccessContext.Provider value={buildAccess(access)}>{editor}</AccessContext.Provider> : editor);
  fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
  return onChange;
}

const SEM_PERMISSAO: MyAccess = { is_admin: false, global_permissions: [], workspace_permissions: {} };

describe("SubscriptionEditor - frequencias", () => {
  it("oferece mensal e apos a atualizacao dos dados", () => {
    abrir(emptyDraft("Vendas"));

    expect(screen.getByRole("option", { name: "Mensalmente" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Após a atualização dos dados" })).toBeTruthy();
  });

  it("mensal mostra o dia do mes e continua pedindo horario", () => {
    abrir({ ...emptyDraft("Vendas"), frequency: "monthly", monthDay: 10 });

    expect((screen.getByLabelText("Dia do mês") as HTMLSelectElement).value).toBe("10");
    expect(screen.getByText("Hora agendada")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Dias da semana" })).toBeNull();
  });

  it("escolher o dia do mes avisa o rascunho", () => {
    const onChange = abrir({ ...emptyDraft("Vendas"), frequency: "monthly", monthDay: 10 });

    fireEvent.change(screen.getByLabelText("Dia do mês"), { target: { value: "25" } });

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ frequency: "monthly", monthDay: 25 }));
  });

  it("apos a atualizacao esconde os horarios e explica como funciona", () => {
    abrir({ ...emptyDraft("Vendas"), frequency: "after_refresh", times: [] });

    expect(screen.queryByText("Hora agendada")).toBeNull();
    expect(screen.queryByLabelText("Dia do mês")).toBeNull();
    expect(screen.getByText(/sem horário fixo/)).toBeTruthy();
  });

  it("trocar a frequencia no seletor avisa o rascunho", () => {
    const onChange = abrir(emptyDraft("Vendas"));

    fireEvent.change(screen.getByLabelText(/Frequência/), { target: { value: "after_refresh" } });

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ frequency: "after_refresh" }));
  });
});

describe("SubscriptionEditor - resumo por IA e acesso ao relatorio", () => {
  it("sem contexto de acesso nenhuma das duas opcoes aparece", () => {
    abrir(emptyDraft("Vendas"));

    expect(screen.queryByRole("switch", { name: /Resumo escrito pela IA/ })).toBeNull();
    expect(screen.queryByRole("switch", { name: /permissão para ver/ })).toBeNull();
  });

  it("sem permissoes nenhuma das duas opcoes aparece", () => {
    abrir(emptyDraft("Vendas"), SEM_PERMISSAO);

    expect(screen.queryByRole("switch", { name: /Resumo escrito pela IA/ })).toBeNull();
    expect(screen.queryByRole("switch", { name: /permissão para ver/ })).toBeNull();
  });

  it("quem pode usar a IA ve o resumo, e so ele", () => {
    abrir(emptyDraft("Vendas"), { ...SEM_PERMISSAO, global_permissions: ["ia.usar"] });

    expect(screen.getByRole("switch", { name: /Resumo escrito pela IA/ })).toBeTruthy();
    expect(screen.queryByRole("switch", { name: /permissão para ver/ })).toBeNull();
  });

  it("quem pode compartilhar o relatorio ve a opcao de dar permissao, e so ela", () => {
    abrir(emptyDraft("Vendas"), { ...SEM_PERMISSAO, report_permissions: { "34": ["relatorio.compartilhar"] } });

    expect(screen.getByRole("switch", { name: /permissão para ver/ })).toBeTruthy();
    expect(screen.queryByRole("switch", { name: /Resumo escrito pela IA/ })).toBeNull();
  });

  it("compartilhar outro relatorio nao libera a opcao deste", () => {
    abrir(emptyDraft("Vendas"), { ...SEM_PERMISSAO, report_permissions: { "99": ["relatorio.compartilhar"] } });

    expect(screen.queryByRole("switch", { name: /permissão para ver/ })).toBeNull();
  });

  it("administrador ve as duas e ligar uma avisa o rascunho", () => {
    const onChange = abrir(emptyDraft("Vendas"), { is_admin: true, global_permissions: [], workspace_permissions: {} });

    fireEvent.click(screen.getByRole("switch", { name: /Resumo escrito pela IA/ }));
    fireEvent.click(screen.getByRole("switch", { name: /permissão para ver/ }));

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ includeAiSummary: true }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ grantViewAccess: true }));
  });

  it("a previa do e-mail mostra o resumo quando ligado", () => {
    abrir({ ...emptyDraft("Vendas"), includeAiSummary: true }, { is_admin: true, global_permissions: [], workspace_permissions: {} });

    fireEvent.click(screen.getByRole("button", { name: "Ver como o e-mail vai chegar" }));

    expect(screen.getByText(/Resumo gerado por IA/)).toBeTruthy();
  });
});
