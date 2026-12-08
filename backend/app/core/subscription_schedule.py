"""Regra de horarios das assinaturas: dias da semana, horarios do dia, fuso e periodo de validade.

Sao funcoes puras (sem banco nem relogio proprio): quem chama passa o instante de referencia, o que
deixa tudo testavel. Todos os instantes de entrada e saida sao UTC; os dias e horarios da assinatura
valem no FUSO da assinatura (ex: America/Sao_Paulo), que e quem manda em "toda segunda as 08:00"."""

import re
from datetime import date, datetime, time, timedelta, timezone
from typing import Optional, Sequence
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

TIME_PATTERN = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
MAX_TIMES_PER_DAY = 6
# Segunda = 0 ... domingo = 6, o mesmo de datetime.weekday()
WEEKDAY_NAMES = ["segunda", "terca", "quarta", "quinta", "sexta", "sabado", "domingo"]


class ScheduleError(ValueError):
    """Entrada de horario invalida (mensagem segura para mostrar ao usuario)."""


def normalize_days(days: Sequence[int]) -> list[int]:
    """Dias da semana (0 a 6): sem repeticao, em ordem, e pelo menos um."""
    cleaned = sorted({int(d) for d in days})
    if not cleaned:
        raise ScheduleError("Escolha pelo menos um dia da semana.")
    if cleaned[0] < 0 or cleaned[-1] > 6:
        raise ScheduleError("Dia da semana invalido (use 0 para segunda ate 6 para domingo).")
    return cleaned


def normalize_times(times: Sequence[str]) -> list[str]:
    """Horarios "HH:MM": sem repeticao, em ordem, de 1 a MAX_TIMES_PER_DAY."""
    cleaned = sorted({str(t).strip() for t in times})
    if not cleaned:
        raise ScheduleError("Informe pelo menos um horario.")
    if len(cleaned) > MAX_TIMES_PER_DAY:
        raise ScheduleError(f"No maximo {MAX_TIMES_PER_DAY} horarios por dia.")
    for value in cleaned:
        if not TIME_PATTERN.match(value):
            raise ScheduleError(f"Horario invalido: '{value}'. Use o formato HH:MM, de 00:00 a 23:59.")
    return cleaned


def validate_timezone(name: str) -> str:
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise ScheduleError("Fuso horario invalido.") from None
    return name


def validate_period(start_date: Optional[date], end_date: Optional[date]) -> None:
    if start_date and end_date and end_date < start_date:
        raise ScheduleError("A data final nao pode ser anterior a data inicial.")


def _as_utc(value: datetime) -> datetime:
    """O SQLite devolve datas sem fuso: tratadas como UTC, que e como sao gravadas."""
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def next_run_after(
    days: Sequence[int],
    times: Sequence[str],
    tz_name: str,
    after: datetime,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
) -> Optional[datetime]:
    """O proximo horario (UTC) estritamente DEPOIS de `after`, dentro do periodo de validade.
    Devolve None quando nao ha mais nenhum (data final ja passou)."""
    tz = ZoneInfo(tz_name)
    after_utc = _as_utc(after)
    first_day = after_utc.astimezone(tz).date()
    if start_date and start_date > first_day:
        first_day = start_date

    days_set = set(days)
    parsed = sorted(tuple(int(part) for part in t.split(":")) for t in times)
    # Com ao menos um dia da semana marcado, em 8 dias seguidos sempre ha uma data que serve
    for offset in range(8):
        day = first_day + timedelta(days=offset)
        if end_date and day > end_date:
            return None
        if day.weekday() not in days_set:
            continue
        for hour, minute in parsed:
            candidate = datetime.combine(day, time(hour, minute), tzinfo=tz).astimezone(timezone.utc)
            if candidate > after_utc:
                return candidate
    return None


def describe(days: Sequence[int], times: Sequence[str]) -> str:
    """Texto curto para mostrar a recorrencia (ex: 'seg, qua, sex às 08:00, 17:30')."""
    short = {0: "seg", 1: "ter", 2: "qua", 3: "qui", 4: "sex", 5: "sáb", 6: "dom"}
    if list(days) == [0, 1, 2, 3, 4, 5, 6]:
        names = "todos os dias"
    else:
        names = ", ".join(short[d] for d in days)
    return f"{names} às {', '.join(times)}"


# Tipos de frequencia: toda semana (dias e horarios), todo mes (um dia do mes) e a cada atualizacao de dados do modelo
WEEKLY = "weekly"
MONTHLY = "monthly"
AFTER_REFRESH = "after_refresh"
FREQUENCIES = (WEEKLY, MONTHLY, AFTER_REFRESH)
# De quanto em quanto tempo o agendador pergunta ao Power BI se o modelo foi atualizado (assinatura "apos atualizacao")
REFRESH_CHECK_INTERVAL = timedelta(minutes=5)


def validate_month_day(day: int) -> int:
    if not 1 <= int(day) <= 31:
        raise ScheduleError("Dia do mes invalido (use de 1 a 31).")
    return int(day)


def _last_day_of_month(year: int, month: int) -> int:
    first_next = date(year + (month == 12), month % 12 + 1, 1)
    return (first_next - timedelta(days=1)).day


def next_monthly_after(
    month_day: int,
    times: Sequence[str],
    tz_name: str,
    after: datetime,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
) -> Optional[datetime]:
    """O proximo envio mensal (UTC) estritamente DEPOIS de `after`. Mes sem o dia pedido (ex: 31 em abril) envia no
    ultimo dia do mes. Devolve None quando a data final ja passou."""
    tz = ZoneInfo(tz_name)
    after_utc = _as_utc(after)
    start_from = after_utc.astimezone(tz).date()
    if start_date and start_date > start_from:
        start_from = start_date
    parsed = sorted(tuple(int(part) for part in t.split(":")) for t in times)

    year, month = start_from.year, start_from.month
    for _ in range(14):
        day = date(year, month, min(month_day, _last_day_of_month(year, month)))
        if end_date and day > end_date:
            return None
        if day >= start_from:
            for hour, minute in parsed:
                candidate = datetime.combine(day, time(hour, minute), tzinfo=tz).astimezone(timezone.utc)
                if candidate > after_utc:
                    return candidate
        year, month = year + (month == 12), month % 12 + 1
    return None


def next_refresh_check(after: datetime, start_date: Optional[date] = None, end_date: Optional[date] = None) -> Optional[datetime]:
    """Proxima vez em que o agendador confere se o modelo atualizou (assinatura "apos atualizacao de dados")."""
    candidate = _as_utc(after) + REFRESH_CHECK_INTERVAL
    if end_date and candidate.date() > end_date:
        return None
    if start_date and candidate.date() < start_date:
        return datetime.combine(start_date, time(0, 0), tzinfo=timezone.utc)
    return candidate


def describe_frequency(frequency: Optional[str], days: Sequence[int], times: Sequence[str], month_day: Optional[int]) -> str:
    """O texto da recorrencia de qualquer tipo de frequencia (nulo = semanal, como antes)."""
    if frequency == MONTHLY and month_day:
        return f"todo mês, dia {month_day} às {', '.join(times)}"
    if frequency == AFTER_REFRESH:
        return "após cada atualização de dados"
    return describe(days, times)
