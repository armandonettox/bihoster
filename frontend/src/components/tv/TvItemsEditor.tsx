import { useEffect, useMemo, useRef, useState } from "react";
import { assetUrl, extractErrorMessage } from "../../api/client";
import {
  getReportRls,
  listTvReportPages,
  listTvReports,
  uploadTvImage,
  type ReportRlsInfo,
  type TvDisplayMode,
  type TvItem,
  type TvItemInput,
  type TvPageChoice,
  type TvReportChoice,
} from "../../api/tvs";
import { useToast } from "../../context/ToastContext";
import { formatAgo, formatDuration } from "../../utils/tvTime";
import KebabMenu from "../KebabMenu";
import MenuIcon from "../MenuIcon";
import Modal from "../Modal";

const DEFAULT_SECONDS = 30;
const MIN_SECONDS = 3;
const MAX_SECONDS = 3600;

/** Um item da lista em edicao: o que vai ser salvo, mais o que a tela mostra (nomes, miniatura). */
export interface DraftItem {
  key: string;
  kind: TvItem["kind"];
  seconds: number;
  report_id: number | null;
  page_name: string | null;
  image_url: string | null;
  video_id: string | null;
  sound: boolean;
  /** Relatorio com RLS: a funcao de seguranca que a TV usa */
  rls_role?: string | null;
  /** Pagina de relatorio: imagem baixada do Power BI ou o relatorio ao vivo */
  display_mode?: TvDisplayMode | null;
  /** O id do item no servidor (so os que ja foram salvos) e o modo que ele tinha ao ser salvo: para mostrar o estado da imagem */
  server_id?: number | null;
  saved_mode?: TvDisplayMode | null;
  /** Texto para a pessoa reconhecer o item */
  title: string;
  subtitle: string;
}

let nextKey = 1;
const newKey = () => `item-${nextKey++}`;

export function draftsFromItems(items: TvItem[]): DraftItem[] {
  return items.map((item) => ({
    key: newKey(),
    kind: item.kind,
    seconds: item.seconds,
    report_id: item.report_id,
    page_name: item.page_name,
    image_url: item.image_url,
    video_id: item.video_id,
    sound: item.sound,
    rls_role: item.rls_role ?? null,
    display_mode: item.kind === "report_page" ? item.display_mode ?? "live" : null,
    server_id: item.id,
    saved_mode: item.kind === "report_page" ? item.display_mode ?? "live" : null,
    title:
      item.kind === "report_page"
        ? item.report_name || "Relatório"
        : item.kind === "image"
          ? "Imagem"
          : "Vídeo do YouTube",
    subtitle:
      item.kind === "report_page"
        ? `${item.collection_name ?? ""}${item.collection_name ? " · " : ""}página ${item.page_name ?? ""}${item.rls_role ? ` · função ${item.rls_role}` : ""}`
        : item.kind === "youtube"
          ? `youtube.com/watch?v=${item.video_id}`
          : "",
  }));
}

/** A lista em edicao no formato dos itens do servidor, para a previa mostrar o que a TV vai passar depois de salvar. Item que ja
 * existe leva o estado da imagem dele; item novo (id negativo) ainda nao tem imagem baixada. */
export function itemsFromDrafts(drafts: DraftItem[], serverItems: TvItem[]): TvItem[] {
  return drafts.map((d, index) => {
    const server = d.server_id != null ? serverItems.find((s) => s.id === d.server_id) : undefined;
    const sameMode = server !== undefined && d.display_mode === d.saved_mode;
    return {
      id: d.server_id ?? -(index + 1),
      kind: d.kind,
      seconds: d.seconds,
      report_id: d.report_id,
      report_name: server?.report_name ?? (d.kind === "report_page" ? d.title : null),
      collection_name: server?.collection_name ?? null,
      page_name: d.page_name,
      image_url: d.image_url,
      video_id: d.video_id,
      sound: d.sound,
      rls_role: d.rls_role ?? null,
      display_mode: d.display_mode ?? null,
      image_state: sameMode ? server.image_state : null,
      image_updated_at: sameMode ? server.image_updated_at : null,
    };
  });
}

