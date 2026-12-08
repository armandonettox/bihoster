"""A opcao "Dar permissao para ver" das assinaturas: da `relatorio.ver` aos destinatarios que ja tem conta e RETIRA so o que a
propria assinatura deu (ao desligar a opcao, tirar a pessoa dos destinatarios ou excluir a assinatura).

O que a assinatura deu fica marcado em `subscription_access_marks`. Regras:
- Quem ja ve o relatorio por outro caminho (colecao, grupo, concessao feita por alguem) nao ganha linha nem marca: nunca
  se retira o que nao foi a assinatura que deu.
- Se alguem mexer no acesso da pessoa naquele relatorio pelo painel, a marca some (`report_access.set_subject_keys`) e a
  assinatura nunca mais retira: o acesso passou a ser decisao de uma pessoa.
- Varias assinaturas podem querer a mesma pessoa no mesmo relatorio: a segunda ganha so uma marca, e o acesso so sai quando
  a ultima marca some.
- Retirar tira so `relatorio.ver` e nao exige permissao de compartilhar: reduzir o que a propria assinatura deu nao escala nada."""

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core import report_access
from app.core.access_catalog import REPORT_VIEW
from app.core.access_engine import effective_access, folders_of_report
from app.models.report import Report
from app.models.subscription import ReportSubscription, SubscriptionAccessMark
from app.models.user import User


def _release(db: Session, mark: SubscriptionAccessMark) -> int:
    """Tira a marca e, se for a ultima da pessoa neste relatorio, tira o `ver`. Devolve 1 se retirou o acesso."""
    report_id, user_id, mark_id = mark.report_id, mark.user_id, mark.id
    db.delete(mark)
    db.flush()
    others = (
        db.query(SubscriptionAccessMark)
        .filter(SubscriptionAccessMark.report_id == report_id, SubscriptionAccessMark.user_id == user_id, SubscriptionAccessMark.id != mark_id)
        .count()
    )
    if others:
        return 0
    keys = report_access.subject_keys(db, report_id, report_access.USER, user_id)
    if REPORT_VIEW not in keys:
        return 0
    report_access.set_subject_keys(db, report_id, report_access.USER, user_id, keys - {REPORT_VIEW}, keep_subscription_marks=True)
    return 1


def require_can_give(db: Session, actor: User, report: Report) -> list:
    """Ligar a opcao exige poder compartilhar o relatorio e ter o item (as mesmas defesas do painel de acesso), mesmo que
    ninguem da lista tenha conta ainda: a opcao em si nao e de quem nao pode dar acesso. Devolve as colecoes do relatorio.
    A criacao chama isto ANTES de gravar a assinatura, para recusar sem deixar nada pela metade."""
    access = report_access.require_can_manage(db, actor, report)
    folders = folders_of_report(db, report.id)
    report_access.check_can_change(access, report, {REPORT_VIEW}, folders)
    return folders


def release_all(db: Session, sub: ReportSubscription) -> int:
    """Ao excluir a assinatura: retira tudo o que ela deu. Devolve quantas pessoas perderam o acesso. Quem chama faz o commit."""
    marks = db.query(SubscriptionAccessMark).filter(SubscriptionAccessMark.subscription_id == sub.id).all()
    return sum(_release(db, mark) for mark in marks)


def sync_view_access(db: Session, actor: User, report: Report, sub: ReportSubscription) -> tuple[int, int]:
    """Deixa o acesso coerente com a assinatura: da aos destinatarios atuais (se a opcao esta ligada) e retira dos que sairam
    ou de todos (se a opcao foi desligada). Devolve (quantos ganharam, quantos perderam). A assinatura precisa ter id (flush).
    Quem chama faz o commit."""
    wanted: list[User] = []
    if sub.grant_view_access:
        emails = [r.lower() for r in sub.recipients]
        wanted = db.query(User).filter(func.lower(User.email).in_(emails)).all() if emails else []
    wanted_ids = {u.id for u in wanted}

    revoked = 0
    marks = db.query(SubscriptionAccessMark).filter(SubscriptionAccessMark.subscription_id == sub.id).all()
    for mark in marks:
        if mark.user_id not in wanted_ids:
            revoked += _release(db, mark)

    if not sub.grant_view_access:
        return 0, revoked

    folders = require_can_give(db, actor, report)
    already_marked = {m.user_id for m in db.query(SubscriptionAccessMark).filter(SubscriptionAccessMark.subscription_id == sub.id).all()}
    granted = 0
    for user in wanted:
        if user.id in already_marked:
            continue
        has_other_mark = (
            db.query(SubscriptionAccessMark)
            .filter(SubscriptionAccessMark.report_id == report.id, SubscriptionAccessMark.user_id == user.id)
            .count()
            > 0
        )
        if has_other_mark:
            # Outra assinatura ja deu: esta so entra na divisao, para o acesso nao sair se a outra for excluida
            db.add(SubscriptionAccessMark(subscription_id=sub.id, report_id=report.id, user_id=user.id))
            continue
        if effective_access(db, user.id).has_in_report(REPORT_VIEW, report.id, report.collection_id, folders):
            continue
        before = report_access.subject_keys(db, report.id, report_access.USER, user.id)
        report_access.set_subject_keys(db, report.id, report_access.USER, user.id, before | {REPORT_VIEW}, keep_subscription_marks=True)
        db.add(SubscriptionAccessMark(subscription_id=sub.id, report_id=report.id, user_id=user.id))
        granted += 1
    return granted, revoked
