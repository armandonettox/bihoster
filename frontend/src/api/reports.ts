import { api } from "./client";

export type DisplayType = "relatorio" | "painel" | "apresentacao";

export interface Report {
  id: number;
  collection_id: number;
  name: string;
  powerbi_connection_id: number | null;
  pbi_workspace_id: string;
  pbi_report_id: string;
  pbi_dataset_id: string | null;
  pbi_page_name: string | null;
  /** Abas escolhidas pra exibir (nomes tecnicos). Vazia = relatorio inteiro. */
  pbi_page_names: string[];
  display_type: DisplayType;
  show_filter_pane: boolean;
  show_page_nav: boolean;
  show_visual_header: boolean;
  thumbnail_url?: string | null;
}

export interface ReportPage {
  name: string;
  display_name: string;
}


export interface ReportInput {
  name: string;
  powerbi_connection_id: number;
  pbi_workspace_id: string;
  pbi_report_id: string;
  pbi_dataset_id?: string | null;
  pbi_page_names?: string[];
  display_type?: DisplayType;
  show_filter_pane?: boolean;
  show_page_nav?: boolean;
  show_visual_header?: boolean;
}

export async function listReports(workspaceId: number): Promise<Report[]> {
  const { data } = await api.get(`/workspaces/${workspaceId}/reports/`);
  return data;
}

export async function getReport(workspaceId: number, id: number): Promise<Report> {
  const { data } = await api.get(`/workspaces/${workspaceId}/reports/${id}`);
  return data;
}

export async function createReport(workspaceId: number, input: ReportInput): Promise<Report> {
  const { data } = await api.post(`/workspaces/${workspaceId}/reports/`, input);
  return data;
}

export async function updateReport(workspaceId: number, id: number, input: Partial<ReportInput>): Promise<Report> {
  const { data } = await api.put(`/workspaces/${workspaceId}/reports/${id}`, input);
  return data;
}

export async function deleteReport(workspaceId: number, id: number): Promise<void> {
  await api.delete(`/workspaces/${workspaceId}/reports/${id}`);
}

export interface EmbedConfig {
  report_id: string;
  embed_url: string;
  access_token: string;
  page_name: string | null;
  /** Abas escolhidas pra exibir; ausente em backend de versao antiga. Vazia = relatorio inteiro. */
  page_names?: string[];
  /** Quando o embed token expira (ISO UTC com Z); null se o backend for de uma versao antiga */
  expires_at?: string | null;
  show_filter_pane: boolean;
  show_page_nav: boolean;
  show_visual_header?: boolean;
}

export async function getEmbedConfig(workspaceId: number, reportId: number): Promise<EmbedConfig> {
  const { data } = await api.get(`/workspaces/${workspaceId}/powerbi/reports/${reportId}/embed`);
  return data;
}

export interface RefreshInfo {
  /** Fim da ultima atualizacao concluida */
  last_refresh: string | null;
  next_refresh: string | null;
  /** Status da tentativa mais recente: Completed, Failed, Unknown (em andamento), Disabled... */
  last_status?: string | null;
}

/** Ultima e proxima atualizacao de todos os relatorios da colecao, numa chamada so. A chave do
 * resultado e o id do relatorio (como texto). */
export async function getCollectionRefreshInfo(workspaceId: number): Promise<Record<string, RefreshInfo>> {
  const { data } = await api.get(`/workspaces/${workspaceId}/powerbi/refresh-info`);
  return data;
}

export interface VisualOffsets {
  /** false quando o servidor nao conseguiu ler a definicao do relatorio (sem permissao no Fabric, por exemplo) */
  available: boolean;
  /** nome tecnico da pagina -> nome do visual -> deslocamento do grupo (so visuais dentro de grupos) */
  pages: Record<string, Record<string, { dx: number; dy: number }>>;
}

/** Deslocamento dos visuais dentro de grupos, para o destaque do visual cair no lugar certo. */
export async function getVisualOffsets(workspaceId: number, reportId: number): Promise<VisualOffsets> {
  const { data } = await api.get(`/workspaces/${workspaceId}/powerbi/reports/${reportId}/visual-offsets`);
  return data;
}

export async function getReportPages(workspaceId: number, reportId: number): Promise<ReportPage[]> {
  const { data } = await api.get(`/workspaces/${workspaceId}/reports/${reportId}/pages`);
  return data;
}

export interface ThumbnailJobStatus {
  status: string;
  message: string;
  progress: number;
}

export async function refreshThumbnail(workspaceId: number, reportId: number, pageName?: string | null): Promise<{ job_id: string }> {
  const { data } = await api.post(`/workspaces/${workspaceId}/reports/${reportId}/thumbnail`, { page_name: pageName ?? null });
  return data;
}

export async function getThumbnailJobStatus(workspaceId: number, reportId: number, jobId: string): Promise<ThumbnailJobStatus> {
  const { data } = await api.get(`/workspaces/${workspaceId}/reports/${reportId}/thumbnail/jobs/${jobId}`);
  return data;
}

export async function clearThumbnail(workspaceId: number, reportId: number): Promise<Report> {
  const { data } = await api.delete(`/workspaces/${workspaceId}/reports/${reportId}/thumbnail`);
  return data;
}

/** Sobe ou desce um relatorio dentro da propria secao. Devolve a lista da colecao ja reordenada. */
export async function moveReport(
  workspaceId: number,
  reportId: number,
  direction: "up" | "down",
): Promise<Report[]> {
  const { data } = await api.post(`/workspaces/${workspaceId}/reports/${reportId}/move`, { direction });
  return data;
}

export interface ReportFolders {
  /** A colecao do relatorio primeiro, depois as outras coleções em que ele aparece */
  collection_ids: number[];
  /** Ainda na Raiz (nao publicado em nenhuma coleção) */
  in_root: boolean;
}

export async function getReportFolders(workspaceId: number, reportId: number): Promise<ReportFolders> {
  const { data } = await api.get(`/workspaces/${workspaceId}/reports/${reportId}/folders`);
  return data;
}

/** Define em quais coleções o relatorio aparece, sem cadastra-lo de novo. Lista vazia devolve o relatorio para a Raiz. */
export async function setReportFolders(workspaceId: number, reportId: number, collectionIds: number[]): Promise<ReportFolders> {
  const { data } = await api.put(`/workspaces/${workspaceId}/reports/${reportId}/folders`, { collection_ids: collectionIds });
  return data;
}
