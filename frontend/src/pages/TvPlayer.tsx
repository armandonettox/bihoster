import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { assetUrl } from "../api/client";
import {
  connectTv,
  fetchItemEmbed,
  fetchItemImage,
  fetchPlaylist,
  forgetTvToken,
  peekItemImage,
  savedTvToken,
  sendHeartbeat,
  type KeepAwakeState,
  type PlayerItem,
  type Playlist,
} from "../api/tvPlayer";
import TvPanelCard from "../components/tv/TvPanelCard";
import { useBranding } from "../context/BrandingContext";
import { tvPanelLook } from "../utils/tvPanel";
import ReportEmbed, { type ReportEmbedHandle } from "../components/ReportEmbed";
import SlideshowProgress from "../components/SlideshowProgress";
import { NoWorkspaceProvider } from "../context/WorkspaceContext";

// Tambem e daqui que a TV descobre que ha uma imagem nova de relatorio (a versao da imagem vem na lista)
const PLAYLIST_REFRESH_MS = 60 * 1000;
// O sinal de vida e o que faz o portal mostrar "em exibicao agora" (o servidor espera ate 3 minutos sem sinal)
const HEARTBEAT_MS = 60 * 1000;

type Phase = "checking" | "code" | "playing";

/** Por que a tela de codigo apareceu: a conexao acabou (mensagem da marca) ou so nao deu para carregar a lista. */
type Reason = "ended" | "load-failed" | null;

