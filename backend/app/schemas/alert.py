from typing import Optional

from pydantic import BaseModel, Field, model_validator

from app.core.alert_filters import MAX_FILTERS, AlertFilter
from app.core.alert_rules import rule_error


class AlertCreate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=120)
    measure_name: str = Field(min_length=1, max_length=200)
    table_name: Optional[str] = Field(default=None, max_length=200)
    condition: str
    # Em "Alteracoes" sem valor (qualquer mudanca) pode ficar de fora
    threshold: Optional[float] = None
    threshold_max: Optional[float] = None
    include_min: Optional[bool] = None
    include_max: Optional[bool] = None
    value_is_percent: Optional[bool] = None
    recipients: list[str] = Field(min_length=1)
    # Filtros do relatorio no momento da criacao: a medida e consultada com eles
    filters: list[AlertFilter] = Field(default_factory=list, max_length=MAX_FILTERS)
    subject: Optional[str] = Field(default=None, max_length=150)
    message: Optional[str] = Field(default=None, max_length=1000)
    check_interval_minutes: int = Field(default=60, ge=5, le=1440)
    cooldown_hours: int = Field(default=24, ge=1, le=720)
    enabled: bool = True

    @model_validator(mode="after")
    def _check_rule(self):
        error = rule_error(self.condition, self.threshold, self.threshold_max, bool(self.value_is_percent))
        if error:
            raise ValueError(error)
        return self


class AlertUpdate(BaseModel):
    name: Optional[str] = Field(default=None, max_length=120)
    measure_name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    table_name: Optional[str] = Field(default=None, max_length=200)
    condition: Optional[str] = None
    threshold: Optional[float] = None
    threshold_max: Optional[float] = None
    include_min: Optional[bool] = None
    include_max: Optional[bool] = None
    value_is_percent: Optional[bool] = None
    recipients: Optional[list[str]] = None
    # Troca os filtros guardados (lista vazia tira todos)
    filters: Optional[list[AlertFilter]] = Field(default=None, max_length=MAX_FILTERS)
    subject: Optional[str] = Field(default=None, max_length=150)
    message: Optional[str] = Field(default=None, max_length=1000)
    check_interval_minutes: Optional[int] = Field(default=None, ge=5, le=1440)
    cooldown_hours: Optional[int] = Field(default=None, ge=1, le=720)
    enabled: Optional[bool] = None
    # A regra completa (condicao mais valores) e conferida na rota, junto com o que ja estava gravado


class AlertOut(BaseModel):
    id: int
    report_id: int
    report_name: str
    collection_id: int
    collection_name: Optional[str] = None
    created_by_name: Optional[str] = None
    created_by_id: Optional[int] = None
    # O que quem esta olhando pode fazer com este alerta (a tela so mostra os botoes permitidos; o servidor confere)
    can_edit: bool = False
    can_delete: bool = False
    name: Optional[str]
    measure_name: str
    table_name: Optional[str]
    condition: str
    threshold: float
    threshold_max: Optional[float] = None
    include_min: bool = True
    include_max: bool = True
    value_is_percent: bool = False
    recipients: list[str]
    filters: list[AlertFilter] = Field(default_factory=list)
    subject: Optional[str]
    message: Optional[str]
    check_interval_minutes: int
    cooldown_hours: int
    enabled: bool
    last_checked_at: Optional[str] = None
    last_triggered_at: Optional[str] = None
    last_value: Optional[float] = None
    last_status: Optional[str] = None
    last_message: Optional[str] = None
    created_at: Optional[str] = None

    model_config = {"from_attributes": True}


class MeasureOut(BaseModel):
    measure_name: str
    table_name: str
