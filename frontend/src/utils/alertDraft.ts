import type { Alert, AlertCondition, AlertFilter, AlertInput } from "../api/alerts";
import { MAX_RECIPIENTS, isEmail } from "./subscriptionDraft";

/** O rascunho de um alerta na tela, no estilo do Power BI Service: a regra é "Alterações" (mudança desde a checagem
 * anterior) ou "Torna-se" (o valor passa a atender uma condição). Aqui ficam o rascunho e as regras de validar, comparar e
 * descrever. */

export type RuleKind = "change" | "become";
export type ChangeMode = "changes" | "changes_by" | "increases_by" | "decreases_by";
export type BecomeCondition = ">" | "<" | ">=" | "<=" | "=" | "!=" | "between" | "outside";

export const CHANGE_MODES: { value: ChangeMode; label: string }[] = [
  { value: "changes", label: "Alterações" },
  { value: "changes_by", label: "Altera por" },
  { value: "increases_by", label: "Aumenta em" },
  { value: "decreases_by", label: "Diminui em" },
];

/** Na ordem em que o Power BI mostra a lista "Condição" */
export const BECOME_CONDITIONS: { value: BecomeCondition; label: string }[] = [
  { value: ">", label: "Maior que" },
  { value: ">=", label: "Maior ou igual a" },
  { value: "<", label: "Menor que" },
  { value: "<=", label: "Menor ou igual a" },
  { value: "=", label: "Igual a" },
  { value: "!=", label: "Não é igual a" },
  { value: "between", label: "Dentro do intervalo" },
  { value: "outside", label: "Fora do intervalo" },
];

const CHANGE_SET = new Set<string>(CHANGE_MODES.map((m) => m.value));

export interface AlertDraft {
  /** Só usado onde o nome se edita no formulário (a janela da página Alertas); na gaveta, o nome muda por "Renomear alerta" */
  name: string;
  measureName: string;
  tableName: string;
  kind: RuleKind;
  changeMode: ChangeMode;
  becomeCondition: BecomeCondition;
  /** Texto digitado: "Valor inválido." só aparece se não for um número */
  value: string;
  valueMax: string;
  includeMin: boolean;
  includeMax: boolean;
  percent: boolean;
  recipients: string[];
  subject: string;
  message: string;
  intervalMin: string;
  cooldownH: string;
}

export function emptyAlertDraft(measureName = "", tableName = "", recipients: string[] = []): AlertDraft {
  return {
    name: "",
    measureName,
    tableName,
    kind: "change",
    changeMode: "changes",
    becomeCondition: ">",
    value: "",
    valueMax: "",
    includeMin: true,
    includeMax: true,
    percent: false,
    recipients,
    subject: "",
    message: "",
    intervalMin: "60",
    cooldownH: "24",
  };
}

export function draftFromAlert(alert: Alert): AlertDraft {
  const isChange = CHANGE_SET.has(alert.condition);
  const needsValue = alert.condition !== "changes";
  return {
    name: alert.name ?? "",
    measureName: alert.measure_name,
    tableName: alert.table_name ?? "",
    kind: isChange ? "change" : "become",
    changeMode: isChange ? (alert.condition as ChangeMode) : "changes",
    becomeCondition: isChange ? ">" : (alert.condition as BecomeCondition),
    value: needsValue ? String(alert.threshold) : "",
    valueMax: alert.threshold_max != null ? String(alert.threshold_max) : "",
    includeMin: alert.include_min !== false,
    includeMax: alert.include_max !== false,
    percent: !!alert.value_is_percent,
    recipients: [...alert.recipients],
    subject: alert.subject ?? "",
    message: alert.message ?? "",
    intervalMin: String(alert.check_interval_minutes),
    cooldownH: String(alert.cooldown_hours),
  };
}

export function conditionOf(d: AlertDraft): AlertCondition {
  return d.kind === "change" ? d.changeMode : d.becomeCondition;
}

