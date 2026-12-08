import { useCallback, useEffect, useState } from "react";
import { assetUrl } from "../../api/client";
import { fetchTvItemPreview, type TvDevice, type TvItem } from "../../api/tvs";
import { formatAgo } from "../../utils/tvTime";
import MenuIcon from "../MenuIcon";

type View = "auto" | "sim";

/** A previa da TV numa tela 16:9, de dois jeitos. SIMULACAO: passa os itens da programacao salva na ordem e no tempo de cada
 * um, como a TV faria, mesmo sem nenhuma TV conectada. AO VIVO: mostra o item que um aparelho conectado esta exibindo agora.
 * Imagem aparece como e; video do YouTube mostra a capa; pagina de relatorio em modo imagem mostra a imagem real, se a pessoa
 * ve o relatorio (o servidor confere; com RLS, tambem a funcao), e um cartao com o nome e a pagina quando nao ha imagem. */
export default function TvPreview({ tvId, items, devices, draftItems }: { tvId: number; items: TvItem[]; devices: TvDevice[]; draftItems?: TvItem[] }) {
  const online = devices.filter((d) => d.online);
  const [chosen, setChosen] = useState<number | null>(null);
  const [view, setView] = useState<View>("auto");
  // Sem escolha, acompanha o primeiro aparelho que ja informou o item (os que ainda nao informaram ficam por ultimo)
  const device = online.find((d) => d.id === chosen) ?? online.find((d) => d.current_item_id != null) ?? online[0] ?? null;
  const livePosition = device?.current_item_id != null ? items.findIndex((i) => i.id === device.current_item_id) : -1;
  const canLive = device !== null && livePosition >= 0;
  // Com TV informando o item, acompanha ao vivo; sem TV (ou se a pessoa escolher), roda a simulacao
  const live = view !== "sim" && canLive;

  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [epoch, setEpoch] = useState(0);
  // A simulacao acompanha a lista em edicao (com o que ainda nao foi salvo); o ao vivo so conhece o que esta salvo
  const simItems = draftItems ?? items;
  const count = simItems.length;
  const simItem = count > 0 ? simItems[index % count] : null;

  // Se a lista encolheu, volta ao primeiro
  useEffect(() => {
    if (count > 0 && index >= count) {
      setIndex(0);
      setEpoch((e) => e + 1);
    }
  }, [count, index]);

  const step = useCallback(
    (delta: 1 | -1) => {
      if (count < 2) return;
      setIndex((i) => (i + delta + count) % count);
      setEpoch((e) => e + 1);
    },
    [count],
  );

  // Cada item fica o proprio tempo e a lista volta ao primeiro no fim, como na TV
  const simId = simItem?.id;
  const simSeconds = simItem?.seconds;
  useEffect(() => {
    if (live || paused || count < 2 || simSeconds == null) return;
    const timer = setTimeout(() => step(1), simSeconds * 1000);
    return () => clearTimeout(timer);
  }, [live, paused, count, simId, simSeconds, epoch, step]);

  const item = live ? items[livePosition] : simItem;

  return (
    <section className="card tv-section tv-preview" aria-label="Prévia da TV">
      <div className="tv-preview-head">
        <h2>Prévia da TV</h2>
        <div className="tv-preview-views" role="group" aria-label="Tipo de prévia">
          <button type="button" className={`btn btn-sm ${!live ? "btn-primary" : "btn-secondary"}`} aria-pressed={!live} onClick={() => setView("sim")}>
            Simulação
          </button>
          <button
            type="button"
            className={`btn btn-sm ${live ? "btn-primary" : "btn-secondary"}`}
            aria-pressed={live}
            disabled={!canLive}
            title={canLive ? undefined : "Nenhuma TV conectada informando o que mostra"}
            onClick={() => setView("auto")}
          >
            Ao vivo na TV
          </button>
        </div>
        {live && online.length > 1 && (
          <div className="tv-preview-devices" role="group" aria-label="Aparelho">
            {online.map((d) => (
              <button
                key={d.id}
                type="button"
                className={`btn btn-sm ${d.id === device?.id ? "btn-primary" : "btn-secondary"}`}
                aria-pressed={d.id === device?.id}
                onClick={() => setChosen(d.id)}
              >
                {d.label}
              </button>
            ))}
          </div>
        )}
        {live && device && <span className="tv-status tv-status-live">{device.label}</span>}
        {!canLive && (
          <span className="tv-muted tv-preview-hint">{device ? `${device.label} conectada, ainda sem informar o que mostra` : "Nenhuma TV conectada agora"}</span>
        )}
      </div>

      <div className="tv-preview-stage">
        {item ? <ItemScreen key={item.id} tvId={tvId} item={item} /> : <Empty icon="playlist_add" title="Nenhum item na programação ainda" text="Adicione páginas de relatório, imagens ou vídeos do YouTube e a prévia passa por eles aqui." />}
        {!live && item && count > 1 && (
          <span className="tv-preview-progress" aria-hidden="true">
            <span key={`${simId}-${epoch}`} style={{ animationDuration: `${item.seconds}s`, animationPlayState: paused ? "paused" : "running" }} />
          </span>
        )}
      </div>

      {live && item && (
        <p className="tv-muted tv-preview-caption">
          Ao vivo: item {livePosition + 1} de {count}, {item.seconds}s na tela. Última confirmação do aparelho {formatAgo(device!.last_seen_at)}.
        </p>
      )}
      {!live && item && (
        <div className="tv-preview-controls">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => step(-1)} disabled={count < 2} aria-label="Item anterior">
            <MenuIcon name="skip_previous" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setPaused((p) => !p);
              setEpoch((e) => e + 1);
            }}
            disabled={count < 2}
            aria-label={paused ? "Continuar a simulação" : "Pausar a simulação"}
          >
            <MenuIcon name={paused ? "play_arrow" : "pause"} />
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => step(1)} disabled={count < 2} aria-label="Próximo item">
            <MenuIcon name="skip_next" />
          </button>
          <span className="tv-muted">
            Simulação da programação{draftItems ? " (com as mudanças ainda não salvas)" : " salva"}: item {(index % count) + 1} de {count}, {item.seconds}s na tela.
            {device && !canLive ? ` ${device.label} está conectado, mas ainda não informou o que mostra.` : ""}
          </span>
        </div>
      )}
    </section>
  );
}