export function inputsFromDrafts(drafts: DraftItem[]): TvItemInput[] {
  return drafts.map((d) => ({
    kind: d.kind,
    seconds: d.seconds,
    report_id: d.report_id,
    page_name: d.page_name,
    image_url: d.image_url,
    video_url: d.kind === "youtube" ? `https://youtu.be/${d.video_id}` : null,
    sound: d.sound,
    rls_role: d.rls_role ?? null,
    ...(d.kind === "report_page" ? { display_mode: d.display_mode ?? "image" } : {}),
  }));
}

/** O que dizer sobre a imagem de um item salvo no modo imagem. */
function imageStatusText(item: TvItem | undefined): { text: string; tone: "ok" | "wait" | "error" } {
  if (!item || item.image_state === "pending") return { text: "Baixando a imagem do Power BI...", tone: "wait" };
  if (item.image_state === "failed") return { text: `Não foi possível baixar a imagem${item.image_error ? `: ${item.image_error}` : "."}`, tone: "error" };
  const base = `Imagem atualizada ${formatAgo(item.image_updated_at ?? null)}`;
  return item.image_error
    ? { text: `${base}. A última tentativa falhou (${item.image_error}); a TV segue com esta imagem.`, tone: "error" }
    : { text: base, tone: "ok" };
}

function clampSeconds(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SECONDS;
  return Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(value)));
}

type Adding = "report" | "image" | "youtube" | null;

const ADD_TITLES = { report: "Página de relatório", image: "Imagem", youtube: "Vídeo do YouTube" } as const;

/** A programacao da TV: a lista de itens, cada um com o seu tempo, e as tres formas de acrescentar (pagina de relatorio,
 * imagem e video do YouTube). So edita quem pode modificar; os outros veem a lista em leitura. */
