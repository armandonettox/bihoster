const STOP_WORDS = new Set(["dos", "das", "del", "por", "para", "com", "sem", "uma", "uns", "que"]);

/** Palavras de um nome, sem acento nem maiúsculas: "Receita dos ativos" e `receita_mensal_ativos` viram listas de palavras */
function words(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

/** Duas palavras "casam" quando são iguais ou começam igual (ativo, ativa, ativos): os 5 primeiros caracteres bastam */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  return a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5);
}

/**
 * Ordena as medidas do modelo pelo que mais se parece com o nome que o visual mostrou (mais palavras em comum primeiro; empate:
 * o nome mais curto, depois a ordem alfabética). Sem nenhuma palavra em comum a ordem alfabética original fica como está.
 */
export function rankMeasuresByName<T extends { measure_name: string }>(items: T[], fieldName: string): T[] {
  const wanted = words(fieldName);
  const scored = items.map((item) => {
    const own = words(item.measure_name);
    const score = wanted.filter((w) => own.some((o) => sameWord(w, o))).length;
    return { item, score, size: own.length };
  });
  return scored
    .sort((a, b) => b.score - a.score || (a.score > 0 ? a.size - b.size : 0) || a.item.measure_name.localeCompare(b.item.measure_name))
    .map((s) => s.item);
}
