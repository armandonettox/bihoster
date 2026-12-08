import { useCallback, useEffect, useState } from "react";
import { extractErrorMessage } from "../../api/client";
import * as powerbiApi from "../../api/powerbi";
import type { PowerBIPage } from "../../api/powerbi";
import type { Report } from "../../api/reports";
import * as api from "../../api/subscriptions";
import type { Subscription, SubscriptionRun } from "../../api/subscriptions";
import { useToast } from "../../context/ToastContext";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { formatDateTime } from "../../utils/datetime";
import { formatPersonName } from "../../utils/personName";
import {
  FORMAT_LABELS,
  describeSchedule,
  draftFromSubscription,
  emptyDraft,
  hasErrors,
  inputFromDraft,
  sameDraft,
  validateDraft,
  type Draft,
} from "../../utils/subscriptionDraft";
import ConfirmDialog from "../ConfirmDialog";
import RunProgress from "../SubscriptionRunProgress";
import SubscriptionEditor from "./SubscriptionEditor";

const RUN_LABEL: Record<string, string> = { ok: "Enviado", error: "Falhou", skipped: "Pulado" };

/** O que a pessoa pode fazer aqui; sem isso, tudo (quem vê a gaveta já passou pelas permissões) */
export interface SubscriptionActions {
  create: boolean;
  edit: boolean;
  delete: boolean;
  run: boolean;
}

const ALL_SUBSCRIPTION_ACTIONS: SubscriptionActions = { create: true, edit: true, delete: true, run: true };

function History({ workspaceId, subscriptionId, timezone }: { workspaceId: number; subscriptionId: number; timezone: string }) {
  const [runs, setRuns] = useState<SubscriptionRun[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    api
      .listSubscriptionRuns(workspaceId, subscriptionId)
      .then((data) => !cancelled && setRuns(data))
      .catch(() => !cancelled && setRuns([]));
    return () => {
      cancelled = true;
    };
  }, [workspaceId, subscriptionId]);
  if (runs === null) return <p className="field-hint">Carregando histórico...</p>;
  if (runs.length === 0) return <p className="field-hint">Nenhum envio ainda.</p>;
  return (
    <ul className="sub-history">
      {runs.map((run) => (
        <li key={run.id}>
          {formatDateTime(run.started_at, timezone)} - {RUN_LABEL[run.status] ?? run.status}
          {run.trigger === "manual" ? " (manual)" : ""}
          {run.message ? `: ${run.message}` : ""}
        </li>
      ))}
    </ul>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="sub-read-row">
      <span className="sub-read-label">{label}</span>
      <span className="sub-read-value">{children}</span>
    </div>
  );
}

type Open = number | "new" | null;

/** As assinaturas de um relatório numa gaveta à direita, como o botão Assinar do Power BI Service: estado vazio, escolha do tipo,
 * cada assinatura numa sanfona (lápis, lixeira e interruptor), avisos de "Alterações não salvas" e "Contém erros" e o rodapé fixo
 * com Salvar e Nova assinatura. Envio recorrente por e-mail em dias e horários escolhidos. */
