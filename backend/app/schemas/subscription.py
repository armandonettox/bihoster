from datetime import date, datetime
from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from app.core import subscription_schedule as sched
from app.core.email_sender import MAX_RECIPIENTS
from app.schemas.types import UtcDatetime

SubscriptionFormat = Literal["PDF", "PNG", "PPTX", "NONE"]  # NONE = sem anexo
SubscriptionFrequency = Literal["weekly", "monthly", "after_refresh"]


def _one_line(value: Optional[str]) -> Optional[str]:
    """Texto de uma linha so, sem quebras: vira cabecalho de e-mail."""
    if value is None:
        return None
    return " ".join(value.split()) or None


def _check(func, *args):
    """Traduz o erro de horario do modulo de regras pra um erro de validacao do pydantic."""
    try:
        return func(*args)
    except sched.ScheduleError as exc:
        raise ValueError(str(exc)) from None


class _SubscriptionFields(BaseModel):
    """Regras comuns a criar e a editar (na edicao todos os campos sao opcionais)."""

    @field_validator("recipients", check_fields=False)
    @classmethod
    def normalize_recipients(cls, value):
        if value is None:
            return value
        unique = list(dict.fromkeys(str(email).strip().lower() for email in value))
        if not unique:
            raise ValueError("Informe pelo menos um destinatario.")
        if len(unique) > MAX_RECIPIENTS:
            raise ValueError(f"No maximo {MAX_RECIPIENTS} destinatarios por assinatura.")
        return unique

    @field_validator("days", check_fields=False)
    @classmethod
    def valid_days(cls, value):
        return None if value is None else _check(sched.normalize_days, value)

    @field_validator("times", check_fields=False)
    @classmethod
    def valid_times(cls, value):
        return None if value is None else _check(sched.normalize_times, value)

    @field_validator("month_day", check_fields=False)
    @classmethod
    def valid_month_day(cls, value):
        return None if value is None else _check(sched.validate_month_day, value)

    @field_validator("timezone", check_fields=False)
    @classmethod
    def valid_timezone(cls, value):
        return None if value is None else _check(sched.validate_timezone, value)

    @field_validator("name", "subject", check_fields=False)
    @classmethod
    def one_line(cls, value):
        return _one_line(value)

    @field_validator("message", check_fields=False)
    @classmethod
    def clean_message(cls, value):
        return value.strip() or None if value is not None else None

    @model_validator(mode="after")
    def valid_period(self):
        _check(sched.validate_period, getattr(self, "start_date", None), getattr(self, "end_date", None))
        return self


class SubscriptionCreate(_SubscriptionFields):
    name: Optional[str] = Field(default=None, max_length=120)
    recipients: list[EmailStr] = Field(min_length=1)
    format: SubscriptionFormat = "PDF"
    frequency: SubscriptionFrequency = "weekly"
    days: Optional[list[int]] = None  # so "weekly"
    times: Optional[list[str]] = None  # "weekly" e "monthly"
    month_day: Optional[int] = None  # so "monthly"
    timezone: Optional[str] = None  # sem isso, usa o fuso das Configuracoes
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    subject: Optional[str] = Field(default=None, max_length=150)
    message: Optional[str] = Field(default=None, max_length=1000)
    enabled: bool = True
    # Paginas a incluir. Vazio/null = todas as do relatorio
    page_names: Optional[list[str]] = None
    include_link: bool = False  # botao com o link do relatorio no portal
    include_preview: bool = False  # imagem da primeira pagina no corpo do e-mail
    include_ai_summary: bool = False  # resumo escrito pela IA do portal (exige "Usar o chat de IA")
    grant_view_access: bool = False  # da "ver o relatorio" aos destinatarios que tem conta no portal

    @model_validator(mode="after")
    def valid_frequency(self):
        if self.frequency == "weekly":
            if not self.days:
                raise ValueError("Escolha pelo menos um dia da semana.")
            if not self.times:
                raise ValueError("Informe pelo menos um horario.")
        elif self.frequency == "monthly":
            if self.month_day is None:
                raise ValueError("Informe o dia do mes.")
            if not self.times:
                raise ValueError("Informe pelo menos um horario.")
        return self


class SubscriptionUpdate(_SubscriptionFields):
    name: Optional[str] = Field(default=None, max_length=120)
    recipients: Optional[list[EmailStr]] = None
    format: Optional[SubscriptionFormat] = None
    frequency: Optional[SubscriptionFrequency] = None
    days: Optional[list[int]] = None
    times: Optional[list[str]] = None
    month_day: Optional[int] = None
    timezone: Optional[str] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    subject: Optional[str] = Field(default=None, max_length=150)
    message: Optional[str] = Field(default=None, max_length=1000)
    enabled: Optional[bool] = None
    page_names: Optional[list[str]] = None
    include_link: Optional[bool] = None
    include_preview: Optional[bool] = None
    include_ai_summary: Optional[bool] = None
    grant_view_access: Optional[bool] = None

    @model_validator(mode="after")
    def not_null_when_sent(self):
        # Campo obrigatorio nao pode ser apagado mandando null explicito
        for field in ("recipients", "format", "frequency", "days", "times", "timezone", "enabled", "include_link", "include_preview", "include_ai_summary", "grant_view_access"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"O campo '{field}' nao pode ser nulo")
        return self


class SubscriptionOut(BaseModel):
    id: int
    report_id: int
    report_name: str
    collection_id: int
    collection_name: Optional[str] = None
    name: Optional[str]
    recipients: list[str]
    format: str
    frequency: str = "weekly"
    days: list[int]
    times: list[str]
    month_day: Optional[int] = None
    schedule_text: str
    timezone: str
    start_date: Optional[date]
    end_date: Optional[date]
    subject: Optional[str]
    message: Optional[str]
    page_names: list[str]
    include_link: bool = False
    include_preview: bool = False
    include_ai_summary: bool = False
    grant_view_access: bool = False
    enabled: bool
    next_run_at: Optional[UtcDatetime]
    last_run_at: Optional[UtcDatetime]
    last_status: Optional[str]
    last_message: Optional[str]
    consecutive_failures: int
    created_by_name: Optional[str]
    created_by_id: Optional[int] = None
    created_at: Optional[UtcDatetime]
    # O que quem esta olhando pode fazer com esta assinatura (a tela so mostra os botoes permitidos; o servidor confere)
    can_edit: bool = False
    can_delete: bool = False
    can_run: bool = False


class SubscriptionRunOut(BaseModel):
    id: int
    started_at: UtcDatetime
    finished_at: Optional[UtcDatetime]
    status: str
    trigger: str
    attempts: int
    message: Optional[str]
    recipients_count: int


class RunNowOut(BaseModel):
    job_id: str
