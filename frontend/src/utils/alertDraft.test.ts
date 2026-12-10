import { describe, expect, it } from "vitest";
import type { Alert } from "../api/alerts";
import {
  alertTitle,
  describeAlert,
  describeFilter,
  draftFromAlert,
  emptyAlertDraft,
  hasAlertErrors,
  inputFromDraft,
  parseNumber,
  sameAlertDraft,
  summarizeAlertError,
  validateAlertDraft,
  type AlertDraft,
} from "./alertDraft";

function alerta(extra: Partial<Alert> = {}): Alert {
  return {
    id: 1,
    report_id: 2,
    report_name: "Vendas",
    collection_id: 3,
    collection_name: "Comercial",
    created_by_name: "Armando",
    name: null,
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
    created_at: null,
    ...extra,
  };
}

const base = (extra: Partial<AlertDraft> = {}): AlertDraft => ({ ...emptyAlertDraft("Total", "", ["a@empresa.com"]), ...extra });

describe("parseNumber", () => {
  it("aceita ponto e virgula", () => {
    expect(parseNumber("10,5")).toBe(10.5);
    expect(parseNumber(" 10.5 ")).toBe(10.5);
    expect(parseNumber("0")).toBe(0);
  });
  it("vazio e texto solto nao valem", () => {
    expect(parseNumber("")).toBeNull();
    expect(parseNumber("abc")).toBeNull();
  });
});

describe("rascunho do alerta", () => {
  it("o alerta novo nasce em Alteracoes, sem valor", () => {
    const d = emptyAlertDraft("Total", "Vendas", ["a@empresa.com"]);
    expect(inputFromDraft(d)).toMatchObject({ condition: "changes", threshold: null, value_is_percent: false, threshold_max: null });
  });

  it("um alerta de operador volta como Torna-se com o valor", () => {
    const d = draftFromAlert(alerta({ condition: ">=", threshold: 7 }));
    expect(d.kind).toBe("become");
    expect(d.becomeCondition).toBe(">=");
    expect(d.value).toBe("7");
    expect(inputFromDraft(d)).toMatchObject({ condition: ">=", threshold: 7 });
  });

  it("uma faixa guarda minimo, maximo e os extremos", () => {
    const d = draftFromAlert(alerta({ condition: "between", threshold: 5, threshold_max: 10, include_max: false }));
    expect(d).toMatchObject({ kind: "become", becomeCondition: "between", value: "5", valueMax: "10", includeMin: true, includeMax: false });
    expect(inputFromDraft(d)).toMatchObject({ condition: "between", threshold: 5, threshold_max: 10, include_min: true, include_max: false });
  });

  it("Aumenta em porcentagem", () => {
    const d = draftFromAlert(alerta({ condition: "increases_by", threshold: 15, value_is_percent: true }));
    expect(d).toMatchObject({ kind: "change", changeMode: "increases_by", value: "15", percent: true });
    expect(inputFromDraft(d)).toMatchObject({ condition: "increases_by", threshold: 15, value_is_percent: true });
  });

  it("Alteracoes sem valor ignora o que sobrou nos outros campos", () => {
    const d = base({ kind: "change", changeMode: "changes", value: "99", percent: true, valueMax: "5" });
    expect(inputFromDraft(d)).toMatchObject({ condition: "changes", threshold: null, threshold_max: null, value_is_percent: false });
  });

  it("compara pelo que vai ser gravado", () => {
    const a = draftFromAlert(alerta());
    expect(sameAlertDraft(a, draftFromAlert(alerta()))).toBe(true);
    expect(sameAlertDraft(a, { ...a, value: "11" })).toBe(false);
    // Texto que muda sem mudar o numero nao conta como alteracao
    expect(sameAlertDraft(a, { ...a, value: "10.0" })).toBe(true);
  });
});

describe("validacao", () => {
  it("Alteracoes sem valor e valida", () => {
    expect(hasAlertErrors(validateAlertDraft(base()))).toBe(false);
  });

  it("Torna-se sem valor mostra Valor invalido", () => {
    const errors = validateAlertDraft(base({ kind: "become", value: "" }));
    expect(errors.value).toBe("Valor inválido.");
  });

  it("Aumenta em exige valor maior que zero", () => {
    expect(validateAlertDraft(base({ changeMode: "increases_by", value: "0" })).value).toBe("Valor inválido.");
    expect(validateAlertDraft(base({ changeMode: "increases_by", value: "1" })).value).toBeUndefined();
  });

  it("faixa pede minimo e maximo em ordem", () => {
    const faixa = { kind: "become", becomeCondition: "between" } as const;
    expect(validateAlertDraft(base({ ...faixa, value: "5", valueMax: "" })).valueMax).toBe("Valor inválido.");
    expect(validateAlertDraft(base({ ...faixa, value: "10", valueMax: "5" })).range).toMatch(/mínimo/);
    expect(hasAlertErrors(validateAlertDraft(base({ ...faixa, value: "5", valueMax: "10" })))).toBe(false);
  });

  it("destinatarios e frequencia", () => {
    expect(validateAlertDraft(base({ recipients: [] })).recipients).toMatch(/pelo menos um/);
    expect(validateAlertDraft(base({ recipients: ["errado"] })).recipients).toMatch(/inválido/);
    expect(validateAlertDraft(base({ intervalMin: "2" })).interval).toBeTruthy();
    expect(validateAlertDraft(base({ cooldownH: "0" })).cooldown).toBeTruthy();
  });

  it("sem medida nao vale", () => {
    expect(validateAlertDraft(base({ measureName: "" })).measure).toBeTruthy();
  });
});

