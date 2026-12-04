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
  tvPanelUrl,
  updateTv,
  type TvDetail,
} from "../api/tvs";
import ConfirmDialog from "../components/ConfirmDialog";
import MenuIcon from "../components/MenuIcon";
import PageLoading from "../components/PageLoading";
import TvCodePanel from "../components/tv/TvCodePanel";
import TvGrantsEditor from "../components/tv/TvGrantsEditor";
import TvItemsEditor, { draftsFromItems, inputsFromDrafts, type DraftItem } from "../components/tv/TvItemsEditor";
import { useToast } from "../context/ToastContext";
import { copyText } from "../utils/clipboard";
import { formatAgo, REFRESH_OPTIONS, refreshLabel, SESSION_OPTIONS, sessionLabel, tvStatusText } from "../utils/tvTime";

type Confirm = "disconnect" | "delete" | null;

// De quanto em quanto tempo a tela confere quem esta usando a TV (o aparelho manda sinal a cada minuto)
const STATUS_REFRESH_MS = 30 * 1000;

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

/** Uma TV: o acesso (endereco do painel, codigo, tempo de conexao e aparelhos conectados), a programacao e quem pode
 * acessar. Quem so pode ver a TV enxerga tudo em leitura, e ainda abre o painel, ve o codigo e desconecta a TV ou um aparelho. */
export default function TvEditor() {
  const { tvId } = useParams();
  const id = Number(tvId);
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [tv, setTv] = useState<TvDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [savedItems, setSavedItems] = useState("");
  const [savingItems, setSavingItems] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);

  const apply = useCallback((detail: TvDetail) => {
    setTv(detail);
    setName(detail.name);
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
  const link = tvPanelUrl();

  async function saveName() {
    const trimmed = name.trim();
    if (!trimmed || trimmed === tv!.name) {
      setName(tv!.name);
      return;
    }
    try {
      const detail = await updateTv(id, { name: trimmed });
      setTv((current) => (current ? { ...current, name: detail.name } : current));
      setName(detail.name);
      showToast("Nome da TV salvo.");
    } catch (err) {
      setName(tv!.name);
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

  async function copyLink() {
    try {
      await copyText(link);
      showToast("Endereço do painel copiado.");
    } catch {
      showToast("Não foi possível copiar. Selecione o endereço e copie na mão.", "error");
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
    <div className="settings-page tv-editor">
      <div className="settings-header">
        <Link to="/tv" className="tv-back">
          <MenuIcon name="arrow_back" /> Modo TV
        </Link>
        {canEdit ? (
          <input
            className="input tv-name-input"
            value={name}
            maxLength={120}
            aria-label="Nome da TV"
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
        ) : (
          <h1>{tv.name}</h1>
        )}
        <p className={`tv-status tv-status-${tv.status}`}>{tvStatusText(tv)}</p>
      </div>

      <section className="card tv-section">
        <h2>Acesso da TV</h2>
        <p className="tv-muted">
          Abra o endereço abaixo na TV (ou no navegador dela) e digite o código que aparece aqui: é o código que diz de qual TV se trata. O código muda com o tempo.
          Depois de digitado, a TV fica conectada pelo tempo escolhido abaixo.
        </p>
        <div className="tv-link-row">
          <input className="input" readOnly value={link} aria-label="Endereço do painel" onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className="btn btn-secondary btn-sm" onClick={copyLink}>
            <MenuIcon name="content_copy" /> Copiar
          </button>
          <a className="btn btn-secondary btn-sm" href={link} target="_blank" rel="noopener noreferrer">
            <MenuIcon name="open_in_new" /> Abrir em outra aba
          </a>
        </div>
        <div className="tv-access-grid">
          <div>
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
        <div className="tv-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirm("disconnect")}>
            <MenuIcon name="link_off" /> Desconectar a TV
          </button>
        </div>
      </section>

      <section className="card tv-section">
        <h2>Aparelhos conectados</h2>
        <p className="tv-muted">
          Cada vez que alguém digita o código no /painel, o aparelho aparece aqui. Ele manda um sinal por minuto: sem sinal por 3 minutos, deixa de contar como em exibição.
        </p>
        {tv.devices.length === 0 ? (
          <p className="tv-muted">Nenhum aparelho conectado agora.</p>
        ) : (
          <ul className="tv-devices">
            {tv.devices.map((device) => (
              <li key={device.id} className="tv-device">
                <span className="tv-device-text">
                  <strong>{device.label}</strong>
                  <small className={device.online ? "tv-status tv-status-live" : "tv-status tv-status-silent"}>
                    {device.online ? "Em exibição agora" : `Sem sinal ${formatAgo(device.last_seen_at)}`}
                  </small>
                  {device.connected_at && <small>Conectado {formatAgo(device.connected_at)}</small>}
                </span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => disconnectDevice(device.id)} aria-label={`Desconectar ${device.label}`}>
                  <MenuIcon name="link_off" /> Desconectar
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card tv-section">
        <h2>Programação</h2>
        <p className="tv-muted">A TV passa os itens nesta ordem, cada um pelo tempo definido, e volta ao primeiro no fim. A TV confere mudanças a cada poucos minutos.</p>
        <TvItemsEditor tvId={id} items={drafts} onChange={setDrafts} readOnly={!canEdit} serverItems={tv.items} onRefreshImage={refreshImage} />
        {canEdit && (
          <div className="tv-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={saveItems} disabled={!itemsDirty || savingItems}>
              {savingItems ? "Salvando..." : "Salvar programação"}
            </button>
            {itemsDirty && <span className="tv-muted">Há mudanças ainda não salvas.</span>}
          </div>
        )}
      </section>

      {canEdit && (
        <section className="card tv-section">
          <h2>Quem pode acessar</h2>
          <TvGrantsEditor tvId={id} />
        </section>
      )}

      {canEdit && (
        <section className="card tv-section">
          <h2>Excluir a TV</h2>
          <p className="tv-muted">Apaga a TV, a programação e as permissões, e desconecta a TV.</p>
          <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirm("delete")}>
            <MenuIcon name="delete" /> Excluir a TV
          </button>
        </section>
      )}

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
