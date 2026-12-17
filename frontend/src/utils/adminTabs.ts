export type AdminTab = "general" | "brand" | "auth" | "email" | "ai" | "updates" | "cache" | "services";

/** As abas da Administracao (com o icone, um nome de Material Symbols) e os itens que mostram cada uma: aparece para quem tem ao menos um deles. A aba de IA aparece
 * com qualquer item de gerencia da IA. A aba `adminOnly` e so do administrador da plataforma (as rotas dela nao tem permissao propria).
 * O servidor protege cada rota de qualquer jeito; aqui e so o que a pessoa ve. */
export const ADMIN_TABS: { key: AdminTab; label: string; icon: string; keys: string[]; adminOnly?: boolean }[] = [
  { key: "general", icon: "settings", label: "Geral", keys: ["sistema.geral"] },
  { key: "brand", icon: "palette", label: "Marca", keys: ["sistema.marca"] },
  { key: "auth", icon: "lock", label: "Autenticação", keys: ["sistema.autenticacao"] },
  { key: "email", icon: "mail", label: "E-mail", keys: ["sistema.email"] },
  { key: "ai", icon: "smart_toy", label: "IA", keys: ["ia.chaves", "ia.modelos", "ia.bloqueios", "ia.registro", "ia.consumo"] },
  { key: "updates", icon: "system_update", label: "Atualizações", keys: ["sistema.versao"] },
  { key: "cache", icon: "speed", label: "Cache e capacidade", keys: ["sistema.cache"] },
  { key: "services", icon: "hub", label: "Serviços", keys: [], adminOnly: true },
];

/** A pessoa ve esta aba da Administracao? */
export function canSeeAdminTab(tab: { keys: string[]; adminOnly?: boolean }, access: { isAdmin: boolean; canAny: (...keys: string[]) => boolean }): boolean {
  return tab.adminOnly ? access.isAdmin : access.canAny(...tab.keys);
}

/** Os itens que abrem Gerenciar usuarios (pessoas, grupos e permissoes), que fica fora da Administracao */
export const USERS_AREA_KEYS: string[] = ["membros.ver", "grupos.ver"];

/** Os itens que abrem a pagina de Colecoes, que fica fora da Administracao: ver todas as colecoes ou criar colecao
 * (quem so cria ve as que acessa e tem o botao de nova colecao) */
export const COLLECTIONS_AREA_KEYS: string[] = ["colecao.todas", "colecao.criar"];

/** O item que abre a pagina de Assinaturas (a visao de todas as assinaturas), que fica fora da Administracao */
export const SUBSCRIPTIONS_AREA_KEYS: string[] = ["assinatura.todas"];

/** O item que abre a pagina de Alertas (a visao de todos os alertas), que fica fora da Administracao */
export const ALERTS_AREA_KEYS: string[] = ["alerta.todas"];

/** Os itens que abrem o modulo Relatorios (workspaces do tenant, relatorios e modelos), fora da Administracao. Une o antigo
 * Catalogo e a tela de acessos aos relatorios. Quem so recebeu itens soltos tambem entra (ver `hasItemGrants`). */
export const REPORTS_AREA_KEYS: string[] = [
  "relatorio.catalogo",
  "modelo.catalogo",
  "modelo.seguranca",
  "permissoes.editar",
  "membros.ver",
  "grupos.ver",
];

/** Todos os itens que abrem alguma aba da Administracao (para saber se a pessoa tem algo a administrar) */
export const ADMIN_AREA_KEYS: string[] = ADMIN_TABS.flatMap((tab) => tab.keys);
