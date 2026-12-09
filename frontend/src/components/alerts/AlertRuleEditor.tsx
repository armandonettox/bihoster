import { useId, useState, type ReactNode } from "react";
import {
  BECOME_CONDITIONS,
  CHANGE_MODES,
  conditionOf,
  type AlertDraft,
  type AlertDraftErrors,
  type BecomeCondition,
  type ChangeMode,
  type RuleKind,
} from "../../utils/alertDraft";
import RecipientsField from "../subscriptions/RecipientsField";

function Radio({ name, checked, label, icon, onSelect, children }: { name: string; checked: boolean; label: string; icon: string; onSelect: () => void; children?: ReactNode }) {
  return (
    <div className={`alr-rule${checked ? " alr-rule-on" : ""}`}>
      <label className="alr-rule-head">
        <input type="radio" name={name} checked={checked} onChange={onSelect} />
        <span className="alr-rule-label">{label}</span>
        <span className="material-symbols-outlined alr-rule-icon" aria-hidden="true">{icon}</span>
      </label>
      {checked && children && <div className="alr-rule-body">{children}</div>}
    </div>
  );
}

/** O corpo de um alerta (criar ou editar), no estilo do Power BI Service: "Quando <visual>" com as regras "Alterações" e
 * "Torna-se", o bloco "Enviar notificação" e "Mais opções". Só mostra e muda o rascunho; quem salva é quem usa o componente. */
