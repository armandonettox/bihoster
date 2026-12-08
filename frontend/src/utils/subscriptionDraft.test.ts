import { describe, expect, it } from "vitest";
import {
  daysFor,
  describeSchedule,
  draftFromSubscription,
  emptyDraft,
  frequencyOf,
  from12h,
  hasErrors,
  inputFromDraft,
  isEmail,
  outsideDomains,
  parseEmails,
  sameDraft,
  to12h,
  validateDraft,
} from "./subscriptionDraft";

describe("subscriptionDraft", () => {
  it("converte horario de 24h para 12h e de volta", () => {
    expect(to12h("00:05")).toEqual({ hour: 12, minute: 5, pm: false });
    expect(to12h("12:00")).toEqual({ hour: 12, minute: 0, pm: true });
    expect(to12h("15:30")).toEqual({ hour: 3, minute: 30, pm: true });
    expect(from12h(12, 5, false)).toBe("00:05");
    expect(from12h(12, 0, true)).toBe("12:00");
    expect(from12h(3, 30, true)).toBe("15:30");
  });

  it("descobre a frequencia pelos dias", () => {
    expect(frequencyOf([0, 1, 2, 3, 4, 5, 6])).toBe("daily");
    expect(frequencyOf([4, 3, 2, 1, 0])).toBe("weekdays");
    expect(frequencyOf([0, 2])).toBe("weekly");
    expect(daysFor("daily", [0])).toHaveLength(7);
    expect(daysFor("weekly", [])).toEqual([0]);
  });

  it("separa e valida enderecos", () => {
    expect(parseEmails("A@x.com, b@x.com;\n a@x.com")).toEqual(["a@x.com", "b@x.com"]);
    expect(isEmail("a@x.com")).toBe(true);
    expect(isEmail("a@x")).toBe(false);
    expect(outsideDomains(["a@x.com", "b@y.com"], ["x.com"])).toEqual(["b@y.com"]);
    expect(outsideDomains(["b@y.com"], [])).toEqual([]);
  });

  it("valida nome, destinatarios e dias", () => {
    const d = { ...emptyDraft("Vendas"), name: " " };
    const erros = validateDraft(d, []);
    expect(erros.name).toBeTruthy();
    expect(erros.recipients).toBeTruthy();
    expect(hasErrors(erros)).toBe(true);
    expect(hasErrors(validateDraft({ ...emptyDraft("Vendas"), recipients: ["a@x.com"] }, []))).toBe(false);
    expect(validateDraft({ ...emptyDraft("V"), recipients: ["a@x.com"], days: [] }, []).days).toBeTruthy();
  });

  it("compara rascunhos ignorando a ordem dos dias e horarios", () => {
    const a = { ...emptyDraft("V"), days: [0, 1], times: ["09:00", "08:00"] };
    const b = { ...emptyDraft("V"), days: [1, 0], times: ["08:00", "09:00"] };
    expect(sameDraft(a, b)).toBe(true);
    expect(sameDraft(a, { ...b, name: "Outro" })).toBe(false);
  });

  it("monta a entrada para a API", () => {
    const entrada = inputFromDraft({ ...emptyDraft("V"), recipients: ["a@x.com"], subject: " ", includePreview: true });
    expect(entrada.subject).toBeNull();
    expect(entrada.include_preview).toBe(true);
    expect(entrada.include_link).toBe(true);
    expect(entrada.timezone).toBeNull();
  });

  it("descreve a agenda numa frase", () => {
    const frase = describeSchedule({ ...emptyDraft("V"), frequency: "weekdays", days: [0, 1, 2, 3, 4], times: ["08:00"] });
    expect(frase).toMatch(/segunda/i);
    expect(frase).toMatch(/8/);
  });

  it("semanal vai para a API como weekly com os dias e sem dia do mes", () => {
    const entrada = inputFromDraft({ ...emptyDraft("V"), frequency: "weekdays", days: [0, 1, 2, 3, 4] });
    expect(entrada.frequency).toBe("weekly");
    expect(entrada.days).toEqual([0, 1, 2, 3, 4]);
    expect(entrada.month_day).toBeNull();
    expect(entrada.include_ai_summary).toBe(false);
    expect(entrada.grant_view_access).toBe(false);
  });

  it("mensal manda o dia do mes e os horarios, sem dias da semana", () => {
    const entrada = inputFromDraft({ ...emptyDraft("V"), frequency: "monthly", monthDay: 15, times: ["09:30"] });
    expect(entrada.frequency).toBe("monthly");
    expect(entrada.month_day).toBe(15);
    expect(entrada.days).toEqual([]);
    expect(entrada.times).toEqual(["09:30"]);
  });

  it("apos a atualizacao nao manda dias nem horarios", () => {
    const entrada = inputFromDraft({ ...emptyDraft("V"), frequency: "after_refresh", times: ["08:00"] });
    expect(entrada.frequency).toBe("after_refresh");
    expect(entrada.days).toEqual([]);
    expect(entrada.times).toEqual([]);
    expect(entrada.month_day).toBeNull();
  });

  it("valida o que cada frequencia pede", () => {
    const base = { ...emptyDraft("V"), recipients: ["a@x.com"] };
    expect(hasErrors(validateDraft({ ...base, frequency: "after_refresh", days: [], times: [] }, []))).toBe(false);
    expect(validateDraft({ ...base, frequency: "monthly", monthDay: 0 }, []).days).toMatch(/dia do mês/);
    expect(validateDraft({ ...base, frequency: "monthly", monthDay: 10, times: [] }, []).times).toMatch(/horário/);
    expect(validateDraft({ ...base, frequency: "monthly", monthDay: 31 }, []).days).toBeUndefined();
    expect(validateDraft({ ...base, frequency: "weekly", days: [] }, []).days).toMatch(/dia da semana/);
  });

  it("monta o rascunho de uma assinatura mensal e de uma apos atualizacao", () => {
    const sub = {
      name: "M", recipients: ["a@x.com"], format: "PDF", days: [], times: ["08:00"], frequency: "monthly", month_day: 10,
      timezone: "America/Sao_Paulo", start_date: null, end_date: null, subject: null, message: null, page_names: [],
      include_link: false, include_preview: false, include_ai_summary: true, grant_view_access: true,
    } as unknown as Parameters<typeof draftFromSubscription>[0];

    const mensal = draftFromSubscription(sub);
    expect(mensal.frequency).toBe("monthly");
    expect(mensal.monthDay).toBe(10);
    expect(mensal.includeAiSummary).toBe(true);
    expect(mensal.grantViewAccess).toBe(true);
    expect(draftFromSubscription({ ...sub, frequency: "after_refresh", times: [], month_day: null }).frequency).toBe("after_refresh");
    // semanal (ou assinatura antiga) continua pela forma dos dias
    expect(draftFromSubscription({ ...sub, frequency: "weekly", days: [0, 1, 2, 3, 4, 5, 6] }).frequency).toBe("daily");
  });

  it("trocar para mensal ou apos atualizacao nao mexe nos dias guardados", () => {
    expect(daysFor("monthly", [0, 2])).toEqual([0, 2]);
    expect(daysFor("after_refresh", [4])).toEqual([4]);
  });

  it("descreve as frases de cada frequencia", () => {
    expect(describeSchedule({ ...emptyDraft("V"), frequency: "monthly", monthDay: 10, times: ["08:00"] })).toMatch(/todo mês, no dia 10/);
    const apos = describeSchedule({ ...emptyDraft("V"), frequency: "after_refresh", times: [] });
    expect(apos).toMatch(/atualização dos dados/);
    expect(apos).toMatch(/5 minutos/);
  });
});
