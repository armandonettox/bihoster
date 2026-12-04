/** "90" vira "1 min 30 s": o tempo da volta completa da TV, em palavras curtas. */
export function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds} s`;
  return seconds === 0 ? `${minutes} min` : `${minutes} min ${seconds} s`;
}

/** Opcoes de quanto tempo a TV fica conectada depois de digitar o codigo (null = para sempre). */
export const SESSION_OPTIONS: { hours: number | null; label: string }[] = [
  { hours: 1, label: "1 hora" },
  { hours: 8, label: "8 horas" },
  { hours: 24, label: "1 dia" },
  { hours: 24 * 7, label: "7 dias" },
  { hours: 24 * 30, label: "30 dias" },
  { hours: 24 * 90, label: "90 dias" },
  { hours: null, label: "Para sempre" },
];

/** Opcoes de quanto em quanto tempo a TV atualiza os dados dos relatorios (null = nao atualiza sozinha). */
export const REFRESH_OPTIONS: { minutes: number | null; label: string }[] = [
  { minutes: null, label: "Não atualizar" },
  { minutes: 1, label: "1 minuto" },
  { minutes: 5, label: "5 minutos" },
  { minutes: 10, label: "10 minutos" },
  { minutes: 15, label: "15 minutos" },
  { minutes: 30, label: "30 minutos" },
  { minutes: 60, label: "1 hora" },
];

export function refreshLabel(minutes: number | null): string {
  const known = REFRESH_OPTIONS.find((o) => o.minutes === minutes);
  if (known) return known.label;
  return minutes === 1 ? "1 minuto" : `${minutes} minutos`;
}

export function sessionLabel(hours: number | null): string {
  const known = SESSION_OPTIONS.find((o) => o.hours === hours);
  if (known) return known.label;
  return hours === 1 ? "1 hora" : `${hours} horas`;
}

/** "agora", "ha 5 min", "ha 2 h", "ha 3 dias": quanto tempo faz desde um momento (data em texto ISO). */
export function formatAgo(iso: string | null, now: number = Date.now()): string {
  if (!iso) return "";
  const seconds = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "agora";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  return `há ${days} ${days === 1 ? "dia" : "dias"}`;
}

/** O texto do estado de uma TV: em exibicao agora, sem sinal ha quanto tempo ou nunca conectada. */
export function tvStatusText(tv: { status: "live" | "silent" | "never"; online_devices: number; last_seen_at: string | null }, now: number = Date.now()): string {
  if (tv.status === "live") return tv.online_devices > 1 ? `Em exibição agora, em ${tv.online_devices} aparelhos` : "Em exibição agora";
  if (tv.status === "silent") return tv.last_seen_at ? `Sem sinal ${formatAgo(tv.last_seen_at, now)}` : "Sem sinal";
  return "Nunca conectada";
}
