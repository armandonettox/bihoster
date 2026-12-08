import { api } from "./client";

/** "ver" inclui utilizar (abrir o painel, ver o codigo, desconectar); "modificar" inclui ver. */
export type TvLevel = "ver" | "modificar";
export type TvItemKind = "report_page" | "image" | "youtube";

export interface TvSummary {
  id: number;
  name: string;
  level: TvLevel;
  items_count: number;
  total_seconds: number;
  /** Vazio = a TV fica conectada para sempre */
  session_hours: number | null;
  /** De quantos em quantos minutos a TV atualiza os dados dos relatorios; vazio = nao atualiza sozinha */
  refresh_minutes: number | null;
  online: boolean;
  /** "live" = em exibicao agora, "silent" = ja conectou mas esta sem sinal, "never" = nunca foi conectada */
  status: TvStatus;
  online_devices: number;
  devices_count: number;
  last_seen_at: string | null;
}

export type TvStatus = "live" | "silent" | "never";

/** Um aparelho conectado a uma TV (cada vez que alguem digita o codigo em /painel nasce um). */
export interface TvDevice {
  id: number;
  label: string;
  connected_at: string | null;
  last_seen_at: string | null;
  online: boolean;
  /** O item que o aparelho esta mostrando agora (so com o aparelho em exibicao) */
  current_item_id?: number | null;
  /** O video que mantem a TV acordada: "playing" (tocando) ou "blocked" (a TV recusou); vazio se a versao do painel nao informa */
  keep_awake?: "playing" | "blocked" | null;
}

export interface TvItem {
  id: number;
  kind: TvItemKind;
  seconds: number;
  report_id: number | null;
  report_name: string | null;
  collection_name: string | null;
  page_name: string | null;
  image_url: string | null;
  video_id: string | null;
  sound: boolean;
  /** Relatorio com RLS: a funcao de seguranca que a TV usa */
  rls_role?: string | null;
  /** Pagina de relatorio: "image" = a imagem baixada do Power BI, "live" = o relatorio ao vivo */
  display_mode?: TvDisplayMode | null;
  /** No modo imagem: "ready" (ha imagem), "pending" (ainda sendo baixada) ou "failed" (nunca conseguiu baixar) */
  image_state?: "ready" | "pending" | "failed" | null;
  image_updated_at?: string | null;
  /** O ultimo motivo de falha ao baixar; se ja ha uma imagem, ela continua na TV */
  image_error?: string | null;
}

export type TvDisplayMode = "image" | "live";

export interface TvDetail extends TvSummary {
  items: TvItem[];
  devices: TvDevice[];
}

/** Um item para salvar: a lista inteira vai de uma vez, na ordem em que deve passar. */
export interface TvItemInput {
  kind: TvItemKind;
  seconds: number;
  report_id?: number | null;
  page_name?: string | null;
  image_url?: string | null;
  video_url?: string | null;
  sound?: boolean;
  rls_role?: string | null;
  /** So nas paginas de relatorio; vazio vale "image" */
  display_mode?: TvDisplayMode;
}

export interface TvCode {
  code: string;
  expires_in_seconds: number;
  step_seconds: number;
}

export interface TvGrant {
  user_id: number | null;
  group_id: number | null;
  name: string;
  level: TvLevel;
}

export interface TvGrantInput {
  user_id?: number | null;
  group_id?: number | null;
  level: TvLevel;
}

export interface TvPerson {
  id: number;
  name: string;
  email: string | null;
}

export interface TvReportChoice {
  id: number;
  name: string;
  collection_id: number;
  collection_name: string;
}

export interface TvPageChoice {
  name: string;
  title: string;
}

/** O endereco fixo que toda TV abre (/painel): quem diz de qual TV e e o codigo digitado. */
export function tvPanelUrl(): string {
  return `${window.location.origin}/painel`;
}

