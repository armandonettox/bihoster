import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import * as homeApi from "../api/home";
import type { HomeReportEntry } from "../api/home";
import * as reportAccessApi from "../api/reportAccess";
import type { SharedReport } from "../api/reportAccess";
import { useWorkspace } from "../context/WorkspaceContext";
import ReportEntryList from "../components/ReportEntryList";
import HomeReportMenu, { type HomeReportAction } from "../components/HomeReportMenu";
import PermissionsPanel from "../components/reports/PermissionsPanel";
import NewReportForm from "../components/NewReportForm";
import SendReportEmailModal from "../components/SendReportEmailModal";
import ThumbnailPickerModal from "../components/ThumbnailPickerModal";
import ConfirmDialog from "../components/ConfirmDialog";
import * as reportsApi from "../api/reports";
import type { Report } from "../api/reports";
import * as emailApi from "../api/emailSettings";
import { extractErrorMessage } from "../api/client";
import { useAccess } from "../context/AccessContext";
import { useAuth } from "../context/AuthContext";
import ViewModeToggle, { type ViewMode } from "../components/ViewModeToggle";
import { SkeletonList } from "../components/Skeleton";
import { useToast } from "../context/ToastContext";
import { useFavorites } from "../context/FavoritesContext";
import { useUrlTab } from "../hooks/useUrlTab";
import ListFilter from "../components/ListFilter";
import { filterByName } from "../utils/filterByName";
import { safeStorage } from "../utils/safeStorage";

type Tab = "reports" | "recommended" | "recent" | "favorites" | "shared";
const HOME_VIEW_MODE_KEY = "home_view_mode";

const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: "reports", label: "Relatórios", icon: "bar_chart" },
  { key: "recommended", label: "Recomendado", icon: "recommend" },
  { key: "recent", label: "Recentes", icon: "history" },
  { key: "favorites", label: "Favoritos", icon: "star" },
  { key: "shared", label: "Compartilhados", icon: "share" },
];

const TAB_KEYS = TABS.map((t) => t.key);

