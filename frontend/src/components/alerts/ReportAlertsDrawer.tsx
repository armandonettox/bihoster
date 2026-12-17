import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { extractErrorMessage } from "../../api/client";
import * as alertsApi from "../../api/alerts";
import type { Alert, AlertFilter, Measure } from "../../api/alerts";
import type { Report } from "../../api/reports";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { formatDateTime } from "../../utils/datetime";
import { alertTitle, describeAlert, describeFilter } from "../../utils/alertDraft";
import { formatPersonName } from "../../utils/personName";
import { rankMeasuresByName } from "../../utils/measureRank";
import ConfirmDialog from "../ConfirmDialog";
import Modal from "../Modal";
import type { ClickedVisual, ReportEmbedHandle, VisualMeasure } from "../ReportEmbed";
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

/** Uma medida que dá para acompanhar: cada uma ganha a sua linha "Criar" no visual escolhido */
interface Option {
  key: string;
  label: string;
  title: string;
  measure: Measure;
}

/** Um item da lista "Selecione um visual...": um visual da página (rótulo = título, ou "tipo N" sem título, como no Power BI
 * Service). Sem como ler os visuais, a lista usa as medidas do modelo e cada uma já traz a sua medida em `measures`. */
interface VisualOption {
  key: string;
  label: string;
  name: string;
  title: string;
  measures?: Option[];
}

const NO_VALUE_MESSAGE = "Este visual não tem um valor para acompanhar.";

/** Visuais que mostram um valor só: se o nome do campo não casa com o modelo, vale oferecer as medidas do modelo (uma segmentação não) */
const SINGLE_VALUE_VISUAL_TYPES = ["card", "cardVisual", "multiRowCard", "kpi", "gauge"];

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
/** Ler os filtros do relatório depende do embed responder; se ele não responde, o alerta é criado sem filtros em vez de
 * deixar o botão Criar travado. */
