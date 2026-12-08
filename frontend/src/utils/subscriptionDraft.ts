import type { Subscription, SubscriptionFormat, SubscriptionInput } from "../api/subscriptions";
import { getUtcOffsetLabel, getUtcOffsetMinutes } from "./datetime";

/** O rascunho de uma assinatura na tela (o que a pessoa está editando) e as regras de validar, comparar e descrever. */

export type Frequency = "daily" | "weekdays" | "weekly" | "monthly" | "after_refresh";

export interface Draft {
  name: string;
  recipients: string[];
  format: SubscriptionFormat;
  frequency: Frequency;
  days: number[];
  times: string[];
  timezone: string;
  startDate: string;
  endDate: string;
  subject: string;
  message: string;
  pageNames: string[];
  includeLink: boolean;
  includePreview: boolean;
  /** Só na frequência mensal */
  monthDay: number;
  includeAiSummary: boolean;
  grantViewAccess: boolean;
}

export const MAX_TIMES = 6;
export const MAX_RECIPIENTS = 20;

export const WEEK_DAYS = [
  { value: 0, label: "Seg", long: "segunda" },
  { value: 1, label: "Ter", long: "terça" },
  { value: 2, label: "Qua", long: "quarta" },
  { value: 3, label: "Qui", long: "quinta" },
  { value: 4, label: "Sex", long: "sexta" },
  { value: 5, label: "Sáb", long: "sábado" },
  { value: 6, label: "Dom", long: "domingo" },
];

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [0, 1, 2, 3, 4];

export const FORMAT_LABELS: Record<SubscriptionFormat, string> = {
  NONE: "Nenhum",
  PDF: "PDF",
  PPTX: "PowerPoint",
  PNG: "Imagem (PNG)",
};

export const TIMEZONE_OPTIONS: { tz: string; label: string }[] = [
  { tz: "Pacific/Midway", label: "Midway, Samoa" },
  { tz: "Pacific/Honolulu", label: "Havaí" },
  { tz: "America/Anchorage", label: "Anchorage" },
  { tz: "America/Los_Angeles", label: "Los Angeles, Vancouver" },
  { tz: "America/Denver", label: "Denver, Phoenix" },
  { tz: "America/Mexico_City", label: "Cidade do México" },
  { tz: "America/Chicago", label: "Chicago, Dallas" },
  { tz: "America/Bogota", label: "Bogotá, Lima" },
  { tz: "America/New_York", label: "Nova York, Toronto" },
  { tz: "America/Manaus", label: "Manaus" },
  { tz: "America/Rio_Branco", label: "Rio Branco" },
  { tz: "America/Halifax", label: "Halifax" },
  { tz: "America/Sao_Paulo", label: "Brasília" },
  { tz: "America/Argentina/Buenos_Aires", label: "Buenos Aires" },
  { tz: "America/Noronha", label: "Fernando de Noronha" },
  { tz: "Atlantic/Azores", label: "Açores" },
  { tz: "UTC", label: "UTC" },
  { tz: "Europe/Lisbon", label: "Lisboa" },
  { tz: "Europe/London", label: "Londres, Dublin" },
  { tz: "Europe/Paris", label: "Paris, Madri, Berlim, Roma" },
  { tz: "Europe/Athens", label: "Atenas, Helsinque" },
  { tz: "Europe/Moscow", label: "Moscou" },
  { tz: "Asia/Dubai", label: "Dubai" },
  { tz: "Asia/Karachi", label: "Carachi" },
  { tz: "Asia/Kolkata", label: "Nova Deli, Mumbai" },
  { tz: "Asia/Dhaka", label: "Daca" },
  { tz: "Asia/Bangkok", label: "Bangcoc, Jacarta" },
  { tz: "Asia/Shanghai", label: "Pequim, Xangai, Hong Kong" },
  { tz: "Asia/Tokyo", label: "Tóquio, Seul" },
  { tz: "Australia/Sydney", label: "Sydney, Melbourne" },
  { tz: "Pacific/Auckland", label: "Auckland" },
];

export function listTimezones(current: string) {
  const known =
    !current || TIMEZONE_OPTIONS.some((o) => o.tz === current) ? TIMEZONE_OPTIONS : [...TIMEZONE_OPTIONS, { tz: current, label: current }];
  return known
    .map((o) => ({ ...o, offset: getUtcOffsetMinutes(o.tz) }))
    .sort((a, b) => a.offset - b.offset || a.label.localeCompare(b.label));
}

