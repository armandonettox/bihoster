import { describe, expect, it } from "vitest";
import { isSafeServiceUrl, pathsFromText, slugFromName } from "./services";

describe("isSafeServiceUrl", () => {
  it("aceita https do servico", () => {
    expect(isSafeServiceUrl("https://n8n.app.exemplo.com/__gw/callback?code=abc")).toBe(true);
  });

  it.each([
    "http://n8n.app.exemplo.com",
    "javascript:alert(1)",
    "data:text/html,x",
    "//n8n.app.exemplo.com",
    "/relativo",
    "https://usuario:senha@n8n.app.exemplo.com",
    "https://usuario@n8n.app.exemplo.com",
    "",
    "nao e url",
  ])("recusa %j", (url) => {
    expect(isSafeServiceUrl(url)).toBe(false);
  });
});

describe("slugFromName", () => {
  it.each([
    ["n8n", "n8n"],
    ["Grafana", "grafana"],
    ["Metabase  BI", "metabase-bi"],
    ["Automação de Dados", "automacao-de-dados"],
    ["  --Café & Cia--  ", "cafe-cia"],
    ["", ""],
  ])("%j vira %j", (nome, esperado) => {
    expect(slugFromName(nome)).toBe(esperado);
  });

  it("corta em 40 caracteres", () => {
    expect(slugFromName("a".repeat(80))).toHaveLength(40);
  });
});

describe("pathsFromText", () => {
  it("separa por linha, tira espacos e ignora linhas vazias", () => {
    expect(pathsFromText("/webhook\n\n  /webhook-test  \n")).toEqual(["/webhook", "/webhook-test"]);
  });

  it("texto vazio nao tem caminho nenhum", () => {
    expect(pathsFromText("")).toEqual([]);
    expect(pathsFromText("  \n \n")).toEqual([]);
  });
});