const READ_FILTERS_TIMEOUT_MS = 8_000;
const MODEL_FALLBACK_PREFIX = "medida:";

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
  const [visuals, setVisuals] = useState<VisualOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  // O visual escolhido (na lista ou clicando no relatório), as medidas dele (null enquanto lê) e o aviso quando não dá
  const [selected, setSelected] = useState<VisualOption | null>(null);
  const [measures, setMeasures] = useState<Option[] | null>(null);
  const [clickMessage, setClickMessage] = useState<string | null>(null);
  const [creatingKey, setCreatingKey] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<Alert | null>(null);
  const [details, setDetails] = useState<Alert | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [footerMenu, setFooterMenu] = useState(false);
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

  // Os visuais da página aberta; sem nenhum (página sem visuais, ou que não responde), as medidas do modelo
  useEffect(() => {
    let cancelled = false;
    async function loadOptions() {
      const [pageResult, modelResult] = await Promise.allSettled([
        embedRef.current ? withTimeout(embedRef.current.listPageVisuals(), PAGE_MEASURES_TIMEOUT_MS) : Promise.resolve([]),
        withTimeout(alertsApi.listReportMeasures(workspaceId, report.id), PAGE_MEASURES_TIMEOUT_MS),
      ]);
      if (cancelled) return;
      const model = modelResult.status === "fulfilled" ? modelResult.value : [];
      if (model.length > 0) {
        modelMeasures.current = new Map(model.map((m) => [m.measure_name, m]));
        modelMeasuresLoose.current = new Map(model.map((m) => [looseName(m.measure_name), m]));
      }
      const fromPage = pageResult.status === "fulfilled" ? pageResult.value : [];
      if (fromPage.length > 0) {
        return setVisuals(fromPage.map((v) => ({ key: v.name, label: v.label, name: v.name, title: v.title })));
      }
      if (model.length > 0) {
        return setVisuals(
          model.map((m) => {
            const option = optionFromVisual({ ...m, visual_title: "" });
            return { key: `${MODEL_FALLBACK_PREFIX}${option.key}`, label: m.measure_name, name: "", title: "", measures: [option] };
          }),
        );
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

  // Quem escolheu por último vale: uma leitura lenta de um visual não pode desfazer a escolha seguinte
  const turnRef = useRef(0);

  /** Escolhe um visual: lê as medidas dele, escurece o resto do relatório e mostra "Criar um alerta para" */
  function selectVisual(visual: VisualOption) {
    const turn = ++turnRef.current;
    const embed = embedRef.current;
    setSelected(visual);
    setClickMessage(null);
    embed?.spotlightVisual(visual.name || null).catch(() => {});
    if (visual.measures) {
      setMeasures(visual.measures);
      return;
    }
    setMeasures(null);
    if (!embed) {
      setMeasures([]);
      setClickMessage("Não foi possível ler este visual. Escolha na lista.");
      return;
    }
    embed
      .getVisualMeasures({ name: visual.name, title: visual.title })
      .then((found) => {
        if (turn !== turnRef.current) return;
        const mapped = toOptions(found);
        // Cartão cujo nome não casa com nenhuma medida do modelo: em vez de um beco sem saída, a pessoa escolhe a medida certa
        const field = found[0]?.measure_name;
        if (mapped.length === 0 && field && found.some((m) => m.visual_type && SINGLE_VALUE_VISUAL_TYPES.includes(m.visual_type)) && modelMeasures.current && modelMeasures.current.size > 0) {
          // As que mais se parecem com o nome do cartão vêm primeiro: a lista do modelo passa de cem medidas
          const ranked = rankMeasuresByName(Array.from(modelMeasures.current.values()), field);
          setMeasures(ranked.map((m) => optionFromVisual({ ...m, visual_title: "" })));
          setClickMessage(`Não achei a medida "${field}" no modelo pelo nome. Escolha abaixo a medida certa.`);
          return;
        }
        setMeasures(mapped);
        if (mapped.length === 0) setClickMessage(NO_VALUE_MESSAGE);
      })
      .catch(() => {
        if (turn !== turnRef.current) return;
        setMeasures([]);
        setClickMessage("Não foi possível ler este visual. Escolha na lista.");
      });
  }

  const visualsRef = useRef(visuals);
  visualsRef.current = visuals;
  const selectVisualRef = useRef(selectVisual);
  selectVisualRef.current = selectVisual;

  // Na aba "Criar alerta" o relatório continua clicável: clicar num visual escolhe esse visual, como no Power BI Service
  useEffect(() => {
    const embed = embedRef.current;
    if (tab !== "create" || !can.create || !embed) return;
    return embed.onVisualClick((clicked: ClickedVisual) => {
      const known =
        visualsRef.current.find((v) => v.name && v.name === clicked.name) ??
        (clicked.title ? visualsRef.current.find((v) => v.title === clicked.title) : undefined);
      // Visual que a lista não traz (a lista veio do modelo, ou ele não tem valor): tenta ler assim mesmo
      selectVisualRef.current(known ?? { key: `clique:${clicked.name || clicked.title}`, label: clicked.title || clicked.name, name: clicked.name, title: clicked.title });
    });
  }, [tab, can.create, embedRef]);

  function clearSelection() {
    turnRef.current += 1;
    setSelected(null);
    setMeasures(null);
    setClickMessage(null);
    embedRef.current?.spotlightVisual(null).catch(() => {});
  }

  // O destaque some ao sair da aba ou fechar a gaveta
  useEffect(() => {
    const embed = embedRef.current;
    return () => {
      embed?.spotlightVisual(null).catch(() => {});
    };
  }, [embedRef]);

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

  async function handleCreate(selectedOption: Option) {
    if (creatingKey) return;
    if (!user?.email) {
      setActionError("Seu usuário não tem e-mail cadastrado para receber o alerta.");
      return;
    }
    setCreatingKey(selectedOption.key);
    setActionError(null);
    try {
      // Os filtros que a pessoa vê agora no relatório vão com o alerta: o servidor consulta a medida com eles
      let filters: AlertFilter[] = [];
      let skipped = 0;
      try {
        const reading = embedRef.current?.getAlertFilters(selected?.name ?? "");
        const read = reading ? await withTimeout(reading, READ_FILTERS_TIMEOUT_MS) : undefined;
        if (read) {
          filters = read.filters;
          skipped = read.skipped;
        }
      } catch {
        skipped = 1;
      }
      // Como no Power BI: o botão Criar já grava o alerta, com a regra "Alterações" e o envio para quem criou
      const created = await alertsApi.createAlert(workspaceId, report.id, {
        name: `${selectedOption.title} Alerta`,
        measure_name: selectedOption.measure.measure_name,
        table_name: selectedOption.measure.table_name || null,
        condition: "changes",
        threshold: null,
        recipients: [user.email.toLowerCase()],
        ...(filters.length > 0 ? { filters } : {}),
      });
      await load();
      clearSelection();
      setTabChosen(true);
      setTab("manage");
      setOpenId(created.id);
      showToast(skipped > 0 ? `Alerta criado. ${skipped} filtro(s) do relatório não puderam ser aplicados ao alerta.` : "Alerta criado.");
    } catch (err) {
      setActionError(extractErrorMessage(err) || "Não foi possível criar o alerta.");
    } finally {
      setCreatingKey(null);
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
          <h2>Alertas</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHelpOpen(true)} aria-label="Ajuda sobre alertas">
            <span className="material-symbols-outlined" aria-hidden="true">help</span>
          </button>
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
              {!can.create ? (
                <p className="field-hint">Você não tem permissão para criar alertas neste relatório.</p>
              ) : (
                <>
                  {!selected && (
                    <div className="alr-intro">
                      <span className="alr-intro-icon" aria-hidden="true">
                        <span className="material-symbols-outlined">notifications</span>
                      </span>
                      <h3>Nunca perca uma alteração importante</h3>
                      <p>
                        Os alertas monitoram seus dados e avisam você por e-mail quando há uma alteração importante: uma meta é atingida, um
                        número cai ou um valor aumenta repentinamente.
                      </p>
                    </div>
                  )}
                  <p className="alr-pick-hint" role="status">
                    {selected ? "Visual selecionado. Clique em outro visual para alternar." : "Clique em um visual no relatório"}
                  </p>
                  {!selected && (
                    <div className="alr-or" aria-hidden="true">
                      <span>Ou</span>
                    </div>
                  )}
                  <div className="sub-field">
                    <label htmlFor="alr-visual" className="sub-label">{selected ? "Visual selecionado" : "Escolha na lista"}</label>
                    <select
                      id="alr-visual"
                      className="input"
                      value={selected?.key ?? ""}
                      disabled={loadingOptions || visuals.length === 0}
                      onChange={(e) => {
                        const next = visuals.find((v) => v.key === e.target.value);
                        if (next) selectVisual(next);
                        else clearSelection();
                      }}
                    >
                      <option value="">{loadingOptions ? "Carregando visuais..." : "Selecione um visual..."}</option>
                      {selected && !visuals.some((v) => v.key === selected.key) && <option value={selected.key}>{selected.label}</option>}
                      {visuals.map((v) => (
                        <option key={v.key} value={v.key}>{v.label}</option>
                      ))}
                    </select>
                    {optionsError && <p className="sub-field-error" role="alert">{optionsError}</p>}
                    {!loadingOptions && !optionsError && visuals.length === 0 && (
                      <p className="field-hint">Nenhum visual com valor na página aberta. Vá a uma página com cartões ou gráficos e abra os alertas de novo.</p>
                    )}
                  </div>
                  {selected && (
                    <div className="alr-create-box">
                      <p className="alr-create-label">Criar um alerta para</p>
                      {measures === null && <p className="field-hint" role="status">Lendo o visual...</p>}
                      {clickMessage && <p className="sub-field-error" role="alert">{clickMessage}</p>}
                      {measures && measures.length > 0 && (
                        <p className="field-hint">O alerta confere o valor com os filtros que o relatório está mostrando agora.</p>
                      )}
                      {measures?.map((option) => (
                        <div className="alr-create-row" key={option.key}>
                          <span className="alr-create-target" title={option.label}>
                            <span className="material-symbols-outlined" aria-hidden="true">calculate</span>
                            {option.label}
                          </span>
                          <button type="button" className="btn btn-primary btn-sm" disabled={creatingKey !== null} onClick={() => handleCreate(option)}>
                            {creatingKey === option.key ? "Criando..." : "Criar"}
                          </button>
                        </div>
                      ))}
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
              {items !== null && <p className="field-hint">Selecione um alerta para modificar ou remover:</p>}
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
                <button type="button" className="btn btn-primary alr-new" onClick={() => chooseTab("create")}>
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
          <div className="alr-footer-more">
            <button type="button" className="btn btn-ghost btn-sm" aria-label="Mais opções do rodapé" aria-expanded={footerMenu} onClick={() => setFooterMenu((v) => !v)}>
              <span className="material-symbols-outlined" aria-hidden="true">more_horiz</span>
            </button>
            {footerMenu && (
              <div className="alr-footer-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFooterMenu(false);
                    setHelpOpen(true);
                  }}
                >
                  Saiba mais
                </button>
              </div>
            )}
          </div>
        </footer>
      </aside>

      {helpOpen && (
        <Modal title="Sobre os alertas" onClose={() => setHelpOpen(false)}>
          <div className="alr-help">
            <p>Os alertas avisam por e-mail quando o valor de uma medida de um cartão ou de outro visual do relatório muda ou atinge uma condição.</p>
            <ul>
              <li>Escolha o visual na lista ou clicando nele no relatório e use Criar na medida que quer acompanhar.</li>
              <li>O servidor confere o valor com os filtros que o relatório mostrava ao criar o alerta, e envia o aviso aos destinatários.</li>
              <li>Em Gerenciar alertas você muda a condição, a frequência e os destinatários, pausa ou exclui o alerta.</li>
            </ul>
            <p>
              Para saber como os alertas funcionam no Power BI, veja{" "}
              <a href="https://learn.microsoft.com/pt-br/power-bi/create-reports/service-set-data-alerts" target="_blank" rel="noopener noreferrer">a documentação da Microsoft</a>.
            </p>
          </div>
        </Modal>
      )}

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
              <span className="sub-read-label">Filtros do relatório</span>
              <span className="sub-read-value">
                {details.filters && details.filters.length > 0
                  ? details.filters.map((f) => describeFilter(f)).join("; ")
                  : "Nenhum: o alerta confere o valor total da medida."}
              </span>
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
