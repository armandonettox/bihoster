import json

from sqlalchemy import Boolean, Column, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func

from app.core.database import Base


class ReportSubscription(Base):
    """Envio recorrente de um relatorio por e-mail (PDF ou imagem), em dias e horarios escolhidos."""

    __tablename__ = "report_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    report_id = Column(Integer, ForeignKey("reports.id", ondelete="CASCADE"), nullable=False, index=True)
    # Quem criou. Se a pessoa for apagada o id fica nulo e o nome continua aqui, pra tela dizer quem foi
    created_by_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_by_name = Column(String, nullable=True)

    name = Column(String, nullable=True)
    recipients_json = Column(Text, nullable=False)
    fmt = Column(String, nullable=False, default="PDF")  # "PDF" ou "PNG"

    # Recorrencia: dias da semana (0 = segunda ... 6 = domingo) e horarios "HH:MM" no fuso abaixo
    days_json = Column(Text, nullable=False)
    times_json = Column(Text, nullable=False)
    timezone = Column(String, nullable=False, default="America/Sao_Paulo")
    start_date = Column(Date, nullable=True)
    end_date = Column(Date, nullable=True)

    subject = Column(String, nullable=True)
    message = Column(Text, nullable=True)
    # Paginas especificas a enviar. Vazio/null = todas as paginas do relatorio
    page_names_json = Column(Text, nullable=True)

    # Conteudo do e-mail (v1.59.0). Nulo = como antes: sem link e sem previa. fmt tambem aceita "PPTX" e "NONE" (sem anexo)
    include_link = Column(Boolean, nullable=True)
    include_preview = Column(Boolean, nullable=True)
    # v1.59.1, todas nulas (regra 1 do projeto). Resumo escrito pela IA do portal no corpo do e-mail (so se quem criou ainda
    # tem "Usar o chat de IA"); dar "ver o relatorio" aos destinatarios que tem conta no portal
    include_ai_summary = Column(Boolean, nullable=True)
    grant_view_access = Column(Boolean, nullable=True)
    # Frequencia: nulo = "weekly" (dias da semana e horarios, como sempre foi); "monthly" usa month_day (1 a 31) e os
    # horarios; "after_refresh" envia depois de cada atualizacao concluida do modelo (days_json e times_json ficam vazios)
    frequency = Column(String, nullable=True)
    month_day = Column(Integer, nullable=True)
    # Fim da ultima atualizacao do modelo ja vista (so "after_refresh"): enviar so quando o Power BI trouxer uma mais nova
    last_refresh_seen = Column(String, nullable=True)

    enabled = Column(Boolean, nullable=False, default=True)
    # Proximo envio (UTC). E gravado ANTES de enviar: assim um horario nunca dispara duas vezes.
    next_run_at = Column(DateTime(timezone=True), nullable=True, index=True)
    last_run_at = Column(DateTime(timezone=True), nullable=True)
    last_status = Column(String, nullable=True)  # "ok", "error" ou "skipped"
    last_message = Column(String, nullable=True)
    consecutive_failures = Column(Integer, nullable=False, default=0)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    @property
    def page_names(self) -> list[str]:
        return json.loads(self.page_names_json or "[]")

    @page_names.setter
    def page_names(self, value: list[str]) -> None:
        self.page_names_json = json.dumps(list(value)) if value else None

    @property
    def recipients(self) -> list[str]:
        return json.loads(self.recipients_json or "[]")

    @recipients.setter
    def recipients(self, value: list[str]) -> None:
        self.recipients_json = json.dumps(list(value))

    @property
    def days(self) -> list[int]:
        return json.loads(self.days_json or "[]")

    @days.setter
    def days(self, value: list[int]) -> None:
        self.days_json = json.dumps(list(value))

    @property
    def times(self) -> list[str]:
        return json.loads(self.times_json or "[]")

    @times.setter
    def times(self, value: list[str]) -> None:
        self.times_json = json.dumps(list(value))


class SubscriptionAccessMark(Base):
    """Marca "esta pessoa ganhou `relatorio.ver` neste relatorio POR causa desta assinatura" (opcao Dar permissao para ver).
    Serve para a assinatura poder retirar so o que ela deu: ao desligar a opcao, tirar a pessoa dos destinatarios ou excluir
    a assinatura. Se alguem mexer no acesso da pessoa naquele relatorio pelo painel, a marca some (ver
    core/report_access.set_subject_keys) e o acesso passa a ser de quem deu, nunca mais retirado pela assinatura. Varias
    assinaturas podem querer a mesma pessoa: o acesso so sai quando a ultima marca some. Tabela nova: o create_all() cria."""

    __tablename__ = "subscription_access_marks"
    __table_args__ = (UniqueConstraint("subscription_id", "user_id", name="uq_subscription_access_mark"),)

    id = Column(Integer, primary_key=True, index=True)
    subscription_id = Column(Integer, ForeignKey("report_subscriptions.id", ondelete="CASCADE"), nullable=False, index=True)
    report_id = Column(Integer, ForeignKey("reports.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)


def delete_subscriptions_of_reports(db, report_ids) -> None:
    """Apaga as assinaturas (e o historico) dos relatorios dados. O banco ja faz isso sozinho com
    ON DELETE CASCADE quando as chaves estrangeiras estao ligadas; aqui fica explicito pra nao
    depender disso (e pra funcionar em qualquer banco)."""
    ids = list(report_ids)
    if not ids:
        return
    sub_ids = [s for (s,) in db.query(ReportSubscription.id).filter(ReportSubscription.report_id.in_(ids)).all()]
    if sub_ids:
        db.query(SubscriptionAccessMark).filter(SubscriptionAccessMark.subscription_id.in_(sub_ids)).delete(synchronize_session=False)
        db.query(SubscriptionRun).filter(SubscriptionRun.subscription_id.in_(sub_ids)).delete(synchronize_session=False)
        db.query(ReportSubscription).filter(ReportSubscription.id.in_(sub_ids)).delete(synchronize_session=False)


class SubscriptionRun(Base):
    """Historico: cada tentativa de envio de uma assinatura, com o resultado."""

    __tablename__ = "subscription_runs"

    id = Column(Integer, primary_key=True, index=True)
    subscription_id = Column(Integer, ForeignKey("report_subscriptions.id", ondelete="CASCADE"), nullable=False, index=True)
    started_at = Column(DateTime(timezone=True), nullable=False)
    finished_at = Column(DateTime(timezone=True), nullable=True)
    status = Column(String, nullable=False)  # "ok", "error" ou "skipped"
    trigger = Column(String, nullable=False, default="schedule")  # "schedule" ou "manual"
    attempts = Column(Integer, nullable=False, default=1)
    message = Column(String, nullable=True)
    recipients_count = Column(Integer, nullable=False, default=0)
