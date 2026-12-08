import axios from "axios";
import type { EmbedConfig } from "./reports";
import { safeStorage } from "../utils/safeStorage";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8000";

// Cliente proprio, sem os interceptadores do app: a TV nao e uma pessoa logada. Um 401 aqui significa "conexao da TV
// encerrada" e nunca pode apagar o token de uma pessoa nem mandar para a tela de login.
const player = axios.create({ baseURL: `${API_URL}/tv-player` });

export interface PlayerItem {
  id: number;
  report_id: number | null;
  kind: "report_page" | "image" | "youtube";
  seconds: number;
  report_name: string | null;
  page_name: string | null;
  image_url: string | null;
  video_id: string | null;
  sound: boolean;
  /** Pagina de relatorio: "image" mostra a imagem baixada do Power BI, "live" abre o relatorio ao vivo (itens antigos). */
  display_mode?: "image" | "live" | null;
  /** No modo imagem: muda a cada imagem nova; vazio = a imagem ainda nao existe. */
  image_version?: string | null;
}

export interface Playlist {
  name: string;
  refresh_minutes?: number | null;
  items: PlayerItem[];
}

// A pagina fixa /painel guarda um token so por aparelho: quem diz de qual TV e e o codigo digitado
const TOKEN_KEY = "tv_token";
const legacyKey = (secret: string) => `tv_token_${secret}`;

export function savedTvToken(): string | null {
  return safeStorage.getItem(TOKEN_KEY);
}

export function forgetTvToken() {
  safeStorage.removeItem(TOKEN_KEY);
}

/** TV que ja estava conectada pelo link antigo (/tv/p/<segredo>): leva o token para a pagina nova, para nao pedir o
 * codigo de novo a quem ja estava ligado. Devolve true se havia um token para levar. */
export function adoptLegacyToken(secret: string): boolean {
  const old = safeStorage.getItem(legacyKey(secret));
  if (!old) return false;
  safeStorage.setItem(TOKEN_KEY, old);
  safeStorage.removeItem(legacyKey(secret));
  return true;
}

const auth = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

/** Troca o codigo pelo token da TV (o servidor descobre de qual TV e) e guarda o token neste aparelho. */
export async function connectTv(code: string): Promise<string> {
  const { data } = await player.post("/connect", { code });
  safeStorage.setItem(TOKEN_KEY, data.token);
  return data.token;
}

/** O sinal de vida: o servidor sabe assim que a TV esta em exibicao. Falha de rede aqui nao derruba a tela. */
/** Se o video que mantem a TV acordada esta tocando ("playing") ou a TV o recusou ("blocked") */
export type KeepAwakeState = "playing" | "blocked";

export async function sendHeartbeat(token: string, itemId: number | null = null, keepAwake: KeepAwakeState | null = null): Promise<void> {
  // O item que esta na tela vai junto: e dele que a previa do cadastro sabe o que a TV esta mostrando. O estado do video
  // tambem: e como o portal mostra se a tela acesa esta valendo naquele aparelho
  await player.post("/heartbeat", { item_id: itemId, keep_awake: keepAwake }, auth(token));
}

export async function fetchPlaylist(token: string): Promise<Playlist> {
  const { data } = await player.get("/playlist", auth(token));
  return data;
}

export async function fetchItemEmbed(token: string, itemId: number): Promise<EmbedConfig> {
  const { data } = await player.get(`/items/${itemId}/embed`, auth(token));
  return data;
}

// A imagem da pagina exige o token do aparelho (pode ter dado de beneficiario), e <img> nao manda cabecalho: baixa como arquivo
// e usa um endereco local. Guarda uma so por item (a da versao atual) para nao baixar de novo a cada volta da rotacao.
const imageCache = new Map<number, { version: string; url: string }>();

/** A imagem que ja esta guardada deste item (a da versao que for), para a troca de item nao passar por tela vazia. */
export function peekItemImage(itemId: number): string | null {
  return imageCache.get(itemId)?.url ?? null;
}

export async function fetchItemImage(token: string, itemId: number, version: string): Promise<string> {
  const cached = imageCache.get(itemId);
  if (cached && cached.version === version) return cached.url;
  const { data } = await player.get(`/items/${itemId}/image`, { ...auth(token), responseType: "blob" });
  const url = URL.createObjectURL(data);
  // A anterior pode ainda estar na tela por um instante: solta so depois de um tempo
  if (cached) setTimeout(() => URL.revokeObjectURL(cached.url), 60_000);
  imageCache.set(itemId, { version, url });
  return url;
}
