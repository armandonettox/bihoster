"""Monitor de alertas: verifica periodicamente o valor de medidas do Power BI e envia e-mail
quando a condicao e satisfeita.

O loop roda a cada TICK_SECONDS segundos. Para cada alerta vencido (last_checked_at nulo ou
mais antigo que check_interval_minutes):
1. Consulta o valor atual via DAX (executeQueries).
2. Avalia a condicao contra o threshold.
3. Se satisfeita e o cooldown tiver passado: envia e-mail e registra last_triggered_at.
4. Atualiza last_checked_at, last_value e last_status sempre (mesmo sem disparar).

Nunca dispara duas vezes dentro do cooldown -- mesmo que o valor continue acima do limite."""

import logging
import threading
from datetime import datetime, timezone
from typing import Callable, Optional

from app.core import alert_rules, powerbi
from app.core.audit import log_action
from app.core.config import settings
from app.core.database import SessionLocal
from app.core.email_sender import EmailError, load_smtp_config
from app.models.alert import ReportAlert
from app.models.powerbi_connection import PowerBIConnection
from app.models.report import Report
from app.models.settings import AppSettings

logger = logging.getLogger(__name__)

TICK_SECONDS = 60

_stop = threading.Event()
_thread: Optional[threading.Thread] = None

def _now() -> datetime:
    return datetime.now(timezone.utc)


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _condition_met(value: float, alert: ReportAlert, previous: Optional[float]) -> bool:
    """Avalia a regra do alerta (operador, faixa ou mudanca) contra o valor atual e o da checagem anterior."""
    return alert_rules.condition_met(
        value,
        alert.condition,
        alert.threshold,
        previous=previous,
        threshold_max=alert.threshold_max,
        include_min=alert.include_min is not False,
        include_max=alert.include_max is not False,
        percent=bool(alert.value_is_percent),
    )


def _cooldown_ok(alert: ReportAlert, now: datetime) -> bool:
    if alert.last_triggered_at is None:
        return True
    elapsed_hours = (now - _utc(alert.last_triggered_at)).total_seconds() / 3600
    return elapsed_hours >= alert.cooldown_hours


def _due_alerts(db) -> list[ReportAlert]:
    now = _now()
    all_enabled = db.query(ReportAlert).filter(ReportAlert.enabled.is_(True)).all()
    due = []
    for alert in all_enabled:
        if alert.last_checked_at is None:
            due.append(alert)
            continue
        elapsed_min = (now - _utc(alert.last_checked_at)).total_seconds() / 60
        if elapsed_min >= alert.check_interval_minutes:
            due.append(alert)
    return due


def _send_alert_email(db, row, smtp, alert: ReportAlert, report_name: str, value: float) -> None:
    """Manda o e-mail do alerta com o texto que vale hoje (o padrao ou o que o administrador escreveu na aba E-mail), em
    HTML com a marca. O assunto proprio do alerta, quando existe, vale no lugar do assunto do modelo."""
    from app.core import email_templates
    from app.core.account_emails import site_base_url
    from app.core.email_sender import send_email

    condition_label, limit_label = alert_rules.describe_rule(
        alert.condition,
        alert.threshold,
        getattr(alert, "threshold_max", None),
        getattr(alert, "include_min", None) is not False,
        getattr(alert, "include_max", None) is not False,
        bool(getattr(alert, "value_is_percent", None)),
    )

    brand = email_templates.brand_from_settings(row, site_base_url(row))
    values = {
        "empresa": brand.company,
        "relatorio": report_name,
        "medida": alert.measure_name,
        "valor": f"{value:g}",
        "condicao": condition_label,
        "limite": limit_label,
        "mensagem": alert.message or "",
        "criador": alert.created_by_name or "um usuario",
    }
    rendered = email_templates.render(email_templates.effective(db, "alert_triggered"), values, brand, None)
    subject = " ".join(alert.subject.split()) if alert.subject else rendered.subject

    send_email(smtp, list(alert.recipients), subject, rendered.text, html=rendered.html)


