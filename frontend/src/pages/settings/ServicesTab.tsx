import { useEffect, useState, type FormEvent } from "react";
import * as servicesApi from "../../api/services";
import type { AdminService } from "../../api/services";
import { extractErrorMessage } from "../../api/client";
import { useToast } from "../../context/ToastContext";
import ConfirmDialog from "../../components/ConfirmDialog";
import KebabMenu from "../../components/KebabMenu";
import PermissionsPanel from "../../components/reports/PermissionsPanel";
import { useAccess } from "../../context/AccessContext";
import MenuIcon from "../../components/MenuIcon";
import Modal from "../../components/Modal";
import { SkeletonList } from "../../components/Skeleton";
import { pathsFromText, slugFromName } from "../../utils/services";

function ServiceForm({ service, onSaved, onClose }: { service?: AdminService | null; onSaved: () => void; onClose: () => void }) {
  const [name, setName] = useState(service?.name ?? "");
  const [slug, setSlug] = useState(service?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(false);
  const [upstream, setUpstream] = useState(service?.upstream_url ?? "");
  const [description, setDescription] = useState(service?.description ?? "");
  const [icon, setIcon] = useState(service?.icon ?? "");
  const [newTab, setNewTab] = useState(service?.open_in_new_tab ?? true);
  const [enabled, setEnabled] = useState(service?.enabled ?? true);
  const [publicPaths, setPublicPaths] = useState((service?.public_paths ?? []).join("\n"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { showToast } = useToast();

  function changeName(value: string) {
    setName(value);
    // Enquanto o endereco nao foi mexido a mao (e o servico e novo), ele acompanha o nome
    if (!service && !slugTouched) setSlug(slugFromName(value));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    setSaving(true);
    try {
      const common = {
        name,
        upstream_url: upstream.trim(),
        description: description.trim() || null,
        icon: icon.trim() || null,
        open_in_new_tab: newTab,
        enabled,
        public_paths: pathsFromText(publicPaths),
      };
      if (service) {
        await servicesApi.updateService(service.id, common);
        showToast("Serviço atualizado.");
      } else {
        await servicesApi.createService({ ...common, slug });
        showToast("Serviço cadastrado.");
      }
      onSaved();
      onClose();
    } catch (err: any) {
      setError(extractErrorMessage(err) || "Não foi possível salvar o serviço.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={service ? "Editar serviço" : "Novo serviço"} onClose={onClose}>
      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <label className="field">
          Nome
          <input className="input" value={name} onChange={(e) => changeName(e.target.value)} placeholder="Ex: n8n" required autoFocus />
        </label>
        <label className="field">
          Endereço (subdomínio)
          <input
            className="input"
            value={slug}
            onChange={(e) => {
              setSlugTouched(true);
              setSlug(e.target.value.toLowerCase());
            }}
            placeholder="n8n"
            disabled={!!service}
            required
          />
          <span style={{ fontWeight: 400, fontSize: 12 }}>
            {service ? `Abre em ${service.url ?? service.slug}. O endereço não muda depois de criado.` : "Vira o endereço do serviço: nome.app.seudominio. Não muda depois de criado."}
          </span>
        </label>
        <label className="field">
          Endereço interno
          <input className="input" value={upstream} onChange={(e) => setUpstream(e.target.value)} placeholder="http://n8n:5678" required />
          <span style={{ fontWeight: 400, fontSize: 12 }}>
            Onde o serviço roda por dentro da rede (nome do contêiner e porta). Nunca é mostrado a quem usa o serviço.
          </span>
        </label>
        <label className="field">
          Descrição (opcional)
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
        </label>
        <label className="field">
          Ícone (opcional)
          <input className="input" value={icon} onChange={(e) => setIcon(e.target.value)} placeholder="Ex: hub, monitoring, account_tree" />
          <span style={{ fontWeight: 400, fontSize: 12 }}>Nome de um ícone do Material Symbols, em minúsculas e com sublinhado.</span>
        </label>
        <label className="field">
          Caminhos públicos, sem login (opcional)
          <textarea
            className="input"
            rows={3}
            value={publicPaths}
            onChange={(e) => setPublicPaths(e.target.value)}
            placeholder={"/webhook\n/webhook-test"}
          />
          <span style={{ fontWeight: 400, fontSize: 12 }}>
            Um por linha. Cada caminho vale com tudo o que vem depois dele. Use só para receber chamadas de fora (webhooks); o resto do
            serviço continua exigindo login.
          </span>
        </label>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={newTab} onChange={(e) => setNewTab(e.target.checked)} />
          Abrir em uma nova aba
        </label>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Serviço ligado (desligar corta o acesso de todos na hora)
        </label>

        {error && <p className="auth-error">{error}</p>}
        <div style={{ display: "flex", gap: 8 }}>
          <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={saving}>
            {saving ? "Salvando..." : "Salvar"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancelar
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Administracao > Servicos: cadastra os servicos externos que ficam atras do portao de entrada. O sistema so registra o
 * servico (nao sobe contêiner); quem pode abrir cada um e dado pela permissao "Acessar serviços". */
export default function ServicesTab() {
  const [services, setServices] = useState<AdminService[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<AdminService | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<AdminService | null>(null);
  const [managing, setManaging] = useState<AdminService | null>(null);
  const { showToast } = useToast();
  const access = useAccess();
  const canManageAccess = access.can("permissoes.editar");

  async function load() {
    setServices(await servicesApi.listServices());
  }

  useEffect(() => {
    load()
      .catch(() => showToast("Não foi possível carregar os serviços.", "error"))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleToggle(service: AdminService) {
    try {
      await servicesApi.updateService(service.id, { enabled: !service.enabled });
      await load();
      showToast(service.enabled ? "Serviço desligado." : "Serviço ligado.");
    } catch (err: any) {
      showToast(extractErrorMessage(err) || "Não foi possível mudar o serviço.", "error");
    }
  }

  async function handleDelete(service: AdminService) {
    try {
      await servicesApi.deleteService(service.id);
      await load();
      showToast("Serviço removido.");
    } catch (err: any) {
      showToast(extractErrorMessage(err) || "Não foi possível remover o serviço.", "error");
    }
  }

  return (
    <div className="settings-section">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16 }}>
        <div>
          <h2 className="settings-section-title">Serviços</h2>
          <p className="settings-section-desc">
            Serviços externos (como n8n e Grafana) que abrem pelo login do sistema, cada um no seu subdomínio. O sistema só cadastra o
            serviço: o contêiner é iniciado por fora, numa rede interna. Quem pode abrir cada serviço é definido em "Gerenciar
            permissões" de cada um (ou pela permissão geral "Acessar serviços", em Gerenciar usuários).
          </p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)} style={{ whiteSpace: "nowrap" }}>
          + Novo serviço
        </button>
      </div>

      {loading ? (
        <SkeletonList count={2} />
      ) : services.length === 0 ? (
        <p style={{ color: "var(--color-text-muted)" }}>Nenhum serviço cadastrado ainda.</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {services.map((service) => (
            <div key={service.id} className="card" style={{ padding: 14, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontWeight: 600, display: "flex", gap: 8, alignItems: "center" }}>
                  <span className="material-symbols-outlined" style={{ fontSize: 20 }} aria-hidden="true">
                    {service.icon || "apps"}
                  </span>
                  {service.name}
                  {!service.enabled && <span style={{ fontSize: 12, fontWeight: 400, color: "var(--color-text-muted)" }}>(desligado)</span>}
                </div>
                <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                  {service.url ?? service.slug} {"->"} {service.upstream_url}
                </div>
                <div style={{ fontSize: 12, color: "var(--color-text-muted)", marginTop: 2 }}>
                  {service.open_in_new_tab ? "Abre em nova aba" : "Abre na mesma aba"}
                  {service.public_paths.length > 0 && ` · Públicos: ${service.public_paths.join(", ")}`}
                </div>
              </div>
              <KebabMenu>
                {(close) => (
                  <>
                    <button
                      className="kebab-menu-item kebab-menu-item-with-icon"
                      onClick={() => {
                        close();
                        setEditing(service);
                      }}
                    >
                      <MenuIcon name="edit" />
                      Editar
                    </button>
                    {canManageAccess && (
                      <button
                        className="kebab-menu-item kebab-menu-item-with-icon"
                        onClick={() => {
                          close();
                          setManaging(service);
                        }}
                      >
                        <MenuIcon name="lock" />
                        Gerenciar permissões
                      </button>
                    )}
                    <button
                      className="kebab-menu-item kebab-menu-item-with-icon"
                      onClick={() => {
                        close();
                        void handleToggle(service);
                      }}
                    >
                      <MenuIcon name="visibility" />
                      {service.enabled ? "Desligar" : "Ligar"}
                    </button>
                    <button
                      className="kebab-menu-item kebab-menu-item-with-icon kebab-menu-item-danger"
                      onClick={() => {
                        close();
                        setConfirmingDelete(service);
                      }}
                    >
                      <MenuIcon name="delete" />
                      Excluir
                    </button>
                  </>
                )}
              </KebabMenu>
            </div>
          ))}
        </div>
      )}

      {managing && <PermissionsPanel kind="service" itemId={managing.id} itemName={managing.name} onClose={() => setManaging(null)} />}
      {creating && <ServiceForm onSaved={load} onClose={() => setCreating(false)} />}
      {editing && <ServiceForm service={editing} onSaved={load} onClose={() => setEditing(null)} />}
      {confirmingDelete && (
        <ConfirmDialog
          title="Excluir serviço"
          message={`Excluir o serviço "${confirmingDelete.name}"? O endereço deixa de abrir e as sessões abertas caem na hora. O contêiner em si não é apagado.`}
          confirmLabel="Excluir"
          onConfirm={() => {
            const service = confirmingDelete;
            setConfirmingDelete(null);
            void handleDelete(service);
          }}
          onCancel={() => setConfirmingDelete(null)}
        />
      )}
    </div>
  );
}