export function frequencyOf(days: number[]): Frequency {
  const sorted = [...days].sort();
  if (sorted.length === 7) return "daily";
  if (sorted.length === 5 && sorted.every((d, i) => d === WEEKDAYS[i])) return "weekdays";
  return "weekly";
}

/** Os dias que cada frequência pronta marca; "Semanalmente" deixa a pessoa escolher (mantém os que já estavam). */
export function daysFor(frequency: Frequency, current: number[]): number[] {
  if (frequency === "daily") return ALL_DAYS;
  if (frequency === "weekdays") return WEEKDAYS;
  if (frequency === "monthly" || frequency === "after_refresh") return current;
  return frequencyOf(current) === "weekly" && current.length > 0 ? current : [0];
}

export function emptyDraft(reportName: string): Draft {
  return {
    name: reportName,
    recipients: [],
    format: "PDF",
    frequency: "daily",
    days: ALL_DAYS,
    times: ["08:00"],
    timezone: "",
    startDate: "",
    endDate: "",
    subject: "",
    message: "",
    pageNames: [],
    includeLink: true,
    includePreview: false,
    monthDay: 1,
    includeAiSummary: false,
    grantViewAccess: false,
  };
}

export function draftFromSubscription(sub: Subscription): Draft {
  return {
    name: sub.name ?? "",
    recipients: [...sub.recipients],
    format: sub.format,
    frequency: sub.frequency === "monthly" || sub.frequency === "after_refresh" ? sub.frequency : frequencyOf(sub.days),
    days: [...sub.days],
    times: [...sub.times],
    timezone: sub.timezone ?? "",
    startDate: sub.start_date ?? "",
    endDate: sub.end_date ?? "",
    subject: sub.subject ?? "",
    message: sub.message ?? "",
    pageNames: [...sub.page_names],
    includeLink: !!sub.include_link,
    includePreview: !!sub.include_preview,
    monthDay: sub.month_day ?? 1,
    includeAiSummary: !!sub.include_ai_summary,
    grantViewAccess: !!sub.grant_view_access,
  };
}

/** Dias e horários só valem na frequência que os usa; o servidor guarda vazio nas outras. */
const usesDays = (f: Frequency) => f === "daily" || f === "weekdays" || f === "weekly";

export function inputFromDraft(d: Draft): SubscriptionInput {
  const times = Array.from(new Set(d.times.filter(Boolean))).sort();
  return {
    name: d.name.trim() || null,
    recipients: d.recipients,
    format: d.format,
    frequency: usesDays(d.frequency) ? "weekly" : d.frequency,
    days: usesDays(d.frequency) ? [...d.days].sort() : [],
    times: d.frequency === "after_refresh" ? [] : times,
    month_day: d.frequency === "monthly" ? d.monthDay : null,
    timezone: d.timezone || null,
    start_date: d.startDate || null,
    end_date: d.endDate || null,
    subject: d.subject.trim() || null,
    message: d.message.trim() || null,
    page_names: d.pageNames,
    include_link: d.includeLink,
    include_preview: d.includePreview,
    include_ai_summary: d.includeAiSummary,
    grant_view_access: d.grantViewAccess,
  };
}

/** Compara dois rascunhos pelo que vai ser gravado (a ordem dos dias e dos horários não conta). */
export function sameDraft(a: Draft, b: Draft): boolean {
  return JSON.stringify(inputFromDraft(a)) === JSON.stringify(inputFromDraft(b));
}

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export function isEmail(value: string): boolean {
  return EMAIL.test(value.trim());
}

/** Separa endereços digitados ou colados por vírgula, ponto e vírgula, espaço ou quebra de linha. */
export function parseEmails(text: string): string[] {
  return Array.from(new Set(text.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean)));
}

export function outsideDomains(emails: string[], allowedDomains: string[]): string[] {
  if (allowedDomains.length === 0) return [];
  const allowed = allowedDomains.map((d) => d.toLowerCase());
  return emails.filter((e) => !allowed.includes(e.split("@")[1]?.toLowerCase() ?? ""));
}

export interface DraftErrors {
  name?: string;
  recipients?: string;
  days?: string;
  times?: string;
  period?: string;
}

