import { describe, expect, it } from "vitest";
import { rankMeasuresByName } from "./measureRank";

const nomes = (items: { measure_name: string }[]) => items.map((i) => i.measure_name);
const medida = (measure_name: string) => ({ measure_name });

describe("rankMeasuresByName", () => {
  it("poe no topo a medida com mais palavras em comum com o nome do cartao", () => {
    const modelo = ["base_inicio_periodo", "idade_media_ativos", "receita_mensal_ativos", "saidas"].map(medida);

    expect(nomes(rankMeasuresByName(modelo, "Receita dos ativos"))[0]).toBe("receita_mensal_ativos");
  });

  it("no empate, o nome mais curto vem antes", () => {
    const modelo = ["receita_mensal_ativos_dia", "receita_mensal_ativos"].map(medida);

    expect(nomes(rankMeasuresByName(modelo, "Receita dos ativos"))).toEqual(["receita_mensal_ativos", "receita_mensal_ativos_dia"]);
  });

  it("singular e plural casam (ativa e ativos) e acento nao atrapalha", () => {
    const modelo = ["saidas", "vidas_ativas", "mensalidade_media"].map(medida);

    expect(nomes(rankMeasuresByName(modelo, "Vidas ativos"))[0]).toBe("vidas_ativas");
    expect(nomes(rankMeasuresByName(modelo, "Mensalidade média"))[0]).toBe("mensalidade_media");
  });

  it("sem palavra em comum mantem a ordem alfabetica e nao perde nenhuma medida", () => {
    const modelo = ["zeta", "alfa", "beta"].map(medida);

    expect(nomes(rankMeasuresByName(modelo, "Receita dos ativos"))).toEqual(["alfa", "beta", "zeta"]);
  });
});
