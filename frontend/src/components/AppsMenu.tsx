import { useNavigate } from "react-router-dom";
import { useDropdownMenu } from "../hooks/useDropdownMenu";
import { openService, useMyServices } from "../hooks/useMyServices";

/** Quadradinho da barra do topo: janela suspensa com os servicos externos que a pessoa pode abrir (n8n, Grafana e outros
 * cadastrados na Administracao). Os modulos do proprio sistema ficam so na barra lateral. Sem nenhum servico, o botao
 * nem e mostrado. */
export default function AppsMenu() {
  const { open, setOpen, containerRef, triggerRef } = useDropdownMenu();
  const { services } = useMyServices();
  const navigate = useNavigate();

  if (services.length === 0) return null;

  return (
    <div ref={containerRef} className="topbar-menu">
      <button
        ref={triggerRef}
        className="btn btn-ghost apps-menu-trigger"
        onClick={() => setOpen((prev) => !prev)}
        title="Serviços"
        aria-label="Serviços"
        aria-haspopup="true"
        aria-expanded={open}
      >
        <span className="account-menu-grid">
          <span />
          <span />
          <span />
          <span />
        </span>
      </button>

      {open && (
        <div className="topbar-menu-dropdown">
          {services.map((service) => (
            <button
              key={service.id}
              className="topbar-menu-item"
              title={service.description || undefined}
              onClick={() => {
                setOpen(false);
                openService(service);
              }}
            >
              <span className="material-symbols-outlined" style={{ fontSize: 18 }} aria-hidden="true">
                {service.icon || "apps"}
              </span>
              {service.name}
            </button>
          ))}
          <button
            className="topbar-menu-item"
            onClick={() => {
              setOpen(false);
              navigate("/services");
            }}
          >
            <span className="material-symbols-outlined" style={{ fontSize: 18 }} aria-hidden="true">
              grid_view
            </span>
            Ver todos
          </button>
        </div>
      )}
    </div>
  );
}