export async function listTvs(): Promise<TvSummary[]> {
  const { data } = await api.get("/tvs");
  return data;
}

export async function createTv(name: string): Promise<TvDetail> {
  const { data } = await api.post("/tvs", { name });
  return data;
}

export async function getTv(id: number): Promise<TvDetail> {
  const { data } = await api.get(`/tvs/${id}`);
  return data;
}

export async function updateTv(id: number, changes: { name?: string; session_hours?: number | null; refresh_minutes?: number | null }): Promise<TvDetail> {
  const { data } = await api.put(`/tvs/${id}`, changes);
  return data;
}

export async function deleteTv(id: number): Promise<void> {
  await api.delete(`/tvs/${id}`);
}

export async function replaceTvItems(id: number, items: TvItemInput[]): Promise<TvDetail> {
  const { data } = await api.put(`/tvs/${id}/items`, { items });
  return data;
}

/** "Atualizar agora": o servidor baixa de novo a imagem da pagina, em segundo plano. */
export async function refreshTvItemImage(tvId: number, itemId: number): Promise<void> {
  await api.post(`/tvs/${tvId}/items/${itemId}/refresh-image`);
}

export async function uploadTvImage(id: number, file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  const { data } = await api.post(`/tvs/${id}/image`, form);
  return data.image_url;
}

export async function getTvCode(id: number): Promise<TvCode> {
  const { data } = await api.get(`/tvs/${id}/code`);
  return data;
}

export async function disconnectTv(id: number): Promise<void> {
  await api.post(`/tvs/${id}/disconnect`);
}

const previewShots = new Map<string, { version: string; url: string }>();

/** A imagem real de uma pagina de relatorio, para a previa do cadastro. Vem com o login de quem olha e so chega se a pessoa
 * ve o relatorio (e tem a funcao, se for com RLS); guarda por versao para nao baixar de novo a cada conferencia. */
export async function fetchTvItemPreview(tvId: number, itemId: number, version: string): Promise<string> {
  const key = `${tvId}:${itemId}`;
  const cached = previewShots.get(key);
  if (cached && cached.version === version) return cached.url;
  const { data } = await api.get(`/tvs/${tvId}/items/${itemId}/image`, { responseType: "blob" });
  const url = URL.createObjectURL(data);
  if (cached) setTimeout(() => URL.revokeObjectURL(cached.url), 60_000);
  previewShots.set(key, { version, url });
  return url;
}

/** Desconecta so um aparelho: ele precisa do codigo de novo, os outros seguem. */
export async function disconnectTvDevice(tvId: number, deviceId: number): Promise<void> {
  await api.delete(`/tvs/${tvId}/devices/${deviceId}`);
}

export async function getTvGrants(id: number): Promise<TvGrant[]> {
  const { data } = await api.get(`/tvs/${id}/grants`);
  return data;
}

export async function replaceTvGrants(id: number, grants: TvGrantInput[]): Promise<TvGrant[]> {
  const { data } = await api.put(`/tvs/${id}/grants`, { grants });
  return data;
}

export async function listTvPeople(): Promise<{ users: TvPerson[]; groups: TvPerson[] }> {
  const { data } = await api.get("/tvs/people");
  return data;
}

export async function listTvReports(): Promise<TvReportChoice[]> {
  const { data } = await api.get("/tvs/available-reports");
  return data;
}

export async function listTvReportPages(reportId: number): Promise<TvPageChoice[]> {
  const { data } = await api.get(`/tvs/report-pages/${reportId}`);
  return data;
}

/** Para a tela de montar a TV: o relatorio tem RLS, a chave geral esta ligada e quais funcoes a pessoa tem nele. */
export interface ReportRlsInfo {
  rls: boolean;
  switch_on: boolean;
  roles: string[];
}

export async function getReportRls(reportId: number): Promise<ReportRlsInfo> {
  const { data } = await api.get(`/tvs/report-rls/${reportId}`);
  return data;
}

