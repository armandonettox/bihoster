import { api } from "./client";

export const ALERT_CONDITIONS = [
  ">",
  "<",
  ">=",
  "<=",
  "=",
  "!=",
  "between",
  "outside",
  "changes",
  "changes_by",
  "increases_by",
  "decreases_by",
] as const;
export type AlertCondition = (typeof ALERT_CONDITIONS)[number];

export const CONDITION_LABELS: Record<AlertCondition, string> = {
  ">": "maior que",
  "<": "menor que",
  ">=": "maior ou igual a",
  "<=": "menor ou igual a",
  "=": "igual a",
  "!=": "diferente de",
  between: "dentro do intervalo",
  outside: "fora do intervalo",
  changes: "alterações",
  changes_by: "altera por",
  increases_by: "aumenta em",
  decreases_by: "diminui em",
};

export type FilterValue = string | number | boolean | null;

/** Um filtro do relatorio guardado no alerta: o servidor consulta a medida com ele, como o relatorio mostrava */
export interface BasicAlertFilter {
  kind: "basic";
  table: string;
  column: string;
  operator: "In" | "NotIn";
  values: FilterValue[];
}

export interface AdvancedAlertFilter {
  kind: "advanced";
  table: string;
  column: string;
  logical: "And" | "Or";
  conditions: { operator: string; value: FilterValue }[];
}

/** Datas relativas (ultimos 7 dias, este mes...): o servidor calcula o periodo a cada verificacao */
export interface RelativeDateAlertFilter {
  kind: "relative_date";
  table: string;
  column: string;
  operator: "InLast" | "InThis" | "InNext";
  count: number;
  unit: "Days" | "Weeks" | "CalendarWeeks" | "Months" | "CalendarMonths" | "Years" | "CalendarYears";
  include_today: boolean;
}

/** Os N primeiros (ou ultimos) valores de uma coluna, pela ordem de uma medida ou de uma coluna (com a agregacao do relatorio) */
export interface TopNAlertFilter {
  kind: "topn";
  table: string;
  column: string;
  operator: "Top" | "Bottom";
  count: number;
  order_by: { table: string; measure?: string; column?: string; aggregation?: "Sum" | "Avg" | "Min" | "Max" | "Count" | "CountNonNull" };
}

/** Filtro sobre o valor de uma medida: a medida do alerta so vale quando a condicao for verdadeira */
export interface MeasureAlertFilter {
  kind: "measure";
  table: string;
  measure: string;
  logical: "And" | "Or";
  conditions: { operator: string; value: number | null }[];
}

/** Combinacoes de valores de varias colunas (hierarquia ou filtro de varias colunas) */
export interface TupleAlertFilter {
  kind: "tuple";
  targets: { table: string; column: string }[];
  values: FilterValue[][];
}

export type AlertFilter = BasicAlertFilter | AdvancedAlertFilter | RelativeDateAlertFilter | TopNAlertFilter | TupleAlertFilter | MeasureAlertFilter;

export interface Measure {
  measure_name: string;
  table_name: string;
}

export interface Alert {
  id: number;
  report_id: number;
  report_name: string;
  collection_id: number;
  collection_name: string | null;
  created_by_name: string | null;
  created_by_id?: number | null;
  /** O que quem esta olhando pode fazer com este alerta (o servidor decide: so os proprios, ou tambem os de outras pessoas) */
  can_edit?: boolean;
  can_delete?: boolean;
  name: string | null;
  measure_name: string;
  table_name: string | null;
  condition: AlertCondition;
  threshold: number;
  /** Maximo da faixa ("dentro" e "fora do intervalo"); os campos abaixo vieram na v1.60.0 e podem faltar num servidor antigo */
  threshold_max?: number | null;
  include_min?: boolean;
  include_max?: boolean;
  /** O "Por" das regras de mudanca esta em porcentagem */
  value_is_percent?: boolean;
  recipients: string[];
  /** Filtros do relatorio na hora da criacao (v1.62.1; pode faltar num servidor antigo) */
  filters?: AlertFilter[];
  subject: string | null;
  message: string | null;
  check_interval_minutes: number;
  cooldown_hours: number;
  enabled: boolean;
  last_checked_at: string | null;
  last_triggered_at: string | null;
  last_value: number | null;
  last_status: string | null;
  last_message: string | null;
  created_at: string | null;
}

export interface AlertInput {
  name?: string | null;
  measure_name: string;
  table_name?: string | null;
  condition: AlertCondition;
  /** Em "Alterações" sem valor (qualquer mudança) pode ir vazio */
  threshold?: number | null;
  threshold_max?: number | null;
  include_min?: boolean;
  include_max?: boolean;
  value_is_percent?: boolean;
  recipients: string[];
  filters?: AlertFilter[];
  subject?: string | null;
  message?: string | null;
  check_interval_minutes?: number;
  cooldown_hours?: number;
  enabled?: boolean;
}

export async function listReportMeasures(workspaceId: number, reportId: number): Promise<Measure[]> {
  const { data } = await api.get(`/workspaces/${workspaceId}/reports/${reportId}/measures`);
  return data;
}

export async function listReportAlerts(workspaceId: number, reportId: number): Promise<Alert[]> {
  const { data } = await api.get(`/workspaces/${workspaceId}/reports/${reportId}/alerts`);
  return data;
}

export async function createAlert(workspaceId: number, reportId: number, input: AlertInput): Promise<Alert> {
  const { data } = await api.post(`/workspaces/${workspaceId}/reports/${reportId}/alerts`, input);
  return data;
}

export async function updateAlert(workspaceId: number, alertId: number, input: Partial<AlertInput>): Promise<Alert> {
  const { data } = await api.put(`/workspaces/${workspaceId}/alerts/${alertId}`, input);
  return data;
}

/** Verifica o alerta agora, sem esperar o intervalo. E a mesma verificacao do monitor: grava o valor e, se a regra for
 * satisfeita (e o aviso anterior ja estiver fora do intervalo de espera), envia o e-mail. Devolve o alerta atualizado. */
export async function checkAlertNow(workspaceId: number, alertId: number): Promise<Alert> {
  const { data } = await api.post(`/workspaces/${workspaceId}/alerts/${alertId}/check`);
  return data;
}

export async function deleteAlert(workspaceId: number, alertId: number): Promise<void> {
  await api.delete(`/workspaces/${workspaceId}/alerts/${alertId}`);
}

/** Um relatorio onde a pessoa pode criar um alerta ou uma assinatura (para escolher onde criar o novo). */
export interface ReportChoice {
  report_id: number;
  report_name: string;
  collection_id: number;
  collection_name: string;
}

/** Visao do modulo Alertas: todos os alertas de todas as colecoes. */
export async function listAllAlerts(): Promise<Alert[]> {
  const { data } = await api.get("/alerts/");
  return data;
}

/** Os relatorios em que a pessoa pode criar um alerta. */
export async function listReportsForNewAlert(): Promise<ReportChoice[]> {
  const { data } = await api.get("/alerts/reports");
  return data;
}
