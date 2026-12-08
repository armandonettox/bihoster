import { api } from "./client";

/** NONE = sem anexo (o e-mail leva só o texto, o link e a prévia, se pedidos) */
export type SubscriptionFormat = "PDF" | "PNG" | "PPTX" | "NONE";

/** weekly = dias da semana e horarios; monthly = um dia do mes; after_refresh = depois de cada atualizacao de dados do modelo */
export type ServerFrequency = "weekly" | "monthly" | "after_refresh";

export interface Subscription {
  id: number;
  report_id: number;
  report_name: string;
  collection_id: number;
  collection_name: string | null;
  name: string | null;
  recipients: string[];
  format: SubscriptionFormat;
  frequency: ServerFrequency;
  /** 0 = segunda ... 6 = domingo (vazio fora do "weekly") */
  days: number[];
  times: string[];
  /** Dia do mes de 1 a 31 (so "monthly"); mes mais curto envia no ultimo dia */
  month_day: number | null;
  schedule_text: string;
  timezone: string;
  start_date: string | null;
  end_date: string | null;
  subject: string | null;
  message: string | null;
  page_names: string[];
  /** Botão com o link do relatório no portal e imagem da primeira página no corpo do e-mail */
  include_link: boolean;
  include_preview: boolean;
  /** Resumo escrito pela IA do portal no corpo do e-mail (exige "Usar o chat de IA") */
  include_ai_summary: boolean;
  /** Da "ver o relatorio" aos destinatarios que tem conta no portal */
  grant_view_access: boolean;
  enabled: boolean;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: string | null;
  last_message: string | null;
  consecutive_failures: number;
  created_by_name: string | null;
  created_by_id?: number | null;
  created_at: string | null;
  /** O que quem esta olhando pode fazer com esta assinatura (o servidor decide: so as proprias, ou tambem as de outras pessoas) */
  can_edit?: boolean;
  can_delete?: boolean;
  can_run?: boolean;
}

export interface SubscriptionInput {
  name?: string | null;
  recipients: string[];
  format: SubscriptionFormat;
  frequency?: ServerFrequency;
  days?: number[];
  times?: string[];
  month_day?: number | null;
  /** Fuso IANA. Null ou omitido usa o fuso global das Configuracoes. */
  timezone?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  subject?: string | null;
  message?: string | null;
  /** Paginas a incluir. Vazio = todas as do relatorio. */
  page_names?: string[];
  include_link?: boolean;
  include_preview?: boolean;
  include_ai_summary?: boolean;
  grant_view_access?: boolean;
  enabled?: boolean;
}

export interface SubscriptionRun {
  id: number;
  started_at: string;
  finished_at: string | null;
  /** ok, error ou skipped */
  status: string;
  /** schedule ou manual */
  trigger: string;
  attempts: number;
  message: string | null;
  recipients_count: number;
}

export async function listReportSubscriptions(workspaceId: number, reportId: number): Promise<Subscription[]> {
  const { data } = await api.get(`/workspaces/${workspaceId}/reports/${reportId}/subscriptions`);
  return data;
}

export async function createSubscription(
  workspaceId: number,
  reportId: number,
  input: SubscriptionInput,
): Promise<Subscription> {
  const { data } = await api.post(`/workspaces/${workspaceId}/reports/${reportId}/subscriptions`, input);
  return data;
}

export async function updateSubscription(
  workspaceId: number,
  subscriptionId: number,
  input: Partial<SubscriptionInput>,
): Promise<Subscription> {
  const { data } = await api.put(`/workspaces/${workspaceId}/subscriptions/${subscriptionId}`, input);
  return data;
}

export async function deleteSubscription(workspaceId: number, subscriptionId: number): Promise<void> {
  await api.delete(`/workspaces/${workspaceId}/subscriptions/${subscriptionId}`);
}

/** Dispara o envio agora, em segundo plano. Devolve o id do trabalho (andamento em reportDelivery). */
export async function runSubscriptionNow(workspaceId: number, subscriptionId: number): Promise<string> {
  const { data } = await api.post(`/workspaces/${workspaceId}/subscriptions/${subscriptionId}/run`);
  return data.job_id;
}

export async function listSubscriptionRuns(workspaceId: number, subscriptionId: number): Promise<SubscriptionRun[]> {
  const { data } = await api.get(`/workspaces/${workspaceId}/subscriptions/${subscriptionId}/runs`);
  return data;
}

/** Visao do admin da plataforma: todas as assinaturas de todas as colecoes. */
export async function listAllSubscriptions(): Promise<Subscription[]> {
  const { data } = await api.get("/subscriptions/");
  return data;
}

/** Os relatorios em que a pessoa pode criar uma assinatura (para escolher onde criar a nova). */
export async function listReportsForNewSubscription(): Promise<import("./alerts").ReportChoice[]> {
  const { data } = await api.get("/subscriptions/reports");
  return data;
}
