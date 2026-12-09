import { useState, type FormEvent } from "react";
import type { Alert, AlertInput, Measure } from "../api/alerts";
import { useAuth } from "../context/AuthContext";
import {
  draftFromAlert,
  emptyAlertDraft,
  hasAlertErrors,
  inputFromDraft,
  validateAlertDraft,
  type AlertDraft,
} from "../utils/alertDraft";
import AlertRuleEditor from "./alerts/AlertRuleEditor";

/** Formulário de criar ou editar um alerta dentro de uma janela (a página Alertas). O corpo é o mesmo do cartão da gaveta do
 * relatório (`AlertRuleEditor`); aqui entram a escolha da medida e os botões do rodapé. O servidor valida de novo. */
export default function AlertForm({
  initial,
  measures,
  loadingMeasures,
  saving,
  error,
  onSubmit,
  onCancel,
}: {
  initial: Alert | null;
  measures: Measure[];
  loadingMeasures: boolean;
  saving: boolean;
  error: string | null;
  onSubmit: (input: AlertInput) => void;
  onCancel: () => void;
}) {
  const { user } = useAuth();
  const [draft, setDraft] = useState<AlertDraft>(() => {
    if (initial) return draftFromAlert(initial);
    const first = measures[0];
    return emptyAlertDraft(first?.measure_name ?? "", first?.table_name ?? "", user?.email ? [user.email.toLowerCase()] : []);
  });
  const [tried, setTried] = useState(false);
  const errors = validateAlertDraft(draft);

  function handleMeasureChange(value: string) {
    const found = measures.find((m) => `${m.table_name}\u0001${m.measure_name}` === value);
    if (found) setDraft({ ...draft, measureName: found.measure_name, tableName: found.table_name });
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (hasAlertErrors(errors)) return;
    onSubmit(inputFromDraft(draft));
  }

  const currentKey = `${draft.tableName}\u0001${draft.measureName}`;
  const known = measures.some((m) => `${m.table_name}\u0001${m.measure_name}` === currentKey);

  return (
    <form onSubmit={handleSubmit}>
      <div className="sub-field">
        <label htmlFor="alr-form-measure" className="sub-label">Medida monitorada</label>
        {loadingMeasures ? (
          <p className="field-hint">Carregando medidas...</p>
        ) : measures.length === 0 ? (
          <>
            <p className="field-hint">Não foi possível listar as medidas do relatório. Digite o nome exato da medida.</p>
            <input
              id="alr-form-measure"
              className="input"
              aria-label="Nome da medida"
              value={draft.measureName}
              maxLength={200}
              onChange={(e) => setDraft({ ...draft, measureName: e.target.value })}
            />
            <input
              className="input"
              aria-label="Tabela da medida (opcional)"
              placeholder="Tabela da medida (opcional)"
              value={draft.tableName}
              maxLength={200}
              onChange={(e) => setDraft({ ...draft, tableName: e.target.value })}
            />
          </>
        ) : (
          <select id="alr-form-measure" className="input" value={known ? currentKey : ""} onChange={(e) => handleMeasureChange(e.target.value)}>
            {!known && <option value="">Selecione uma medida...</option>}
            {measures.map((m) => (
              <option key={`${m.table_name}\u0001${m.measure_name}`} value={`${m.table_name}\u0001${m.measure_name}`}>
                {m.table_name ? `${m.table_name} / ${m.measure_name}` : m.measure_name}
              </option>
            ))}
          </select>
        )}
        {tried && errors.measure && <p className="sub-field-error" role="alert">{errors.measure}</p>}
      </div>

      <div style={{ marginTop: 14 }}>
        <AlertRuleEditor draft={draft} onChange={setDraft} errors={errors} subjectLabel={draft.measureName || "medida"} showName />
      </div>

      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}

      <div className="modal-actions-sticky">
        <button type="submit" className="btn btn-primary" disabled={saving || loadingMeasures}>
          {saving ? "Salvando..." : initial ? "Salvar" : "Criar alerta"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
