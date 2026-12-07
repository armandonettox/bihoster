import type { ReactNode } from "react";

interface PageTitleProps {
  icon: string;
  children: ReactNode;
}

/** Título grande das páginas, com o mesmo ícone que o módulo tem no menu de módulos. */
export default function PageTitle({ icon, children }: PageTitleProps) {
  return (
    <h1 className="page-title">
      <span className="material-symbols-outlined page-title-icon" aria-hidden="true">{icon}</span>
      {children}
    </h1>
  );
}