def check_alert(alert_id: int, session_factory: Callable = SessionLocal) -> None:
    """Checa um alerta: consulta o valor, avalia a condicao e dispara o e-mail se necessario."""
    # Import aqui para evitar ciclo (routers importam este modulo)
    from app.routers import powerbi as embed_router

    db = session_factory()
    try:
        alert = db.get(ReportAlert, alert_id)
        report = db.get(Report, alert.report_id) if alert else None
        if alert is None or report is None:
            return

        row = db.query(AppSettings).filter(AppSettings.id == 1).first()
        smtp = load_smtp_config(row)
        now = _now()

        connection = db.get(PowerBIConnection, report.powerbi_connection_id) if report.powerbi_connection_id else None
        if connection is None:
            alert.last_checked_at = now
            alert.last_status = "error"
            alert.last_message = "Relatorio sem conexao com o Power BI."
            db.commit()
            return

        conn_snap = embed_router._connection_snapshot(connection)
        dataset_id = report.pbi_dataset_id if hasattr(report, "pbi_dataset_id") else None

        if not dataset_id:
            # Busca o dataset_id via API do Power BI (relatorios guardam o workspace e report id)
            try:
                details = powerbi.get_report_details(conn_snap, report.pbi_workspace_id, report.pbi_report_id)
                dataset_id = details.get("datasetId")
            except powerbi.PowerBIError as exc:
                alert.last_checked_at = now
                alert.last_status = "error"
                alert.last_message = f"Falha ao buscar dataset: {exc}"[:300]
                db.commit()
                return

        if not dataset_id:
            alert.last_checked_at = now
            alert.last_status = "error"
            alert.last_message = "Dataset ID nao encontrado para este relatorio."
            db.commit()
            return

        # Consulta o valor atual da medida
        try:
            value = powerbi.query_measure_value(conn_snap, report.pbi_workspace_id, dataset_id, alert.dax_expression)
        except powerbi.PowerBIError as exc:
            hint = ""
            if any(isinstance(f, dict) and f.get("kind") == "tuple" for f in alert.filters):
                # Nivel de hierarquia renomeado no modelo: o nome guardado deixa de existir
                hint = " O alerta usa filtro de hierarquia ou de varias colunas: se um nivel foi renomeado no modelo, crie o alerta de novo."
            alert.last_checked_at = now
            alert.last_status = "error"
            alert.last_message = (f"Falha ao consultar medida: {exc}"[:200] + hint)[:300]
            db.commit()
            return

        if value is None:
            alert.last_checked_at = now
            alert.last_status = "error"
            alert.last_message = "A medida retornou nulo ou valor nao numerico."
            db.commit()
            return

        # O valor da checagem anterior e o ponto de comparacao das regras de mudanca; a primeira checagem so o grava
        previous = alert.last_value
        alert.last_checked_at = now
        alert.last_value = value
        triggered = _condition_met(value, alert, previous)

        if triggered and _cooldown_ok(alert, now):
            condition_text, limit_text = alert_rules.describe_rule(
                alert.condition, alert.threshold, alert.threshold_max,
                alert.include_min is not False, alert.include_max is not False, bool(alert.value_is_percent),
            )
            alert.last_triggered_at = now
            alert.last_status = "triggered"
            alert.last_message = f"Valor {value:g} ({condition_text} {limit_text})."[:300]
            db.commit()

            if smtp and alert.recipients:
                try:
                    _send_alert_email(db, row, smtp, alert, report.name, value)
                except (EmailError, Exception):  # noqa: BLE001
                    logger.exception("falha ao enviar e-mail do alerta %s", alert_id)
            else:
                logger.warning("alerta %s disparado mas sem SMTP ou destinatarios configurados", alert_id)

            log_action(db, action="alert_triggered", entity="alert", user_id=None,
                       workspace_id=report.collection_id, entity_id=str(alert_id),
                       details=f"medida={alert.measure_name}, valor={value:g}, condicao={alert.condition} {limit_text}")
        else:
            alert.last_status = "ok"
            alert.last_message = None
            db.commit()
    except Exception:  # noqa: BLE001
        logger.exception("falha inesperada ao checar alerta %s", alert_id)
    finally:
        db.close()


def process_due(session_factory: Callable = SessionLocal) -> int:
    """Checa todos os alertas vencidos. Devolve a quantidade iniciada."""
    db = session_factory()
    try:
        due = _due_alerts(db)
        ids = [a.id for a in due]
    finally:
        db.close()

    for alert_id in ids:
        try:
            check_alert(alert_id, session_factory)
        except Exception:  # noqa: BLE001
            logger.exception("falha ao processar alerta %s", alert_id)
    return len(ids)


def _loop() -> None:
    while not _stop.is_set():
        try:
            process_due()
        except Exception:  # noqa: BLE001
            logger.exception("falha no ciclo do monitor de alertas")
        _stop.wait(TICK_SECONDS)


def start() -> None:
    global _thread
    if not getattr(settings, "subscriptions_enabled", True):
        return
    if _thread is not None and _thread.is_alive():
        return
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="alert-monitor", daemon=True)
    _thread.start()


def stop() -> None:
    _stop.set()
