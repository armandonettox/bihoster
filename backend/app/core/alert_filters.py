"""Filtros do relatorio guardados no alerta (v1.62.1): a medida e consultada com os mesmos filtros que a pessoa via no
relatorio (segmentacoes e filtros de relatorio, pagina e visual), como no Power BI Service.

Os filtros chegam do navegador (powerbi-client) ja reduzidos a dois formatos simples; aqui eles viram argumentos de
CALCULATE. Nada do que vem do navegador entra no DAX sem passar por `column_ref` e `dax_literal`, que escapam nomes e
valores, e os limites abaixo impedem uma consulta gigante."""

import math
import re
from typing import Annotated, Literal, Optional, Union

from pydantic import BaseModel, Field, field_validator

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


AlertFilter = Annotated[Union[BasicFilter, AdvancedFilter], Field(discriminator="kind")]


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


def build_filter_args(filters: list[dict]) -> list[str]:
    """Os argumentos de CALCULATE para os filtros guardados; filtro invalido ou sem efeito e ignorado."""
    args: list[str] = []
    for raw in filters[:MAX_FILTERS]:
        try:
            item = (BasicFilter if raw.get("kind", "basic") == "basic" else AdvancedFilter).model_validate(raw)
        except Exception:  # noqa: BLE001 - dado guardado fora do formato: nao derruba a checagem do alerta
            continue
        column = column_ref(item.table, item.column)
        if isinstance(item, BasicFilter):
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
    return args


def with_filters(measure_expression: str, filters: Optional[list[dict]]) -> str:
    args = build_filter_args(filters or [])
    if not args:
        return measure_expression
    return f"CALCULATE({measure_expression}, {', '.join(args)})"
