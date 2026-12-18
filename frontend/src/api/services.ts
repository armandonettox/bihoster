import { api } from "./client";

/** O que quem usa o servico enxerga: nunca traz o endereco interno */
export interface MyService {
  id: number;
  name: string;
  slug: string;
  description?: string | null;
  icon?: string | null;
  open_in_new_tab: boolean;
  url?: string | null;
}

/** A visao do administrador: traz o endereco interno e os caminhos publicos */
export interface AdminService extends MyService {
  upstream_url: string;
  enabled: boolean;
  public_paths: string[];
  created_at?: string | null;
}

export interface ServiceInput {
  name: string;
  slug: string;
  upstream_url: string;
  description?: string | null;
  icon?: string | null;
  open_in_new_tab?: boolean;
  enabled?: boolean;
  public_paths?: string[];
}

/** O endereco (slug) nao muda depois de criado */
export type ServiceUpdateInput = Partial<Omit<ServiceInput, "slug">>;

export async function listMyServices(): Promise<MyService[]> {
  const { data } = await api.get("/services/mine");
  return data;
}

/** O minimo para escolher um servico ao dar acesso: sem o endereco interno. Para quem edita permissoes. */
export interface ServiceOption {
  id: number;
  name: string;
  slug: string;
}

export async function listServiceOptions(search = ""): Promise<ServiceOption[]> {
  const { data } = await api.get("/services/options", { params: { search: search || undefined } });
  return data;
}

export async function listServices(): Promise<AdminService[]> {
  const { data } = await api.get("/services/");
  return data;
}

export async function createService(input: ServiceInput): Promise<AdminService> {
  const { data } = await api.post("/services/", input);
  return data;
}

export async function updateService(id: number, input: ServiceUpdateInput): Promise<AdminService> {
  const { data } = await api.put(`/services/${id}`, input);
  return data;
}

export async function deleteService(id: number): Promise<void> {
  await api.delete(`/services/${id}`);
}

/** Pede o codigo de uso unico para entrar num servico. Devolve a URL do servico com o codigo, para onde o navegador vai. */
export async function authorizeGateway(service: string, state: string, next: string): Promise<string> {
  const { data } = await api.post("/gateway/authorize", { service, state, next });
  return data.url;
}

/** Encerra todas as sessoes de servicos da pessoa (usado ao sair da conta). Recebe o token porque a chamada acontece
 * no mesmo instante em que ele e apagado do navegador. */
export async function revokeGatewaySessions(token?: string): Promise<void> {
  await api.post("/gateway/sessions/revoke", null, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
}
