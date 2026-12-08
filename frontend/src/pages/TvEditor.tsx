import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { extractErrorMessage } from "../api/client";
import {
  deleteTv,
  disconnectTv,
  disconnectTvDevice,
  getTv,
  refreshTvItemImage,
  replaceTvItems,
  updateTv,
  type TvDetail,
} from "../api/tvs";
import ConfirmDialog from "../components/ConfirmDialog";
import KebabMenu from "../components/KebabMenu";
import MenuIcon from "../components/MenuIcon";
import FloatingSaveBar from "../components/FloatingSaveBar";
import Modal from "../components/Modal";
import PageLoading from "../components/PageLoading";
import TvCodePanel from "../components/tv/TvCodePanel";
import TvGrantsEditor from "../components/tv/TvGrantsEditor";
import TvPreview from "../components/tv/TvPreview";
import TvItemsEditor, { draftsFromItems, inputsFromDrafts, itemsFromDrafts, type DraftItem } from "../components/tv/TvItemsEditor";
import { useToast } from "../context/ToastContext";
import { formatAgo, REFRESH_OPTIONS, refreshLabel, SESSION_OPTIONS, sessionLabel, tvStatusText } from "../utils/tvTime";

type Confirm = "disconnect" | "delete" | null;
// Janelas abertas pelo menu de tres pontinhos do topo
type Panel = "access" | "devices" | "grants" | "edit" | null;

// De quanto em quanto tempo a tela confere quem esta usando a TV (o aparelho manda sinal a cada minuto)
const STATUS_REFRESH_MS = 10 * 1000;

/** Do que o servidor devolveu, so o que muda sozinho (o estado de uso e os aparelhos); o resto fica como esta. */
function withFreshStatus(current: TvDetail, fresh: TvDetail): TvDetail {
  return {
    ...current,
    online: fresh.online,
    status: fresh.status,
    online_devices: fresh.online_devices,
    devices_count: fresh.devices_count,
    last_seen_at: fresh.last_seen_at,
    devices: fresh.devices,
    items: fresh.items, // o estado das imagens muda sozinho; a lista em edicao (drafts) nao e tocada
  };
}

/** Uma TV: a programacao na pagina; o acesso (codigo e tempo de conexao), os aparelhos conectados e quem pode acessar
 * ficam no menu de tres pontinhos do topo, em janelas. Quem so pode ver a TV enxerga tudo em leitura, e ainda abre o painel, ve o codigo e desconecta a TV ou um aparelho. */
