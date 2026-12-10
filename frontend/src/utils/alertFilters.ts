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

const AGGREGATIONS = ["Sum", "Avg", "Min", "Max", "Count", "CountNonNull"] as const;
const MEASURE_OPERATORS = ["LessThan", "LessThanOrEqual", "GreaterThan", "GreaterThanOrEqual", "Is", "IsNot", "IsBlank", "IsNotBlank"];

interface HierarchyNode {
  value?: unknown;
  operator?: string;
  children?: HierarchyNode[];
}

interface RawFilter {
  filterType?: number;
  target?: { table?: string; column?: string; measure?: string; hierarchy?: string; hierarchyLevel?: string } | { table?: string; column?: string; hierarchy?: string; hierarchyLevel?: string }[];
  hierarchyData?: HierarchyNode[];
  operator?: string | number;
  values?: unknown[];
  isExclude?: boolean;
  logicalOperator?: string;
  conditions?: { operator: string; value?: unknown }[];
  timeUnitsCount?: number;
  timeUnitType?: string | number;
  includeToday?: boolean;
  itemCount?: number;
  orderBy?: { table?: string; measure?: string; column?: string; aggregationFunction?: string | number };
}

function toTupleFilter(filter: RawFilter): AlertFilter | "skip" {
  if (!Array.isArray(filter.target) || filter.target.length < 2 || filter.target.length > 6 || filter.operator !== "In") return "skip";
  const targets = filter.target.map((t) => ({ table: t.table, column: t.column }));
  if (targets.some((t) => !t.table || !t.column)) return "skip";
  const rows = (filter.values ?? []).map((row) => (Array.isArray(row) ? row.map((cell) => toFilterValue((cell as { value?: unknown })?.value)) : null));
  if (rows.length === 0 || rows.some((row) => !row || row.length !== targets.length)) return "skip";
  return { kind: "tuple", targets: targets as { table: string; column: string }[], values: rows as FilterValue[][] };
}

/** Filtro de hierarquia: cada caminho selecionado (ano > mes, por exemplo) vira uma combinacao de valores dos niveis. O nome do nivel
 * e tratado como o da coluna do modelo, que e o que o Power BI usa quando o nivel nao foi renomeado. Seleciona-se tudo no mesmo
 * nivel ou nao se leva: misturar niveis (um ano inteiro e um mes de outro) nao cabe numa lista unica de combinacoes. */
function toHierarchyFilter(filter: RawFilter): AlertFilter | "skip" {
  if (!Array.isArray(filter.target) || filter.target.length === 0 || filter.target.length > 6) return "skip";
  const levels = filter.target.map((t) => ({ table: t.table, column: t.hierarchyLevel }));
  if (levels.some((l) => !l.table || !l.column)) return "skip";
  const paths: FilterValue[][] = [];
  let ok = true;
  const walk = (nodes: HierarchyNode[], prefix: FilterValue[]) => {
    for (const node of nodes) {
      if (node.operator === "NotSelected" || prefix.length >= levels.length) {
        ok = false;
        return;
      }
      const path = [...prefix, toFilterValue(node.value)];
      if (node.children && node.children.length > 0) walk(node.children, path);
      else paths.push(path);
    }
  };
  walk(filter.hierarchyData ?? [], []);
  const depth = paths[0]?.length ?? 0;
  if (!ok || depth === 0 || paths.some((p) => p.length !== depth)) return "skip";
  const targets = levels.slice(0, depth) as { table: string; column: string }[];
  if (depth === 1) return { kind: "basic", table: targets[0].table, column: targets[0].column, operator: "In", values: paths.map((p) => p[0]) };
  return { kind: "tuple", targets, values: paths };
}

function toMeasureFilter(filter: RawFilter, table: string, measure: string): AlertFilter | "skip" {
  if (filter.filterType !== pbi.models.FilterType.Advanced) return "skip";
  const conditions = filter.conditions ?? [];
  if (conditions.length === 0 || conditions.length > 2) return "skip";
  const converted: { operator: string; value: number | null }[] = [];
  for (const c of conditions) {
    if (!MEASURE_OPERATORS.includes(c.operator)) return "skip";
    const blank = c.operator === "IsBlank" || c.operator === "IsNotBlank";
    if (!blank && (typeof c.value !== "number" || !Number.isFinite(c.value))) return "skip";
    converted.push({ operator: c.operator, value: blank ? null : (c.value as number) });
  }
  return { kind: "measure", table, measure, logical: filter.logicalOperator === "Or" ? "Or" : "And", conditions: converted };
}

/** Um filtro do powerbi-client no formato do alerta: um filtro (ou null, se "todos" nao filtra nada) ou "skip" se nao da para levar */
export function toAlertFilter(raw: unknown): AlertFilter | null | "skip" {
  const filter = raw as RawFilter;
  const models = pbi.models;
  if (filter?.filterType === models.FilterType.Tuple) return toTupleFilter(filter);
  if (filter?.filterType === models.FilterType.Hierarchy) return toHierarchyFilter(filter);
  const target = Array.isArray(filter?.target) ? undefined : filter?.target;
  const table = target?.table;
  const column = target?.column;
  if (table && target?.measure && !column) return toMeasureFilter(filter, table, target.measure);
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
    if ((filter.operator !== "Top" && filter.operator !== "Bottom") || !order?.table || !count || !Number.isInteger(count) || count < 1 || count > 1000) return "skip";
    if (order.measure) return { kind: "topn", table, column, operator: filter.operator, count, order_by: { table: order.table, measure: order.measure } };
    if (!order.column) return "skip";
    // Coluna com agregacao (soma, media...) ou o proprio valor da coluna quando nao ha agregacao
    const aggregation = order.aggregationFunction === undefined || order.aggregationFunction === null ? undefined : enumName(AGGREGATIONS, order.aggregationFunction);
    if (order.aggregationFunction !== undefined && order.aggregationFunction !== null && !aggregation) return "skip";
    return { kind: "topn", table, column, operator: filter.operator, count, order_by: { table: order.table, column: order.column, ...(aggregation ? { aggregation } : {}) } };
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