/** Mesma lista? Compara so o que muda o que passa na tela, para a recarga periodica nao reiniciar a rotacao a toa. */
function sameItems(a: PlayerItem[], b: PlayerItem[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A pagina da propria TV (/painel): pede o codigo (que aparece no cadastro da TV e diz de qual TV se trata) e passa a
 * programacao em tela cheia. Nao tem login: a conexao e um token guardado neste aparelho, que o servidor corta quando a
 * TV (ou so este aparelho) e desconectada ou o tempo configurado acaba. */
export default function TvPlayer() {
  const [phase, setPhase] = useState<Phase>("checking");
  const [token, setToken] = useState<string | null>(null);
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [reason, setReason] = useState<Reason>(null);
  // O item que esta na tela agora (vai junto com o sinal de vida)
  const [shownItemId, setShownItemId] = useState<number | null>(null);
  // Se o video que mantem a TV acordada esta tocando (vai junto com o sinal de vida, para o portal mostrar)
  const [keepAwake, setKeepAwake] = useState<KeepAwakeState | null>(null);

  const askForCode = useCallback((why: Reason) => {
    forgetTvToken();
    setToken(null);
    setPlaylist(null);
    setReason(why);
    setPhase("code");
  }, []);

  // Ao abrir: com um token guardado, tenta voltar direto; sem ele (ou se o servidor recusar), pede o codigo
  useEffect(() => {
    let cancelled = false;
    async function start() {
      const saved = savedTvToken();
      if (saved) {
        try {
          const list = await fetchPlaylist(saved);
          if (cancelled) return;
          setToken(saved);
          setPlaylist(list);
          setPhase("playing");
          return;
        } catch (err: any) {
          if (cancelled) return;
          if (err?.response?.status === 401) {
            askForCode("ended");
            return;
          }
          // Sem rede agora: continua tentando em vez de pedir o codigo a toa
          setToken(saved);
          setPlaylist({ name: "", items: [] });
          setPhase("playing");
          return;
        }
      }
      if (!cancelled) setPhase("code");
    }
    start();
    return () => {
      cancelled = true;
    };
  }, [askForCode]);

  // O sinal de vida: sem ele o portal nao sabe que a TV esta em exibicao. Sai ao entrar, a cada troca de item (para a
  // previa do cadastro acompanhar) e de minuto em minuto. Falha de rede nao derruba a tela
  useEffect(() => {
    if (phase !== "playing" || !token) return;
    const send = () => {
      sendHeartbeat(token, shownItemId, keepAwake).catch((err: any) => {
        if (err?.response?.status === 401) askForCode("ended");
      });
    };
    send();
    const timer = setInterval(send, HEARTBEAT_MS);
    return () => clearInterval(timer);
  }, [phase, token, shownItemId, keepAwake, askForCode]);

  // Uma TV fica ligada por dias: confere a lista de tempos em tempos, sem mexer na tela se nada mudou
  useEffect(() => {
    if (phase !== "playing" || !token) return;
    const timer = setInterval(async () => {
      try {
        const list = await fetchPlaylist(token);
        setPlaylist((current) => (current && current.name === list.name && (current.refresh_minutes ?? null) === (list.refresh_minutes ?? null) && sameItems(current.items, list.items) ? current : list));
      } catch (err: any) {
        if (err?.response?.status === 401) askForCode("ended");
        // Outra falha (rede): segue mostrando o que ja tem
      }
    }, PLAYLIST_REFRESH_MS);
    return () => clearInterval(timer);
  }, [phase, token, askForCode]);

  // O video que segura a TV acordada fica em TODAS as telas (carregando, codigo e exibicao): a economia de energia da TV nao
  // espera o painel comecar a tocar, e na tela do codigo ela apagava em 3 minutos
  let view: ReactNode;
  if (phase === "checking") {
    view = <div className="tv-player tv-player-center">Carregando...</div>;
  } else if (phase === "code" || !token || !playlist) {
    view = (
      <CodeScreen
        reason={reason}
        onConnected={async (newToken) => {
          try {
            const list = await fetchPlaylist(newToken);
            setToken(newToken);
            setPlaylist(list);
            setReason(null);
            setPhase("playing");
          } catch {
            askForCode("load-failed");
          }
        }}
      />
    );
  } else {
    view = (
      <NoWorkspaceProvider>
        <Rotation token={token} items={playlist.items} refreshMinutes={playlist.refresh_minutes ?? null} onExpired={() => askForCode("ended")} onShown={setShownItemId} />
      </NoWorkspaceProvider>
    );
  }

  return (
    <>
      <KeepAwake onStatus={setKeepAwake} />
      {view}
    </>
  );
}

/** Impede a TV de apagar a tela ou ligar o protetor de tela enquanto o painel esta aberto. A TV nao deixa o navegador mexer
 * nas configuracoes de energia, entao usa o que o proprio navegador oferece: o Wake Lock (quando existe) e, de reserva, um
 * video mudo, minusculo e em loop, que o webOS entende como "tem algo sendo assistido". Fica fora da rotacao para nao
 * reiniciar a cada troca de item. */
function KeepAwake({ onStatus }: { onStatus: (state: KeepAwakeState) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  // Cada numero e um elemento de video novo. A TV pode perder o decodificador e deixar o video "tocando" parado, ou com
  // erro de decodificacao (visto na LG em 2026-12-15, com o painel dentro do app); so um elemento novo volta a tocar
  const [generation, setGeneration] = useState(0);
  // O video diz que toca mas o tempo nao anda: vale para o elemento novo tambem, ate o tempo andar de verdade
  const frozenRef = useRef(false);

  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } };

    async function acquire() {
      if (!nav.wakeLock || cancelled || document.visibilityState !== "visible") return;
      try {
        lock = await nav.wakeLock.request("screen");
      } catch {
        // Sem permissao ou sem suporte nesta TV: o video em loop cobre
      }
    }

    // Quantas vezes o tempo do video andou desde a ultima conferencia (so o tempo andando prova que toca de verdade)
    let ticks = 0;
    let lastTime = -1;
    function onTimeUpdate() {
      const video = videoRef.current;
      if (!video || video.currentTime === lastTime) return;
      lastTime = video.currentTime;
      ticks += 1;
      if (frozenRef.current) {
        frozenRef.current = false;
        report();
      }
    }

    // Diz ao portal se o video esta tocando de verdade: a TV pode recusar o play() sem avisar, ou aceitar e nao tocar
    // (paused falso, tempo parado, erro de decodificacao), e so assim da para saber
    function report() {
      const video = videoRef.current;
      const playing = !!video && !video.paused && !video.error && !frozenRef.current;
      onStatusRef.current(playing ? "playing" : "blocked");
    }

    function playVideo() {
      const video = videoRef.current;
      if (!video) return;
      if (!video.paused) {
        report();
        return;
      }
      // Navegador antigo (ou o jsdom dos testes) pode devolver nada em vez de uma promessa: nao pode derrubar a tela
      try {
        const result = video.play() as Promise<void> | undefined;
        if (result && typeof result.then === "function") result.then(report, report);
        else report();
      } catch {
        // Sem permissao para tocar agora: tenta de novo na proxima rodada
        report();
      }
    }

    function onVisible() {
      acquire();
      playVideo();
    }

    acquire();
    playVideo();
    document.addEventListener("visibilitychange", onVisible);
    // A TV pode pausar o video sozinha (outro app na frente, economia de energia): religa na hora, sem esperar a proxima rodada
    const video = videoRef.current;
    video?.addEventListener("pause", playVideo);
    video?.addEventListener("ended", playVideo);
    video?.addEventListener("playing", report);
    video?.addEventListener("timeupdate", onTimeUpdate);
    video?.addEventListener("error", report);
    // O sistema pode soltar o bloqueio ou pausar o video sozinho (rede caiu, outro app na frente): reafirma de tempos em tempos.
    // Se o video deu erro ou diz que toca com o tempo parado, troca por um elemento novo (no maximo um a cada 30 s, para nao
    // girar sem parar numa TV que ficou sem decodificador)
    const timer = setInterval(() => {
      const current = videoRef.current;
      const stuck = !!current && !current.paused && current.readyState >= 2 && ticks === 0;
      if (current && (current.error || stuck)) {
        frozenRef.current = true;
        onStatusRef.current("blocked");
        setGeneration((n) => n + 1);
        return;
      }
      ticks = 0;
      acquire();
      playVideo();
    }, 30 * 1000);

    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      video?.removeEventListener("pause", playVideo);
      video?.removeEventListener("ended", playVideo);
      video?.removeEventListener("playing", report);
      video?.removeEventListener("timeupdate", onTimeUpdate);
      video?.removeEventListener("error", report);
      lock?.release().catch(() => {});
    };
  }, [generation]);

  return (
    <video
      key={generation}
      ref={videoRef}
      className="tv-player-keep-awake"
      src={`${import.meta.env.BASE_URL}keep-awake.mp4`}
      muted
      loop
      autoPlay
      playsInline
      aria-hidden="true"
      tabIndex={-1}
    />
  );
}

