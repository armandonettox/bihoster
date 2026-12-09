"""Regras dos alertas, no estilo do Power BI Service: "Torna-se" (comparacao ou faixa) e "Alteracoes" (mudanca em
relacao a checagem anterior). Sem acesso a banco nem a rede, para o runner, o schema e o router usarem o mesmo codigo."""

import operator
from typing import Callable, Optional

from app.models.alert import ALERT_CONDITIONS, CHANGE_BY_CONDITIONS, CHANGE_CONDITIONS, COMPARISON_CONDITIONS, RANGE_CONDITIONS

_OPS: dict[str, Callable] = {
    ">": operator.gt,
    "<": operator.lt,
    ">=": operator.ge,
    "<=": operator.le,
    "=": operator.eq,
    "!=": operator.ne,
}

_COMPARISON_LABEL = {
    ">": "maior que",
    "<": "menor que",
    ">=": "maior ou igual a",
    "<=": "menor ou igual a",
    "=": "igual a",
    "!=": "diferente de",
}

_CHANGE_LABEL = {
    "changes": "se alterou",
    "changes_by": "variou em pelo menos",
    "increases_by": "aumentou em pelo menos",
    "decreases_by": "diminuiu em pelo menos",
}


def _change_amount(value: float, previous: float, percent: bool) -> float:
    """Quanto o valor mudou desde a checagem anterior (com sinal), em valor ou em porcentagem do valor anterior."""
    delta = value - previous
    if not percent:
        return delta
    if previous == 0:
        # Sair de zero e uma mudanca sem tamanho em porcentagem: conta como infinita, no sentido em que foi
        return float("inf") if delta > 0 else float("-inf") if delta < 0 else 0.0
    return delta / abs(previous) * 100


def condition_met(
    value: float,
    condition: str,
    threshold: float,
    *,
    previous: Optional[float] = None,
    threshold_max: Optional[float] = None,
    include_min: bool = True,
    include_max: bool = True,
    percent: bool = False,
) -> bool:
    """Diz se o valor atual satisfaz a regra. As regras de mudanca precisam do valor da checagem anterior: sem ele
    (primeira checagem) nunca disparam, so servem de ponto de partida."""
    op = _OPS.get(condition)
    if op is not None:
        return bool(op(value, threshold))

    if condition in RANGE_CONDITIONS:
        if threshold_max is None:
            return False
        above = value >= threshold if include_min else value > threshold
        below = value <= threshold_max if include_max else value < threshold_max
        inside = above and below
        return inside if condition == "between" else not inside

    if condition in CHANGE_CONDITIONS:
        if previous is None:
            return False
        amount = _change_amount(value, previous, percent and condition != "changes")
        if condition == "changes":
            return amount != 0
        if condition == "changes_by":
            return abs(amount) >= threshold
        if condition == "increases_by":
            return amount >= threshold
        return -amount >= threshold  # decreases_by

    return False


def _number(value: float) -> str:
    return f"{value:g}"


def describe_rule(
    condition: str,
    threshold: float,
    threshold_max: Optional[float] = None,
    include_min: bool = True,
    include_max: bool = True,
    percent: bool = False,
) -> tuple[str, str]:
    """A regra em palavras, em duas partes (`condicao`, `limite`), para o assunto e o corpo do e-mail."""
    if condition in COMPARISON_CONDITIONS:
        return _COMPARISON_LABEL[condition], _number(threshold)
    if condition in RANGE_CONDITIONS:
        low = _number(threshold) + ("" if include_min else " (exclusive)")
        high = _number(threshold_max if threshold_max is not None else threshold) + ("" if include_max else " (exclusive)")
        label = "dentro do intervalo" if condition == "between" else "fora do intervalo"
        return label, f"{low} a {high}"
    if condition == "changes":
        return _CHANGE_LABEL["changes"], "desde a última checagem"
    suffix = "%" if percent else ""
    return _CHANGE_LABEL.get(condition, condition), _number(threshold) + suffix


def rule_error(
    condition: str,
    threshold: Optional[float],
    threshold_max: Optional[float],
    percent: bool,
) -> Optional[str]:
    """Texto do erro quando a combinacao de campos nao forma uma regra valida; None quando esta tudo certo."""
    if condition not in ALERT_CONDITIONS:
        return f"Condicao invalida: {condition!r}."
    if condition in COMPARISON_CONDITIONS and threshold is None:
        return "Informe o valor."
    if condition in RANGE_CONDITIONS:
        if threshold is None or threshold_max is None:
            return "Informe o minimo e o maximo."
        if threshold > threshold_max:
            return "O minimo nao pode ser maior que o maximo."
    if condition in CHANGE_BY_CONDITIONS:
        if threshold is None or threshold <= 0:
            return "Informe quanto o valor precisa mudar (maior que zero)."
    return None


def normalize_rule(condition: str, threshold: Optional[float], threshold_max: Optional[float], percent: Optional[bool]):
    """Zera o que a condicao nao usa, para nao sobrar maximo de faixa ou porcentagem de uma regra antiga.
    Devolve `(threshold, threshold_max, value_is_percent)`; em "Alteracoes" sem valor, threshold vira 0 (a coluna e obrigatoria)."""
    if condition not in RANGE_CONDITIONS:
        threshold_max = None
    if condition not in CHANGE_BY_CONDITIONS:
        percent = None
    if threshold is None:
        threshold = 0.0
    return threshold, threshold_max, percent