describe("descricao", () => {
  it("cada forma de regra vira uma frase", () => {
    expect(describeAlert(alerta({ condition: ">", threshold: 10 }))).toBe("O valor torna-se maior que 10");
    expect(describeAlert(alerta({ condition: "!=", threshold: 3 }))).toBe("O valor torna-se não é igual a 3");
    expect(describeAlert(alerta({ condition: "between", threshold: 5, threshold_max: 10 }))).toBe("O valor torna-se dentro do intervalo de 5 a 10");
    expect(describeAlert(alerta({ condition: "outside", threshold: 5, threshold_max: 10, include_min: false }))).toBe(
      "O valor torna-se fora do intervalo de 5 (exclusive) a 10",
    );
    expect(describeAlert(alerta({ condition: "changes" }))).toBe("Qualquer alteração no valor");
    expect(describeAlert(alerta({ condition: "increases_by", threshold: 10, value_is_percent: true }))).toBe("O valor aumenta em 10%");
    expect(describeAlert(alerta({ condition: "decreases_by", threshold: 3 }))).toBe("O valor diminui em 3");
  });

  it("o titulo sem nome e a medida mais Alerta", () => {
    expect(alertTitle({ name: null, measure_name: "Total" })).toBe("Total Alerta");
    expect(alertTitle({ name: "Meta", measure_name: "Total" })).toBe("Meta");
  });
});

describe("summarizeAlertError", () => {
  it("troca o erro do DAX por uma frase e guarda o original", () => {
    const original = 'Falha ao executar query DAX: HTTP 400 -- {"error":{"code":"DatasetExecuteQueriesError"}}';
    const result = summarizeAlertError(original);
    expect(result.summary).toMatch(/Confira se o nome da medida é o do modelo/);
    expect(result.detail).toBe(original);
  });

  it("explica a demora do Power BI", () => {
    expect(summarizeAlertError("Request timed out").summary).toMatch(/demorou demais/);
  });

  it("mensagem curta fica como esta e sem detalhes; a longa e cortada", () => {
    expect(summarizeAlertError("SMTP não configurado")).toEqual({ summary: "SMTP não configurado", detail: "" });
    const longa = "x".repeat(300);
    const result = summarizeAlertError(longa);
    expect(result.summary.length).toBe(140);
    expect(result.detail).toBe(longa);
  });
});

describe("describeFilter", () => {
  it("filtro basico: em, fora de e o corte em 5 valores", () => {
    expect(describeFilter({ kind: "basic", table: "T", column: "hub", operator: "In", values: ["ES", "CE"] })).toBe("hub em ES, CE");
    expect(describeFilter({ kind: "basic", table: "T", column: "hub", operator: "NotIn", values: [null] })).toBe("hub fora de (em branco)");
    expect(describeFilter({ kind: "basic", table: "T", column: "n", operator: "In", values: [1, 2, 3, 4, 5, 6, 7] })).toBe("n em 1, 2, 3, 4, 5 e mais 2");
  });

  it("filtro avancado: operadores em portugues e e/ou", () => {
    expect(
      describeFilter({ kind: "advanced", table: "T", column: "valor", logical: "Or", conditions: [{ operator: "LessThan", value: 10 }, { operator: "GreaterThan", value: 100 }] }),
    ).toBe("valor menor que 10 ou maior que 100");
    expect(describeFilter({ kind: "advanced", table: "T", column: "x", logical: "And", conditions: [{ operator: "IsNotBlank", value: null }] })).toBe("x não está em branco");
  });
});

describe("describeFilter - datas relativas, N primeiros e combinacoes", () => {
  it("data relativa", () => {
    expect(describeFilter({ kind: "relative_date", table: "C", column: "data", operator: "InLast", count: 7, unit: "Days", include_today: true })).toBe("data nos últimos 7 dias (com hoje)");
    expect(describeFilter({ kind: "relative_date", table: "C", column: "data", operator: "InNext", count: 1, unit: "Months", include_today: false })).toBe("data nos próximos 1 mês");
    expect(describeFilter({ kind: "relative_date", table: "C", column: "data", operator: "InThis", count: 1, unit: "CalendarMonths", include_today: false })).toBe("data neste mês do calendário");
  });

  it("N primeiros e combinacao de colunas", () => {
    expect(describeFilter({ kind: "topn", table: "H", column: "hub", operator: "Top", count: 5, order_by: { table: "M", measure: "Total" } })).toBe("hub: os 5 por Total");
    expect(describeFilter({ kind: "topn", table: "H", column: "hub", operator: "Bottom", count: 3, order_by: { table: "V", column: "valor", aggregation: "Sum" } })).toBe("hub: os últimos 3 por valor");
    expect(describeFilter({ kind: "measure", table: "M", measure: "Total", logical: "And", conditions: [{ operator: "GreaterThan", value: 100 }, { operator: "LessThan", value: 500 }] })).toBe("Total maior que 100 e menor que 500");
    expect(describeFilter({ kind: "tuple", targets: [{ table: "G", column: "uf" }, { table: "G", column: "cidade" }], values: [["ES", "Vitoria"], ["CE", null]] })).toBe("uf / cidade em ES / Vitoria; CE / (em branco)");
  });
});