export default function TvItemsEditor({
  tvId,
  items,
  onChange,
  readOnly,
  serverItems = [],
  onRefreshImage,
  liveItemId = null,
}: {
  tvId: number;
  items: DraftItem[];
  onChange: (next: DraftItem[]) => void;
  readOnly: boolean;
  /** Os itens como o servidor os tem agora (traz o estado de cada imagem) */
  serverItems?: TvItem[];
  /** "Atualizar agora" de um item ja salvo */
  onRefreshImage?: (serverId: number) => void;
  /** O item que uma TV esta mostrando agora (destaca na lista) */
  liveItemId?: number | null;
}) {
  // A janela de adicionar: aberta, mostra as tres formas; ao escolher uma, mostra o formulario dela
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState<Adding>(null);
  // O item aberto na janela de Editar (pelo indice na lista)
  const [editing, setEditing] = useState<number | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  // As setinhas rolam a lista um pouco (a lista tem altura fixa e rola por dentro)
  function scrollList(direction: -1 | 1) {
    listRef.current?.scrollBy?.({ top: direction * 120, behavior: "smooth" });
  }

  function closeAdd() {
    setAddOpen(false);
    setAdding(null);
  }

  function added(draft: DraftItem) {
    onChange([...items, draft]);
    closeAdd();
  }

  function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }

  function update(index: number, patch: Partial<DraftItem>) {
    onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  const total = items.reduce((sum, item) => sum + item.seconds, 0);

  return (
    <div className="tv-items">
      {items.length === 0 ? (
        <p className="tv-muted">Nenhum item ainda. Adicione páginas de relatórios, imagens ou vídeos do YouTube.</p>
      ) : (
        <>
          <ol className="tv-item-list" ref={listRef}>
            {items.map((item, index) => (
              <li key={item.key} className={item.server_id != null && item.server_id === liveItemId ? "tv-item tv-item-live" : "tv-item"}>
                <span className="tv-item-position">{index + 1}</span>
                <span className="tv-item-thumb" aria-hidden="true">
                  {item.kind === "image" && item.image_url ? (
                    <img src={assetUrl(item.image_url)} alt="" />
                  ) : (
                    <span className="material-symbols-outlined">
                      {item.kind === "report_page" ? "bar_chart" : "smart_display"}
                    </span>
                  )}
                </span>
                <span className="tv-item-text">
                  <strong>
                    {item.title}
                    {item.server_id != null && item.server_id === liveItemId && <span className="tv-item-live-badge">Na TV agora</span>}
                  </strong>
                  {item.subtitle && <small>{item.subtitle}</small>}
                  <small className="tv-item-meta">
                    {item.seconds} s na tela
                    {item.kind === "report_page" && ` · ${item.display_mode === "live" ? "Relatório ao vivo" : "Imagem do relatório"}`}
                    {item.kind === "youtube" && (item.sound ? " · com som" : " · sem som")}
                  </small>
                  {item.kind === "report_page" && item.display_mode === "image" && (
                    <ImageStatus item={item} server={serverItems.find((s) => s.id === item.server_id)} />
                  )}
                </span>
                {!readOnly && (
                  <KebabMenu floating>
                    {(close) => (
                      <>
                        <button type="button" className="kebab-menu-item kebab-menu-item-with-icon" onClick={() => { close(); setEditing(index); }}>
                          <MenuIcon name="edit" />
                          Editar
                        </button>
                        {item.kind === "report_page" && item.display_mode === "image" && item.server_id && item.saved_mode === "image" && onRefreshImage && (
                          <button type="button" className="kebab-menu-item kebab-menu-item-with-icon" onClick={() => { close(); onRefreshImage(item.server_id!); }}>
                            <MenuIcon name="refresh" />
                            Atualizar agora
                          </button>
                        )}
                        <button type="button" className="kebab-menu-item kebab-menu-item-with-icon" disabled={index === 0} onClick={() => { close(); move(index, -1); }}>
                          <MenuIcon name="arrow_upward" />
                          Subir
                        </button>
                        <button type="button" className="kebab-menu-item kebab-menu-item-with-icon" disabled={index === items.length - 1} onClick={() => { close(); move(index, 1); }}>
                          <MenuIcon name="arrow_downward" />
                          Descer
                        </button>
                        <button type="button" className="kebab-menu-item kebab-menu-item-with-icon kebab-menu-item-danger" onClick={() => { close(); onChange(items.filter((_, i) => i !== index)); }}>
                          <MenuIcon name="delete" />
                          Remover
                        </button>
                      </>
                    )}
                  </KebabMenu>
                )}
              </li>
            ))}
          </ol>
          <div className="tv-items-foot">
            <p className="tv-muted">
              {items.length} {items.length === 1 ? "item" : "itens"}, {formatDuration(total)} para dar a volta completa.
            </p>
            {items.length > 3 && (
              <span className="tv-items-scroll">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => scrollList(-1)} aria-label="Rolar a lista para cima">
                  <MenuIcon name="keyboard_arrow_up" />
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => scrollList(1)} aria-label="Rolar a lista para baixo">
                  <MenuIcon name="keyboard_arrow_down" />
                </button>
              </span>
            )}
          </div>
        </>
      )}

      {!readOnly && (
        <div className="tv-add">
          <div className="tv-add-menu">
            <button type="button" className="btn btn-secondary btn-sm" aria-haspopup="dialog" onClick={() => setAddOpen(true)}>
              <MenuIcon name="add" /> Adicionar
            </button>
          </div>
          {addOpen && (
            <Modal title={adding === null ? "Adicionar à programação" : ADD_TITLES[adding]} onClose={closeAdd}>
              {adding === null ? (
                <div className="tv-add-choices">
                  <button type="button" className="tv-add-choice" onClick={() => setAdding("report")}>
                    <MenuIcon name="bar_chart" />
                    <span>
                      <strong>Página de relatório</strong>
                      <small>Uma página de um relatório do Power BI</small>
                    </span>
                  </button>
                  <button type="button" className="tv-add-choice" onClick={() => setAdding("image")}>
                    <MenuIcon name="image" />
                    <span>
                      <strong>Imagem</strong>
                      <small>Um arquivo de imagem do seu computador</small>
                    </span>
                  </button>
                  <button type="button" className="tv-add-choice" onClick={() => setAdding("youtube")}>
                    <MenuIcon name="smart_display" />
                    <span>
                      <strong>Vídeo do YouTube</strong>
                      <small>Um vídeo a partir do link</small>
                    </span>
                  </button>
                </div>
              ) : (
                <div className="tv-add-step">
                  <button type="button" className="btn btn-ghost btn-sm tv-add-back" onClick={() => setAdding(null)}>
                    <MenuIcon name="arrow_back" /> Voltar
                  </button>
                  {adding === "report" && <AddReport onAdd={added} />}
                  {adding === "image" && <AddImage tvId={tvId} onAdd={added} />}
                  {adding === "youtube" && <AddYoutube onAdd={added} />}
                </div>
              )}
            </Modal>
          )}
        </div>
      )}

      {editing !== null && items[editing] && (
        <EditItemModal
          item={items[editing]}
          onCancel={() => setEditing(null)}
          onSave={(patch) => {
            update(editing, patch);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

/** A janela de Editar de um item: mexe numa copia e so grava no item ao clicar em Salvar (Cancelar, Esc e o X descartam). */
function EditItemModal({ item, onCancel, onSave }: { item: DraftItem; onCancel: () => void; onSave: (patch: Partial<DraftItem>) => void }) {
  const [seconds, setSeconds] = useState(item.seconds);
  const [mode, setMode] = useState<TvDisplayMode>(item.display_mode ?? "live");
  const [sound, setSound] = useState(item.sound);

  return (
    <Modal title="Editar o item" onClose={onCancel}>
      <div className="tv-add-step">
        <p className="tv-muted">{item.title}</p>
        <SecondsField value={seconds} onChange={setSeconds} />
        {item.kind === "report_page" && (
          <label className="tv-add-field">
            Como aparece na TV
            <select className="input" value={mode} onChange={(e) => setMode(e.target.value as TvDisplayMode)}>
              <option value="image">Imagem do relatório (mais leve)</option>
              <option value="live">Relatório ao vivo</option>
            </select>
          </label>
        )}
        {item.kind === "youtube" && (
          <label className="tv-item-sound">
            <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} />
            Tocar com som
          </label>
        )}
        <div className="modal-actions-sticky">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() =>
              onSave({
                seconds: clampSeconds(seconds),
                ...(item.kind === "report_page" ? { display_mode: mode } : {}),
                ...(item.kind === "youtube" ? { sound } : {}),
              })
            }
          >
            Salvar
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
            Cancelar
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ImageStatus({ item, server }: { item: DraftItem; server: TvItem | undefined }) {
  // Item novo, ou que acabou de trocar de modo: a imagem so e baixada depois de salvar
  if (!item.server_id || item.saved_mode !== "image") {
    return <small className="tv-image-status tv-image-status-wait">A imagem é baixada do Power BI assim que você salvar a programação.</small>;
  }
  const status = imageStatusText(server);
  return <small className={`tv-image-status tv-image-status-${status.tone}`}>{status.text}</small>;
}

function SecondsField({ value, onChange }: { value: number; onChange: (next: number) => void }) {
  return (
    <label className="tv-add-field">
      Tempo na tela (segundos)
      <input
        type="number"
        className="input"
        min={MIN_SECONDS}
        max={MAX_SECONDS}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onBlur={(e) => onChange(clampSeconds(Number(e.target.value)))}
      />
    </label>
  );
}

function AddReport({ onAdd }: { onAdd: (draft: DraftItem) => void }) {
  const { showToast } = useToast();
  const [reports, setReports] = useState<TvReportChoice[] | null>(null);
  const [reportId, setReportId] = useState("");
  const [pages, setPages] = useState<TvPageChoice[] | null>(null);
  const [pageName, setPageName] = useState("");
  const [seconds, setSeconds] = useState(DEFAULT_SECONDS);
  const [mode, setMode] = useState<TvDisplayMode>("image");
  const [error, setError] = useState<string | null>(null);
  // Relatorio com RLS: a funcao que a TV usa (so as que a pessoa tem) e se a chave geral esta ligada
  const [rlsInfo, setRlsInfo] = useState<ReportRlsInfo | null>(null);
  const [role, setRole] = useState("");

  useEffect(() => {
    listTvReports()
      .then(setReports)
      .catch((err) => setError(extractErrorMessage(err) || "Não foi possível listar os relatorios."));
  }, []);

  useEffect(() => {
    setRlsInfo(null);
    setRole("");
    if (!reportId) return;
    let cancelled = false;
    getReportRls(Number(reportId))
      .then((info) => {
        if (cancelled) return;
        setRlsInfo(info);
        if (info.rls && info.roles.length === 1) setRole(info.roles[0]);
      })
      .catch(() => !cancelled && setRlsInfo(null));
    return () => {
      cancelled = true;
    };
  }, [reportId]);

  useEffect(() => {
    setPages(null);
    setPageName("");
    if (!reportId) return;
    let cancelled = false;
    listTvReportPages(Number(reportId))
      .then((list) => {
        if (cancelled) return;
        setPages(list);
        if (list.length === 1) setPageName(list[0].name);
      })
      .catch((err) => {
        if (!cancelled) {
          setPages([]);
          setError(extractErrorMessage(err) || "Não foi possível listar as paginas do relatorio.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [reportId]);

  const grouped = useMemo(() => {
    const byCollection = new Map<string, TvReportChoice[]>();
    for (const report of reports ?? []) {
      byCollection.set(report.collection_name, [...(byCollection.get(report.collection_name) ?? []), report]);
    }
    return [...byCollection.entries()];
  }, [reports]);

  function add() {
    const report = reports?.find((r) => String(r.id) === reportId);
    const page = pages?.find((p) => p.name === pageName);
    if (!report || !page) {
      showToast("Escolha o relatório e a página.", "error");
      return;
    }
    if (rlsInfo?.rls && !role) {
      showToast("Escolha a função de segurança que a TV usa.", "error");
      return;
    }
    onAdd({
      key: newKey(),
      kind: "report_page",
      seconds: clampSeconds(seconds),
      report_id: report.id,
      page_name: page.name,
      image_url: null,
      video_id: null,
      sound: false,
      rls_role: rlsInfo?.rls ? role : null,
      display_mode: mode,
      server_id: null,
      saved_mode: null,
      title: report.name,
      subtitle: `${report.collection_name} · ${page.title}${rlsInfo?.rls ? ` · função ${role}` : ""}`,
    });
  }

  return (
    <div className="tv-add-form">
      {error && <p className="auth-error">{error}</p>}
      <label className="tv-add-field">
        Relatório
        <select className="input" value={reportId} onChange={(e) => setReportId(e.target.value)} disabled={reports === null}>
          <option value="">{reports === null ? "Carregando..." : "Escolha um relatório"}</option>
          {grouped.map(([collection, list]) => (
            <optgroup key={collection} label={collection}>
              {list.map((report) => (
                <option key={report.id} value={report.id}>
                  {report.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {reportId && (
        <label className="tv-add-field">
          Página
          <select className="input" value={pageName} onChange={(e) => setPageName(e.target.value)} disabled={pages === null}>
            <option value="">{pages === null ? "Carregando as páginas..." : "Escolha uma página"}</option>
            {(pages ?? []).map((page) => (
              <option key={page.name} value={page.name}>
                {page.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {rlsInfo?.rls && (
        <div className="tv-add-field" role="group" aria-label="Segurança por linha">
          {!rlsInfo.switch_on ? (
            <p className="auth-error" role="alert">
              Este relatório tem segurança por linha (RLS). Peça a um administrador para permitir a saída de relatório com RLS em Administração, aba Geral.
            </p>
          ) : rlsInfo.roles.length === 0 ? (
            <p className="auth-error" role="alert">
              Este relatório tem segurança por linha (RLS) e você não tem função de segurança nele, então não pode colocá-lo na TV.
            </p>
          ) : (
            <label>
              Função de segurança da TV
              <select className="input" value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="">Escolha a função</option>
                {rlsInfo.roles.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <span className="field-hint">A TV mostra só o que essa função enxerga, para quem estiver olhando. Só entram as funções que você tem.</span>
            </label>
          )}
        </div>
      )}
      <label className="tv-add-field">
        Como aparece na TV
        <select className="input" value={mode} onChange={(e) => setMode(e.target.value as TvDisplayMode)}>
          <option value="image">Imagem do relatório (mais leve)</option>
          <option value="live">Relatório ao vivo</option>
        </select>
        <span className="field-hint">
          {mode === "image"
            ? "A TV mostra a imagem da página, baixada do Power BI de novo toda vez que o relatório atualiza. Fica mais leve e as fontes não mudam."
            : "A TV abre o relatório de verdade. Gasta mais da TV e a fonte pode sair diferente do portal."}
        </span>
      </label>
      <SecondsField value={seconds} onChange={setSeconds} />
      <button
        type="button"
        className="btn btn-primary btn-sm"
        onClick={add}
        disabled={!reportId || !pageName || Boolean(rlsInfo?.rls && (!rlsInfo.switch_on || !role))}
      >
        Adicionar à lista
      </button>
    </div>
  );
}

function AddImage({ tvId, onAdd }: { tvId: number; onAdd: (draft: DraftItem) => void }) {
  const [seconds, setSeconds] = useState(DEFAULT_SECONDS);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A miniatura do arquivo escolhido (o navegador de teste nao tem createObjectURL)
  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== "function") {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL?.(url);
  }, [file]);

  function choose(next: File | undefined) {
    if (!next) return;
    setError(null);
    setFile(next);
  }

  async function send() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const url = await uploadTvImage(tvId, file);
      onAdd({
        key: newKey(),
        kind: "image",
        seconds: clampSeconds(seconds),
        report_id: null,
        page_name: null,
        image_url: url,
        video_id: null,
        sound: false,
        title: file.name || "Imagem",
        subtitle: "",
      });
    } catch (err) {
      setError(extractErrorMessage(err) || "Não foi possível enviar a imagem.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="tv-add-form">
      {error && <p className="auth-error">{error}</p>}
      <label
        className={`tv-dropzone${dragging ? " tv-dropzone-over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          choose(e.dataTransfer.files?.[0]);
        }}
      >
        <input
          type="file"
          className="tv-dropzone-input"
          aria-label="Imagem (PNG, JPG, GIF ou WebP, até 10 MB)"
          accept="image/png,image/jpeg,image/gif,image/webp"
          disabled={busy}
          onChange={(e) => choose(e.target.files?.[0])}
        />
        {preview ? <img className="tv-dropzone-preview" src={preview} alt="" /> : <MenuIcon name="upload" />}
        <strong>{file ? file.name : "Escolha ou solte uma imagem aqui"}</strong>
        <small>PNG, JPG, GIF ou WebP, até 10 MB</small>
      </label>
      <SecondsField value={seconds} onChange={setSeconds} />
      <button type="button" className="btn btn-primary btn-sm" onClick={send} disabled={!file || busy}>
        {busy ? "Enviando a imagem..." : "Adicionar à lista"}
      </button>
    </div>
  );
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/** O id do video de um link do YouTube, ou null. A conferencia final e do servidor; aqui so evita enviar lixo. */
export function youtubeIdFromLink(link: string): string | null {
  try {
    const url = new URL(link.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const host = url.hostname.replace(/^(www|m)\./, "");
    let candidate: string | null = null;
    if (host === "youtu.be") candidate = url.pathname.split("/").filter(Boolean)[0] ?? null;
    else if (host === "youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com") {
      const parts = url.pathname.split("/").filter(Boolean);
      if (url.pathname.startsWith("/watch")) candidate = url.searchParams.get("v");
      else if (parts.length >= 2 && ["embed", "shorts", "live", "v"].includes(parts[0])) candidate = parts[1];
    }
    return candidate && YOUTUBE_ID.test(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function AddYoutube({ onAdd }: { onAdd: (draft: DraftItem) => void }) {
  const [link, setLink] = useState("");
  const [seconds, setSeconds] = useState(60);
  const [sound, setSound] = useState(false);
  const videoId = youtubeIdFromLink(link);

  function add() {
    if (!videoId) return;
    onAdd({
      key: newKey(),
      kind: "youtube",
      seconds: clampSeconds(seconds),
      report_id: null,
      page_name: null,
      image_url: null,
      video_id: videoId,
      sound,
      title: "Vídeo do YouTube",
      subtitle: `youtube.com/watch?v=${videoId}`,
    });
  }

  return (
    <div className="tv-add-form">
      <label className="tv-add-field">
        Link do vídeo
        <input className="input" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.youtube.com/watch?v=..." />
      </label>
      {link.trim() !== "" && !videoId && <p className="auth-error">Esse link não parece ser de um vídeo do YouTube.</p>}
      <SecondsField value={seconds} onChange={setSeconds} />
      <label className="tv-item-sound">
        <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} />
        Tocar com som
      </label>
      <button type="button" className="btn btn-primary btn-sm" onClick={add} disabled={!videoId}>
        Adicionar à lista
      </button>
    </div>
  );
}
