"""Rotina das imagens da TV (v1.57.1).

Acorda a cada TICK_SECONDS e, quando passou o intervalo configurado em Administracao > Cache e capacidade
(`app_settings.tv_image_check_minutes`, padrao 5), chama `tv_images.run_scheduled_once`, que pergunta ao Power BI se o
modelo de cada relatorio em modo imagem atualizou e baixa a imagem nova. Mesmo padrao das outras rotinas
(catalog_sync_runner, alert_runner). O intervalo e lido a cada volta, entao mudar o valor vale sem reiniciar."""

import logging
import threading
import time
from typing import Optional

from app.core import tv_images
from app.core.database import SessionLocal

logger = logging.getLogger(__name__)

TICK_SECONDS = 30
FIRST_RUN_DELAY_SECONDS = 20

_stop = threading.Event()
_thread: Optional[threading.Thread] = None


def _interval_seconds() -> int:
    db = SessionLocal()
    try:
        return tv_images.check_minutes(db) * 60
    finally:
        db.close()


def _loop() -> None:
    if _stop.wait(FIRST_RUN_DELAY_SECONDS):
        return
    last_run = 0.0
    while not _stop.is_set():
        try:
            if time.monotonic() - last_run >= _interval_seconds():
                last_run = time.monotonic()
                tv_images.run_scheduled_once()
        except Exception:  # noqa: BLE001 -- a rotina nao pode morrer por um erro de uma rodada
            logger.exception("rodada das imagens da TV falhou")
        _stop.wait(TICK_SECONDS)


def start() -> None:
    global _thread
    if _thread is not None and _thread.is_alive():
        return
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="tv-image-runner", daemon=True)
    _thread.start()


def stop() -> None:
    _stop.set()
