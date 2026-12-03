import { formatPersonName } from "../utils/personName";
import { useBranding } from "../context/BrandingContext";
import { useWorkspace } from "../context/WorkspaceContext";
import { useAuth } from "../context/AuthContext";
import HomeDashboard from "./HomeDashboard";

function firstName(name?: string): string {
  return (name || "").split(" ")[0] || "";
}

export default function Home() {
  const { loaded } = useBranding();
  const { user } = useAuth();
  const { loading: workspacesLoading } = useWorkspace();

  const ready = loaded && !workspacesLoading;

  // Aguarda o carregamento antes de decidir o que mostrar (evita piscar o painel)
  if (!ready) {
    return null;
  }

  return (
    <div>
      <div className="settings-header">
        <h1>Olá, {firstName(formatPersonName(user?.name ?? "")) || "tudo bem"}</h1>
        <p>Seus relatórios, recomendações e o que você abriu recentemente.</p>
      </div>
      <HomeDashboard />
    </div>
  );
}
