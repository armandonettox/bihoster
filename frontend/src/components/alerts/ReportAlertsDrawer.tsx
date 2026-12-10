import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { extractErrorMessage } from "../../api/client";
import * as alertsApi from "../../api/alerts";
import type { Alert, Measure } from "../../api/alerts";
import type { Report } from "../../api/reports";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { formatDateTime } from "../../utils/datetime";
import { alertTitle, describeAlert } from "../../utils/alertDraft";
import { formatPersonName } from "../../utils/personName";
import ConfirmDialog from "../ConfirmDialog";
import Modal from "../Modal";
import type { ReportEmbedHandle, VisualMeasure } from "../ReportEmbed";
import AlertCard from "./AlertCard";

/** O que a pessoa pode fazer aqui; sem isso, tudo (quem vê a gaveta já passou pelas permissões) */
export interface AlertActions {
  create: boolean;
  edit: boolean;
  delete: boolean;
}

const ALL_ALERT_ACTIONS: AlertActions = { create: true, edit: true, delete: true };

const STATUS_LABEL: Record<string, string> = { ok: "Sem disparo", triggered: "Disparado", error: "Erro", skipped: "Aguardando" };

type Tab = "create" | "manage";

/** Uma medida que dá para acompanhar: o que aparece na lista "Selecione um visual..." */
interface Option {
  key: string;
  label: string;
  title: string;
  measure: Measure;
}

const optionKey = (m: Measure) => `${m.table_name}\u0001${m.measure_name}`;

/** Nome sem maiúsculas, acentos, espaços nem sublinhados: "Vidas ativas" e `vidas_ativas` ficam iguais */
const looseName = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** Uma medida lida de um visual vira uma opção da lista. O rótulo é o nome da medida, não o título do visual: o título costuma ser
 * genérico ("Cartão") ou longo, e visuais diferentes com a mesma medida viram um alerta só (o Power BI também mostra a medida). */
function optionFromVisual(m: VisualMeasure): Option {
  const measure = { measure_name: m.measure_name, table_name: m.table_name };
  return { key: optionKey(measure), label: m.measure_name, title: m.measure_name, measure };
}

/** Ler os visuais da página abre uma exportação por visual; num relatório pesado (ou que não responde) isso demora, e a lista
 * do modelo atende no lugar. */
const PAGE_MEASURES_TIMEOUT_MS = 10_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("tempo esgotado")), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** Os alertas de um relatório numa gaveta à direita, como o botão Alertas e monitoramento do Power BI Service: abas "Criar
 * alerta" e "Gerenciar alertas", o botão Criar que já grava o alerta (regra "Alterações", e-mail para você), cada alerta num
 * cartão com a regra editável e "Aplicar". O servidor confere o valor da medida e envia e-mail quando a regra é atendida. */
