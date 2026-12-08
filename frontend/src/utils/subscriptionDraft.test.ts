import { describe, expect, it } from "vitest";
import {
  daysFor,
  describeSchedule,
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
});
