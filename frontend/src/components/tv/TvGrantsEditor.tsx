import { useCallback, useEffect, useRef, useState } from "react";
import { extractErrorMessage } from "../../api/client";
import { getTvGrants, listTvPeople, replaceTvGrants, type TvGrant, type TvLevel, type TvPerson } from "../../api/tvs";
import { useToast } from "../../context/ToastContext";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { Avatar } from "../reports/Avatar";
import PermissionLevelsHelp, { type Level } from "../reports/PermissionLevelsHelp";

const LEVEL_LABELS: Record<TvLevel, string> = {
  ver: "Ver e utilizar",
  modificar: "Modificar",
};

const REMOVE = "__remove";

// A explicacao de cada nivel fica na interrogacao do topo, como no painel dos relatorios
const LEVEL_HELP: Level[] = [
  { name: "Ver e utilizar", text: "Vê a TV e a programação, abre o link, vê o código de acesso e desconecta a TV." },
  { name: "Modificar", text: "Também edita a programação, os tempos, o tempo de conexão e exclui a TV." },
];

const subjectKey = (grant: Pick<TvGrant, "user_id" | "group_id">) => (grant.user_id != null ? `u${grant.user_id}` : `g${grant.group_id}`);

interface Suggestion {
  key: string;
  kind: "user" | "group";
  id: number;
  name: string;
  email: string | null;
}

interface Undo {
  text: string;
  previous: TvGrant[];
}

/** "Gerenciar permissões" de uma TV, no mesmo estilo do painel dos relatórios: gaveta lateral com um campo só para adicionar
 * (pessoa ou grupo, com autocompletar) e a lista de quem tem acesso, cada um com o seu nível. Cada mudança grava na hora e dá
 * para desfazer. So aparece para quem pode modificar a TV; o administrador da plataforma acessa todas sem estar na lista. */
