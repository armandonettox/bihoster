import { useState, type FormEvent } from "react";
import type { Subscription, SubscriptionInput } from "../api/subscriptions";
import { draftFromSubscription, emptyDraft, hasErrors, inputFromDraft, validateDraft, type Draft } from "../utils/subscriptionDraft";
import SubscriptionEditor from "./subscriptions/SubscriptionEditor";

/** Formulário de criar ou editar uma assinatura dentro de uma janela (a página Assinaturas). O corpo é o mesmo da gaveta do
 * relatório (`SubscriptionEditor`); aqui só entram os botões do rodapé. O servidor valida de novo. */
export default function SubscriptionForm({
  initial,
  allowedDomains,
  availablePages,
  reportName,
  reportId = null,
  workspaceId = null,
  saving,
  error,
  onSubmit,
  onCancel,
}: {
  initial: Subscription | null;
  allowedDomains: string[];
  /** Páginas do relatório no Power BI. Vazio = relatório sem páginas distintas ou não carregado. */
  availablePages: { name: string; display_name: string }[];
  reportName: string;
  /** O relatorio da assinatura (para saber se a pessoa pode dar acesso a ele) */
  reportId?: number | null;
  workspaceId?: number | null;
  saving: boolean;
  error: string | null;
  onSubmit: (input: SubscriptionInput) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => (initial ? draftFromSubscription(initial) : emptyDraft(reportName)));
  const [tried, setTried] = useState(false);
  const errors = validateDraft(draft, allowedDomains);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (hasErrors(errors)) return;
    onSubmit(inputFromDraft(draft));
  }

  return (
    <form onSubmit={handleSubmit}>
      <SubscriptionEditor
        draft={draft}
        onChange={setDraft}
        errors={errors}
        showErrors={tried}
        allowedDomains={allowedDomains}
        availablePages={availablePages}
        reportName={reportName}
        reportId={reportId}
        workspaceId={workspaceId}
      />
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions-sticky">
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? "Salvando..." : initial ? "Salvar" : "Criar assinatura"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
