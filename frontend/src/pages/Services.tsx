import PageLoading from "../components/PageLoading";
import PageTitle from "../components/PageTitle";
import { openService, useMyServices } from "../hooks/useMyServices";

/** Catalogo de servicos: todos os servicos externos (n8n, Grafana e outros) que a pessoa pode abrir. */
export default function Services() {
  const { services, loading } = useMyServices();

  if (loading) return <PageLoading />;

  return (
    <div className="settings-page">
      <div className="settings-header">
        <PageTitle icon="grid_view">Serviços</PageTitle>
        <p>Os serviços que você pode abrir com o seu login do sistema.</p>
      </div>

      {services.length === 0 ? (
        <p style={{ color: "var(--color-text-muted)" }}>Você ainda não tem acesso a nenhum serviço.</p>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 12 }}>
          {services.map((service) => (
            <button
              key={service.id}
              type="button"
              className="card"
              onClick={() => openService(service)}
              style={{ padding: 16, textAlign: "left", cursor: "pointer", display: "flex", gap: 12, alignItems: "flex-start" }}
            >
              <span className="material-symbols-outlined" style={{ fontSize: 28 }} aria-hidden="true">
                {service.icon || "apps"}
              </span>
              <span>
                <span style={{ display: "block", fontWeight: 600 }}>{service.name}</span>
                {service.description && (
                  <span style={{ display: "block", fontSize: 12, color: "var(--color-text-muted)", marginTop: 2 }}>{service.description}</span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