export default function AlertRuleEditor({
  draft,
  onChange,
  errors,
  subjectLabel,
  showName = false,
  applyButton,
  disabled = false,
}: {
  draft: AlertDraft;
  onChange: (next: AlertDraft) => void;
  errors: AlertDraftErrors;
  /** O que aparece em "Quando ...": o nome do visual ou da medida */
  subjectLabel: string;
  /** Mostra o campo de nome (a janela da página Alertas; na gaveta o nome muda por "Renomear alerta") */
  showName?: boolean;
  /** O botão Aplicar (ou equivalente), no fim do bloco de notificação */
  applyButton?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  const [moreOpen, setMoreOpen] = useState(false);
  const set = (patch: Partial<AlertDraft>) => onChange({ ...draft, ...patch });
  const condition = conditionOf(draft);
  const isRange = draft.kind === "become" && (draft.becomeCondition === "between" || draft.becomeCondition === "outside");

  function selectKind(kind: RuleKind) {
    set({ kind });
  }

  const valueField = (key: "value" | "valueMax", label: string, error?: string, extra?: ReactNode) => (
    <div className="alr-value-row">
      <label htmlFor={`${id}-${key}`} className="alr-value-label">{label}</label>
      <div className="alr-value-field">
        <div className="alr-value-line">
          <input
            id={`${id}-${key}`}
            className="input"
            inputMode="decimal"
            value={draft[key]}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            onChange={(e) => set({ [key]: e.target.value } as Partial<AlertDraft>)}
          />
          {extra}
        </div>
        {error && <p className="alr-error" role="alert">{error}</p>}
      </div>
    </div>
  );

  return (
    <div className="alr-editor">
      {showName && (
        <div className="sub-field">
          <label htmlFor={`${id}-name`} className="sub-label">Nome do alerta (opcional)</label>
          <input id={`${id}-name`} className="input" value={draft.name} maxLength={120} disabled={disabled} onChange={(e) => set({ name: e.target.value })} />
        </div>
      )}

      <p className="alr-when">
        Quando <strong>&quot;{subjectLabel}&quot;</strong>
      </p>

      <div className="alr-rules">
        <Radio name={`${id}-kind`} checked={draft.kind === "change"} label="Alterações" icon="trending_up" onSelect={() => selectKind("change")}>
          <div className="alr-value-row">
            <label htmlFor={`${id}-mode`} className="alr-value-label">Quando</label>
            <select
              id={`${id}-mode`}
              className="input"
              value={draft.changeMode}
              disabled={disabled}
              onChange={(e) => set({ changeMode: e.target.value as ChangeMode })}
            >
              {CHANGE_MODES.map((m) => (
                <option key={m.value} value={m.value}>{m.label}</option>
              ))}
            </select>
          </div>
          {draft.changeMode !== "changes" && (
            <>
              {valueField("value", "Por", errors.value)}
              <label className="alr-check alr-check-indent">
                <input type="checkbox" checked={draft.percent} disabled={disabled} onChange={(e) => set({ percent: e.target.checked })} />
                Porcentagem (%)
              </label>
            </>
          )}
        </Radio>

        <Radio name={`${id}-kind`} checked={draft.kind === "become"} label="Torna-se" icon="rule" onSelect={() => selectKind("become")}>
          <div className="alr-value-row">
            <label htmlFor={`${id}-cond`} className="alr-value-label">Condição</label>
            <select
              id={`${id}-cond`}
              className="input"
              value={draft.becomeCondition}
              disabled={disabled}
              onChange={(e) => set({ becomeCondition: e.target.value as BecomeCondition })}
            >
              {BECOME_CONDITIONS.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </div>
          {isRange ? (
            <>
              {valueField(
                "value",
                "Mín",
                errors.value,
                <label className="alr-check">
                  <input type="checkbox" checked={draft.includeMin} disabled={disabled} onChange={(e) => set({ includeMin: e.target.checked })} />
                  Incluir
                </label>,
              )}
              {valueField(
                "valueMax",
                "Máx",
                errors.valueMax,
                <label className="alr-check">
                  <input type="checkbox" checked={draft.includeMax} disabled={disabled} onChange={(e) => set({ includeMax: e.target.checked })} />
                  Incluir
                </label>,
              )}
              {errors.range && <p className="alr-error" role="alert">{errors.range}</p>}
            </>
          ) : (
            valueField("value", "Valor", errors.value)
          )}
        </Radio>
      </div>

      <section className="alr-notify" aria-label="Enviar notificação">
        <p className="alr-notify-title">
          <span className="material-symbols-outlined" aria-hidden="true">send</span>
          Enviar notificação
        </p>
        <div className="alr-value-row">
          <label htmlFor={`${id}-channel`} className="alr-value-label">Por meio de</label>
          <select id={`${id}-channel`} className="input" value="email" disabled aria-describedby={`${id}-channel-hint`}>
            <option value="email">E-mail</option>
          </select>
        </div>
        <p id={`${id}-channel-hint`} className="field-hint alr-channel-hint">O portal envia os alertas por e-mail.</p>
        <div className="alr-value-row alr-value-row-top">
          <span id={`${id}-rcpt`} className="alr-value-label">Enviar para</span>
          <RecipientsField
            value={draft.recipients}
            onChange={(recipients) => set({ recipients })}
            allowedDomains={[]}
            error={errors.recipients}
            labelId={`${id}-rcpt`}
            disabled={disabled}
          />
        </div>
        {applyButton && <div className="alr-apply">{applyButton}</div>}
      </section>

      <div className="sub-more">
        <button type="button" className="sub-more-toggle" aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)}>
          <span className="material-symbols-outlined" aria-hidden="true">{moreOpen ? "expand_more" : "chevron_right"}</span>
          Mais opções
        </button>
        {moreOpen && (
          <div className="sub-more-body">
            <div className="sub-field">
              <label htmlFor={`${id}-subject`} className="sub-label">Assunto do e-mail</label>
              <input id={`${id}-subject`} className="input" value={draft.subject} maxLength={150} disabled={disabled} onChange={(e) => set({ subject: e.target.value })} />
            </div>
            <div className="sub-field">
              <label htmlFor={`${id}-message`} className="sub-label">Mensagem do e-mail</label>
              <textarea id={`${id}-message`} className="input" rows={3} maxLength={1000} value={draft.message} disabled={disabled} onChange={(e) => set({ message: e.target.value })} />
            </div>
            <div className="alr-more-numbers">
              <div className="sub-field">
                <label htmlFor={`${id}-interval`} className="sub-label">Verificar a cada (minutos)</label>
                <input
                  id={`${id}-interval`}
                  className="input"
                  inputMode="numeric"
                  value={draft.intervalMin}
                  disabled={disabled}
                  aria-invalid={errors.interval ? true : undefined}
                  onChange={(e) => set({ intervalMin: e.target.value })}
                />
                {errors.interval && <p className="sub-field-error" role="alert">{errors.interval}</p>}
              </div>
              <div className="sub-field">
                <label htmlFor={`${id}-cooldown`} className="sub-label">Intervalo entre disparos (horas)</label>
                <input
                  id={`${id}-cooldown`}
                  className="input"
                  inputMode="numeric"
                  value={draft.cooldownH}
                  disabled={disabled}
                  aria-invalid={errors.cooldown ? true : undefined}
                  onChange={(e) => set({ cooldownH: e.target.value })}
                />
                {errors.cooldown && <p className="sub-field-error" role="alert">{errors.cooldown}</p>}
              </div>
            </div>
            <p className="field-hint">
              O servidor confere o valor a cada intervalo e, depois de um disparo, só avisa de novo passado o tempo entre disparos.
              {condition === "changes" || condition === "changes_by" || condition === "increases_by" || condition === "decreases_by"
                ? " As regras de Alterações comparam com a checagem anterior; a primeira só marca o ponto de partida e não envia nada."
                : ""}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