function Empty({ icon, title, text }: { icon: string; title: string; text: string }) {
  return (
    <div className="tv-preview-empty">
      <MenuIcon name={icon} />
      <strong>{title}</strong>
      <span>{text}</span>
    </div>
  );
}

function ItemScreen({ tvId, item }: { tvId: number; item: TvItem }) {
  if (item.kind === "image" && item.image_url) {
    const url = assetUrl(item.image_url);
    // Imagem enviada nem sempre e 16:9: a propria imagem, desfocada, preenche o fundo (nunca faixa preta)
    return (
      <div className="tv-preview-fit">
        <div className="tv-preview-fit-bg" style={{ backgroundImage: `url("${url}")` }} aria-hidden="true" />
        <img className="tv-preview-media" src={url} alt={item.report_name ?? "Imagem na TV"} />
      </div>
    );
  }
  if (item.kind === "youtube" && item.video_id) return <YoutubeCover videoId={item.video_id} />;
  const image = item.display_mode === "image";
  if (item.kind === "report_page" && image && item.image_state === "ready") return <ReportShot tvId={tvId} item={item} />;
  // Item novo, ainda nao salvo: a imagem so e baixada depois de salvar
  if (item.kind === "report_page" && item.id < 0) return <ReportCard item={item} note="Salve a programação para ver a imagem real desta página." />;
  return <ReportCard item={item} />;
}

/** A capa 16:9 do video (a de tamanho maximo; se o video nao tem, a media). A "hqdefault" tem faixas pretas embutidas. */
function YoutubeCover({ videoId }: { videoId: string }) {
  const [fallback, setFallback] = useState(false);
  return (
    <div className="tv-preview-video">
      <img
        className="tv-preview-media tv-preview-cover"
        src={`https://i.ytimg.com/vi/${videoId}/${fallback ? "mqdefault" : "maxresdefault"}.jpg`}
        alt="Capa do vídeo do YouTube"
        onError={() => setFallback(true)}
      />
      <span className="tv-preview-play" aria-hidden="true">
        <MenuIcon name="play_arrow" />
      </span>
    </div>
  );
}

/** A imagem real da pagina do relatorio. Sem acesso (ou com erro), cai no cartao e explica o motivo. */
function ReportShot({ tvId, item }: { tvId: number; item: TvItem }) {
  const version = item.image_updated_at ?? "sem-versao";
  const [state, setState] = useState<{ url: string | null; failed: boolean }>({ url: null, failed: false });

  useEffect(() => {
    let cancelled = false;
    fetchTvItemPreview(tvId, item.id, version)
      .then((url) => !cancelled && setState({ url, failed: false }))
      .catch(() => !cancelled && setState({ url: null, failed: true }));
    return () => {
      cancelled = true;
    };
  }, [tvId, item.id, version]);

  // Como na TV: a imagem do relatorio ocupa a tela toda, sem faixas
  if (state.url) return <img className="tv-preview-media tv-preview-shot" src={state.url} alt={item.report_name ?? "Página do relatório"} />;
  return <ReportCard item={item} note={state.failed ? "A imagem real só aparece para quem tem acesso a este relatório." : "Carregando a imagem..."} />;
}

function ReportCard({ item, note }: { item: TvItem; note?: string }) {
  const image = item.display_mode === "image";
  return (
    <div className="tv-preview-empty">
      <MenuIcon name="bar_chart" />
      <strong>{item.report_name ?? "Página de relatório"}</strong>
      <span>
        {item.collection_name ? `${item.collection_name} · ` : ""}
        {item.page_name ?? ""}
      </span>
      <span className="tv-muted">{note ?? (image ? "Aparece como imagem do relatório" : "Aparece como relatório ao vivo")}</span>
    </div>
  );
}