/** "10,5" e "10.5" valem; vazio ou texto solto não. */
export function parseNumber(text: string): number | null {
  const clean = text.trim().replace(",", ".");
  if (clean === "") return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

const isRange = (c: AlertCondition) => c === "between" || c === "outside";
const isChangeBy = (c: AlertCondition) => c === "changes_by" || c === "increases_by" || c === "decreases_by";

export function inputFromDraft(d: AlertDraft): AlertInput {
  const condition = conditionOf(d);
  const range = isRange(condition);
  return {
    name: d.name.trim() || null,
    measure_name: d.measureName,
    table_name: d.tableName || null,
    condition,
    threshold: condition === "changes" ? null : parseNumber(d.value),
    threshold_max: range ? parseNumber(d.valueMax) : null,
    include_min: range ? d.includeMin : true,
    include_max: range ? d.includeMax : true,
    value_is_percent: isChangeBy(condition) ? d.percent : false,
    recipients: d.recipients,
    subject: d.subject.trim() || null,
    message: d.message.trim() || null,
    check_interval_minutes: parseInt(d.intervalMin, 10),
    cooldown_hours: parseInt(d.cooldownH, 10),
  };
}

/** Compara dois rascunhos pelo que vai ser gravado. */
export function sameAlertDraft(a: AlertDraft, b: AlertDraft): boolean {
  return JSON.stringify(inputFromDraft(a)) === JSON.stringify(inputFromDraft(b));
}

export interface AlertDraftErrors {
  measure?: string;
  value?: string;
  valueMax?: string;
  range?: string;
  recipients?: string;
  interval?: string;
  cooldown?: string;
}

export function validateAlertDraft(d: AlertDraft): AlertDraftErrors {
  const errors: AlertDraftErrors = {};
  const condition = conditionOf(d);
  if (!d.measureName.trim()) errors.measure = "Selecione uma medida.";
  if (condition !== "changes") {
    const low = parseNumber(d.value);
    if (low === null) errors.value = "Valor inválido.";
    else if (isChangeBy(condition) && low <= 0) errors.value = "Valor inválido.";
    if (isRange(condition)) {
      const high = parseNumber(d.valueMax);
      if (high === null) errors.valueMax = "Valor inválido.";
      else if (low !== null && low > high) errors.range = "O mínimo não pode ser maior que o máximo.";
    }
  }
  if (d.recipients.length === 0) errors.recipients = "Especifique pelo menos um endereço de e-mail.";
  else if (d.recipients.length > MAX_RECIPIENTS) errors.recipients = `No máximo ${MAX_RECIPIENTS} destinatários.`;
  else if (d.recipients.some((e) => !isEmail(e))) errors.recipients = "Há um endereço de e-mail inválido.";
  const interval = parseInt(d.intervalMin, 10);
  if (!Number.isFinite(interval) || interval < 5 || interval > 1440) errors.interval = "Informe de 5 a 1440 minutos.";
  const cooldown = parseInt(d.cooldownH, 10);
  if (!Number.isFinite(cooldown) || cooldown < 1 || cooldown > 720) errors.cooldown = "Informe de 1 a 720 horas.";
  return errors;
}

export function hasAlertErrors(errors: AlertDraftErrors): boolean {
  return Object.keys(errors).length > 0;
}

function fmt(n: number | null | undefined): string {
  return n == null ? "?" : String(n);
}

/** A regra em uma frase, para a lista e para a janela de detalhes. Aceita o alerta gravado ou o rascunho. */
export function describeRule(rule: {
  condition: AlertCondition;
  threshold: number | null;
  thresholdMax?: number | null;
  includeMin?: boolean;
  includeMax?: boolean;
  percent?: boolean;
}): string {
  const { condition, threshold, thresholdMax, percent } = rule;
  const suffix = percent ? "%" : "";
  switch (condition) {
    case "changes":
      return "Qualquer alteração no valor";
    case "changes_by":
      return `O valor altera por ${fmt(threshold)}${suffix}`;
    case "increases_by":
      return `O valor aumenta em ${fmt(threshold)}${suffix}`;
    case "decreases_by":
      return `O valor diminui em ${fmt(threshold)}${suffix}`;
    case "between":
    case "outside": {
      const lo = `${fmt(threshold)}${rule.includeMin === false ? " (exclusive)" : ""}`;
      const hi = `${fmt(thresholdMax)}${rule.includeMax === false ? " (exclusive)" : ""}`;
      return `O valor torna-se ${condition === "between" ? "dentro" : "fora"} do intervalo de ${lo} a ${hi}`;
    }
    default: {
      const label = BECOME_CONDITIONS.find((c) => c.value === condition)?.label.toLowerCase() ?? condition;
      return `O valor torna-se ${label} ${fmt(threshold)}`;
    }
  }
}

export function describeAlert(alert: Alert): string {
  return describeRule({
    condition: alert.condition,
    threshold: alert.threshold,
    thresholdMax: alert.threshold_max,
    includeMin: alert.include_min,
    includeMax: alert.include_max,
    percent: alert.value_is_percent,
  });
}

/** O nome que aparece no cartão: o do alerta ou, sem nome, "<medida> Alerta" */
const FILTER_OPERATOR_LABELS: Record<string, string> = {
  LessThan: "menor que",
  LessThanOrEqual: "menor ou igual a",
  GreaterThan: "maior que",
  GreaterThanOrEqual: "maior ou igual a",
  Contains: "contém",
  DoesNotContain: "não contém",
  StartsWith: "começa com",
  DoesNotStartWith: "não começa com",
  Is: "é",
  IsNot: "não é",
  IsBlank: "está em branco",
  IsNotBlank: "não está em branco",
};

const showFilterValue = (value: string | number | boolean | null) => (value === null ? "(em branco)" : String(value));

/** Um filtro do relatório guardado no alerta, em uma linha: "hub em ES, CE" ou "valor menor que 10 ou maior que 100" */
const RELATIVE_UNIT_LABELS: Record<string, [string, string]> = {
  Days: ["dia", "dias"],
  Weeks: ["semana", "semanas"],
  CalendarWeeks: ["semana do calendário", "semanas do calendário"],
  Months: ["mês", "meses"],
  CalendarMonths: ["mês do calendário", "meses do calendário"],
  Years: ["ano", "anos"],
  CalendarYears: ["ano do calendário", "anos do calendário"],
};

export function describeFilter(filter: AlertFilter): string {
  if (filter.kind === "relative_date") {
    const [one, many] = RELATIVE_UNIT_LABELS[filter.unit] ?? [filter.unit, filter.unit];
    const unit = filter.count === 1 ? one : many;
    const today = filter.include_today ? " (com hoje)" : "";
    if (filter.operator === "InThis") return `${filter.column} neste ${one}`;
    return `${filter.column} nos ${filter.operator === "InLast" ? "últimos" : "próximos"} ${filter.count} ${unit}${today}`;
  }
  if (filter.kind === "topn") {
    return `${filter.column}: ${filter.operator === "Top" ? "os" : "os últimos"} ${filter.count} por ${filter.order_by.measure ?? filter.order_by.column}`;
  }
  if (filter.kind === "measure") {
    const parts = filter.conditions.map((c) => {
      const label = FILTER_OPERATOR_LABELS[c.operator] ?? c.operator;
      return c.operator === "IsBlank" || c.operator === "IsNotBlank" ? label : `${label} ${showFilterValue(c.value)}`;
    });
    return `${filter.measure} ${parts.join(filter.logical === "Or" ? " ou " : " e ")}`;
  }
  if (filter.kind === "tuple") {
    const shown = filter.values.slice(0, 3).map((row) => row.map(showFilterValue).join(" / ")).join("; ");
    const more = filter.values.length > 3 ? ` e mais ${filter.values.length - 3}` : "";
    return `${filter.targets.map((t) => t.column).join(" / ")} em ${shown}${more}`;
  }
  if (filter.kind === "basic") {
    const shown = filter.values.slice(0, 5).map(showFilterValue).join(", ");
    const more = filter.values.length > 5 ? ` e mais ${filter.values.length - 5}` : "";
    return `${filter.column} ${filter.operator === "In" ? "em" : "fora de"} ${shown}${more}`;
  }
  const parts = filter.conditions.map((c) => {
    const label = FILTER_OPERATOR_LABELS[c.operator] ?? c.operator;
    return c.operator === "IsBlank" || c.operator === "IsNotBlank" ? label : `${label} ${showFilterValue(c.value)}`;
  });
  return `${filter.column} ${parts.join(filter.logical === "Or" ? " ou " : " e ")}`;
}

/** A mensagem de uma verificação que falhou, em duas partes: uma frase curta e o texto original do servidor (que costuma ser um JSON do Power BI) */
export function summarizeAlertError(message: string): { summary: string; detail: string } {
  const detail = message.trim();
  if (/DAX|DatasetExecuteQueriesError|executeQueries/i.test(detail)) {
    return { summary: "Não foi possível consultar a medida no Power BI. Confira se o nome da medida é o do modelo.", detail };
  }
  if (/timeout|tempo esgotado|timed out/i.test(detail)) {
    return { summary: "O Power BI demorou demais para responder. O servidor tenta de novo na próxima verificação.", detail };
  }
  return { summary: detail.length > 140 ? `${detail.slice(0, 137)}...` : detail, detail: detail.length > 140 ? detail : "" };
}

export function alertTitle(alert: Pick<Alert, "name" | "measure_name">): string {
  return alert.name?.trim() || `${alert.measure_name} Alerta`;
}
