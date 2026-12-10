"""Filtros do relatorio guardados no alerta (v1.62.1): a medida e consultada com os mesmos filtros que a pessoa via no
relatorio (segmentacoes e filtros de relatorio, pagina e visual), como no Power BI Service.

Os filtros chegam do navegador (powerbi-client) ja reduzidos a dois formatos simples; aqui eles viram argumentos de
CALCULATE. Nada do que vem do navegador entra no DAX sem passar por `column_ref` e `dax_literal`, que escapam nomes e
valores, e os limites abaixo impedem uma consulta gigante."""

import math
import re
from typing import Annotated, Literal, Optional, Union

from pydantic import BaseModel, Field, TypeAdapter, field_validator, model_validator

MAX_FILTERS = 30
MAX_VALUES = 500
MAX_TEXT = 500

Scalar = Union[str, int, float, bool, None]

# Operadores das condicoes avancadas (os mesmos nomes do powerbi-models)
ADVANCED_OPERATORS = (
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
)

_NAME_FORBIDDEN = re.compile(r"[\x00-\x1f]")
# Data com hora no formato que o Power BI manda: 2026-01-31T00:00:00.000Z
_ISO_DATETIME = re.compile(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?Z?$")


def _clean_name(value: str) -> str:
    value = value.strip()
    if not value or len(value) > 200 or _NAME_FORBIDDEN.search(value):
        raise ValueError("Nome de tabela ou coluna invalido.")
    return value


def _clean_scalar(value: Scalar) -> Scalar:
    if isinstance(value, str) and (len(value) > MAX_TEXT or _NAME_FORBIDDEN.search(value.replace("\n", " ").replace("\t", " "))):
        raise ValueError("Valor de filtro invalido.")
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("Valor de filtro invalido.")
    return value


class _Target(BaseModel):
    table: str
    column: str

    @field_validator("table", "column")
    @classmethod
    def _names(cls, value: str) -> str:
        return _clean_name(value)


class BasicFilter(_Target):
    kind: Literal["basic"] = "basic"
    operator: Literal["In", "NotIn"]
    values: list[Scalar] = Field(max_length=MAX_VALUES)

    @field_validator("values")
    @classmethod
    def _values(cls, values: list[Scalar]) -> list[Scalar]:
        return [_clean_scalar(v) for v in values]


class AdvancedCondition(BaseModel):
    operator: Literal[ADVANCED_OPERATORS]  # type: ignore[valid-type]
    value: Scalar = None

    @field_validator("value")
    @classmethod
    def _value(cls, value: Scalar) -> Scalar:
        return _clean_scalar(value)


class AdvancedFilter(_Target):
    kind: Literal["advanced"] = "advanced"
    logical: Literal["And", "Or"] = "And"
    conditions: list[AdvancedCondition] = Field(min_length=1, max_length=2)


TIME_UNITS = ("Days", "Weeks", "CalendarWeeks", "Months", "CalendarMonths", "Years", "CalendarYears")
CALENDAR_UNITS = ("CalendarWeeks", "CalendarMonths", "CalendarYears")


class RelativeDateFilter(_Target):
    """Filtro de data relativa: "ultimos 7 dias", "este mes", "proximos 3 meses". Calculado a cada verificacao, a partir de hoje."""

    kind: Literal["relative_date"]
    operator: Literal["InLast", "InThis", "InNext"]
    count: int = Field(default=1, ge=1, le=10000)
    unit: Literal[TIME_UNITS]  # type: ignore[valid-type]
    include_today: bool = False

    @model_validator(mode="after")
    def _this_only_for_days_and_calendar(self):
        # "Neste(a)" so existe para dias e para as unidades de calendario
        if self.operator == "InThis" and self.unit not in ("Days", *CALENDAR_UNITS):
            raise ValueError("Periodo relativo invalido.")
        return self


AGGREGATIONS = ("Sum", "Avg", "Min", "Max", "Count", "CountNonNull")


class OrderTarget(BaseModel):
    """O que ordena os N primeiros: uma medida, ou uma coluna (com a agregacao que o relatorio usa; sem agregacao, o proprio valor da coluna)."""

    table: str
    measure: Optional[str] = None
    column: Optional[str] = None
    aggregation: Optional[Literal[AGGREGATIONS]] = None  # type: ignore[valid-type]

    @field_validator("table", "measure", "column")
    @classmethod
    def _names(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_name(value)

    @model_validator(mode="after")
    def _one_target(self):
        if (self.measure is None) == (self.column is None):
            raise ValueError("Informe a medida ou a coluna que ordena.")
        if self.measure is not None and self.aggregation is not None:
            raise ValueError("Medida nao tem agregacao.")
        return self


class TopNFilter(_Target):
    """Os N primeiros (ou ultimos) valores da coluna, pela ordem de uma medida ou de uma coluna."""

    kind: Literal["topn"]
    operator: Literal["Top", "Bottom"]
    count: int = Field(ge=1, le=1000)
    order_by: OrderTarget


MEASURE_OPERATORS = ("LessThan", "LessThanOrEqual", "GreaterThan", "GreaterThanOrEqual", "Is", "IsNot", "IsBlank", "IsNotBlank")


class MeasureCondition(BaseModel):
    operator: Literal[MEASURE_OPERATORS]  # type: ignore[valid-type]
    value: Union[int, float, None] = None

    @field_validator("value")
    @classmethod
    def _value(cls, value):
        return _clean_scalar(value)


class MeasureFilter(BaseModel):
    """Filtro sobre o valor de uma medida (ex: "valor maior que 100"). Num cartao ele decide se o numero aparece: a medida do
    alerta so vale quando a condicao e verdadeira, senao fica em branco."""

    kind: Literal["measure"]
    table: str
    measure: str
    logical: Literal["And", "Or"] = "And"
    conditions: list[MeasureCondition] = Field(min_length=1, max_length=2)

    @field_validator("table", "measure")
    @classmethod
    def _names(cls, value: str) -> str:
        return _clean_name(value)


class TupleFilter(BaseModel):
    """Combinacoes de valores de varias colunas (hierarquia ou filtro de varias colunas): cada linha de `values` e uma combinacao."""

    kind: Literal["tuple"]
    targets: list[_Target] = Field(min_length=2, max_length=6)
    values: list[list[Scalar]] = Field(min_length=1, max_length=MAX_VALUES)

    @model_validator(mode="after")
    def _rows_match_targets(self):
        for row in self.values:
            if len(row) != len(self.targets):
                raise ValueError("Combinacao de valores invalida.")
            for value in row:
                _clean_scalar(value)
        return self


AlertFilter = Annotated[Union[BasicFilter, AdvancedFilter, RelativeDateFilter, TopNFilter, TupleFilter, MeasureFilter], Field(discriminator="kind")]
_FILTER_ADAPTER = TypeAdapter(AlertFilter)


def column_ref(table: str, column: str) -> str:
    return "'" + table.replace("'", "''") + "'[" + column.replace("]", "]]") + "]"


def dax_literal(value: Scalar) -> str:
    if value is None:
        return "BLANK()"
    if isinstance(value, bool):
        return "TRUE()" if value else "FALSE()"
    if isinstance(value, (int, float)):
        return repr(value)
    match = _ISO_DATETIME.match(value)
    if match:
        year, month, day, hour, minute, second = match.groups()
        date = f"DATE({int(year)}, {int(month)}, {int(day)})"
        if hour == "00" and minute == "00" and (second or "00") == "00":
            return date
        return f"({date} + TIME({int(hour)}, {int(minute)}, {int(second or 0)}))"
    return '"' + value.replace('"', '""') + '"'


def _condition_expr(column: str, condition: AdvancedCondition) -> str:
    op = condition.operator
    value = condition.value
    if op == "IsBlank":
        return f"ISBLANK({column})"
    if op == "IsNotBlank":
        return f"NOT(ISBLANK({column}))"
    comparison = {"Is": "=", "IsNot": "<>", "GreaterThan": ">", "GreaterThanOrEqual": ">=", "LessThan": "<", "LessThanOrEqual": "<="}
    if op in comparison:
        if value is None:
            return f"ISBLANK({column})" if op == "Is" else f"NOT(ISBLANK({column}))"
        return f"{column} {comparison[op]} {dax_literal(value)}"
    text = "" if value is None else str(value)
    literal = dax_literal(text)
    if op == "Contains":
        return f"CONTAINSSTRING({column}, {literal})"
    if op == "DoesNotContain":
        return f"NOT(CONTAINSSTRING({column}, {literal}))"
    starts = f"LEFT({column}, {len(text)}) = {literal}"
    return starts if op == "StartsWith" else f"NOT({starts})"


def _relative_range(item: RelativeDateFilter) -> tuple[str, str]:
    """Primeiro e ultimo dia (expressoes DAX, a partir de TODAY()) do periodo relativo. O Power BI conta a semana de calendario
    de domingo a sabado; TODAY() vale na data do modelo (UTC no servico)."""
    n = item.count
    today = "TODAY()"
    unit = item.unit
    if unit in ("Days", "Weeks", "Months", "Years"):
        if item.operator == "InThis":
            return today, today
        # "Incluir hoje" encaixa a janela terminando hoje; sem ele, ela termina ontem (ou comeca amanha)
        shift = 0 if item.include_today else 1
        if unit in ("Days", "Weeks"):
            days = n * (7 if unit == "Weeks" else 1)
            if item.operator == "InLast":
                end = f"({today} - {shift})"
                return f"({end} - {days - 1})", end
            start = f"({today} + {shift})"
            return start, f"({start} + {days - 1})"
        months = n * (12 if unit == "Years" else 1)
        if item.operator == "InLast":
            return f"(EDATE({today}, -{months}) + {1 - shift})", f"({today} - {shift})"
        return f"({today} + {shift})", f"(EDATE({today}, {months}) - {1 - shift})"
    if unit == "CalendarWeeks":
        week_start = f"({today} - (WEEKDAY({today}, 1) - 1))"
        if item.operator == "InThis":
            return week_start, f"({week_start} + 6)"
        if item.operator == "InLast":
            return f"({week_start} - {7 * n})", f"({week_start} - 1)"
        return f"({week_start} + 7)", f"({week_start} + {7 * n + 6})"
    if unit == "CalendarMonths":
        month_start = f"DATE(YEAR({today}), MONTH({today}), 1)"
        if item.operator == "InThis":
            return month_start, f"EOMONTH({today}, 0)"
        if item.operator == "InLast":
            return f"EDATE({month_start}, -{n})", f"({month_start} - 1)"
        return f"(EOMONTH({today}, 0) + 1)", f"EOMONTH({today}, {n})"
    # CalendarYears
    year = f"YEAR({today})"
    if item.operator == "InThis":
        return f"DATE({year}, 1, 1)", f"DATE({year}, 12, 31)"
    if item.operator == "InLast":
        return f"DATE({year} - {n}, 1, 1)", f"DATE({year} - 1, 12, 31)"
    return f"DATE({year} + 1, 1, 1)", f"DATE({year} + {n}, 12, 31)"


def _order_expression(order: OrderTarget) -> str:
    ref = column_ref(order.table, order.measure or order.column or "")
    if order.measure is not None:
        return ref
    functions = {"Sum": "SUM", "Avg": "AVERAGE", "Min": "MIN", "Max": "MAX", "Count": "DISTINCTCOUNT", "CountNonNull": "COUNTA"}
    if order.aggregation is None:
        return ref
    # Dentro do TOPN a coluna esta em contexto de linha: o CALCULATE a transforma em filtro para agregar so aquele valor
    return f"CALCULATE({functions[order.aggregation]}({ref}))"


def _measure_condition(measure: str, condition: MeasureCondition) -> str:
    op = condition.operator
    if op == "IsBlank":
        return f"ISBLANK({measure})"
    if op == "IsNotBlank":
        return f"NOT(ISBLANK({measure}))"
    comparison = {"Is": "=", "IsNot": "<>", "GreaterThan": ">", "GreaterThanOrEqual": ">=", "LessThan": "<", "LessThanOrEqual": "<="}
    if condition.value is None:
        return f"ISBLANK({measure})" if op == "Is" else f"NOT(ISBLANK({measure}))"
    return f"{measure} {comparison[op]} {dax_literal(condition.value)}"


def _parse(raw: dict):
    return _FILTER_ADAPTER.validate_python({"kind": "basic", **raw})


def build_filter_args(filters: list[dict]) -> list[str]:
    """Os argumentos de CALCULATE para os filtros guardados; filtro invalido ou sem efeito e ignorado.

    Os N primeiros vem por ultimo e sao calculados com os outros filtros ja aplicados (como o Power BI faz), por isso ficam
    dentro de um CALCULATETABLE com eles."""
    args: list[str] = []
    top_filters: list[TopNFilter] = []
    for raw in filters[:MAX_FILTERS]:
        try:
            item = _parse(raw)
        except Exception:  # noqa: BLE001 - dado guardado fora do formato: nao derruba a checagem do alerta
            continue
        if isinstance(item, MeasureFilter):
            continue  # entra em with_filters, em volta da medida
        if isinstance(item, TopNFilter):
            top_filters.append(item)
            continue
        if isinstance(item, TupleFilter):
            rows = ", ".join("(" + ", ".join(dax_literal(v) for v in row) + ")" for row in item.values)
            columns = ", ".join(column_ref(t.table, t.column) for t in item.targets)
            args.append(f"TREATAS({{{rows}}}, {columns})")
            continue
        column = column_ref(item.table, item.column)
        if isinstance(item, RelativeDateFilter):
            start, end = _relative_range(item)
            # Menor que o dia seguinte ao fim: a coluna pode ter hora
            args.append(f"FILTER(ALL({column}), {column} >= {start} && {column} < {end} + 1)")
        elif isinstance(item, BasicFilter):
            if not item.values:
                continue
            values = "{" + ", ".join(dax_literal(v) for v in item.values) + "}"
            if item.operator == "In":
                args.append(f"TREATAS({values}, {column})")
            else:
                args.append(f"FILTER(ALL({column}), NOT({column} IN {values}))")
        else:
            joiner = " && " if item.logical == "And" else " || "
            expr = joiner.join(f"({_condition_expr(column, c)})" for c in item.conditions)
            args.append(f"FILTER(ALL({column}), {expr})")
    for item in top_filters:
        column = column_ref(item.table, item.column)
        order = "DESC" if item.operator == "Top" else "ASC"
        top = f"TOPN({item.count}, ALL({column}), {_order_expression(item.order_by)}, {order})"
        args.append(f"CALCULATETABLE({top}, {', '.join(args)})" if args else top)
    return args


def _measure_filter_conditions(filters: list[dict]) -> list[str]:
    conditions: list[str] = []
    for raw in filters[:MAX_FILTERS]:
        try:
            item = _parse(raw)
        except Exception:  # noqa: BLE001
            continue
        if not isinstance(item, MeasureFilter):
            continue
        measure = column_ref(item.table, item.measure)
        joiner = " && " if item.logical == "And" else " || "
        conditions.append("(" + joiner.join(f"({_measure_condition(measure, c)})" for c in item.conditions) + ")")
    return conditions


def with_filters(measure_expression: str, filters: Optional[list[dict]]) -> str:
    """A medida do alerta com os filtros do relatorio. Filtro de medida entra por dentro: o valor so aparece se a condicao
    for verdadeira (como no cartao do relatorio), calculada com os mesmos filtros da medida."""
    args = build_filter_args(filters or [])
    conditions = _measure_filter_conditions(filters or [])
    expression = measure_expression
    if conditions:
        expression = f"IF({' && '.join(conditions)}, {measure_expression}, BLANK())"
    if not args:
        return expression
    return f"CALCULATE({expression}, {', '.join(args)})"
