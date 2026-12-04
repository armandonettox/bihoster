import { useState } from "react";
import * as settingsApi from "../../../api/settings";
import type { AppSettings, AppSettingsUpdate } from "../../../api/settings";
import { assetUrl, extractErrorMessage } from "../../../api/client";
import ImageUploadField from "../../../components/ImageUploadField";
import Modal from "../../../components/Modal";
import TvPanelCard from "../../../components/tv/TvPanelCard";
import { useBranding } from "../../../context/BrandingContext";
import { useToast } from "../../../context/ToastContext";
import { ERROR_BUTTON_MAX, ERROR_MESSAGE_MAX, ERROR_TITLE_MAX } from "../../../utils/errorScreens";
import { DEFAULT_TV_PANEL_BG, DEFAULT_TV_PANEL_TEXTS, isTvPanelCustomized, tvPanelLook } from "../../../utils/tvPanel";
import { ColorField, ErrorTextField, HEX_COLOR_PATTERN, normalizeHex } from "./brandShared";

type TextKey = "tv_panel_title" | "tv_panel_message" | "tv_panel_button" | "tv_panel_ended_title" | "tv_panel_ended_message";

const saved = (settings: AppSettings, key: TextKey) => settings[key] ?? "";

/** A tela /painel, onde a TV digita o codigo: textos, cor e imagem de fundo, com a previa ao lado (a mesma tela que a
 * TV mostra). O logo e o da marca. Texto em branco usa o padrao; cor vazia, o fundo preto de sempre. A imagem vale
 * assim que e enviada; o resto, depois de salvar. */
