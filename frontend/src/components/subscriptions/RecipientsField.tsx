import { useEffect, useId, useState } from "react";
import { searchSubjects, type Subject } from "../../api/accessPanel";
import { MAX_RECIPIENTS, isEmail, outsideDomains, parseEmails } from "../../utils/subscriptionDraft";
import { Avatar } from "../reports/Avatar";

/** Campo de destinatários no estilo do Power BI: cada endereço vira uma etiqueta com o "x", e dá para escolher uma pessoa do
 * portal pelo autocompletar ou digitar e colar endereços (Enter, vírgula, ponto e vírgula, espaço ou sair do campo). */
export default function RecipientsField({
  value,
  onChange,
  allowedDomains,
  error,
  labelId,
  disabled = false,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  allowedDomains: string[];
  error?: string;
  labelId: string;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<Subject[]>([]);
  const [highlight, setHighlight] = useState(0);
  const errorId = useId();
  const outside = new Set(outsideDomains(value, allowedDomains));

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const id = setTimeout(() => {
      searchSubjects(text)
        .then((list) => {
          if (cancelled) return;
          // Só pessoas com e-mail: grupo não tem endereço para receber o relatório
          setSuggestions(list.filter((s) => s.kind === "user" && s.email && !value.includes(s.email.toLowerCase())).slice(0, 6));
          setHighlight(0);
        })
        .catch(() => !cancelled && setSuggestions([]));
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [query, value]);

  function add(emails: string[]) {
    const fresh = emails.map((e) => e.toLowerCase()).filter((e) => e && !value.includes(e));
    if (fresh.length === 0) return;
    onChange([...value, ...fresh].slice(0, MAX_RECIPIENTS + 5));
  }

  /** Vira etiqueta o que já é endereço; o resto continua no campo para a pessoa terminar de digitar. */
  function commit(text: string, force = false) {
    const parts = parseEmails(text);
    if (parts.length === 0) return setQuery("");
    const valid = parts.filter(isEmail);
    const rest = parts.filter((p) => !isEmail(p));
    add(force ? parts : valid);
    setQuery(force ? "" : rest.join(" "));
  }

  function choose(subject: Subject) {
    if (subject.email) add([subject.email]);
    setQuery("");
    setSuggestions([]);
  }

  return (
    <div className="sub-recipients">
      <div className={`sub-chips${error ? " sub-chips-error" : ""}`}>
        {value.map((email) => (
          <span key={email} className={`sub-chip${outside.has(email.toLowerCase()) || !isEmail(email) ? " sub-chip-bad" : ""}`}>
            <Avatar name={email} />
            <span className="sub-chip-text" title={email}>{email}</span>
            {!disabled && (
              <button type="button" className="sub-chip-x" aria-label={`Remover ${email}`} onClick={() => onChange(value.filter((e) => e !== email))}>
                <span className="material-symbols-outlined" aria-hidden="true">close</span>
              </button>
            )}
          </span>
        ))}
        <input
          className="sub-chips-input"
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-labelledby={labelId}
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? true : undefined}
          placeholder={value.length === 0 ? "Insira os endereços de e-mail" : ""}
          value={query}
          disabled={disabled}
          onChange={(e) => {
            const next = e.target.value;
            // Vírgula, ponto e vírgula, espaço ou colagem de vários endereços fecham a etiqueta
            if (/[\s,;]$/.test(next) || /[\s,;]/.test(next.trim())) commit(next);
            else setQuery(next);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && suggestions.length > 0) {
              e.preventDefault();
              setHighlight((h) => Math.min(h + 1, suggestions.length - 1));
            } else if (e.key === "ArrowUp" && suggestions.length > 0) {
              e.preventDefault();
              setHighlight((h) => Math.max(h - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (suggestions[highlight] && !isEmail(query)) choose(suggestions[highlight]);
              else commit(query, true);
            } else if (e.key === "Backspace" && query === "" && value.length > 0) {
              onChange(value.slice(0, -1));
            }
          }}
          onBlur={() => {
            if (query.trim()) commit(query, true);
          }}
        />
        {suggestions.length > 0 && (
          <div className="rpt-suggest-list" role="listbox">
            {suggestions.map((s, index) => (
              <button
                key={s.id}
                type="button"
                role="option"
                aria-selected={index === highlight}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(s)}
              >
                <Avatar name={s.name} picture={s.picture_url} />
                <span>
                  <div>{s.name}</div>
                  <div className="rpt-entry-origin">{s.email}</div>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {error && (
        <p className="sub-field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
      {!error && allowedDomains.length > 0 && <p className="field-hint">Só são aceitos e-mails de: {allowedDomains.join(", ")}.</p>}
    </div>
  );
}
