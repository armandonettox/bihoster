import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { extractErrorMessage } from "../api/client";
import { createTv, deleteTv, listTvs, tvPanelUrl, type TvSummary } from "../api/tvs";
import ConfirmDialog from "../components/ConfirmDialog";
import KebabMenu from "../components/KebabMenu";
import Modal from "../components/Modal";
import MenuIcon from "../components/MenuIcon";
import PageLoading from "../components/PageLoading";
import { useAccess } from "../context/AccessContext";
import { useToast } from "../context/ToastContext";
import { copyText } from "../utils/clipboard";
import { formatDuration, tvStatusText } from "../utils/tvTime";
import PageTitle from "../components/PageTitle";

/** Modo TV: as TVs cadastradas. Cada TV tem a propria programacao (paginas de relatorios, imagens e videos do YouTube),
 * os aparelhos conectados e quem pode acessar. Pagina propria, fora das colecoes. */
export default function Tvs() {
  const access = useAccess();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [tvs, setTvs] = useState<TvSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleting, setDeleting] = useState<TvSummary | null>(null);
  const canCreate = access.can("tv.criar");

  const load = useCallback(async () => {
    try {
      setTvs(await listTvs());
      setError(null);
    } catch (err) {
      setError(extractErrorMessage(err) || "Não foi possível carregar as TVs.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (access.loading) return <PageLoading />;
  if (!access.hasTvAccess) return <Navigate to="/" replace />;

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true);
    try {
      const tv = await createTv(name.trim());
      navigate(`/tv/${tv.id}`);
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível criar a TV.", "error");
      setCreating(false);
    }
  }

  async function copyPanelAddress(close: () => void) {
    close();
    try {
      await copyText(tvPanelUrl());
      showToast("Endereço do painel copiado.");
    } catch {
      showToast("Não foi possível copiar o endereço.", "error");
    }
  }

  function openPanel(close: () => void) {
    close();
    window.open(tvPanelUrl(), "_blank", "noopener");
  }

  async function confirmDelete() {
    if (!deleting) return;
    const tv = deleting;
    setDeleting(null);
    try {
      await deleteTv(tv.id);
      showToast("TV excluída.");
      load();
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível excluir a TV.", "error");
    }
  }

  return (
    <div className="settings-page">
      <div className="settings-header rpt-head">
        <div>
          <PageTitle icon="tv">Modo TV</PageTitle>
          <p>Cadastre as TVs e monte o que passa em cada uma: páginas de relatórios, imagens e vídeos do YouTube, cada um com o seu tempo.</p>
        </div>
        {canCreate && (
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            + Nova TV
          </button>
        )}
      </div>

      {error && <p className="auth-error">{error}</p>}
      {tvs === null && !error && <PageLoading />}
      {tvs !== null && tvs.length === 0 && (
        <p className="tv-muted">
          {canCreate ? "Nenhuma TV ainda. Crie a primeira em Nova TV." : "Você ainda não tem acesso a nenhuma TV."}
        </p>
      )}

      {tvs !== null && tvs.length > 0 && (
        <ul className="tv-grid">
          {tvs.map((tv) => (
            <li key={tv.id} className="card tv-card">
              <span className="tv-card-icon" aria-hidden="true">
                <span className="material-symbols-outlined">tv</span>
              </span>
              <Link to={`/tv/${tv.id}`} className="tv-card-text">
                <strong>{tv.name}</strong>
                <small>
                  {tv.items_count} {tv.items_count === 1 ? "item" : "itens"}
                  {tv.items_count > 0 ? `, volta completa em ${formatDuration(tv.total_seconds)}` : ""}
                </small>
                <small className={`tv-status tv-status-${tv.status}`}>{tvStatusText(tv)}</small>
              </Link>
              <KebabMenu floating>
                {(close) => (
                  <>
                    <button className="kebab-menu-item kebab-menu-item-with-icon" onClick={() => openPanel(close)}>
                      <MenuIcon name="open_in_new" />
                      Abrir o painel
                    </button>
                    <button className="kebab-menu-item kebab-menu-item-with-icon" onClick={() => copyPanelAddress(close)}>
                      <MenuIcon name="link" />
                      Copiar o endereço do painel
                    </button>
                    <button
                      className="kebab-menu-item kebab-menu-item-with-icon"
                      onClick={() => {
                        close();
                        navigate(`/tv/${tv.id}`);
                      }}
                    >
                      <MenuIcon name={tv.level === "modificar" ? "edit" : "visibility"} />
                      {tv.level === "modificar" ? "Editar" : "Ver detalhes"}
                    </button>
                    {tv.level === "modificar" && (
                      <button
                        className="kebab-menu-item kebab-menu-item-with-icon kebab-menu-item-danger"
                        onClick={() => {
                          close();
                          setDeleting(tv);
                        }}
                      >
                        <MenuIcon name="delete" />
                        Excluir
                      </button>
                    )}
                  </>
                )}
              </KebabMenu>
            </li>
          ))}
        </ul>
      )}

      {createOpen && canCreate && (
        <Modal title="Nova TV" onClose={() => (creating ? undefined : setCreateOpen(false))}>
          <form className="tv-modal-stack" onSubmit={handleCreate}>
            <label className="tv-field">
              <span className="tv-label">Nome da nova TV</span>
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: TV da recepção"
                maxLength={120}
                autoFocus
              />
            </label>
            <div className="modal-actions-sticky">
              <button type="submit" className="btn btn-primary btn-sm" disabled={!name.trim() || creating}>
                {creating ? "Criando..." : "Criar TV"}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={creating} onClick={() => setCreateOpen(false)}>
                Cancelar
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deleting && (
        <ConfirmDialog
          title="Excluir a TV"
          message={`Excluir a TV "${deleting.name}"? A programação e as permissões dela somem e a TV desconecta. Isso não pode ser desfeito.`}
          confirmLabel="Excluir"
          onConfirm={confirmDelete}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