export default function BrandTvPanelModal({ settings, onClose }: { settings: AppSettings; onClose: () => void }) {
  const { reload } = useBranding();
  const { showToast } = useToast();

  const [title, setTitle] = useState(saved(settings, "tv_panel_title"));
  const [message, setMessage] = useState(saved(settings, "tv_panel_message"));
  const [button, setButton] = useState(saved(settings, "tv_panel_button"));
  const [endedTitle, setEndedTitle] = useState(saved(settings, "tv_panel_ended_title"));
  const [endedMessage, setEndedMessage] = useState(saved(settings, "tv_panel_ended_message"));
  const [colorInput, setColorInput] = useState(settings.tv_panel_bg_color ?? "");
  const [showEnded, setShowEnded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const colorFilled = colorInput.trim() !== "";
  const colorValid = !colorFilled || HEX_COLOR_PATTERN.test(colorInput);
  const color = colorFilled && colorValid ? colorInput.toUpperCase() : null;

  const texts: Record<TextKey, string> = {
    tv_panel_title: title,
    tv_panel_message: message,
    tv_panel_button: button,
    tv_panel_ended_title: endedTitle,
    tv_panel_ended_message: endedMessage,
  };
  const dirtyTexts = (Object.keys(texts) as TextKey[]).filter((key) => texts[key].trim() !== saved(settings, key));
  const colorChanged = colorValid && (color ?? "") !== (settings.tv_panel_bg_color ?? "").toUpperCase();
  const dirty = dirtyTexts.length > 0 || colorChanged;

  // A previa segue o que esta digitado, sem salvar
  const look = tvPanelLook({
    ...settings,
    ...texts,
    tv_panel_bg_color: color,
  });

  async function persist(payload: AppSettingsUpdate, done: string, removeImage = false) {
    setSaveError(null);
    setSaving(true);
    try {
      if (removeImage) await settingsApi.removeTvPanelBackground();
      await settingsApi.updateSettings(payload);
      await reload();
      showToast(done);
      onClose();
    } catch (err: any) {
      setSaveError(extractErrorMessage(err) || "Não foi possível salvar as alterações.");
    } finally {
      setSaving(false);
    }
  }

  // Grava so o que mudou; texto apagado vai como nulo, para o servidor voltar ao padrao
  function handleSave() {
    if (!dirty || !colorValid) return;
    const payload: Record<string, string | null> = {};
    for (const key of dirtyTexts) payload[key] = texts[key].trim() || null;
    if (colorChanged) payload.tv_panel_bg_color = color;
    void persist(payload as AppSettingsUpdate, "Painel de TV salvo.");
  }

  function handleReset() {
    void persist(
      {
        tv_panel_title: null,
        tv_panel_message: null,
        tv_panel_button: null,
        tv_panel_ended_title: null,
        tv_panel_ended_message: null,
        tv_panel_bg_color: null,
      },
      "Painel de TV restaurado ao padrão.",
      Boolean(settings.tv_panel_bg_url),
    );
  }

  async function sendImage(action: () => Promise<unknown>, done: string, failed: string) {
    try {
      await action();
      await reload();
      showToast(done);
    } catch (err: any) {
      showToast(extractErrorMessage(err) || failed, "error");
    }
  }

  const bgUrl = settings.tv_panel_bg_url ? assetUrl(settings.tv_panel_bg_url) : null;

  return (
    <Modal title="Painel de TV" onClose={onClose} wide>
      <p className="settings-section-desc">
        A tela do endereço <strong>/painel</strong>, onde a TV digita o código. O logo é o da marca. Texto em branco usa o padrão.
      </p>

      <div className="email-editor">
        <div className="email-editor-form">
          <ErrorTextField
            id="tv-panel-title"
            label="Título"
            value={title}
            placeholder={DEFAULT_TV_PANEL_TEXTS.title}
            max={ERROR_TITLE_MAX}
            onChange={setTitle}
          />
          <ErrorTextField
            id="tv-panel-message"
            label="Mensagem"
            value={message}
            placeholder={DEFAULT_TV_PANEL_TEXTS.message}
            max={ERROR_MESSAGE_MAX}
            multiline
            onChange={setMessage}
          />
          <ErrorTextField
            id="tv-panel-button"
            label="Texto do botão"
            value={button}
            placeholder={DEFAULT_TV_PANEL_TEXTS.button}
            max={ERROR_BUTTON_MAX}
            onChange={setButton}
          />
          <ErrorTextField
            id="tv-panel-ended-title"
            label="Título quando a conexão acaba"
            value={endedTitle}
            placeholder={DEFAULT_TV_PANEL_TEXTS.endedTitle}
            max={ERROR_TITLE_MAX}
            onChange={setEndedTitle}
          />
          <ErrorTextField
            id="tv-panel-ended-message"
            label="Mensagem quando a conexão acaba"
            value={endedMessage}
            placeholder={DEFAULT_TV_PANEL_TEXTS.endedMessage}
            max={ERROR_MESSAGE_MAX}
            multiline
            onChange={setEndedMessage}
          />

          <ColorField
            id="tv-panel-bg-color"
            label="Cor de fundo"
            color={color ?? DEFAULT_TV_PANEL_BG}
            hexInput={colorInput}
            valid={colorValid}
            onPick={(value) => setColorInput(value.toUpperCase())}
            onHexChange={(value) => setColorInput(value.trim() === "" ? "" : normalizeHex(value))}
          />
          <p className="field-hint">
            Em branco, o fundo é preto. Com imagem de fundo, a cor fica por baixo e o texto é sempre claro, sobre uma película escura.
          </p>

          <ImageUploadField
            label="Imagem de fundo"
            hint="Recomendado: imagem horizontal, de pelo menos 1920 por 1080."
            imageUrl={bgUrl}
            wide
            onUpload={(file) =>
              void sendImage(() => settingsApi.uploadTvPanelBackground(file), "Imagem de fundo atualizada.", "Não foi possível enviar a imagem.")
            }
            onRemove={
              settings.tv_panel_bg_url
                ? () => void sendImage(() => settingsApi.removeTvPanelBackground(), "Imagem de fundo removida.", "Não foi possível remover a imagem.")
                : undefined
            }
          />
        </div>

        <div className="email-editor-preview">
          <aside aria-label="Prévia do painel de TV">
            <h3 className="brand-preview-title">Prévia</h3>
            <TvPanelCard look={look} ended={showEnded} preview />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowEnded((value) => !value)} aria-pressed={showEnded}>
              {showEnded ? "Ver a tela de código" : "Ver a tela de conexão encerrada"}
            </button>
            <p className="field-hint brand-preview-note">É a mesma tela que a TV mostra. A imagem já vale assim que é enviada.</p>
          </aside>
        </div>
      </div>

      {saveError && (
        <p className="auth-error" role="alert">
          {saveError}
        </p>
      )}
      <div className="modal-actions-sticky">
        <button className="btn btn-primary btn-sm" onClick={handleSave} disabled={saving || !dirty || !colorValid}>
          {saving ? "Salvando..." : "Salvar"}
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onClose}>
          Cancelar
        </button>
        {isTvPanelCustomized(settings) && (
          <button className="btn btn-ghost btn-sm" onClick={handleReset} disabled={saving} style={{ marginLeft: "auto" }}>
            Restaurar o padrão
          </button>
        )}
      </div>
    </Modal>
  );
}