export default function HomeDashboard() {
  // Aba na URL (?tab=), lembrando a ultima aberta
  const [tab, setTab] = useUrlTab<Tab>(TAB_KEYS, "reports", { storageKey: "home_tab" });
  const [viewMode, setViewMode] = useState<ViewMode>(
    () => (safeStorage.getItem(HOME_VIEW_MODE_KEY) as ViewMode) || "icon"
  );
  const { workspaces } = useWorkspace();
  const navigate = useNavigate();

  // Todos os relatorios que a pessoa ve pelo acesso as colecoes
  const [reports, setReports] = useState<HomeReportEntry[]>([]);
  const [recommended, setRecommended] = useState<HomeReportEntry[]>([]);
  const [recent, setRecent] = useState<HomeReportEntry[]>([]);
  // Relatorios que a pessoa recebeu direto, sem entrar na colecao inteira
  const [shared, setShared] = useState<SharedReport[]>([]);
  // Lista compartilhada com a barra lateral: favoritar/desfavoritar em qualquer lugar atualiza aqui
  const { favorites, favoriteIds, toggleFavorite } = useFavorites();
  const [loading, setLoading] = useState(true);

  const [reportFilter, setReportFilter] = useState("");
  const visibleReports = filterByName(reports, reportFilter, (r) => r.name);
  const { showToast } = useToast();
  const access = useAccess();
  const { user } = useAuth();
  const [emailConfigured, setEmailConfigured] = useState(false);
  const [editingReport, setEditingReport] = useState<Report | null>(null);
  const [emailingReport, setEmailingReport] = useState<Report | null>(null);
  const [thumbnailReport, setThumbnailReport] = useState<Report | null>(null);
  const [accessEntry, setAccessEntry] = useState<HomeReportEntry | null>(null);
  const [deletingEntry, setDeletingEntry] = useState<HomeReportEntry | null>(null);

  // Os favoritos vem como relatorios soltos; aqui ganham o nome, o icone e a cor da colecao deles. O mesmo relatorio do
  // Power BI favoritado em mais de uma colecao aparece uma vez so.
  const favoriteEntries = useMemo<HomeReportEntry[]>(() => {
    const seen = new Set<string>();
    const unique = favorites.filter((report) => {
      if (!report.pbi_workspace_id || !report.pbi_report_id) return true;
      const key = `${report.powerbi_connection_id ?? ""}|${report.pbi_workspace_id}|${report.pbi_report_id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return unique.map((report) => {
      const workspace = workspaces.find((w) => w.id === report.collection_id);
      return {
        id: report.id,
        name: report.name,
        collection_id: report.collection_id,
        collection_name: workspace?.name ?? "",
        collection_icon: workspace?.icon ?? null,
        collection_color: workspace?.color ?? null,
        thumbnail_url: report.thumbnail_url ?? null,
        display_type: report.display_type,
      };
    });
  }, [favorites, workspaces]);

  function changeViewMode(mode: ViewMode) {
    setViewMode(mode);
    safeStorage.setItem(HOME_VIEW_MODE_KEY, mode);
  }

  // Busca de novo as listas (depois de editar, excluir ou mudar a miniatura de um relatorio)
  function loadLists(isCancelled: () => boolean = () => false) {
    return Promise.all([homeApi.listReports(), homeApi.listRecommendedReports(), homeApi.listRecentReports()])
      .then(([all, rec, recentList]) => {
        if (isCancelled()) return;
        setReports(all);
        setRecommended(rec);
        setRecent(recentList);
      })
      .catch(() => {
        if (!isCancelled()) showToast("Não foi possível carregar os dados da página inicial.", "error");
      })
      .finally(() => {
        if (!isCancelled()) setLoading(false);
      });
  }

  useEffect(() => {
    let cancelled = false;
    loadLists(() => cancelled);
    // Falhar aqui nao atrapalha a tela inicial: a aba so aparece quando ha relatorios compartilhados
    reportAccessApi
      .listSharedWithMe()
      .then((list) => {
        if (!cancelled) setShared(Array.isArray(list) ? list : []);
      })
      .catch(() => {});
    // O envio por e-mail so aparece com o servidor de e-mail configurado; consulta uma vez, e so para quem pode exportar
    if (access.canInAny("relatorio.exportar")) {
      emailApi
        .getEmailStatus()
        .then((status) => {
          if (!cancelled) setEmailConfigured(status.configured);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Editar, enviar e trocar a miniatura precisam do relatorio completo, que a lista da tela inicial nao traz
  async function startWithFullReport(entry: HomeReportEntry, kind: "edit" | "email" | "thumbnail") {
    try {
      const full = await reportsApi.getReport(entry.collection_id, entry.id);
      if (kind === "edit") setEditingReport(full);
      else if (kind === "email") setEmailingReport(full);
      else setThumbnailReport(full);
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível abrir o relatório.", "error");
    }
  }

  function handleAction(action: HomeReportAction, entry: HomeReportEntry) {
    if (action === "favorite") toggleFavorite(entry.id);
    else if (action === "access") setAccessEntry(entry);
    else if (action === "delete") setDeletingEntry(entry);
    else startWithFullReport(entry, action);
  }

  async function confirmDelete() {
    const entry = deletingEntry;
    setDeletingEntry(null);
    if (!entry) return;
    try {
      await reportsApi.deleteReport(entry.collection_id, entry.id);
      showToast("Relatório excluído.");
      loadLists();
    } catch (err) {
      showToast(extractErrorMessage(err) || "Não foi possível excluir o relatório.", "error");
    }
  }

  function renderMenu(entry: HomeReportEntry) {
    return (
      <HomeReportMenu
        entry={entry}
        isFavorite={favoriteIds.has(entry.id)}
        emailConfigured={emailConfigured}
        onAction={handleAction}
      />
    );
  }

  function openReport(entry: { id: number; collection_id: number }) {
    navigate(`/collection/${entry.collection_id}/report/${entry.id}`);
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div className="settings-tabs">
          {TABS.filter((t) => t.key !== "shared" || shared.length > 0).map((t) => (
            <button
              key={t.key}
              className={`settings-tab ${tab === t.key ? "settings-tab-active" : ""}`}
              onClick={() => setTab(t.key)}
            >
              <span className="material-symbols-outlined" style={{ fontSize: 18 }} aria-hidden="true">
                {t.icon}
              </span>
              {t.label}
            </button>
          ))}
        </div>
        <ViewModeToggle viewMode={viewMode} onChange={changeViewMode} />
      </div>

      {loading ? (
        <SkeletonList count={4} />
      ) : (
        <>
          {tab === "reports" && (
            <div>
              <p style={{ color: "var(--color-text-muted)", fontSize: 14, margin: "0 0 16px" }}>
                Relatórios das coleções que você tem acesso.
              </p>
              {reports.length === 0 ? (
                <p style={{ color: "var(--color-text-muted)" }}>Nenhum relatório disponível.</p>
              ) : (
                <>
                  <ListFilter
                    value={reportFilter}
                    onChange={setReportFilter}
                    total={reports.length}
                    resultCount={visibleReports.length}
                  />
                  <ReportEntryList
                    entries={visibleReports}
                    emptyMessage={`Nenhum relatório encontrado para "${reportFilter.trim()}".`}
                    viewMode={viewMode}
                    onOpen={openReport}
                    renderMenu={renderMenu}
                  />
                </>
              )}
            </div>
          )}

          {tab === "recommended" && (
            <ReportEntryList
              entries={recommended}
              emptyMessage="Nenhuma recomendação no momento."
              viewMode={viewMode}
              onOpen={openReport}
              renderMenu={renderMenu}
            />
          )}

          {tab === "recent" && (
            <ReportEntryList
              entries={recent}
              emptyMessage="Você ainda não abriu nenhum relatório."
              viewMode={viewMode}
              onOpen={openReport}
              renderMenu={renderMenu}
            />
          )}

          {tab === "favorites" && (
            <ReportEntryList
              entries={favoriteEntries}
              emptyMessage="Você ainda não favoritou nenhum relatório."
              viewMode={viewMode}
              onOpen={openReport}
              renderMenu={renderMenu}
            />
          )}

          {tab === "shared" && (
            <div key={viewMode} className={`view-mode-fade ${viewMode === "icon" ? "settings-grid" : ""}`} style={viewMode === "list" ? { display: "flex", flexDirection: "column", gap: 8 } : undefined}>
              {shared.length === 0 ? (
                <p style={{ color: "var(--color-text-muted)", fontSize: 14 }}>Nenhum relatório foi compartilhado com você.</p>
              ) : (
                shared.map((report) => (
                  <button
                    key={report.id}
                    className="card home-collection-item"
                    onClick={() => openReport(report)}
                  >
                    <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                      <div style={{ fontWeight: 700 }}>{report.name}</div>
                      <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>Compartilhado com você</div>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}
        </>
      )}

      {editingReport && (
        <NewReportForm
          key={editingReport.id}
          editingReport={editingReport}
          onCreated={() => {
            loadLists();
            showToast("Relatório atualizado.");
          }}
          onClose={() => setEditingReport(null)}
        />
      )}

      {emailingReport && (
        <SendReportEmailModal
          key={emailingReport.id}
          report={emailingReport}
          workspaceId={emailingReport.collection_id}
          defaultEmail={user?.email ?? ""}
          onClose={() => setEmailingReport(null)}
        />
      )}

      {thumbnailReport && (
        <ThumbnailPickerModal
          key={thumbnailReport.id}
          report={thumbnailReport}
          workspaceId={thumbnailReport.collection_id}
          onDone={() => {
            setThumbnailReport(null);
            loadLists();
            showToast("Miniatura atualizada.");
          }}
          onClose={() => setThumbnailReport(null)}
        />
      )}

      {accessEntry && (
        <PermissionsPanel kind="report" itemId={accessEntry.id} itemName={accessEntry.name} onClose={() => setAccessEntry(null)} />
      )}

      {deletingEntry && (
        <ConfirmDialog
          title="Excluir relatório"
          message="Tem certeza que deseja excluir este relatório?"
          confirmLabel="Excluir"
          onConfirm={confirmDelete}
          onCancel={() => setDeletingEntry(null)}
        />
      )}
    </div>
  );
}
