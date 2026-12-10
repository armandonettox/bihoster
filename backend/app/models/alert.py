import json

from sqlalchemy import Boolean, Column, DateTime, Float, ForeignKey, Integer, String, Text, func

from app.core.alert_filters import with_filters
from app.core.database import Base

COMPARISON_CONDITIONS = (">", "<", ">=", "<=", "=", "!=")
# Faixa de valores: usa threshold como minimo e threshold_max como maximo
RANGE_CONDITIONS = ("between", "outside")
# Mudanca em relacao a checagem anterior: "changes" dispara em qualquer mudanca; as outras usam threshold como o "Por"
# (em valor ou, com value_is_percent, em porcentagem)
CHANGE_CONDITIONS = ("changes", "changes_by", "increases_by", "decreases_by")
CHANGE_BY_CONDITIONS = ("changes_by", "increases_by", "decreases_by")
ALERT_CONDITIONS = COMPARISON_CONDITIONS + RANGE_CONDITIONS + CHANGE_CONDITIONS


class ReportAlert(Base):
    """Alerta que monitora o valor de uma medida do Power BI e dispara um e-mail quando a
    condicao e satisfeita (ex: 'Total Inadimplentes > 500')."""

    __tablename__ = "report_alerts"

    id = Column(Integer, primary_key=True, index=True)
    report_id = Column(Integer, ForeignKey("reports.id", ondelete="CASCADE"), nullable=False, index=True)
    created_by_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_by_name = Column(String, nullable=True)

    name = Column(String, nullable=True)
    # Medida monitorada: table_name pode ser None para medidas sem tabela explicita
    measure_name = Column(String, nullable=False)
    table_name = Column(String, nullable=True)
    # Condicao: ver ALERT_CONDITIONS (operadores, faixa e mudanca)
    condition = Column(String, nullable=False)
    threshold = Column(Float, nullable=False)
    # Colunas da v1.60.0, todas nulas: maximo da faixa, se os extremos entram (nulo = entram) e se o "Por" e porcentagem
    threshold_max = Column(Float, nullable=True)
    include_min = Column(Boolean, nullable=True)
    include_max = Column(Boolean, nullable=True)
    value_is_percent = Column(Boolean, nullable=True)

    recipients_json = Column(Text, nullable=True)
    # Coluna da v1.62.1 (nula): filtros do relatorio na hora de criar o alerta, em JSON (ver core/alert_filters.py)
    filters_json = Column(Text, nullable=True)
    subject = Column(String, nullable=True)
    message = Column(Text, nullable=True)

    enabled = Column(Boolean, nullable=False, default=True)
    # Frequencia de checagem e cooldown entre disparos
    check_interval_minutes = Column(Integer, nullable=False, default=60)
    cooldown_hours = Column(Integer, nullable=False, default=24)

    # Estado da ultima verificacao
    last_checked_at = Column(DateTime(timezone=True), nullable=True)
    last_triggered_at = Column(DateTime(timezone=True), nullable=True)
    last_value = Column(Float, nullable=True)
    last_status = Column(String, nullable=True)   # "ok", "triggered", "error"
    last_message = Column(String, nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    @property
    def recipients(self) -> list[str]:
        return json.loads(self.recipients_json or "[]")

    @recipients.setter
    def recipients(self, value: list[str]) -> None:
        self.recipients_json = json.dumps(list(value))

    @property
    def filters(self) -> list[dict]:
        try:
            value = json.loads(self.filters_json or "[]")
        except ValueError:
            return []
        return value if isinstance(value, list) else []

    @filters.setter
    def filters(self, value: list[dict]) -> None:
        self.filters_json = json.dumps(list(value)) if value else None

    @property
    def dax_expression(self) -> str:
        """Expressao DAX para consultar o valor atual desta medida, com os filtros do relatorio guardados no alerta."""
        if self.table_name:
            base = f"'{self.table_name}'[{self.measure_name}]"
        else:
            base = f"[{self.measure_name}]"
        return with_filters(base, self.filters)
