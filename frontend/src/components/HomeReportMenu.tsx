import type { HomeReportEntry } from "../api/home";
import { useAccess } from "../context/AccessContext";
import KebabMenu from "./KebabMenu";
import MenuIcon from "./MenuIcon";

export type HomeReportAction = "favorite" | "email" | "thumbnail" | "edit" | "access" | "delete";

/** Menu de tres pontinhos de um relatorio na tela inicial: as mesmas acoes do relatorio dentro da colecao, cada uma com a
 * permissao da colecao do relatorio, mais "Gerenciar acesso". O servidor confere de novo em cada rota. */
export default function HomeReportMenu({
  entry,
  isFavorite,
  emailConfigured,
  onAction,
}: {
  entry: HomeReportEntry;
  isFavorite: boolean;
  /** O servidor de e-mail ja foi configurado (consultado uma vez pela tela) */
  emailConfigured: boolean;
  onAction: (action: HomeReportAction, entry: HomeReportEntry) => void;
}) {
  const access = useAccess();
  const ws = entry.collection_id;
  const canEmail = emailConfigured && access.canIn("relatorio.exportar", ws);
  const canThumbnail = access.canIn("relatorio.miniatura", ws);
  const canEdit = access.canIn("relatorio.editar", ws);
  const canDelete = access.canIn("relatorio.excluir", ws);
  const canManageAccess = access.can("permissoes.editar") || access.canInReport("relatorio.compartilhar", entry.id, ws);

  function item(action: HomeReportAction, icon: string, label: string, close: () => void, danger = false) {
    return (
      <button
        className={`kebab-menu-item kebab-menu-item-with-icon${danger ? " kebab-menu-item-danger" : ""}`}
        onClick={() => {
          close();
          onAction(action, entry);
        }}
      >
        <MenuIcon name={icon} />
        {label}
      </button>
    );
  }

  return (
    <KebabMenu>
      {(close) => (
        <>
          {item("favorite", isFavorite ? "star_half" : "star", isFavorite ? "Remover dos favoritos" : "Adicionar aos favoritos", close)}
          {canEmail && item("email", "mail", "Enviar por e-mail", close)}
          {canThumbnail && item("thumbnail", "image", "Atualizar miniatura", close)}
          {canEdit && item("edit", "edit", "Editar", close)}
          {canManageAccess && item("access", "lock_person", "Gerenciar acesso", close)}
          {canDelete && item("delete", "delete", "Excluir", close, true)}
        </>
      )}
    </KebabMenu>
  );
}