export default function TvGrantsEditor({ tvId, tvName = "", onClose = () => {} }: { tvId: number; tvName?: string; onClose?: () => void }) {
  const { showToast } = useToast();
  const [grants, setGrants] = useState<TvGrant[] | null>(null);
  const [people, setPeople] = useState<{ users: TvPerson[]; groups: TvPerson[] } | null>(null);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEscapeKey(onClose, true);

  useEffect(() => {
    Promise.all([getTvGrants(tvId), listTvPeople()])
      .then(([loaded, all]) => {
        setGrants(loaded);
        setPeople(all);
      })
      .catch((err) => setError(extractErrorMessage(err) || "Não foi possível carregar as permissoes da TV."));
    return () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    };
  }, [tvId]);

  const offerUndo = useCallback((next: Undo) => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndo(next);
    undoTimer.current = setTimeout(() => setUndo(null), 9000);
  }, []);

  // Grava a lista inteira de uma vez (e assim a tela fica igual ao servidor) e oferece desfazer
  async function commit(next: TvGrant[], text: string) {
    const previous = grants ?? [];
    setBusy(true);
    try {
      const result = await replaceTvGrants(
        tvId,
        next.map((g) => ({ user_id: g.user_id, group_id: g.group_id, level: g.level })),
      );
      setGrants(result);
      offerUndo({ text, previous });
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível salvar as permissoes.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function runUndo() {
    if (!undo) return;
    const previous = undo.previous;
    setUndo(null);
    setBusy(true);
    try {
      setGrants(await replaceTvGrants(tvId, previous.map((g) => ({ user_id: g.user_id, group_id: g.group_id, level: g.level }))));
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível desfazer.", "error");
    } finally {
      setBusy(false);
    }
  }

  const taken = new Set((grants ?? []).map(subjectKey));
  const text = query.trim().toLowerCase();
  const suggestions: Suggestion[] = !people || !text
    ? []
    : [
        ...people.groups.map((p) => ({ key: `g${p.id}`, kind: "group" as const, id: p.id, name: p.name, email: p.email })),
        ...people.users.map((p) => ({ key: `u${p.id}`, kind: "user" as const, id: p.id, name: p.name, email: p.email })),
      ]
        .filter((p) => !taken.has(p.key))
        .filter((p) => p.name.toLowerCase().includes(text) || (p.email ?? "").toLowerCase().includes(text))
        .slice(0, 8);

  async function add(option: Suggestion) {
    setQuery("");
    setHighlight(0);
    await commit(
      [...(grants ?? []), { user_id: option.kind === "user" ? option.id : null, group_id: option.kind === "group" ? option.id : null, name: option.name, level: "ver" }],
      `${option.name} agora tem acesso.`,
    );
  }

  function onLevel(grant: TvGrant, value: string) {
    const rest = (grants ?? []).filter((g) => subjectKey(g) !== subjectKey(grant));
    if (value === REMOVE) void commit(rest, `Acesso de ${grant.name} removido.`);
    else void commit((grants ?? []).map((g) => (subjectKey(g) === subjectKey(grant) ? { ...g, level: value as TvLevel } : g)), `Acesso de ${grant.name} mudou.`);
  }

  return (
    <>
      <div className="rpt-drawer-backdrop" onClick={onClose} aria-hidden="true" />
      <aside className="rpt-drawer" role="dialog" aria-modal="true" aria-label={`Gerenciar permissões da TV ${tvName}`}>
        <header>
          <div>
            <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
              Gerenciar permissões
              <PermissionLevelsHelp levels={LEVEL_HELP} />
            </h2>
            {tvName && <div className="rpt-sub">{tvName}</div>}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Fechar">
            <span className="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        </header>

        <div className="rpt-drawer-body">
          {error && <p className="auth-error" role="alert">{error}</p>}
          {!error && (!grants || !people) && <p className="tv-muted">Carregando as permissões...</p>}

          {grants && people && (
            <>
              <div className="rpt-suggest">
                <input
                  className="input"
                  role="combobox"
                  aria-expanded={suggestions.length > 0}
                  aria-label="Adicionar pessoas ou grupos"
                  placeholder="Adicionar pessoas ou grupos (nome ou e-mail)"
                  value={query}
                  disabled={busy}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setHighlight(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setHighlight((h) => Math.min(h + 1, suggestions.length - 1));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setHighlight((h) => Math.max(h - 1, 0));
                    } else if (e.key === "Enter" && suggestions[highlight]) {
                      e.preventDefault();
                      void add(suggestions[highlight]);
                    }
                  }}
                />
                {suggestions.length > 0 && (
                  <div className="rpt-suggest-list" role="listbox">
                    {suggestions.map((option, index) => (
                      <button key={option.key} type="button" role="option" aria-selected={index === highlight} onMouseDown={(e) => e.preventDefault()} onClick={() => void add(option)}>
                        <Avatar name={option.name} group={option.kind === "group"} />
                        <span>
                          <div>{option.name}</div>
                          <div className="rpt-entry-origin">{option.kind === "group" ? "Grupo" : option.email ?? ""}</div>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {undo && (
                <div className="rpt-undo" role="status">
                  <span>{undo.text}</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void runUndo()}>
                    Desfazer
                  </button>
                </div>
              )}

              {grants.length === 0 ? (
                <div className="rpt-empty" style={{ padding: "24px 8px" }}>
                  <h3>Só o administrador da plataforma acessa esta TV</h3>
                  <p style={{ margin: 0 }}>Use o campo acima para adicionar uma pessoa ou um grupo.</p>
                </div>
              ) : (
                <div role="list" aria-label="Quem tem acesso">
                  {grants.map((grant) => (
                    <div key={subjectKey(grant)} role="listitem">
                      <div className="rpt-entry">
                        <Avatar name={grant.name} group={grant.group_id != null} />
                        <div style={{ minWidth: 0 }}>
                          <div className="rpt-entry-name">{grant.name}</div>
                          <div className="rpt-entry-origin">{grant.group_id != null ? "Grupo" : "Pessoa"}</div>
                        </div>
                        <select className="input" style={{ width: "100%" }} aria-label={`Permissão de ${grant.name}`} value={grant.level} disabled={busy} onChange={(e) => onLevel(grant, e.target.value)}>
                          {(Object.keys(LEVEL_LABELS) as TvLevel[]).map((key) => (
                            <option key={key} value={key}>
                              {LEVEL_LABELS[key]}
                            </option>
                          ))}
                          <option value={REMOVE}>Remover acesso</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              )}

            </>
          )}
        </div>
      </aside>
    </>
  );
}
