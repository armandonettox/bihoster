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

/** Um filtro do powerbi-client no formato do alerta: um filtro (ou null, se "todos" nao filtra nada) ou "skip" se nao da para levar */
export function toAlertFilter(raw: unknown): AlertFilter | null | "skip" {
  const filter = raw as { filterType?: number; target?: { table?: string; column?: string }; operator?: string; values?: unknown[]; isExclude?: boolean; logicalOperator?: string; conditions?: { operator: string; value?: unknown }[] };
  const table = filter?.target?.table;
  const column = filter?.target?.column;
  // Filtro de medida ou de hierarquia nao tem uma coluna so
  if (!table || !column) return "skip";
  const models = pbi.models;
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