function CodeScreen({ reason, onConnected }: { reason: Reason; onConnected: (token: string) => void }) {
  const { settings } = useBranding();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      onConnected(await connectTv(code));
    } catch (err: any) {
      const status = err?.response?.status;
      setError(
        status === 429
          ? "Muitas tentativas erradas. Espere alguns minutos e tente de novo."
          : status === 409
            ? "Este código está em uso por mais de uma TV agora. Espere o código mudar e tente de novo."
            : status === 403
              ? "Código incorreto. Confira o código atual no cadastro desta TV, ele muda com o tempo."
              : "Não foi possível conectar. Confira a internet da TV e tente de novo.",
      );
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <TvPanelCard
      look={tvPanelLook(settings)}
      ended={reason === "ended"}
      notice={reason === "load-failed" ? "Não foi possível carregar a programação. Tente de novo." : null}
      error={error}
      code={code}
      busy={busy}
      onCodeChange={setCode}
      onSubmit={submit}
    />
  );
}

/** Passa os itens um a um, cada um pelo seu tempo, e volta ao primeiro no fim. As setas trocam de item e o espaco pausa. */
function Rotation({ token, items, refreshMinutes, onExpired, onShown }: { token: string; items: PlayerItem[]; refreshMinutes: number | null; onExpired: () => void; onShown: (itemId: number | null) => void }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const count = items.length;
  const current = count > 0 ? items[index % count] : null;
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;
  // Funcao estavel: uma nova a cada render refazia o download das imagens toda vez que a tela atualizava
  const expire = useCallback(() => onExpiredRef.current(), []);
  const embedRef = useRef<ReportEmbedHandle>(null);

  // Avisa qual item esta na tela (o sinal de vida leva isso ao portal)
  const currentId = current?.id ?? null;
  useEffect(() => {
    onShown(currentId);
  }, [currentId, onShown]);

  // Atualiza os dados do relatorio que esta na tela de tempos em tempos, sem recarregar a pagina
  useEffect(() => {
    if (!refreshMinutes) return;
    const timer = setInterval(() => {
      embedRef.current?.refreshData();
    }, refreshMinutes * 60 * 1000);
    return () => clearInterval(timer);
  }, [refreshMinutes]);

  // Se a lista encolheu, volta ao primeiro
  useEffect(() => {
    if (index >= count && count > 0) {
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

  // Cada item tem o proprio tempo: o temporizador recomeca a cada item e a cada retomada
  useEffect(() => {
    if (!current || paused || count < 2) return;
    const timer = setTimeout(() => step(1), current.seconds * 1000);
    return () => clearTimeout(timer);
  }, [current, paused, count, step, epoch]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "ArrowRight") step(1);
      else if (event.key === "ArrowLeft") step(-1);
      else if (event.key === " ") {
        event.preventDefault();
        setPaused((p) => !p);
        setEpoch((e) => e + 1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  if (!current) {
    return (
      <div className="tv-player tv-player-center">
        <h1>Nada para mostrar ainda</h1>
        <p>Esta TV ainda não tem itens. Monte a programação no módulo Modo TV.</p>
      </div>
    );
  }

  return (
    <div className="tv-player">
      {count > 1 && <SlideshowProgress countdown={{ key: epoch, durationMs: current.seconds * 1000, from: 0 }} paused={paused} />}
      <div className={current.kind === "report_page" && !isImageReport(current) ? "tv-player-stage tv-player-stage-report" : "tv-player-stage"}>
        {/* As imagens de relatorio ficam todas montadas e ja decodificadas: trocar de item so muda qual esta visivel, entao nao
            ha tela vazia nem espera entre uma e outra */}
        {items.filter(isImageReport).map((it) => (
          <ReportImage key={it.id} token={token} item={it} active={it.id === current.id} onExpired={expire} />
        ))}
        {/* Paginas seguidas do mesmo relatorio ficam no mesmo embed: so a pagina troca, o relatorio nao recarrega */}
        <ItemView
          key={current.kind === "report_page" && current.report_id && !isImageReport(current) ? `report-${current.report_id}` : `${current.id}-${epoch}`}
          token={token}
          item={current}
          embedRef={embedRef}
          onExpired={expire}
        />
      </div>
    </div>
  );
}

/** Pagina de relatorio que aparece como a imagem baixada (e nao o relatorio ao vivo). */
function isImageReport(item: PlayerItem): boolean {
  return item.kind === "report_page" && item.display_mode === "image";
}

/** A imagem da pagina do relatorio, sempre montada (so a da vez fica visivel). Sem imagem ainda mostra "Preparando" quando e
 * a da vez; quando chega uma versao nova, a anterior fica na tela ate a nova estar baixada e decodificada, sem piscar. */
function ReportImage({ token, item, active, onExpired }: { token: string; item: PlayerItem; active: boolean; onExpired: () => void }) {
  const [url, setUrl] = useState<string | null>(() => peekItemImage(item.id));
  const version = item.image_version ?? null;

  useEffect(() => {
    if (!version) return;
    let cancelled = false;
    fetchItemImage(token, item.id, version)
      .then(async (next) => {
        // Decodifica antes de trocar: a imagem nova entra pronta, sem o quadro preto do desenho em andamento
        const img = new Image();
        img.src = next;
        if (typeof img.decode === "function") await img.decode().catch(() => {});
        if (!cancelled) setUrl(next);
      })
      .catch((err: any) => {
        if (err?.response?.status === 401 && !cancelled) onExpired();
        // Outra falha: segue com a imagem que ja estava na tela, ou com "Preparando"
      });
    return () => {
      cancelled = true;
    };
  }, [token, item.id, version, onExpired]);

  if (!url) {
    if (!active) return null;
    return (
      <div className="tv-player-wait" role="status">
        <h1>Preparando o relatório</h1>
        <p>{item.report_name ? `${item.report_name}: a imagem aparece assim que o Power BI terminar de gerá-la.` : "A imagem aparece assim que o Power BI terminar de gerá-la."}</p>
      </div>
    );
  }
  return (
    <img
      className={active ? "tv-player-image tv-player-shot" : "tv-player-image tv-player-shot tv-player-shot-hidden"}
      src={url}
      alt={active ? (item.report_name ?? "") : ""}
      aria-hidden={active ? undefined : true}
    />
  );
}

function ItemView({ token, item, embedRef, onExpired }: { token: string; item: PlayerItem; embedRef: React.RefObject<ReportEmbedHandle | null>; onExpired: () => void }) {
  const loadConfig = useCallback(
    () =>
      fetchItemEmbed(token, item.id).catch((err) => {
        // Conexao encerrada no meio do caminho: volta para a tela do codigo
        if (err?.response?.status === 401) onExpired();
        throw err;
      }),
    [token, item.id, onExpired],
  );

  if (item.kind === "image" && item.image_url) {
    return <img className="tv-player-image" src={assetUrl(item.image_url)} alt="" />;
  }
  if (item.kind === "youtube" && item.video_id) {
    const id = item.video_id;
    const params = `autoplay=1&mute=${item.sound ? 0 : 1}&controls=0&rel=0&modestbranding=1&playsinline=1&loop=1&playlist=${id}`;
    return (
      <iframe
        className="tv-player-video"
        src={`https://www.youtube-nocookie.com/embed/${id}?${params}`}
        title="Vídeo do YouTube"
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
      />
    );
  }
  if (isImageReport(item)) return null; // fica por conta das camadas de imagem da rotacao
  if (item.kind === "report_page" && item.page_name) {
    return <ReportEmbed ref={embedRef} reportId={item.report_id ?? item.id} height="100%" loadConfig={loadConfig} forcePage={item.page_name} />;
  }
  return null;
}
