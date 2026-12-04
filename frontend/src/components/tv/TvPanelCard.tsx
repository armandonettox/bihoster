import type { CSSProperties, FormEvent } from "react";
import { tvPanelColors, type TvPanelLook } from "../../utils/tvPanel";

export interface TvPanelCardProps {
  look: TvPanelLook;
  /** A conexao acabou: mostra o titulo e a mensagem de "conexao encerrada" no lugar dos de sempre */
  ended?: boolean;
  /** Um aviso solto (ex.: nao deu para carregar a programacao) */
  notice?: string | null;
  error?: string | null;
  code?: string;
  busy?: boolean;
  onCodeChange?: (value: string) => void;
  onSubmit?: (event: FormEvent) => void;
  /** Prévia na tela da Marca: cabe numa caixa, sem tela cheia e sem digitar */
  preview?: boolean;
}

/** A tela onde a TV digita o codigo (pagina /painel). Os textos, o logo, a cor e a imagem de fundo vem da marca
 * (Administracao > Marca > Painel de TV); o mesmo componente desenha a previa de la, para os dois nunca divergirem. */
export default function TvPanelCard({ look, ended = false, notice, error, code = "", busy = false, onCodeChange, onSubmit, preview = false }: TvPanelCardProps) {
  const colors = tvPanelColors(look);
  const surface: CSSProperties = {
    backgroundColor: look.bgColor,
    backgroundImage: look.bgUrl ? `url("${look.bgUrl}")` : undefined,
    backgroundSize: "cover",
    backgroundPosition: "center",
    color: colors.fg,
  };
  const title = ended ? look.texts.endedTitle : look.texts.title;
  const message = ended ? look.texts.endedMessage : look.texts.message;

  return (
    <div className={`tv-player tv-player-center tv-panel${preview ? " tv-panel-preview" : ""}`} style={surface} data-testid="tv-panel">
      {colors.veil && <div className="tv-panel-veil" style={{ background: colors.veil }} aria-hidden="true" />}
      <form className="tv-player-code tv-panel-content" onSubmit={onSubmit ?? ((event) => event.preventDefault())}>
        {look.logoUrl ? (
          <img className="tv-panel-logo" src={look.logoUrl} alt="" />
        ) : (
          <span className="material-symbols-outlined tv-player-icon" aria-hidden="true" style={{ color: colors.fg }}>
            tv
          </span>
        )}
        <h1>{title}</h1>
        <p style={{ color: colors.muted }}>{message}</p>
        {notice && <p className="tv-player-notice">{notice}</p>}
        <input
          className="tv-player-input"
          style={{ color: colors.fg, borderColor: colors.line }}
          value={code}
          onChange={(e) => onCodeChange?.(e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus={!preview}
          readOnly={preview}
          tabIndex={preview ? -1 : undefined}
          placeholder="000000"
          aria-label="Código de acesso"
        />
        {error && (
          <p className="tv-player-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="tv-player-button" style={{ backgroundColor: colors.buttonBg, color: colors.buttonText }} disabled={preview || busy || code.length < 6}>
          {busy ? "Conectando..." : look.texts.button}
        </button>
      </form>
    </div>
  );
}
