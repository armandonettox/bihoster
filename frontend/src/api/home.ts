import { api } from "./client";

/** Um relatorio da tela inicial. A colecao e uma coleção que a pessoa acessa e e por ela que o relatorio se abre. */
export interface HomeReportEntry {
  id: number;
  name: string;
  collection_id: number;
  collection_name: string;
  collection_icon: string | null;
  collection_color: string | null;
  thumbnail_url: string | null;
  display_type: string;
}

export async function recordCollectionView(workspaceId: number): Promise<void> {
  await api.post(`/home/collections/${workspaceId}/view`);
}

/** Todos os relatorios que a pessoa ve pelo acesso as colecoes */
export async function listReports(): Promise<HomeReportEntry[]> {
  const { data } = await api.get("/home/reports");
  return data;
}

/** Os relatorios que a pessoa abriu por ultimo */
export async function listRecentReports(): Promise<HomeReportEntry[]> {
  const { data } = await api.get("/home/recent");
  return data;
}

/** Os mais abertos nos ultimos 30 dias entre os que a pessoa ve */
export async function listRecommendedReports(): Promise<HomeReportEntry[]> {
  const { data } = await api.get("/home/recommended");
  return data;
}