export default function ReportAlertsDrawer({
  report,
  workspaceId,
  embedRef,
  can = ALL_ALERT_ACTIONS,
  onClose,
}: {
  report: Report;
  workspaceId: number;
  embedRef: RefObject<ReportEmbedHandle | null>;
  can?: AlertActions;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [tab, setTab] = useState<Tab>("create");
  const [tabChosen, setTabChosen] = useState(false);
  const [items, setItems] = useState<Alert[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [options, setOptions] = useState<Option[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState("");
  // Clique num visual do relatório: as medidas dele (se tem mais de uma, a lista mostra só elas) e o aviso quando não dá
  const [candidates, setCandidates] = useState<Option[] | null>(null);
  const [pickedByClick, setPickedByClick] = useState(false);
  const [clickMessage, setClickMessage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<Alert | null>(null);
  const [details, setDetails] = useState<Alert | null>(null);
  const [discardThen, setDiscardThen] = useState<(() => void) | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await alertsApi.listReportAlerts(workspaceId, report.id));
      setLoadError(null);
    } catch (err) {
      setLoadError(extractErrorMessage(err) || "Não foi possível carregar os alertas.");
    }
  }, [workspaceId, report.id]);

  useEffect(() => {
    load();
  }, [load]);

  // Quem já tem alertas abre direto em "Gerenciar alertas", como o Power BI
  useEffect(() => {
    if (!tabChosen && items !== null && items.length > 0) setTab("manage");
  }, [items, tabChosen]);

  // As medidas reais do modelo (nome e tabela): os visuais também trazem colunas, eixos e campos de texto, que não servem para alerta
  const modelMeasures = useRef<Map<string, Measure> | null>(null);
  // O mesmo por um nome "simplificado": o visual mostra "Vidas ativas" para a medida `vidas_ativas`
  const modelMeasuresLoose = useRef<Map<string, Measure> | null>(null);

  /** Só medidas de verdade, sem repetir; sem a lista do modelo, aceita o que o visual trouxe */
  function toOptions(found: VisualMeasure[]): Option[] {
    const result: Option[] = [];
    const seen = new Set<string>();
    for (const m of found) {
      const real = modelMeasures.current
        ? (modelMeasures.current.get(m.measure_name) ?? modelMeasuresLoose.current?.get(looseName(m.measure_name)))
        : { measure_name: m.measure_name, table_name: m.table_name };
      if (!real) continue;
      const option = optionFromVisual({ ...real, visual_title: m.visual_title });
      if (seen.has(option.key)) continue;
      seen.add(option.key);
      result.push(option);
    }
    return result;
  }

  // As medidas dos visuais da página aberta; sem nenhuma (página sem visuais), as medidas do modelo
  useEffect(() => {
    let cancelled = false;
    async function loadOptions() {
      const [pageResult, modelResult] = await Promise.allSettled([
        embedRef.current ? withTimeout(embedRef.current.getPageMeasures(), PAGE_MEASURES_TIMEOUT_MS) : Promise.resolve([] as VisualMeasure[]),
        withTimeout(alertsApi.listReportMeasures(workspaceId, report.id), PAGE_MEASURES_TIMEOUT_MS),
      ]);
      if (cancelled) return;
      const model = modelResult.status === "fulfilled" ? modelResult.value : [];
      if (model.length > 0) {
        modelMeasures.current = new Map(model.map((m) => [m.measure_name, m]));
        modelMeasuresLoose.current = new Map(model.map((m) => [looseName(m.measure_name), m]));
      }
      const fromPage = pageResult.status === "fulfilled" ? toOptions(pageResult.value) : [];
      if (fromPage.length > 0) return setOptions(fromPage);
      if (model.length > 0) {
        return setOptions(model.map((m) => ({ key: optionKey(m), label: m.measure_name, title: m.measure_name, measure: m })));
      }
      if (modelResult.status === "rejected") setOptionsError("Não foi possível listar os visuais e medidas deste relatório.");
    }
    loadOptions().finally(() => !cancelled && setLoadingOptions(false));
    return () => {
      cancelled = true;
    };
    // O relatório da gaveta não muda enquanto ela está aberta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Na aba "Criar alerta" o relatório continua clicável: clicar num visual escolhe a medida dele, como no Power BI Service
  useEffect(() => {
    const embed = embedRef.current;
    if (tab !== "create" || !can.create || !embed) return;
    let latest = 0;
    const stop = embed.onVisualClick((visual) => {
      const turn = ++latest;
      setClickMessage(null);
      embed
        .getVisualMeasures(visual)
        .then((found) => {
          if (turn !== latest) return;
          const mapped = toOptions(found);
          if (mapped.length === 0) {
            setCandidates(null);
            setSelectedKey("");
            setPickedByClick(false);
            setClickMessage("Este visual não tem um valor para acompanhar.");
            return;
          }
          // A medida de um visual pode não estar na lista da página (ex.: a lista veio do modelo): entra junto
          setOptions((previous) => [...previous, ...mapped.filter((m) => !previous.some((o) => o.key === m.key))]);
          setCandidates(mapped.length > 1 ? mapped : null);
          setSelectedKey(mapped.length === 1 ? mapped[0].key : "");
          setPickedByClick(true);
        })
        .catch(() => {
          if (turn === latest) setClickMessage("Não foi possível ler este visual. Escolha na lista.");
        });
    });
    return stop;
  }, [tab, can.create, embedRef]);

  function clearSelection() {
    setSelectedKey("");
    setCandidates(null);
    setPickedByClick(false);
    setClickMessage(null);
  }

  /** Só segue direto se não há nada por salvar; senão pergunta antes de descartar. */
  function guard(then: () => void) {
    if (dirty) setDiscardThen(() => then);
    else then();
  }

  function close() {
    guard(onClose);
  }
  useEscapeKey(close, !details && !toDelete && !discardThen);

  function chooseTab(next: Tab) {
    if (next === tab) return;
    guard(() => {
      setTabChosen(true);
      setTab(next);
      setActionError(null);
    });
  }

  const selected = useMemo(() => options.find((o) => o.key === selectedKey) ?? null, [options, selectedKey]);

  async function handleCreate() {
    if (!selected || creating) return;
    if (!user?.email) {
      setActionError("Seu usuário não tem e-mail cadastrado para receber o alerta.");
      return;
    }
    setCreating(true);
    setActionError(null);
    try {
      // Como no Power BI: o botão Criar já grava o alerta, com a regra "Alterações" e o envio para quem criou
      const created = await alertsApi.createAlert(workspaceId, report.id, {
        name: `${selected.title} Alerta`,
        measure_name: selected.measure.measure_name,
        table_name: selected.measure.table_name || null,
        condition: "changes",
        threshold: null,
        recipients: [user.email.toLowerCase()],
      });
      await load();
      clearSelection();
      setTabChosen(true);
      setTab("manage");
      setOpenId(created.id);
      showToast("Alerta criado.");
    } catch (err) {
      setActionError(extractErrorMessage(err) || "Não foi possível criar o alerta.");
    } finally {
      setCreating(false);
    }
  }

  function toggleCard(id: number) {
    if (openId === id) return guard(() => setOpenId(null));
    guard(() => setOpenId(id));
  }

  async function handleDelete(target: Alert) {
    setActionError(null);
    try {
      await alertsApi.deleteAlert(workspaceId, target.id);
      if (openId === target.id) setOpenId(null);
      await load();
    } catch (err) {
      setActionError(extractErrorMessage(err) || "Não foi possível excluir o alerta.");
    }
  }

  const count = items?.length ?? 0;

  return (
    <>
      {/* Painel ao lado do relatório, sem fundo escurecido: o relatório segue clicável para escolher o visual */}
      <aside className="rpt-drawer sub-drawer alr-drawer alr-docked" role="complementary" aria-label={`Alertas de ${report.name}`}>
        <header>
          <div>
            <h2>Alertas</h2>
            <div className="rpt-sub">{report.name}</div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={close} aria-label="Fechar">
            <span className="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        </header>

        <div className="alr-tabs" role="tablist" aria-label="Alertas">
          <button type="button" role="tab" aria-selected={tab === "create"} className={`alr-tab${tab === "create" ? " alr-tab-on" : ""}`} onClick={() => chooseTab("create")}>
            Criar alerta
          </button>
          <button type="button" role="tab" aria-selected={tab === "manage"} className={`alr-tab${tab === "manage" ? " alr-tab-on" : ""}`} onClick={() => chooseTab("manage")}>
            Gerenciar alertas{items !== null && count > 0 ? ` (${count})` : ""}
          </button>
        </div>

        <div className="rpt-drawer-body" role="tabpanel">
          {actionError && (
            <p className="auth-error" role="alert">
              {actionError}
            </p>
          )}

          {tab === "create" ? (
            <div className="alr-create">
              <p className="field-hint">
                Receba um e-mail quando o valor de um visual mudar ou atingir o que você definir. O servidor confere o valor e avisa.
              </p>
              {!can.create ? (
                <p className="field-hint">Você não tem permissão para criar alertas neste relatório.</p>
              ) : (
                <>
                  <p className="alr-pick-hint" role="status">
                    {pickedByClick
                      ? candidates
                        ? "Este visual tem mais de uma medida. Escolha uma abaixo ou clique em outro visual."
                        : "Visual selecionado. Clique em outro visual para alternar."
                      : "Clique em um visual no relatório ou escolha na lista."}
                  </p>
                  {clickMessage && <p className="sub-field-error" role="alert">{clickMessage}</p>}
                  <div className="sub-field">
                    <label htmlFor="alr-visual" className="sub-label">{pickedByClick ? "Visual selecionado" : "Selecione um visual"}</label>
                    <select id="alr-visual" className="input" value={selectedKey} disabled={loadingOptions || options.length === 0} onChange={(e) => setSelectedKey(e.target.value)}>
                      <option value="">{loadingOptions ? "Carregando visuais..." : candidates ? "Selecione uma medida..." : "Selecione um visual..."}</option>
                      {(candidates ?? options).map((o) => (
                        <option key={o.key} value={o.key}>{o.label}</option>
                      ))}
                    </select>
                    {optionsError && <p className="sub-field-error" role="alert">{optionsError}</p>}
                    {!loadingOptions && !optionsError && options.length === 0 && (
                      <p className="field-hint">Nenhum visual com medida na página aberta. Vá a uma página com cartões ou gráficos e abra os alertas de novo.</p>
                    )}
                  </div>
                  {selected && (
                    <div className="alr-create-box">
                      <p className="alr-create-label">Criar um alerta para:</p>
                      <div className="alr-create-row">
                        <span className="alr-create-target" title={selected.label}>
                          <span className="material-symbols-outlined" aria-hidden="true">numbers</span>
                          {selected.label}
                        </span>
                        <button type="button" className="btn btn-primary btn-sm" disabled={creating} onClick={handleCreate}>
                          {creating ? "Criando..." : "Criar"}
                        </button>
                      </div>
                      <button type="button" className="btn btn-secondary btn-sm alr-create-cancel" onClick={clearSelection}>
                        Cancelar
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="alr-manage">
              {loadError && <p className="auth-error">{loadError}</p>}
              {items === null && !loadError && (
                <div aria-hidden="true">
                  <div className="rpt-skel" />
                  <div className="rpt-skel" />
                </div>
              )}
              {items !== null && items.length === 0 && (
                <div className="sub-empty">
                  <span className="sub-empty-icon" aria-hidden="true">
                    <span className="material-symbols-outlined">notifications</span>
                  </span>
                  <h3>Ainda não há alertas</h3>
                  <p>Receba um e-mail quando um valor deste relatório mudar ou atingir o que você definir.</p>
                </div>
              )}
              {items !== null && items.length > 0 && <p className="field-hint">Selecione um alerta para modificar ou remover:</p>}
              {items?.map((alert) => (
                <AlertCard
                  key={alert.id}
                  alert={alert}
                  workspaceId={workspaceId}
                  expanded={openId === alert.id}
                  canEdit={can.edit && alert.can_edit !== false}
                  canDelete={can.delete && alert.can_delete !== false}
                  onToggle={() => toggleCard(alert.id)}
                  onChanged={load}
                  onDelete={() => setToDelete(alert)}
                  onDetails={() => setDetails(alert)}
                  onDirtyChange={setDirty}
                  onError={setActionError}
                />
              ))}
              {can.create && (
                <button type="button" className="btn btn-secondary alr-new" onClick={() => chooseTab("create")}>
                  <span className="material-symbols-outlined" aria-hidden="true">add</span>
                  Novo alerta
                </button>
              )}
            </div>
          )}
        </div>

        <footer className="alr-footer">
          <span className="alr-footer-title">Localização de salvamento de alertas</span>
          <span className="alr-footer-text">
            <span className="material-symbols-outlined" aria-hidden="true">bolt</span>
            Alertas do BIHoster (verificados pelo servidor)
          </span>
        </footer>
      </aside>

      {toDelete && (
        <ConfirmDialog
          title="Excluir alerta"
          message="Isso removerá o alerta permanentemente e nenhuma outra mensagem será enviada."
          confirmLabel="Confirmar"
          onCancel={() => setToDelete(null)}
          onConfirm={() => {
            const target = toDelete;
            setToDelete(null);
            handleDelete(target);
          }}
        />
      )}
      {discardThen && (
        <ConfirmDialog
          title="Descartar alterações"
          message="Há alterações não salvas neste alerta. Descartar e continuar?"
          confirmLabel="Descartar"
          onCancel={() => setDiscardThen(null)}
          onConfirm={() => {
            const next = discardThen;
            setDiscardThen(null);
            setDirty(false);
            // As alterações ficam no cartão: ao fechar o cartão ou trocar de aba ele perde o rascunho
            setOpenId(null);
            next();
          }}
        />
      )}
      {details && (
        <Modal title={`Quando ${details.measure_name}`} onClose={() => setDetails(null)}>
          <div className="alr-details">
            <div className="sub-read-row">
              <span className="sub-read-label">Alerta</span>
              <span className="sub-read-value">{alertTitle(details)}</span>
            </div>
            <div className="sub-read-row">
              <span className="sub-read-label">Medida</span>
              <span className="sub-read-value">{details.table_name ? `${details.table_name} / ${details.measure_name}` : details.measure_name}</span>
            </div>
            <div className="sub-read-row">
              <span className="sub-read-label">Regra</span>
              <span className="sub-read-value">{describeAlert(details)}</span>
            </div>
            <div className="sub-read-row">
              <span className="sub-read-label">Enviar notificação por e-mail para</span>
              <span className="sub-read-value">{details.recipients.join(", ")}</span>
            </div>
            <div className="sub-read-row">
              <span className="sub-read-label">Verificação</span>
              <span className="sub-read-value">
                A cada {details.check_interval_minutes} minutos; depois de um disparo, só avisa de novo em {details.cooldown_hours} hora(s).
              </span>
            </div>
            <div className="sub-read-row">
              <span className="sub-read-label">Último valor</span>
              <span className="sub-read-value">
                {details.last_value != null ? details.last_value : "ainda não conferido"}
                {details.last_checked_at ? ` em ${formatDateTime(details.last_checked_at, "UTC")}` : ""}
                {details.last_status ? ` (${STATUS_LABEL[details.last_status] ?? details.last_status})` : ""}
              </span>
            </div>
            {details.last_triggered_at && (
              <div className="sub-read-row">
                <span className="sub-read-label">Último disparo</span>
                <span className="sub-read-value">{formatDateTime(details.last_triggered_at, "UTC")}</span>
              </div>
            )}
            {details.created_by_name && <p className="field-hint">Criado por {formatPersonName(details.created_by_name)}.</p>}
            <div className="alr-details-actions">
              <button type="button" className="btn btn-primary" onClick={() => setDetails(null)}>
                Concluído
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
