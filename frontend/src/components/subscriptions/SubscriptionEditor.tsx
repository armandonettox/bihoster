import { useId, useState } from "react";
import type { SubscriptionFormat } from "../../api/subscriptions";
import { useOptionalAccess } from "../../context/AccessContext";
import { getUtcOffsetLabel } from "../../utils/datetime";
import {
  FORMAT_LABELS,
  MAX_TIMES,
  WEEK_DAYS,
  daysFor,
  describeSchedule,
  from12h,
  listTimezones,
  to12h,
  type Draft,
  type DraftErrors,
  type Frequency,
} from "../../utils/subscriptionDraft";
import MultiSelectDropdown from "../MultiSelectDropdown";
import RecipientsField from "./RecipientsField";

const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);

function Switch({ id, label, hint, checked, onChange }: { id: string; label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="sub-switch">
      <div>
        <span id={`${id}-label`} className="sub-switch-label">{label}</span>
        <span id={`${id}-hint`} className="field-hint" style={{ display: "block" }}>{hint}</span>
      </div>
      <label className="toggle-switch">
        <input id={id} type="checkbox" role="switch" checked={checked} aria-labelledby={`${id}-label`} aria-describedby={`${id}-hint`} onChange={(e) => onChange(e.target.checked)} />
        <span className="toggle-switch-track" />
      </label>
    </div>
  );
}

