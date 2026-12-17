import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { authorizeGateway } from "../api/services";
import { extractErrorMessage } from "../api/client";
import PageLoading from "../components/PageLoading";
import { isSafeServiceUrl } from "../utils/services";

const INCOMPLETE_LINK = "O link para abrir o serviço está incompleto. Abra o serviço de novo pelo menu de serviços.";

/** Parada do portao de entrada: o roteador manda a pessoa para ca quando ela abre um servico sem sessao. Como a pessoa ja
 * esta logada (a rota fica atras do login), esta tela so pede o codigo de uso unico e leva o navegador de volta ao servico. */
export default function GatewayAuthorize() {
  const [params] = useSearchParams();
  const service = params.get("service") ?? "";
  const state = params.get("state") ?? "";
  const next = params.get("next") ?? "/";
  const [failure, setFailure] = useState<string | null>(null);
  // Evita pedir dois codigos quando o React monta o componente duas vezes em desenvolvimento
  const started = useRef(false);

  const incomplete = !service || !state;

  useEffect(() => {
    if (incomplete || started.current) return;
    started.current = true;
    authorizeGateway(service, state, next)
      .then((url) => {
        if (!isSafeServiceUrl(url)) {
          setFailure("Não foi possível abrir o serviço com segurança.");
          return;
        }
        window.location.replace(url);
      })
      .catch((err) => {
        const status = err?.response?.status;
        if (status === 403) setFailure("Você não tem acesso a este serviço, ou ele está indisponível.");
        else if (status === 503) setFailure("O acesso a serviços ainda não foi configurado neste ambiente.");
        else setFailure(extractErrorMessage(err) || "Não foi possível abrir o serviço agora. Tente de novo em instantes.");
      });
  }, [incomplete, service, state, next]);

  const error = incomplete ? INCOMPLETE_LINK : failure;
  if (!error) return <PageLoading />;

  return (
    <div className="settings-page" style={{ maxWidth: 520, margin: "80px auto", textAlign: "center" }}>
      <span className="material-symbols-outlined" style={{ fontSize: 40 }} aria-hidden="true">
        lock
      </span>
      <h1 style={{ fontSize: 20 }}>Não foi possível abrir o serviço</h1>
      <p role="alert" style={{ color: "var(--color-text-muted)" }}>
        {error}
      </p>
      <Link to="/" className="btn btn-primary">
        Voltar ao início
      </Link>
    </div>
  );
}
