import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Sem `globals`, o Testing Library nao desmonta os componentes sozinho entre testes. Um hook que
// registra listener no document (ex: atalhos de teclado) continuaria vivo no teste seguinte e
// interceptaria eventos que nao sao dele.
afterEach(() => {
  cleanup();
  // A quantidade de linhas por pagina fica guardada no navegador: um teste nao pode herdar a escolha do anterior
  try {
    window.localStorage.removeItem("bihoster.pageSize");
  } catch {
    // sem armazenamento no ambiente de teste
  }
});
