import { useEffect, useState } from "react";
import { listMyServices, type MyService } from "../api/services";
import { isSafeServiceUrl } from "../utils/services";

/** Os servicos que a pessoa pode abrir. Se a busca falhar, assume nenhum: o botao dos servicos so some, e o servidor barra
 * cada acesso de qualquer jeito. */
export function useMyServices() {
  const [services, setServices] = useState<MyService[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    listMyServices()
      .then((list) => active && setServices(list))
      .catch(() => active && setServices([]))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  return { services, loading };
}

/** Abre o servico na aba nova ou na mesma, conforme o cadastro dele. So abre endereco https. */
export function openService(service: MyService): void {
  if (!service.url || !isSafeServiceUrl(service.url)) return;
  if (service.open_in_new_tab) window.open(service.url, "_blank", "noopener,noreferrer");
  else window.location.assign(service.url);
}
