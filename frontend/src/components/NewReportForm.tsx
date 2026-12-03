import { useEffect, useState, type FormEvent } from "react";
import * as reportsApi from "../api/reports";
import type { DisplayType, Report } from "../api/reports";
import * as powerbiApi from "../api/powerbi";
import type { PowerBIWorkspace, PowerBIReportSummary, PowerBIPage } from "../api/powerbi";
import * as powerbiConnectionsApi from "../api/powerbiConnections";
import type { PowerBIConnection } from "../api/powerbiConnections";
import { useAccess } from "../context/AccessContext";
import { useWorkspace } from "../context/WorkspaceContext";
import { extractErrorMessage } from "../api/client";
import Modal from "./Modal";
import MultiSelect from "./MultiSelect";
import MultiSelectDropdown from "./MultiSelectDropdown";

const DISPLAY_TYPE_OPTIONS: { key: DisplayType; label: string; hint: string }[] = [
  { key: "relatorio", label: "Relatorio", hint: "Aparece na lista, um relatorio expandido por vez." },
  { key: "painel", label: "Painel", hint: "Aparece numa grade, junto com os outros do painel." },
  { key: "apresentacao", label: "Apresentacao", hint: "Navegacao manual entre os relatorios da apresentacao." },
];

export default function NewReportForm({
  editingReport,
  onCreated,
  onClose,
}: {
  editingReport?: Report | null;
  onCreated: () => void;
  onClose: () => void;
}) {
  const { currentWorkspace, workspaces } = useWorkspace();
  const access = useAccess();
  // Coleções em que o relatorio aparece (so na edicao, e so para quem pode publicar relatorios em alguma coleção)
  const canChooseFolders = !!editingReport && access.canInAny("relatorio.publicar");
  const [folderIds, setFolderIds] = useState<string[]>([]);
  const [initialFolderIds, setInitialFolderIds] = useState<string[]>([]);
  const [name, setName] = useState(editingReport?.name || "");
  const [connections, setConnections] = useState<PowerBIConnection[]>([]);
  const [connectionId, setConnectionId] = useState<number | "">(editingReport?.powerbi_connection_id || "");
  const [pbiWorkspaces, setPbiWorkspaces] = useState<PowerBIWorkspace[]>([]);
  const [pbiWorkspaceId, setPbiWorkspaceId] = useState(editingReport?.pbi_workspace_id || "");
  const [pbiReports, setPbiReports] = useState<PowerBIReportSummary[]>([]);
  const [pbiReportId, setPbiReportId] = useState(editingReport?.pbi_report_id || "");
  const [datasetId, setDatasetId] = useState(editingReport?.pbi_dataset_id || "");
  const [pages, setPages] = useState<PowerBIPage[]>([]);
  const [pageNames, setPageNames] = useState<string[]>(editingReport?.pbi_page_names ?? []);
  const [displayType, setDisplayType] = useState<DisplayType>(editingReport?.display_type || "relatorio");
  const [showFilterPane, setShowFilterPane] = useState(editingReport?.show_filter_pane ?? false);
  const [showPageNav, setShowPageNav] = useState(editingReport?.show_page_nav ?? false);
  const [showVisualHeader, setShowVisualHeader] = useState(editingReport?.show_visual_header ?? false);
  const [loadingConnections, setLoadingConnections] = useState(true);
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(false);
  const [loadingReports, setLoadingReports] = useState(false);
  const [loadingPages, setLoadingPages] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    powerbiConnectionsApi
      .listConnections()
      .then(setConnections)
      .catch((err) => {
        setCatalogError(
          extractErrorMessage(err) ||
            "Não foi possível listar as contas do Power BI. Peca a um administrador para configurar em Administração > Geral."
        );
      })
      .finally(() => setLoadingConnections(false));
  }, []);

  useEffect(() => {
    if (!connectionId) {
      setPbiWorkspaces([]);
      return;
    }
    let cancelled = false;
    setLoadingWorkspaces(true);
    powerbiApi
      .listPowerBIWorkspaces(connectionId)
      .then((data) => {
        // Ignora resposta de uma conta antiga que chegou depois de trocarmos pra outra --
        // sem isso o dropdown podia mostrar workspaces da conta errada.
        if (!cancelled) setPbiWorkspaces(data);
      })
      .catch((err) => {
        if (!cancelled) setCatalogError(extractErrorMessage(err) || "Não foi possível conectar a essa conta do Power BI.");
      })
      .finally(() => {
        if (!cancelled) setLoadingWorkspaces(false);
      });
    return () => {
      cancelled = true;
    };
  }, [connectionId]);

  useEffect(() => {
    if (!connectionId || !pbiWorkspaceId) {
      setPbiReports([]);
      return;
    }
    let cancelled = false;
    setLoadingReports(true);
    powerbiApi
      .listPowerBIReports(connectionId, pbiWorkspaceId)
      .then((data) => {
        if (!cancelled) setPbiReports(data);
      })
      .catch((err) => {
        if (!cancelled) setCatalogError(extractErrorMessage(err) || "Não foi possível listar os relatorios.");
      })
      .finally(() => {
        if (!cancelled) setLoadingReports(false);
      });
    return () => {
      cancelled = true;
    };
  }, [connectionId, pbiWorkspaceId]);

  useEffect(() => {
    if (!connectionId || !pbiWorkspaceId || !pbiReportId) {
      setPages([]);
      return;
    }
    let cancelled = false;
    setLoadingPages(true);
    powerbiApi
      .listPowerBIPages(connectionId, pbiWorkspaceId, pbiReportId)
      .then((data) => {
        if (!cancelled) setPages(data);
      })
      .catch((err) => {
        if (!cancelled) setCatalogError(extractErrorMessage(err) || "Não foi possível listar as abas do relatorio.");
      })
      .finally(() => {
        if (!cancelled) setLoadingPages(false);
      });
    return () => {
      cancelled = true;
    };
  }, [connectionId, pbiWorkspaceId, pbiReportId]);

  function handleSelectReport(reportId: string) {
    setPbiReportId(reportId);
    setPageNames([]);
    const report = pbiReports.find((r) => r.id === reportId);
    setDatasetId(report?.dataset_id || "");
    if (!name) setName(report?.name || "");
  }

  useEffect(() => {
    if (!canChooseFolders || !currentWorkspace || !editingReport) return;
    let cancelled = false;
    (async () => {
      try {
        const folders = await reportsApi.getReportFolders(currentWorkspace.id, editingReport.id);
        const ids = folders.collection_ids.map(String);
        if (!cancelled) {
          setFolderIds(ids);
          setInitialFolderIds(ids);
        }
      } catch {
        // Sem as coleções o formulario continua servindo para o resto; o campo so nao aparece preenchido
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canChooseFolders, currentWorkspace, editingReport]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!currentWorkspace || !connectionId) return;
    setError(null);
    setLoading(true);
    try {
      const input = {
        name,
        powerbi_connection_id: connectionId,
        pbi_workspace_id: pbiWorkspaceId,
        pbi_report_id: pbiReportId,
        pbi_dataset_id: datasetId || null,
        pbi_page_names: pageNames,
        display_type: displayType,
        show_filter_pane: showFilterPane,
        show_page_nav: showPageNav,
        show_visual_header: showVisualHeader,
      };
      if (editingReport) {
        await reportsApi.updateReport(currentWorkspace.id, editingReport.id, input);
        const foldersChanged = folderIds.length !== initialFolderIds.length || folderIds.some((id) => !initialFolderIds.includes(id));
        if (canChooseFolders && foldersChanged) {
          await reportsApi.setReportFolders(currentWorkspace.id, editingReport.id, folderIds.map(Number));
        }
      } else {
        await reportsApi.createReport(currentWorkspace.id, input);
      }
      onCreated();
      onClose();
    } catch (err: any) {
      setError(extractErrorMessage(err) || "Não foi possível salvar o relatorio.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal title={editingReport ? "Editar relatorio" : "Adicionar relatorio"} onClose={onClose}>
      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {catalogError ? (
          <p className="auth-error">{catalogError}</p>
        ) : loadingConnections ? (
          <p style={{ fontSize: 13, color: "var(--color-text-muted)" }}>Carregando contas do Power BI...</p>
        ) : connections.length === 0 ? (
          <p className="auth-error">
            Nenhuma conta do Power BI configurada. Peca a um administrador para adicionar uma em
            Administração {`>`} Geral.
          </p>
        ) : (
          <>
            <label className="field">
              Conta do Power BI
              <select
                className="input"
                value={connectionId}
                onChange={(e) => {
                  setConnectionId(e.target.value ? Number(e.target.value) : "");
                  setPbiWorkspaceId("");
                  setPbiReportId("");
                  setDatasetId("");
                }}
                required
              >
                <option value="">Selecione uma conta</option>
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>

            {connectionId && (
              <label className="field">
                Workspace do Power BI
                <select
                  className="input"
                  value={pbiWorkspaceId}
                  onChange={(e) => {
                    setPbiWorkspaceId(e.target.value);
                    setPbiReportId("");
                    setDatasetId("");
                  }}
                  disabled={loadingWorkspaces}
                  required
                >
                  <option value="">{loadingWorkspaces ? "Carregando..." : "Selecione um workspace"}</option>
                  {pbiWorkspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {pbiWorkspaceId && (
              <label className="field">
                Relatorio publicado
                <select
                  className="input"
                  value={pbiReportId}
                  onChange={(e) => handleSelectReport(e.target.value)}
                  disabled={loadingReports}
                  required
                >
                  <option value="">{loadingReports ? "Carregando..." : "Selecione um relatorio"}</option>
                  {pbiReports.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                {!loadingReports && pbiReports.length === 0 && (
                  <span style={{ fontWeight: 400, fontSize: 12 }}>Nenhum relatorio publicado nesse workspace.</span>
                )}
              </label>
            )}

            {pbiReportId && (
              <div className="field">
                Abas a exibir
                <MultiSelectDropdown
                  ariaLabel="Abas a exibir"
                  options={pages.map((p) => ({ value: p.name, label: p.display_name }))}
                  selected={pageNames}
                  onChange={setPageNames}
                  placeholder={loadingPages ? "Carregando..." : "Relatorio inteiro (todas as abas)"}
                  disabled={loadingPages}
                />
                <span style={{ fontWeight: 400, fontSize: 12 }}>
                  Marque as abas que devem aparecer. Com uma so, ela aparece sozinha; com varias, aparece uma
                  barra pra trocar entre elas. Sem nenhuma marcada, o relatorio inteiro e exibido.
                </span>
              </div>
            )}
          </>
        )}

        <label className="field">
          Nome na colecao
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
        </label>

        <label className="field">
          Onde exibir nesta colecao
          <select className="input" value={displayType} onChange={(e) => setDisplayType(e.target.value as DisplayType)}>
            {DISPLAY_TYPE_OPTIONS.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
          <span style={{ fontWeight: 400, fontSize: 12 }}>
            {DISPLAY_TYPE_OPTIONS.find((opt) => opt.key === displayType)?.hint}
          </span>
        </label>

        {canChooseFolders && (
          <div className="field" style={{ gap: 6 }}>
            Aparece em
            <MultiSelect
              label="Coleções do relatório"
              options={workspaces
                .filter((w) => access.canIn("relatorio.publicar", w.id) || folderIds.includes(String(w.id)))
                .map((w) => ({ value: String(w.id), label: w.name }))}
              selected={folderIds}
              onChange={setFolderIds}
              emptyLabel="Nenhuma coleção (volta para a Raiz)"
            />
            <span style={{ fontWeight: 400, fontSize: 12 }}>
              O mesmo relatório pode aparecer em várias coleções sem ser cadastrado de novo. Tirar de todas as coleções o devolve para a
              Raiz; ele não é apagado.
            </span>
          </div>
        )}

        <div className="field" style={{ gap: 6 }}>
          Opcoes do iframe
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 400, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={showFilterPane}
              onChange={(e) => setShowFilterPane(e.target.checked)}
            />
            Mostrar painel de filtros lateral
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 400, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={showPageNav}
              onChange={(e) => setShowPageNav(e.target.checked)}
            />
            Mostrar barra de navegacao de paginas
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 400, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={showVisualHeader}
              onChange={(e) => setShowVisualHeader(e.target.checked)}
            />
            Habilitar menu dos visuais (exportar dados, modo foco, classificar, mostrar como tabela)
          </label>
        </div>

        {error && <p className="auth-error">{error}</p>}
        <div style={{ display: "flex", gap: 8 }}>
          <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={loading || !!catalogError}>
            {loading ? "Salvando..." : "Salvar"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancelar
          </button>
        </div>
      </form>
    </Modal>
  );
}
