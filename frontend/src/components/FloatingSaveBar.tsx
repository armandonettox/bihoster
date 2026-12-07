/** Barra de salvar flutuante, presa ao rodape da tela. So aparece quando ha algo para salvar (regra de todo o bihoster:
 * botao de salvar nunca fica parado na pagina). Sem mudanca, nao renderiza nada. */
export default function FloatingSaveBar({
  visible,
  saving = false,
  onSave,
  onDiscard,
  message = "Há mudanças ainda não salvas.",
  saveLabel = "Salvar",
}: {
  visible: boolean;
  saving?: boolean;
  onSave: () => void;
  onDiscard?: () => void;
  message?: string;
  saveLabel?: string;
}) {
  if (!visible) return null;
  return (
    <div className="floating-save-bar" role="region" aria-label="Salvar alterações">
      <span className="floating-save-message">{message}</span>
      {onDiscard && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onDiscard} disabled={saving}>
          Descartar
        </button>
      )}
      <button type="button" className="btn btn-primary btn-sm" onClick={onSave} disabled={saving}>
        {saving ? "Salvando..." : saveLabel}
      </button>
    </div>
  );
}