function TimeRow({
  index,
  time,
  canRemove,
  onChange,
  onRemove,
}: {
  index: number;
  time: string;
  canRemove: boolean;
  onChange: (value: string) => void;
  onRemove: () => void;
}) {
  const { hour, minute, pm } = to12h(time);
  // Um horário antigo que não cai de 5 em 5 minutos continua aparecendo (e valendo) na lista
  const minutes = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort((a, b) => a - b);
  const n = index + 1;
  return (
    <div className="sub-time-row">
      <select className="input" aria-label={`Hora ${n}`} value={hour} onChange={(e) => onChange(from12h(Number(e.target.value), minute, pm))}>
        {HOURS.map((h) => (
          <option key={h} value={h}>{h}</option>
        ))}
      </select>
      <select className="input" aria-label={`Minuto ${n}`} value={minute} onChange={(e) => onChange(from12h(hour, Number(e.target.value), pm))}>
        {minutes.map((m) => (
          <option key={m} value={m}>{String(m).padStart(2, "0")}</option>
        ))}
      </select>
      <select className="input" aria-label={`Período ${n}`} value={pm ? "PM" : "AM"} onChange={(e) => onChange(from12h(hour, minute, e.target.value === "PM"))}>
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
      {canRemove && (
        <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remover horário ${n}`} onClick={onRemove}>
          <span className="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      )}
    </div>
  );
}

/** O corpo de uma assinatura (criar ou editar), no estilo do Power BI Service: nome, destinatários, anexo, data e hora com a frase
 * que resume a regra e "Mais opções". Só mostra e muda o rascunho; quem salva é quem usa o componente. */
export default function SubscriptionEditor({
  draft,
  onChange,
  errors,
  showErrors,
  allowedDomains,
  availablePages,
  reportName,
  dynamicNote = false,
  reportId = null,
  workspaceId = null,
}: {
  draft: Draft;
  onChange: (next: Draft) => void;
  errors: DraftErrors;
  /** Os erros só aparecem depois da primeira tentativa de salvar ou de mexer no campo, para o formulário novo não nascer vermelho */
  showErrors: boolean;
  allowedDomains: string[];
  availablePages: { name: string; display_name: string }[];
  reportName: string;
  dynamicNote?: boolean;
  /** O relatório da assinatura: decide se a pessoa pode dar acesso a ele (sem isso a opção não aparece) */
  reportId?: number | null;
  workspaceId?: number | null;
}) {
  const id = useId();
  const access = useOptionalAccess();
  // So mostra o que o servidor vai aceitar: usar a IA e poder compartilhar o relatorio (ele confere de novo)
  const canUseAi = access?.can("ia.usar") ?? false;
  const canGrantAccess = access ? access.canInReport("relatorio.compartilhar", reportId, workspaceId) || access.can("permissoes.editar") : false;
  const [moreOpen, setMoreOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const shown = (key: keyof DraftErrors) => (showErrors ? errors[key] : undefined);

  function setFrequency(frequency: Frequency) {
    set({ frequency, days: daysFor(frequency, draft.days) });
  }

  function toggleDay(day: number) {
    const days = draft.days.includes(day) ? draft.days.filter((d) => d !== day) : [...draft.days, day].sort();
    set({ days });
  }

  const hasAttachment = draft.format !== "NONE";
  const attachmentName =
    draft.format === "PDF" ? `${reportName}.pdf` : draft.format === "PPTX" ? `${reportName}.pptx` : draft.pageNames.length === 1 ? "pagina.png" : `${reportName}.zip`;

  return (
    <div className="sub-editor">
      {dynamicNote && (
        <p className="sub-note" role="note">
          Cada destinatário recebe a própria exibição do relatório, com as funções de segurança por linha (RLS) dele. Só recebe quem tem conta
          no portal e uma função mapeada.
        </p>
      )}

      <div className="sub-field">
        <label htmlFor={`${id}-name`} className="sub-label">Nome da assinatura <span aria-hidden="true">*</span></label>
        <input
          id={`${id}-name`}
          className="input"
          value={draft.name}
          maxLength={120}
          aria-invalid={shown("name") ? true : undefined}
          onChange={(e) => set({ name: e.target.value })}
        />
        {shown("name") && <p className="sub-field-error" role="alert">{shown("name")}</p>}
      </div>

      <div className="sub-field">
        <span id={`${id}-rcpt`} className="sub-label">Destinatários <span aria-hidden="true">*</span></span>
        <RecipientsField
          value={draft.recipients}
          onChange={(recipients) => set({ recipients })}
          allowedDomains={allowedDomains}
          error={shown("recipients")}
          labelId={`${id}-rcpt`}
        />
      </div>

      <div className="sub-field">
        <label htmlFor={`${id}-format`} className="sub-label">Anexar o relatório completo</label>
        <select id={`${id}-format`} className="input sub-narrow" value={draft.format} onChange={(e) => set({ format: e.target.value as SubscriptionFormat })}>
          {(["NONE", "PDF", "PPTX", "PNG"] as SubscriptionFormat[]).map((f) => (
            <option key={f} value={f}>{FORMAT_LABELS[f]}</option>
          ))}
        </select>
      </div>

      <fieldset className="sub-schedule">
        <legend className="sub-section-title">Data e hora agendadas</legend>

        <div className="sub-field">
          <label htmlFor={`${id}-freq`} className="sub-label">Frequência <span aria-hidden="true">*</span></label>
          <select id={`${id}-freq`} className="input sub-narrow" value={draft.frequency} onChange={(e) => setFrequency(e.target.value as Frequency)}>
            <option value="daily">Diariamente</option>
            <option value="weekdays">Dias úteis (segunda a sexta)</option>
            <option value="weekly">Semanalmente</option>
            <option value="monthly">Mensalmente</option>
            <option value="after_refresh">Após a atualização dos dados</option>
          </select>
        </div>

        {draft.frequency === "monthly" && (
          <div className="sub-field">
            <label htmlFor={`${id}-monthday`} className="sub-label">Dia do mês</label>
            <select id={`${id}-monthday`} className="input sub-narrow" value={draft.monthDay} onChange={(e) => set({ monthDay: Number(e.target.value) })}>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
                <option key={day} value={day}>{day}</option>
              ))}
            </select>
            <span className="field-hint">Em meses sem esse dia, o envio acontece no último dia do mês.</span>
            {shown("days") && <p className="sub-field-error" role="alert">{shown("days")}</p>}
          </div>
        )}

        {draft.frequency === "after_refresh" && (
          <p className="sub-note" role="note">
            O e-mail sai depois de cada atualização concluída dos dados do relatório, sem horário fixo. O portal pergunta ao Power BI a
            cada 5 minutos; a primeira conferência só marca o ponto de partida e não envia nada.
          </p>
        )}

        {draft.frequency === "weekly" && (
          <div className="sub-field">
            <span className="sub-label">Dias da semana</span>
            <div className="sub-days" role="group" aria-label="Dias da semana">
              {WEEK_DAYS.map((d) => (
                <label key={d.value} className={`sub-day${draft.days.includes(d.value) ? " sub-day-on" : ""}`}>
                  <input type="checkbox" checked={draft.days.includes(d.value)} onChange={() => toggleDay(d.value)} />
                  {d.label}
                </label>
              ))}
            </div>
            {shown("days") && <p className="sub-field-error" role="alert">{shown("days")}</p>}
          </div>
        )}

        {draft.frequency !== "after_refresh" && (
        <div className="sub-field">
          <span className="sub-label">Hora agendada <span aria-hidden="true">*</span></span>
          {draft.times.map((time, index) => (
            <TimeRow
              key={index}
              index={index}
              time={time}
              canRemove={draft.times.length > 1}
              onChange={(value) => set({ times: draft.times.map((t, i) => (i === index ? value : t)) })}
              onRemove={() => set({ times: draft.times.filter((_, i) => i !== index) })}
            />
          ))}
          {draft.times.length < MAX_TIMES && (
            <button type="button" className="btn btn-ghost btn-sm sub-add-time" onClick={() => set({ times: [...draft.times, "12:00"] })}>
              <span className="material-symbols-outlined" aria-hidden="true">add</span>
              Adicionar horário
            </button>
          )}
          {shown("times") && <p className="sub-field-error" role="alert">{shown("times")}</p>}
        </div>
        )}

        <div className="sub-field">
          <label htmlFor={`${id}-tz`} className="sub-label">Fuso horário <span aria-hidden="true">*</span></label>
          <select id={`${id}-tz`} className="input sub-narrow" value={draft.timezone} onChange={(e) => set({ timezone: e.target.value })}>
            <option value="">Usar o fuso da Administração</option>
            {listTimezones(draft.timezone).map((o) => (
              <option key={o.tz} value={o.tz}>
                ({getUtcOffsetLabel(o.tz)}) {o.label}
              </option>
            ))}
          </select>
        </div>

        <div className="sub-dates">
          <div className="sub-field">
            <label htmlFor={`${id}-start`} className="sub-label">Data de início</label>
            <input id={`${id}-start`} className="input" type="date" value={draft.startDate} onChange={(e) => set({ startDate: e.target.value })} />
          </div>
          <div className="sub-field">
            <label htmlFor={`${id}-end`} className="sub-label">Data de término</label>
            <input
              id={`${id}-end`}
              className="input"
              type="date"
              value={draft.endDate}
              aria-invalid={shown("period") ? true : undefined}
              onChange={(e) => set({ endDate: e.target.value })}
            />
          </div>
        </div>
        {shown("period") && <p className="sub-field-error" role="alert">{shown("period")}</p>}

        <p className="sub-summary" aria-live="polite">{describeSchedule(draft)}</p>
      </fieldset>

      <div className="sub-more">
        <button type="button" className="sub-more-toggle" aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)}>
          <span className="material-symbols-outlined" aria-hidden="true">{moreOpen ? "expand_more" : "chevron_right"}</span>
          Mais opções
        </button>
        {moreOpen && (
          <div className="sub-more-body">
            <div className="sub-field">
              <label htmlFor={`${id}-subject`} className="sub-label">Assunto do e-mail</label>
              <input id={`${id}-subject`} className="input" value={draft.subject} maxLength={150} placeholder={reportName} onChange={(e) => set({ subject: e.target.value })} />
            </div>
            <div className="sub-field">
              <label htmlFor={`${id}-message`} className="sub-label">Mensagem do e-mail</label>
              <textarea id={`${id}-message`} className="input" rows={3} maxLength={1000} value={draft.message} onChange={(e) => set({ message: e.target.value })} />
            </div>
            {availablePages.length > 0 && (
              <div className="sub-field">
                <span className="sub-label">Página do relatório</span>
                <MultiSelectDropdown
                  ariaLabel="Páginas a enviar"
                  options={availablePages.map((p) => ({ value: p.name, label: p.display_name }))}
                  selected={draft.pageNames}
                  onChange={(pageNames) => set({ pageNames })}
                  placeholder="Todas as páginas"
                />
                <span className="field-hint">Sem seleção, todas as páginas do relatório são enviadas.</span>
              </div>
            )}
            <Switch
              id={`${id}-link`}
              label="Vincular ao relatório no BIHoster"
              hint="O e-mail leva um botão que abre o relatório. Precisa do endereço do site em Administração, na aba E-mail."
              checked={draft.includeLink}
              onChange={(includeLink) => set({ includeLink })}
            />
            <Switch
              id={`${id}-preview`}
              label="Visualização da página do relatório"
              hint="Mostra a imagem da primeira página escolhida no corpo do e-mail."
              checked={draft.includePreview}
              onChange={(includePreview) => set({ includePreview })}
            />
            {canUseAi && (
              <Switch
                id={`${id}-ai`}
                label="Resumo escrito pela IA"
                hint="A IA do portal resume os principais números no corpo do e-mail. Usa a sua cota de IA e sai o mesmo texto para todos; relatórios com RLS ficam sem resumo."
                checked={draft.includeAiSummary}
                onChange={(includeAiSummary) => set({ includeAiSummary })}
              />
            )}
            {canGrantAccess && (
              <Switch
                id={`${id}-grant`}
                label="Dar permissão para ver o relatório"
                hint="Quem recebe e tem conta no portal passa a poder abrir este relatório (só ver, só este). O acesso que a assinatura deu sai se você desligar esta opção, tirar a pessoa ou excluir a assinatura; o que foi dado no painel de acesso fica."
                checked={draft.grantViewAccess}
                onChange={(grantViewAccess) => set({ grantViewAccess })}
              />
            )}
            <button type="button" className="btn btn-ghost btn-sm" aria-expanded={previewOpen} onClick={() => setPreviewOpen((v) => !v)}>
              {previewOpen ? "Ocultar prévia do e-mail" : "Ver como o e-mail vai chegar"}
            </button>
            {previewOpen && (
              <div className="sub-mail-preview">
                <p><strong>Assunto:</strong> {draft.subject.trim() || reportName}</p>
                {hasAttachment && <p><strong>Anexo:</strong> {attachmentName}</p>}
                <div className="sub-mail-body">
                  {hasAttachment ? `Segue em anexo o relatório ${reportName}.` : `Atualização do relatório ${reportName}.`}
                  {draft.message.trim() ? `\n\n${draft.message.trim()}` : ""}
                  {draft.includeAiSummary ? "\n\nResumo gerado por IA:\n[resumo dos principais números]" : ""}
                  {draft.includePreview ? "\n\n[imagem da página do relatório]" : ""}
                  {draft.includeLink ? "\n\n[Abrir o relatório]" : ""}
                  {"\n\nEnvio automático programado por você. Para alterar ou parar de receber, fale com essa pessoa."}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
