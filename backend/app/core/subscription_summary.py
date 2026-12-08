"""Resumo por IA no e-mail das assinaturas (v1.59.1).

O texto vem da IA do proprio portal (o mesmo motor do chat), nao de um servico externo, e so e escrito para quem pode
usar a IA: a permissao "Usar o chat de IA" de quem criou a assinatura e conferida a CADA envio, e o resumo usa os dados que
essa pessoa pode ver. Conta na cota e no consumo dela, como uma pergunta do chat.

E melhor esforco: qualquer falha (sem permissao, sem provedor, limite do dia, relatorio sem dataset, falha da IA ou do
Power BI) devolve (None, motivo) e o e-mail sai sem o resumo. Nunca entra em envio com seguranca por linha (RLS): o motor
do chat ja bloqueia esses relatorios, e o resumo e o mesmo texto para todos os destinatarios."""

import logging
from typing import Optional

from app.core import ai_pricing, ai_usage, chat_engine
from app.core.access_engine import effective_access
from app.core.ai_access import AI_USE
from app.core.audit import log_action
from app.models.user import User

logger = logging.getLogger(__name__)

SUMMARY_QUESTION = (
    "Escreva um resumo executivo deste relatorio para um e-mail: de 3 a 5 frases curtas com os principais numeros "
    "e o que mais merece atencao no periodo mais recente. Sem listas longas."
)
MAX_SUMMARY_CHARS = 1200


def build_summary(db, user_id: Optional[int], report_id: int, workspace_id: int) -> tuple[Optional[str], str]:
    """Devolve (texto, motivo). Sem texto, o motivo explica o que impediu (vai para o historico da assinatura)."""
    if not user_id:
        return None, "quem criou a assinatura nao existe mais"
    user = db.get(User, user_id)
    if user is None:
        return None, "quem criou a assinatura nao existe mais"
    if not effective_access(db, user.id).has_global(AI_USE):
        return None, "quem criou a assinatura nao tem mais a permissao de usar a IA"
    try:
        provider = chat_engine.resolve_chat_provider(db)
        ai_usage.check_limits(db, user.id, provider.provider)
    except chat_engine.ChatUnavailable:
        return None, "a IA nao esta configurada"
    except ai_usage.LimitReached:
        return None, "limite de uso da IA atingido"

    try:
        answer = chat_engine.answer_question(
            db, user.id, [{"role": "user", "content": SUMMARY_QUESTION}], report_hint=report_id, only_report_id=report_id
        )
    except Exception as exc:  # noqa: BLE001 -- o resumo e um extra: nunca derruba o envio
        logger.warning("resumo por IA falhou (relatorio %s): %s", report_id, type(exc).__name__)
        return None, "a IA nao conseguiu gerar o resumo"

    if answer.llm_calls > 0:
        cost = ai_pricing.cost_usd(answer.provider, answer.model, answer.input_tokens, answer.output_tokens)
        ai_usage.record(db, user, answer, cost)
        db.commit()
    # So o resumo do uso: o texto pode ter dado de beneficiario e nao vai para a auditoria
    log_action(
        db,
        action="subscription_ai_summary",
        entity="report",
        user_id=user.id,
        workspace_id=workspace_id,
        entity_id=str(report_id),
        details=f"{answer.provider} {answer.model}; {answer.llm_calls} chamadas; {answer.input_tokens} tokens de entrada e {answer.output_tokens} de saida",
    )
    if answer.outcome != "answered" or not answer.reply.strip():
        return None, "a IA nao respondeu com dados deste relatorio"
    return answer.reply.strip()[:MAX_SUMMARY_CHARS], ""


__all__ = ["build_summary", "SUMMARY_QUESTION", "MAX_SUMMARY_CHARS"]
