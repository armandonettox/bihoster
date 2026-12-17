import { useEffect, useMemo, useRef, useState } from "react";
import { extractErrorMessage } from "../../api/client";
import * as alertsApi from "../../api/alerts";
import type { Alert } from "../../api/alerts";
import { useToast } from "../../context/ToastContext";
import {
  alertTitle,
  describeAlert,
  draftFromAlert,
  hasAlertErrors,
  inputFromDraft,
  sameAlertDraft,
  summarizeAlertError,
  validateAlertDraft,
  type AlertDraft,
} from "../../utils/alertDraft";
import KebabMenu from "../KebabMenu";
import MenuIcon from "../MenuIcon";
import AlertRuleEditor from "./AlertRuleEditor";

/** A última verificação que falhou: uma frase curta e, se há mais, o texto do servidor numa área que abre ao clicar */
function AlertErrorNote({ message }: { message: string }) {
  const { summary, detail } = summarizeAlertError(message);
  return (
    <div className="sub-field-error alr-card-error" role="status">
      <p>Última verificação falhou: {summary}</p>
      {detail && (
        <details>
          <summary>Detalhes</summary>
          <pre>{detail}</pre>
        </details>
      )}
    </div>
  );
}

/** Um alerta na aba "Gerenciar alertas": o cartão do Power BI com sino, nome, lixeira e menu "...", e a regra editável
 * logo abaixo quando o cartão está selecionado. */