export default function TvEditor() {
  const { tvId } = useParams();
  const id = Number(tvId);
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [tv, setTv] = useState<TvDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [savedItems, setSavedItems] = useState("");
  const [savingItems, setSavingItems] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [panel, setPanel] = useState<Panel>(null);

  const apply = useCallback((detail: TvDetail) => {
    setTv(detail);
    const fresh = draftsFromItems(detail.items);
    setDrafts(fresh);
    setSavedItems(JSON.stringify(inputsFromDrafts(fresh)));
  }, []);

  useEffect(() => {
    if (!Number.isFinite(id)) {
      setError("TV nao encontrada ou voce nao tem acesso a ela.");
      return;
    }
    getTv(id)
      .then(apply)
      .catch((err) => setError(extractErrorMessage(err) || "TV nao encontrada ou voce nao tem acesso a ela."));
  }, [id, apply]);

  // Quem esta usando a TV muda sozinho: confere de tempos em tempos sem mexer no que esta sendo editado
  useEffect(() => {
    if (!Number.isFinite(id)) return;
    const timer = setInterval(() => {
      getTv(id)
        .then((fresh) => setTv((current) => (current ? withFreshStatus(current, fresh) : current)))
        .catch(() => undefined);
    }, STATUS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [id]);

  const itemsDirty = useMemo(() => JSON.stringify(inputsFromDrafts(drafts)) !== savedItems, [drafts, savedItems]);

  if (error) {
    return (
      <div className="settings-page">
        <p className="auth-error">{error}</p>
        <Link to="/tv">Voltar ao Modo TV</Link>
      </div>
    );
  }
  if (!tv) return <PageLoading />;

  const canEdit = tv.level === "modificar";
  // O item que algum aparelho em exibicao mostra agora (destaca na lista)
  const liveItemId = tv.devices.find((d) => d.online && d.current_item_id != null)?.current_item_id ?? null;

  async function saveName() {
    const trimmed = nameDraft.trim();
    if (!trimmed || trimmed === tv!.name) return;
    try {
      const detail = await updateTv(id, { name: trimmed });
      setTv((current) => (current ? { ...current, name: detail.name } : current));
      setPanel(null);
      showToast("Nome da TV salvo.");
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível salvar o nome.", "error");
    }
  }

  async function changeRefresh(value: string) {
    const minutes = value === "never" ? null : Number(value);
    try {
      const detail = await updateTv(id, { refresh_minutes: minutes });
      setTv((current) => (current ? { ...current, refresh_minutes: detail.refresh_minutes } : current));
      showToast("Atualização dos dados salva.");
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível salvar a atualizacao dos dados.", "error");
    }
  }

  async function changeSession(value: string) {
    const hours = value === "forever" ? null : Number(value);
    try {
      const detail = await updateTv(id, { session_hours: hours });
      setTv((current) => (current ? { ...current, session_hours: detail.session_hours } : current));
      showToast("Tempo de conexão salvo.");
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível salvar o tempo de conexao.", "error");
    }
  }

  async function disconnectDevice(deviceId: number) {
    try {
      await disconnectTvDevice(id, deviceId);
      const fresh = await getTv(id);
      setTv((current) => (current ? withFreshStatus(current, fresh) : current));
      showToast("Aparelho desconectado. Para voltar, ele precisa do código.");
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível desconectar o aparelho.", "error");
    }
  }

  async function refreshImage(itemId: number) {
    try {
      await refreshTvItemImage(id, itemId);
      showToast("Baixando a imagem de novo. Ela aparece aqui em instantes.");
      // O download leva alguns segundos: confere logo depois, sem esperar a conferencia de rotina
      for (const delay of [6000, 20000]) {
        setTimeout(() => {
          getTv(id)
            .then((fresh) => setTv((current) => (current ? withFreshStatus(current, fresh) : current)))
            .catch(() => undefined);
        }, delay);
      }
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível pedir a imagem agora.", "error");
    }
  }

  async function saveItems() {
    setSavingItems(true);
    try {
      apply(await replaceTvItems(id, inputsFromDrafts(drafts)));
      showToast("Programação da TV salva.");
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível salvar a programacao.", "error");
    } finally {
      setSavingItems(false);
    }
  }

  async function runConfirmed() {
    const action = confirm;
    setConfirm(null);
    try {
      if (action === "disconnect") {
        await disconnectTv(id);
        showToast("TV desconectada. Para voltar, ela precisa do código.");
        setTv((current) => (current ? { ...current, online: false, status: "never", online_devices: 0, devices_count: 0, devices: [] } : current));
      } else if (action === "delete") {
        await deleteTv(id);
        showToast("TV excluída.");
        navigate("/tv");
      }
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível concluir a acao.", "error");
    }
  }

  const confirmTexts: Record<Exclude<Confirm, null>, { title: string; message: string; label: string }> = {
    disconnect: {
      title: "Desconectar a TV",
      message: "Todos os aparelhos desta TV saem do ar agora e, para voltar, precisam abrir o /painel e digitar o código de novo. Continuar?",
      label: "Desconectar",
    },
    delete: {
      title: "Excluir a TV",
      message: `Excluir a TV "${tv.name}"? A programação e as permissões dela somem e a TV desconecta. Isso não pode ser desfeito.`,
      label: "Excluir",
    },
  };

  return (
    <div className={`settings-page tv-editor${itemsDirty ? " tv-editor-dirty" : ""}`}>
      <div className="settings-header">
        <Link to="/tv" className="tv-back">
          <MenuIcon name="arrow_back" /> Modo TV
        </Link>
        <div className="tv-head-row">
          <div className="tv-head-title">
            <h1>{tv.name}</h1>
            <p className={`tv-status tv-status-${tv.status}`}>{tvStatusText(tv)}</p>
          </div>
          <KebabMenu floating>
            {(close) => (
              <>
                {canEdit && (
                  <button
                    className="kebab-menu-item kebab-menu-item-with-icon"
                    onClick={() => {
                      close();
                      setNameDraft(tv.name);
                      setPanel("edit");
                    }}
                  >
                    <MenuIcon name="edit" />
                    Editar
                  </button>
                )}
                <button
                  className="kebab-menu-item kebab-menu-item-with-icon"
                  onClick={() => {
                    close();
                    setPanel("devices");
                  }}
                >
                  <MenuIcon name="devices" />
                  Aparelhos conectados
                </button>
                <button
                  className="kebab-menu-item kebab-menu-item-with-icon"
                  onClick={() => {
                    close();
                    setPanel("access");
                  }}
                >
                  <MenuIcon name="key" />
                  Acesso da TV
                </button>
                {canEdit && (
                  <button
                    className="kebab-menu-item kebab-menu-item-with-icon"
                    onClick={() => {
                      close();
                      setPanel("grants");
                    }}
                  >
                    <MenuIcon name="group" />
                    Gerenciar acesso
                  </button>
                )}
                {canEdit && (
                  <button
                    className="kebab-menu-item kebab-menu-item-with-icon kebab-menu-item-danger"
                    onClick={() => {
                      close();
                      setConfirm("delete");
                    }}
                  >
                    <MenuIcon name="delete" />
                    Excluir a TV
                  </button>
                )}
              </>
            )}
          </KebabMenu>
        </div>
      </div>

      {/* Metade da tela para a programacao (esquerda) e metade para a previa (direita); em tela estreita a previa vai por cima */}
      <div className="tv-split">
        <section className="card tv-section">
          <h2>Programação</h2>
          <p className="tv-muted">A TV passa os itens nesta ordem, cada um pelo tempo definido, e volta ao primeiro no fim. A TV confere mudanças a cada poucos minutos.</p>
          <TvItemsEditor tvId={id} items={drafts} onChange={setDrafts} readOnly={!canEdit} serverItems={tv.items} onRefreshImage={refreshImage} liveItemId={liveItemId} />
        </section>
        <TvPreview tvId={id} items={tv.items} devices={tv.devices} draftItems={itemsDirty ? itemsFromDrafts(drafts, tv.items) : undefined} />
      </div>

      {canEdit && (
        <FloatingSaveBar
          visible={itemsDirty}
          saving={savingItems}
          onSave={saveItems}
          onDiscard={() => setDrafts(draftsFromItems(tv.items))}
          saveLabel="Salvar programação"
        />
      )}

      {panel === "edit" && canEdit && (
        <Modal title="Editar a TV" onClose={() => setPanel(null)}>
          <form
            className="tv-modal-stack"
            onSubmit={(e) => {
              e.preventDefault();
              saveName();
            }}
          >
            <label className="tv-field">
              <span className="tv-label">Nome da TV</span>
              <input className="input" value={nameDraft} maxLength={120} onChange={(e) => setNameDraft(e.target.value)} autoFocus />
            </label>
            {nameDraft.trim() !== "" && nameDraft.trim() !== tv.name && (
              <div className="modal-actions-sticky">
                <button type="submit" className="btn btn-primary btn-sm">
                  Salvar
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNameDraft(tv.name)}>
                  Cancelar
                </button>
              </div>
            )}
          </form>
        </Modal>
      )}

      {panel === "access" && (
        <Modal title="Acesso da TV" onClose={() => setPanel(null)}>
          <div className="tv-modal-stack">
            <p className="tv-muted">
              Abra o /painel na TV (ou no navegador dela) e digite o código abaixo: é ele que diz de qual TV se trata. O código muda com o tempo.
              Depois de digitado, a TV fica conectada pelo tempo escolhido.
            </p>
            <div className="tv-access-grid">
              <div className="tv-access-code">
                <span className="tv-label">Código de acesso</span>
                <TvCodePanel tvId={id} />
              </div>
              <label className="tv-field">
                <span className="tv-label">Tempo de conexão</span>
                <select
                  className="input"
                  value={tv.session_hours === null ? "forever" : String(tv.session_hours)}
                  disabled={!canEdit}
                  onChange={(e) => changeSession(e.target.value)}
                >
                  {SESSION_OPTIONS.map((option) => (
                    <option key={option.label} value={option.hours === null ? "forever" : String(option.hours)}>
                      {option.label}
                    </option>
                  ))}
                  {tv.session_hours !== null && !SESSION_OPTIONS.some((o) => o.hours === tv.session_hours) && (
                    <option value={String(tv.session_hours)}>{sessionLabel(tv.session_hours)}</option>
                  )}
                </select>
                <small className="tv-muted">Depois desse tempo a TV pede o código de novo. Toda nova conexão sempre pede o código.</small>
              </label>
              <label className="tv-field">
                <span className="tv-label">Atualizar os dados</span>
                <select
                  className="input"
                  value={tv.refresh_minutes === null ? "never" : String(tv.refresh_minutes)}
                  disabled={!canEdit}
                  onChange={(e) => changeRefresh(e.target.value)}
                >
                  {REFRESH_OPTIONS.map((option) => (
                    <option key={option.label} value={option.minutes === null ? "never" : String(option.minutes)}>
                      {option.label}
                    </option>
                  ))}
                  {tv.refresh_minutes !== null && !REFRESH_OPTIONS.some((o) => o.minutes === tv.refresh_minutes) && (
                    <option value={String(tv.refresh_minutes)}>{refreshLabel(tv.refresh_minutes)}</option>
                  )}
                </select>
                <small className="tv-muted">
                  De quanto em quanto tempo os relatórios ao vivo buscam os dados novos, sem recarregar a página. Os itens em imagem se atualizam sozinhos quando o relatório atualiza no Power BI.
                </small>
              </label>
            </div>
            <div className="tv-danger-zone">
              <span className="tv-muted">Desconecta todos os aparelhos agora; para voltar, é preciso digitar o código de novo.</span>
              <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirm("disconnect")}>
                <MenuIcon name="link_off" /> Desconectar a TV
              </button>
            </div>
          </div>
        </Modal>
      )}

      {panel === "devices" && (
        <Modal title="Aparelhos conectados" onClose={() => setPanel(null)}>
          <div className="tv-modal-stack">
            <p className="tv-muted">
              Cada vez que alguém digita o código no /painel, o aparelho aparece aqui. Ele manda um sinal por minuto: sem sinal por 3 minutos, deixa de contar como em exibição. O painel também diz se o vídeo que segura a tela acesa está tocando.
            </p>
            {tv.devices.length === 0 ? (
              <p className="tv-muted">Nenhum aparelho conectado agora.</p>
            ) : (
              <ul className="tv-devices">
                {tv.devices.map((device) => (
                  <li key={device.id} className="tv-device">
                    <span className="tv-device-text">
                      <strong>{device.label}</strong>
                      <small className={device.online ? "tv-status tv-status-live tv-pill" : "tv-status tv-status-silent tv-pill"}>
                        {device.online ? "Em exibição agora" : `Sem sinal ${formatAgo(device.last_seen_at)}`}
                      </small>
                      {device.online && device.keep_awake === "playing" && <small>Tela acesa: ativa</small>}
                      {device.online && device.keep_awake === "blocked" && (
                        <small className="tv-status tv-status-silent tv-pill">Tela acesa: a TV bloqueou o vídeo e pode apagar</small>
                      )}
                      {device.connected_at && <small>Conectado {formatAgo(device.connected_at)}</small>}
                    </span>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => disconnectDevice(device.id)} aria-label={`Desconectar ${device.label}`}>
                      <MenuIcon name="link_off" /> Desconectar
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Modal>
      )}

      {panel === "grants" && canEdit && <TvGrantsEditor tvId={id} tvName={tv.name} onClose={() => setPanel(null)} />}

      {confirm && (
        <ConfirmDialog
          title={confirmTexts[confirm].title}
          message={confirmTexts[confirm].message}
          confirmLabel={confirmTexts[confirm].label}
          onConfirm={runConfirmed}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