export function validateDraft(d: Draft, allowedDomains: string[]): DraftErrors {
  const errors: DraftErrors = {};
  if (!d.name.trim()) errors.name = "Informe o nome da assinatura.";
  if (d.recipients.length === 0) errors.recipients = "Especifique pelo menos um endereço de e-mail.";
  else if (d.recipients.length > MAX_RECIPIENTS) errors.recipients = `No máximo ${MAX_RECIPIENTS} destinatários.`;
  else if (d.recipients.some((e) => !isEmail(e))) errors.recipients = "Há um endereço de e-mail inválido.";
  else {
    const outside = outsideDomains(d.recipients, allowedDomains);
    if (outside.length > 0) errors.recipients = `Destinatário fora dos domínios permitidos: ${outside.join(", ")}.`;
  }
  if (usesDays(d.frequency) && d.days.length === 0) errors.days = "Escolha pelo menos um dia da semana.";
  if (d.frequency === "monthly" && !(d.monthDay >= 1 && d.monthDay <= 31)) errors.days = "Escolha o dia do mês (de 1 a 31).";
  if (d.frequency !== "after_refresh" && d.times.filter(Boolean).length === 0) errors.times = "Informe pelo menos um horário.";
  if (d.startDate && d.endDate && d.endDate < d.startDate) errors.period = "A data de término vem antes da data de início.";
  return errors;
}

export function hasErrors(errors: DraftErrors): boolean {
  return Object.keys(errors).length > 0;
}

// ---- horário em 12 horas, como o Power BI mostra (guardado sempre em 24 horas, "HH:MM") ----

export function to12h(time: string): { hour: number; minute: number; pm: boolean } {
  const [h, m] = time.split(":").map((p) => parseInt(p, 10));
  const hour24 = Number.isFinite(h) ? h : 8;
  return { hour: hour24 % 12 === 0 ? 12 : hour24 % 12, minute: Number.isFinite(m) ? m : 0, pm: hour24 >= 12 };
}

export function from12h(hour: number, minute: number, pm: boolean): string {
  const hour24 = (hour % 12) + (pm ? 12 : 0);
  return `${String(hour24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

// ---- a frase que resume a regra ----

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} e ${items[items.length - 1]}`;
}

function longDate(iso: string): string {
  const date = new Date(`${iso}T12:00:00`);
  return date.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

export function describeFrequency(d: Pick<Draft, "frequency" | "days"> & { monthDay?: number }): string {
  if (d.frequency === "monthly") return `todo mês, no dia ${d.monthDay ?? 1}`;
  if (d.frequency === "daily") return "diariamente";
  if (d.frequency === "weekdays") return "de segunda a sexta";
  const names = [...d.days].sort().map((day) => WEEK_DAYS[day].long);
  if (names.length === 1) return `toda ${names[0]}`;
  return `toda ${joinList(names)}`;
}

export function timezoneText(timezone: string): string {
  if (!timezone) return "no fuso da Administração";
  const option = TIMEZONE_OPTIONS.find((o) => o.tz === timezone);
  return `(${getUtcOffsetLabel(timezone)}) ${option?.label ?? timezone}`;
}

/** "Os e-mails serão enviados diariamente às 08:00 (UTC-03:00) Brasília, começando em segunda-feira, 7 de dezembro de 2026." */
export function describeSchedule(d: Draft, today: Date = new Date()): string {
  const times = Array.from(new Set(d.times.filter(Boolean))).sort();
  if (d.frequency === "after_refresh") {
    let text = "Os e-mails serão enviados sempre que o Power BI concluir uma atualização dos dados do relatório";
    if (d.startDate) text += `, a partir de ${longDate(d.startDate)}`;
    if (d.endDate) text += ` e até ${longDate(d.endDate)}`;
    return `${text}. A conferência é feita a cada 5 minutos.`;
  }
  if ((usesDays(d.frequency) && d.days.length === 0) || times.length === 0) return "Escolha os dias e o horário para ver quando os e-mails serão enviados.";
  let text = `Os e-mails serão enviados ${describeFrequency(d)} às ${joinList(times)} ${timezoneText(d.timezone)}`;
  if (d.startDate) text += `, começando em ${longDate(d.startDate)}`;
  else text += `, começando hoje, ${longDate(today.toISOString().slice(0, 10))}`;
  if (d.endDate) text += ` e terminando em ${longDate(d.endDate)}`;
  return `${text}.`;
}