export default function AlertCard({
  alert,
  workspaceId,
  expanded,
  canEdit,
  canDelete,
  onToggle,
  onChanged,
  onDelete,
  onDetails,
  onDirtyChange,
  onError,
}: {
  alert: Alert;
  workspaceId: number;
  expanded: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onToggle: () => void;
  /** Depois de gravar algo: recarrega a lista */
  onChanged: () => Promise<void> | void;
  onDelete: () => void;
  onDetails: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onError: (message: string | null) => void;
}) {
  const { showToast } = useToast();
  const original = useMemo(() => draftFromAlert(alert), [alert]);
  const [draft, setDraft] = useState<AlertDraft>(original);
  const [saving, setSaving] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [checking, setChecking] = useState(false);
  const [nameText, setNameText] = useState("");

  // Quando o servidor devolve o alerta de novo, o rascunho acompanha, a não ser que a pessoa esteja no meio de uma edição
  const originalRef = useRef(original);
  useEffect(() => {
    if (sameAlertDraft(draft, originalRef.current)) setDraft(original);
    originalRef.current = original;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [original]);

  // Fechar o cartão descarta o que não foi aplicado (a gaveta pergunta antes se há alteração)
  useEffect(() => {
    if (!expanded) {
      setDraft(original);
      setRenaming(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);

  const dirty = !sameAlertDraft(draft, original);
  const errors = validateAlertDraft(draft);
  const invalid = hasAlertErrors(errors);

  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty]);

  const title = alertTitle(alert);

  async function apply() {
    if (!dirty || invalid || saving) return;
    setSaving(true);
    onError(null);
    try {
      await alertsApi.updateAlert(workspaceId, alert.id, inputFromDraft(draft));
      await onChanged();
      showToast("Alerta salvo.");
    } catch (err) {
      onError(extractErrorMessage(err) || "Não foi possível salvar o alerta.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled() {
    onError(null);
    try {
      await alertsApi.updateAlert(workspaceId, alert.id, { enabled: !alert.enabled });
      await onChanged();
    } catch (err) {
      onError(extractErrorMessage(err) || "Não foi possível alterar o alerta.");
    }
  }

  async function checkNow() {
    if (checking) return;
    setChecking(true);
    onError(null);
    try {
      const checked = await alertsApi.checkAlertNow(workspaceId, alert.id);
      await onChanged();
      if (checked.last_status === "error") {
        onError(`A verificação falhou: ${summarizeAlertError(checked.last_message ?? "").summary}`);
      } else {
        const value = checked.last_value != null ? checked.last_value.toLocaleString("pt-BR") : "sem valor";
        showToast(checked.last_status === "triggered" ? `Verificado: ${value}. A regra foi satisfeita.` : `Verificado: ${value}. A regra não foi satisfeita.`);
      }
    } catch (err) {
      onError(extractErrorMessage(err) || "Não foi possível verificar o alerta.");
    } finally {
      setChecking(false);
    }
  }

  async function saveName() {
    const next = nameText.trim();
    setRenaming(false);
    if (!next || next === title) return;
    onError(null);
    try {
      await alertsApi.updateAlert(workspaceId, alert.id, { name: next });
      await onChanged();
    } catch (err) {
      onError(extractErrorMessage(err) || "Não foi possível renomear o alerta.");
    }
  }

  return (
    <section className={`alr-card${expanded ? " alr-card-open" : ""}${alert.enabled ? "" : " alr-card-paused"}`} aria-label={title}>
      <div className="alr-card-head">
        <span className="material-symbols-outlined alr-card-bell" aria-hidden="true">{alert.enabled ? "notifications_active" : "notifications_off"}</span>
        {renaming ? (
          <input
            className="input alr-rename"
            aria-label="Nome do alerta"
            autoFocus
            maxLength={120}
            value={nameText}
            onChange={(e) => setNameText(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveName();
              if (e.key === "Escape") {
                e.stopPropagation();
                setRenaming(false);
              }
            }}
          />
        ) : (
          <button type="button" className="alr-card-title" aria-expanded={expanded} onClick={onToggle}>
            {title}
          </button>
        )}
        <span className="sub-item-actions">
          {canDelete && (
            <button type="button" className="btn btn-ghost btn-sm" aria-label={`Excluir ${title}`} onClick={onDelete}>
              <span className="material-symbols-outlined" aria-hidden="true">delete</span>
            </button>
          )}
          <KebabMenu floating>
            {(close) => (
              <>
                {canEdit && (
                  <button
                    type="button"
                    className="kebab-menu-item kebab-menu-item-with-icon"
                    onClick={() => {
                      close();
                      setNameText(title);
                      setRenaming(true);
                    }}
                  >
                    <MenuIcon name="edit" />
                    Renomear alerta
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className="kebab-menu-item kebab-menu-item-with-icon"
                    disabled={checking}
                    onClick={() => {
                      close();
                      checkNow();
                    }}
                  >
                    <MenuIcon name="play_arrow" />
                    {checking ? "Verificando..." : "Verificar agora"}
                  </button>
                )}
                <button
                  type="button"
                  className="kebab-menu-item kebab-menu-item-with-icon"
                  onClick={() => {
                    close();
                    onDetails();
                  }}
                >
                  <MenuIcon name="info" />
                  Exibir detalhes
                </button>
              </>
            )}
          </KebabMenu>
          <label className="toggle-switch" title={alert.enabled ? "Ativo" : "Pausado"}>
            <input
              type="checkbox"
              role="switch"
              checked={alert.enabled}
              disabled={!canEdit}
              aria-label={`${alert.enabled ? "Pausar" : "Reativar"} ${title}`}
              onChange={toggleEnabled}
            />
            <span className="toggle-switch-track" />
          </label>
        </span>
      </div>

      {expanded && (dirty || invalid) && (
        <div className="sub-chips-status">
          {invalid && <span className="sub-pill sub-pill-error">Contém erros</span>}
          {dirty && <span className="sub-pill sub-pill-warn">Alterações não salvas</span>}
        </div>
      )}
      {alert.last_status === "error" && alert.last_message && <AlertErrorNote message={alert.last_message} />}

      {expanded && (
        <div className="alr-card-body">
          {canEdit ? (
            <AlertRuleEditor
              draft={draft}
              onChange={setDraft}
              errors={errors}
              subjectLabel={alert.measure_name}
              applyButton={
                <button type="button" className="btn btn-primary btn-sm" disabled={!dirty || invalid || saving} onClick={apply}>
                  {saving ? "Aplicando..." : "Aplicar"}
                </button>
              }
            />
          ) : (
            <>
              <p className="alr-when">
                Quando <strong>&quot;{alert.measure_name}&quot;</strong>
              </p>
              <p className="alr-readonly">{describeAlert(alert)}</p>
              <p className="alr-readonly">Enviar para: {alert.recipients.join(", ")}</p>
              <p className="field-hint">Você não tem permissão para alterar este alerta.</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
