import * as pbi from "powerbi-client";
import type { AlertFilter, FilterValue } from "../api/alerts";

/** Filtros do relatorio (powerbi-client) no formato guardado no alerta. */

const ADVANCED_OPERATORS = [
  "LessThan",
  "LessThanOrEqual",
  "GreaterThan",
  "GreaterThanOrEqual",
  "Contains",
  "DoesNotContain",
  "StartsWith",
  "DoesNotStartWith",
  "Is",
  "IsNot",
  "IsBlank",
  "IsNotBlank",
];
export const SLICER_TYPES = ["slicer", "advancedSlicerVisual"];
export const MAX_ALERT_FILTERS = 30;

function toFilterValue(value: unknown): FilterValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

const RELATIVE_OPERATORS = ["InLast", "InThis", "InNext"] as const;
// Na ordem de models.RelativeDateFilterTimeUnit; minutos e horas ficam de fora
const TIME_UNITS = ["Days", "Weeks", "CalendarWeeks", "Months", "CalendarMonths", "Years", "CalendarYears"] as const;

/** O servico manda estas listas ora como numero do enum, ora como o nome */
function enumName<T extends string>(names: readonly T[], value: unknown): T | null {
  if (typeof value === "number") return names[value] ?? null;
  return names.find((n) => n === value) ?? null;
}

interface RawFilter {
  filterType?: number;
  target?: { table?: string; column?: string; measure?: string } | { table?: string; column?: string }[];
  operator?: string | number;
  values?: unknown[];
  isExclude?: boolean;
  logicalOperator?: string;
  conditions?: { operator: string; value?: unknown }[];
  timeUnitsCount?: number;
  timeUnitType?: string | number;
  includeToday?: boolean;
  itemCount?: number;
  orderBy?: { table?: string; measure?: string };
}

function toTupleFilter(filter: RawFilter): AlertFilter | "skip" {
  if (!Array.isArray(filter.target) || filter.target.length < 2 || filter.target.length > 6 || filter.operator !== "In") return "skip";
  const targets = filter.target.map((t) => ({ table: t.table, column: t.column }));
  if (targets.some((t) => !t.table || !t.column)) return "skip";
  const rows = (filter.values ?? []).map((row) => (Array.isArray(row) ? row.map((cell) => toFilterValue((cell as { value?: unknown })?.value)) : null));
  if (rows.length === 0 || rows.some((row) => !row || row.length !== targets.length)) return "skip";
  return { kind: "tuple", targets: targets as { table: string; column: string }[], values: rows as FilterValue[][] };
}

/** Um filtro do powerbi-client no formato do alerta: um filtro (ou null, se "todos" nao filtra nada) ou "skip" se nao da para levar */
export function toAlertFilter(raw: unknown): AlertFilter | null | "skip" {
  const filter = raw as RawFilter;
  const models = pbi.models;
  if (filter?.filterType === models.FilterType.Tuple) return toTupleFilter(filter);
  const target = Array.isArray(filter?.target) ? undefined : filter?.target;
  const table = target?.table;
  const column = target?.column;
  // Filtro de medida ou de hierarquia nao tem uma coluna so
  if (!table || !column) return "skip";
  if (filter.filterType === models.FilterType.RelativeDate) {
    const operator = enumName(RELATIVE_OPERATORS, filter.operator);
    const unit = enumName(TIME_UNITS, filter.timeUnitType);
    const count = filter.timeUnitsCount ?? 1;
    if (!operator || !unit || !Number.isInteger(count) || count < 1 || count > 10000) return "skip";
    if (operator === "InThis" && (unit === "Weeks" || unit === "Months" || unit === "Years")) return "skip";
    return { kind: "relative_date", table, column, operator, count, unit, include_today: Boolean(filter.includeToday) };
  }
  if (filter.filterType === models.FilterType.TopN) {
    const order = filter.orderBy;
    const count = filter.itemCount;
    // So ordenado por medida: ordenar por coluna nao tem conversao
    if ((filter.operator !== "Top" && filter.operator !== "Bottom") || !order?.table || !order.measure || !count || !Number.isInteger(count) || count < 1 || count > 1000) return "skip";
    return { kind: "topn", table, column, operator: filter.operator, count, order_by: { table: order.table, measure: order.measure } };
  }
  if (filter.filterType === models.FilterType.Basic) {
    if (filter.operator === "All") return null;
    if (filter.operator !== "In" && filter.operator !== "NotIn") return "skip";
    return { kind: "basic", table, column, operator: filter.operator, values: (filter.values ?? []).map(toFilterValue) };
  }
  if (filter.filterType === models.FilterType.IncludeExclude) {
    return { kind: "basic", table, column, operator: filter.isExclude ? "NotIn" : "In", values: (filter.values ?? []).map(toFilterValue) };
  }
  if (filter.filterType === models.FilterType.Advanced) {
    const conditions = filter.conditions ?? [];
    if (conditions.length === 0 || conditions.length > 2 || conditions.some((c) => !ADVANCED_OPERATORS.includes(c.operator))) return "skip";
    return {
      kind: "advanced",
      table,
      column,
      logical: filter.logicalOperator === "Or" ? "Or" : "And",
      conditions: conditions.map((c) => ({ operator: c.operator, value: toFilterValue(c.value) })),
    };
  }
  return "skip";
}
