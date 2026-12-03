import { useState } from "react";
import type { PermissionItem } from "../../api/accessPanel";

/** As secoes da lista "Personalizar": o assunto vem do inicio da chave do item (relatorio.editar, assinatura.criar...) */
const SECTIONS: { prefixes: string[]; title: string }[] = [
  { prefixes: ["relatorio", "powerbi"], title: "Relatório" },
  { prefixes: ["assinatura"], title: "Assinaturas" },
  { prefixes: ["alerta"], title: "Alertas" },
  { prefixes: ["modelo"], title: "Modelo" },
  { prefixes: ["conexao"], title: "Conta do Power BI" },
];
const OTHER = "Outros";

function sectionOf(key: string): string {
  const prefix = key.split(".")[0];
  return SECTIONS.find((s) => s.prefixes.includes(prefix))?.title ?? OTHER;
}

/** A lista de itens de "Personalizar", agrupada por assunto em secoes que abrem e fecham (so a primeira vem aberta), com
 * o contador de marcados no titulo e "Marcar todos" / "Limpar" em cada secao. Cada mudanca chama `onChange` com a lista nova. */
export default function PermissionChecklist({
  items,
  selected,
  busy,
  onChange,
  ariaLabel,
}: {
  items: PermissionItem[];
  selected: string[];
  busy: boolean;
  onChange: (next: string[]) => void;
  ariaLabel: string;
}) {
  const order = [...SECTIONS.map((s) => s.title), OTHER];
  const groups = order
    .map((title) => ({ title, items: items.filter((item) => sectionOf(item.key) === title) }))
    .filter((group) => group.items.length > 0);

  const [open, setOpen] = useState<Set<string>>(() => new Set(groups.slice(0, 1).map((g) => g.title)));

  function toggleSection(title: string) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(title)) next.delete(title);
      else next.add(title);
      return next;
    });
  }

  function setMany(keys: string[], on: boolean) {
    const rest = selected.filter((k) => !keys.includes(k));
    onChange(on ? [...rest, ...keys] : rest);
  }

  return (
    <div className="rpt-custom" role="group" aria-label={ariaLabel}>
      {groups.map((group) => {
        const keys = group.items.map((i) => i.key);
        const marked = keys.filter((k) => selected.includes(k)).length;
        const isOpen = open.has(group.title);
        return (
          <section key={group.title} className="rpt-custom-section">
            <div className="rpt-custom-head">
              <button
                type="button"
                className="rpt-custom-toggle"
                aria-expanded={isOpen}
                onClick={() => toggleSection(group.title)}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  {isOpen ? "expand_more" : "chevron_right"}
                </span>
                {group.title}
                <span className="rpt-custom-count">
                  {marked} de {keys.length}
                </span>
              </button>
              {isOpen && (
                <span className="rpt-custom-bulk">
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy || marked === keys.length} onClick={() => setMany(keys, true)}>
                    Marcar todos
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy || marked === 0} onClick={() => setMany(keys, false)}>
                    Limpar
                  </button>
                </span>
              )}
            </div>
            {isOpen && (
              <div className="rpt-custom-items">
                {group.items.map((item) => (
                  <label key={item.key} className={item.key.endsWith(".excluir") ? "rpt-custom-danger" : undefined}>
                    <input
                      type="checkbox"
                      checked={selected.includes(item.key)}
                      disabled={busy}
                      onChange={(e) => setMany([item.key], e.target.checked)}
                    />
                    <span>
                      <span className="rpt-custom-label">{item.label}</span>
                      {item.description && <span className="rpt-custom-desc">{item.description}</span>}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
