/** So volta para um endereco https, sem usuario nem senha na URL: o servidor monta o endereco do servico, mas a tela nao
 * confia cegamente nele. */
export function isSafeServiceUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Sugere o endereco do servico a partir do nome: minusculo, sem acento, so letras, numeros e hifen */
export function slugFromName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/** Uma linha por caminho; ignora linhas vazias e espacos nas pontas */
export function pathsFromText(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}