export default function ReportSubscriptionsDrawer({
  report,
  workspaceId,
  allowedDomains,
  can = ALL_SUBSCRIPTION_ACTIONS,
  onClose,
}: {
  report: Report;
  workspaceId: number;
  allowedDomains: string[];
  can?: SubscriptionActions;
  onClose: () => void;
}) {
  const { showToast } = useToast();
  const [items, setItems] = useState<Subscription[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [availablePages, setAvailablePages] = useState<PowerBIPage[]>([]);
  const [open, setOpen] = useState<Open>(null);
  const [editing, setEditing] = useState<Open>(null);
  const [choosingType, setChoosingType] = useState(false);
  const [dynamic, setDynamic] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [original, setOriginal] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<Subscription | null>(null);
  const [historyOf, setHistoryOf] = useState<number | null>(null);
  const [running, setRunning] = useState<{ id: number; jobId: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [discardThen, setDiscardThen] = useState<(() => void) | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await api.listReportSubscriptions(workspaceId, report.id));
      setLoadError(null);
    } catch (err) {
      setLoadError(extractErrorMessage(err) || "Não foi possível carregar as assinaturas.");
    }
  }, [workspaceId, report.id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!report.powerbi_connection_id) return;
    powerbiApi
      .listPowerBIPages(report.powerbi_connection_id, report.pbi_workspace_id, report.pbi_report_id)
      .then(setAvailablePages)
      .catch(() => setAvailablePages([]));
  }, [report.powerbi_connection_id, report.pbi_workspace_id, report.pbi_report_id]);

  const dirty = draft !== null && original !== null && !sameDraft(draft, original);
  const errors = draft ? validateDraft(draft, allowedDomains) : {};
  const invalid = hasErrors(errors);

  /** Só segue direto se não há nada por salvar; senão pergunta antes de descartar. */
  function guard(then: () => void) {
    if (dirty) setDiscardThen(() => then);
    else then();
  }

  function stopEditing() {
    setEditing(null);
    setDraft(null);
    setOriginal(null);
    setFormError(null);
    setDynamic(false);
  }

  function startEdit(sub: Subscription) {
    guard(() => {
      stopEditing();
      setChoosingType(false);
      const initial = draftFromSubscription(sub);
      setDraft(initial);
      setOriginal(initial);
      setEditing(sub.id);
      setOpen(sub.id);
    });
  }

  function startNew(isDynamic: boolean) {
    stopEditing();
    const initial = emptyDraft(report.name);
    setDraft(initial);
    setOriginal(initial);
    setDynamic(isDynamic);
    setChoosingType(false);
    setEditing("new");
    setOpen("new");
  }

  function close() {
    guard(onClose);
  }
  useEscapeKey(close, true);

  async function handleSave() {
    if (!draft || invalid || saving) return;
    setSaving(true);
    setFormError(null);
    try {
      const input = inputFromDraft(draft);
      const saved = editing === "new" ? await api.createSubscription(workspaceId, report.id, input) : await api.updateSubscription(workspaceId, editing as number, input);
      stopEditing();
      setOpen(saved.id);
      await load();
      showToast("Assinatura salva.");
    } catch (err) {
      setFormError(extractErrorMessage(err) || "Não foi possível salvar a assinatura.");
    } finally {
      setSaving(false);
    }
  }

  async function attempt(action: () => Promise<unknown>, fallback: string) {
    setActionError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setActionError(extractErrorMessage(err) || fallback);
    }
  }

  async function handleRunNow(sub: Subscription) {
    setActionError(null);
    try {
      setRunning({ id: sub.id, jobId: await api.runSubscriptionNow(workspaceId, sub.id) });
    } catch (err) {
      setActionError(extractErrorMessage(err) || "Não foi possível iniciar o envio.");
    }
  }

  function toggleOpen(id: number) {
    if (editing === id) return; // quem está editando fecha pelo Salvar ou descartando
    setOpen(open === id ? null : id);
  }

  const showForm = (id: Open) => editing === id && draft !== null;
  const empty = items !== null && items.length === 0 && editing === null && !choosingType;

  const status = (isEditing: boolean) =>
    isEditing && (
      <div className="sub-chips-status">
        {invalid && <span className="sub-pill sub-pill-error">Contém erros</span>}
        {dirty && <span className="sub-pill sub-pill-warn">Alterações não salvas</span>}
      </div>
    );

  const editorBody = (reportLabel: string) =>
    draft && (
      <>
        {formError && (
          <p className="auth-error" role="alert">
            {formError}
          </p>
        )}
        <SubscriptionEditor
          draft={draft}
          onChange={setDraft}
          errors={errors}
          showErrors={dirty}
          allowedDomains={allowedDomains}
          availablePages={availablePages}
          reportName={reportLabel}
          dynamicNote={dynamic}
          reportId={report.id}
          workspaceId={workspaceId}
        />
      </>
    );

  return (
    <>
      <div className="rpt-drawer-backdrop" onClick={close} aria-hidden="true" />
      <aside className="rpt-drawer sub-drawer" role="dialog" aria-modal="true" aria-label={`Assinaturas de ${report.name}`}>
        <header>
          <div>
            <h2>Assinaturas</h2>
            <div className="rpt-sub">{report.name}</div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={close} aria-label="Fechar">
            <span className="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        </header>

        <div className="rpt-drawer-body">
          {choosingType ? (
            <div className="sub-type">
              <button type="button" className="sub-back" onClick={() => setChoosingType(false)}>
                <span className="material-symbols-outlined" aria-hidden="true">arrow_back</span>
                Voltar
              </button>
              <h3>Nova assinatura</h3>
              <p className="field-hint">Acompanhe seus dados assinando este relatório.</p>
              <div className="sub-type-box">
                <p className="sub-type-title">Escolher um tipo de assinatura</p>
                <button type="button" className="sub-type-card" onClick={() => startNew(false)}>
                  <span>
                    <strong>Padrão</strong>
                    <small>Gerar e entregar um relatório.</small>
                  </span>
                  <span className="material-symbols-outlined" aria-hidden="true">forward_to_inbox</span>
                </button>
                <button type="button" className="sub-type-card" onClick={() => startNew(true)}>
                  <span>
                    <strong>Dinâmico por destinatário</strong>
                    <small>Envia uma exibição exclusiva do relatório para cada destinatário, com a segurança por linha (RLS) dele.</small>
                  </span>
                  <span className="material-symbols-outlined" aria-hidden="true">groups</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="field-hint">Acompanhe seus dados assinando este relatório. O envio é recorrente, por e-mail, nos dias e horários escolhidos.</p>
              {loadError && <p className="auth-error">{loadError}</p>}
              {actionError && (
                <p className="auth-error" role="alert">
                  {actionError}
                </p>
              )}
              {items === null && !loadError && (
                <div aria-hidden="true">
                  <div className="rpt-skel" />
                  <div className="rpt-skel" />
                </div>
              )}

              {empty && (
                <div className="sub-empty">
                  <span className="sub-empty-icon" aria-hidden="true">
                    <span className="material-symbols-outlined">forward_to_inbox</span>
                  </span>
                  <h3>Ainda não há assinaturas</h3>
                  <p>Mantenha-se atualizado sobre este relatório e configure um e-mail recorrente para você ou para outras pessoas.</p>
                  {can.create ? (
                    <button type="button" className="btn btn-primary" onClick={() => setChoosingType(true)}>
                      Criar uma assinatura
                    </button>
                  ) : (
                    <p className="field-hint">Você não tem permissão para criar assinaturas neste relatório.</p>
                  )}
                </div>
              )}

              {editing === "new" && draft && (
                <section className="sub-item sub-item-open" aria-label="Nova assinatura">
                  <div className="sub-item-head">
                    <span className="material-symbols-outlined sub-chevron" aria-hidden="true">expand_more</span>
                    <strong className="sub-item-title">{draft.name.trim() || "Nova assinatura"}</strong>
                  </div>
                  {status(true)}
                  <div className="sub-item-body">{editorBody(report.name)}</div>
                </section>
              )}

              {items?.map((sub) => {
                const isOpen = open === sub.id;
                const isEditing = showForm(sub.id);
                const readDraft = draftFromSubscription(sub);
                const canEdit = can.edit && sub.can_edit !== false;
                return (
                  <section key={sub.id} className={`sub-item${isOpen ? " sub-item-open" : ""}`} aria-label={sub.name || sub.schedule_text}>
                    <div className="sub-item-head">
                      <button type="button" className="sub-item-toggle" aria-expanded={isOpen} onClick={() => toggleOpen(sub.id)}>
                        <span className="material-symbols-outlined sub-chevron" aria-hidden="true">{isOpen ? "expand_more" : "chevron_right"}</span>
                        <strong className="sub-item-title">{isEditing && draft ? draft.name.trim() || sub.name || "Assinatura" : sub.name || sub.schedule_text}</strong>
                      </button>
                      <span className="sub-item-actions">
                        {canEdit && (
                          <button type="button" className="btn btn-ghost btn-sm" aria-label={`Editar ${sub.name || sub.schedule_text}`} onClick={() => startEdit(sub)}>
                            <span className="material-symbols-outlined" aria-hidden="true">edit</span>
                          </button>
                        )}
                        {can.delete && sub.can_delete !== false && (
                          <button type="button" className="btn btn-ghost btn-sm" aria-label={`Excluir ${sub.name || sub.schedule_text}`} onClick={() => setToDelete(sub)}>
                            <span className="material-symbols-outlined" aria-hidden="true">delete</span>
                          </button>
                        )}
                        <label className="toggle-switch" title={sub.enabled ? "Ativa" : "Pausada"}>
                          <input
                            type="checkbox"
                            role="switch"
                            checked={sub.enabled}
                            disabled={!canEdit}
                            aria-label={`${sub.enabled ? "Pausar" : "Reativar"} ${sub.name || sub.schedule_text}`}
                            onChange={() =>
                              attempt(() => api.updateSubscription(workspaceId, sub.id, { enabled: !sub.enabled }), "Não foi possível alterar a assinatura.")
                            }
                          />
                          <span className="toggle-switch-track" />
                        </label>
                      </span>
                    </div>
                    {status(isEditing)}
                    {sub.last_status === "error" && !isEditing && (
                      <p className="sub-field-error">Último envio falhou{sub.last_message ? `: ${sub.last_message}` : ""}</p>
                    )}

                    {isOpen && (
                      <div className="sub-item-body">
                        {isEditing ? (
                          editorBody(report.name)
                        ) : (
                          <>
                            <Row label="Nome da assinatura">{sub.name || "(sem nome)"}</Row>
                            <Row label="Destinatários">{sub.recipients.join(", ")}</Row>
                            <Row label="Anexar o relatório completo">{FORMAT_LABELS[sub.format] ?? sub.format}</Row>
                            <Row label="Data e hora agendadas">{describeSchedule(readDraft)}</Row>
                            {(sub.include_link || sub.include_preview) && (
                              <Row label="No corpo do e-mail">
                                {[sub.include_link && "Botão para abrir o relatório", sub.include_preview && "Prévia da página"].filter(Boolean).join(" e ")}
                              </Row>
                            )}
                            <p className="field-hint">
                              {sub.enabled && sub.next_run_at ? `Próximo envio: ${formatDateTime(sub.next_run_at, sub.timezone)}. ` : sub.enabled ? "" : "Assinatura pausada. "}
                              {sub.created_by_name ? `Criada por ${formatPersonName(sub.created_by_name)}.` : ""}
                            </p>
                            {running?.id === sub.id ? (
                              <RunProgress
                                workspaceId={workspaceId}
                                jobId={running.jobId}
                                onFinished={() => {
                                  setRunning(null);
                                  load();
                                }}
                              />
                            ) : (
                              <div className="sub-read-actions">
                                {can.run && sub.can_run !== false && (
                                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleRunNow(sub)}>
                                    Enviar agora
                                  </button>
                                )}
                                <button type="button" className="btn btn-ghost btn-sm" aria-expanded={historyOf === sub.id} onClick={() => setHistoryOf(historyOf === sub.id ? null : sub.id)}>
                                  Histórico
                                </button>
                              </div>
                            )}
                            {historyOf === sub.id && <History workspaceId={workspaceId} subscriptionId={sub.id} timezone={sub.timezone} />}
                          </>
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
            </>
          )}
        </div>

        {!choosingType && (
          <footer className="sub-footer">
            <button type="button" className="btn btn-primary" disabled={!dirty || invalid || saving} onClick={handleSave}>
              {saving ? "Salvando..." : "Salvar"}
            </button>
            {can.create && (
              <button type="button" className="btn btn-secondary" disabled={editing === "new"} onClick={() => guard(() => { stopEditing(); setChoosingType(true); })}>
                Nova assinatura
              </button>
            )}
            {editing !== null && (
              <button type="button" className="btn btn-ghost" onClick={() => guard(stopEditing)}>
                Cancelar
              </button>
            )}
          </footer>
        )}
      </aside>

      {toDelete && (
        <ConfirmDialog
          title="Excluir assinatura"
          message={`Excluir a assinatura "${toDelete.name || toDelete.schedule_text}"? Isso removerá a assinatura permanentemente e não serão enviados mais e-mails. O histórico de envios também será apagado.`}
          confirmLabel="Excluir assinatura"
          onCancel={() => setToDelete(null)}
          onConfirm={() => {
            const target = toDelete;
            setToDelete(null);
            attempt(() => api.deleteSubscription(workspaceId, target.id), "Não foi possível excluir a assinatura.");
          }}
        />
      )}
      {discardThen && (
        <ConfirmDialog
          title="Descartar alterações"
          message="Há alterações não salvas nesta assinatura. Descartar e continuar?"
          confirmLabel="Descartar"
          onCancel={() => setDiscardThen(null)}
          onConfirm={() => {
            const next = discardThen;
            setDiscardThen(null);
            stopEditing();
            next();
          }}
        />
      )}
    </>
  );
}
