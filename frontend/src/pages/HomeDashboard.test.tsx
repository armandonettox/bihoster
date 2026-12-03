import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MyAccess } from "../api/access";
import type { HomeReportEntry } from "../api/home";
import { AccessContext, buildAccess } from "../context/AccessContext";
import HomeDashboard from "./HomeDashboard";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-router-dom")>();
  return { ...original, useNavigate: () => mockNavigate };
});

const mocks = vi.hoisted(() => ({
  listReports: vi.fn(),
  listRecommendedReports: vi.fn(),
  listRecentReports: vi.fn(),
  listSharedWithMe: vi.fn(),
  favorites: [] as unknown[],
  toggleFavorite: vi.fn(),
  workspaces: [] as unknown[],
  emailStatus: vi.fn(),
  getReport: vi.fn(),
  deleteReport: vi.fn(),
  access: { is_admin: false, global_permissions: [] as string[], workspace_permissions: {} as Record<string, string[]> } as MyAccess,
}));

vi.mock("../api/home", () => ({
  listReports: mocks.listReports,
  listRecommendedReports: mocks.listRecommendedReports,
  listRecentReports: mocks.listRecentReports,
}));
// Sem IntersectionObserver no teste: o stub renderiza o conteudo direto
vi.mock("../components/LazyMount", () => ({ default: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("../components/ReportThumbnail", () => ({ default: () => <i /> }));
vi.mock("../api/emailSettings", () => ({ getEmailStatus: mocks.emailStatus }));
vi.mock("../api/reports", () => ({ getReport: mocks.getReport, deleteReport: mocks.deleteReport }));
vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: { email: "pessoa@example.com" } }) }));
vi.mock("../components/NewReportForm", () => ({ default: () => <div>form-editar</div> }));
vi.mock("../components/SendReportEmailModal", () => ({ default: () => <div>modal-email</div> }));
vi.mock("../components/ThumbnailPickerModal", () => ({ default: () => <div>modal-miniatura</div> }));
vi.mock("../components/reports/PermissionsPanel", () => ({
  default: ({ kind, itemId }: { kind: string; itemId: number }) => <div>painel-{kind}-{itemId}</div>,
}));
vi.mock("../api/reportAccess", () => ({ listSharedWithMe: mocks.listSharedWithMe }));
vi.mock("../context/WorkspaceContext", () => ({ useWorkspace: () => ({ workspaces: mocks.workspaces }) }));
vi.mock("../context/FavoritesContext", () => ({ useFavorites: () => ({
    favorites: mocks.favorites,
    favoriteIds: new Set((mocks.favorites as { id: number }[]).map((f) => f.id)),
    toggleFavorite: mocks.toggleFavorite,
  }) }));
vi.mock("../context/ToastContext", () => ({ useToast: () => ({ showToast: vi.fn() }) }));

function entry(id: number, name: string, collection = "Comercial", collectionId = 1): HomeReportEntry {
  return {
    id,
    name,
    collection_id: collectionId,
    collection_name: collection,
    collection_icon: null,
    collection_color: null,
    thumbnail_url: null,
    display_type: "relatorio",
  };
}

function renderDashboard(url = "/") {
  return render(
    <AccessContext.Provider value={buildAccess(mocks.access, false)}>
      <MemoryRouter initialEntries={[url]}>
        <HomeDashboard />
      </MemoryRouter>
    </AccessContext.Provider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  mockNavigate.mockClear();
  mocks.toggleFavorite.mockClear();
  mocks.emailStatus.mockResolvedValue({ configured: true });
  mocks.getReport.mockResolvedValue({ id: 10, collection_id: 1, name: "Vendas" });
  mocks.deleteReport.mockResolvedValue(undefined);
  mocks.access = { is_admin: false, global_permissions: [], workspace_permissions: {} };
  mocks.listReports.mockResolvedValue([entry(10, "Vendas"), entry(11, "Caixa", "Financeiro", 2)]);
  mocks.listRecommendedReports.mockResolvedValue([entry(11, "Caixa", "Financeiro", 2)]);
  mocks.listRecentReports.mockResolvedValue([entry(10, "Vendas")]);
  mocks.listSharedWithMe.mockResolvedValue([]);
  mocks.favorites = [];
  mocks.workspaces = [{ id: 1, name: "Comercial", icon: null, color: null }];
});

describe("HomeDashboard", () => {
  it("abre na aba Relatorios e nao tem mais a aba Colecoes nem o botao de nova colecao", async () => {
    renderDashboard();

    expect(await screen.findByText("Vendas")).toBeTruthy();
    expect(screen.getByText("Caixa")).toBeTruthy();
    for (const label of ["Relatórios", "Recomendado", "Recentes", "Favoritos"]) {
      expect(screen.getByRole("button", { name: new RegExp(label) })).toBeTruthy();
    }
    expect(screen.queryByRole("button", { name: /^Coleções/ })).toBeNull();
    expect(screen.queryByText(/Nova coleção/)).toBeNull();
  });

  it("cada aba tem o seu icone ao lado do nome", async () => {
    renderDashboard();
    await screen.findByText("Vendas");

    const icones = Object.fromEntries(
      ["Relatórios", "Recomendado", "Recentes", "Favoritos"].map((label) => [
        label,
        screen.getByRole("button", { name: new RegExp(label) }).querySelector(".material-symbols-outlined")?.textContent,
      ]),
    );

    expect(icones).toEqual({ Relatórios: "bar_chart", Recomendado: "recommend", Recentes: "history", Favoritos: "star" });
  });

  it("clicar num relatorio abre ele pela colecao", async () => {
    renderDashboard();
    fireEvent.click(await screen.findByText("Caixa"));

    expect(mockNavigate).toHaveBeenCalledWith("/collection/2/report/11");
  });

  it("a aba Recentes mostra os relatorios abertos e a vazia explica", async () => {
    mocks.listRecentReports.mockResolvedValue([]);
    renderDashboard("/?tab=recent");

    expect(await screen.findByText("Você ainda não abriu nenhum relatório.")).toBeTruthy();
  });

  it("a aba Recomendado mostra so os recomendados", async () => {
    renderDashboard("/?tab=recommended");

    expect(await screen.findByText("Caixa")).toBeTruthy();
    expect(screen.queryByText("Vendas")).toBeNull();
  });

  it("a aba Favoritos mostra os favoritos, sem mostrar o nome da colecao", async () => {
    mocks.favorites = [{ id: 10, collection_id: 1, name: "Vendas", display_type: "relatorio", thumbnail_url: null }];
    renderDashboard("/?tab=favorites");

    expect(await screen.findByText("Vendas")).toBeTruthy();
    expect(screen.queryByText("Comercial")).toBeNull();
  });

  it("a aba Compartilhados so aparece quando ha relatorio compartilhado", async () => {
    renderDashboard();
    await screen.findByText("Vendas");
    expect(screen.queryByRole("button", { name: /Compartilhados/ })).toBeNull();

    mocks.listSharedWithMe.mockResolvedValue([{ id: 30, name: "Folha", collection_id: 9, collection_name: "RH", in_root: false }]);
    renderDashboard();

    await waitFor(() => expect(screen.getAllByRole("button", { name: /Compartilhados/ }).length).toBe(1));
  });

  it("sem relatorio nenhum, diz que nao ha relatorios", async () => {
    mocks.listReports.mockResolvedValue([]);
    renderDashboard();

    expect(await screen.findByText("Nenhum relatório disponível.")).toBeTruthy();
  });

  it("cada relatorio tem um menu de tres pontinhos com favoritar, sem abrir o relatorio", async () => {
    mocks.favorites = [{ id: 11, collection_id: 2, name: "Caixa", display_type: "relatorio", thumbnail_url: null }];
    renderDashboard();
    await screen.findByText("Vendas");

    expect(screen.queryByText("Adicionar aos favoritos")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Mais opções" })[0]);

    fireEvent.click(await screen.findByText("Adicionar aos favoritos"));

    expect(mocks.toggleFavorite).toHaveBeenCalledWith(10);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("sem permissao, o menu so tem favoritar", async () => {
    renderDashboard();
    await screen.findByText("Vendas");
    fireEvent.click(screen.getAllByRole("button", { name: "Mais opções" })[0]);

    expect(await screen.findByText("Adicionar aos favoritos")).toBeTruthy();
    for (const texto of ["Enviar por e-mail", "Atualizar miniatura", "Editar", "Gerenciar acesso", "Excluir"]) {
      expect(screen.queryByText(texto)).toBeNull();
    }
  });

  it("o administrador ve todas as opcoes do menu", async () => {
    mocks.access = { is_admin: true, global_permissions: [], workspace_permissions: {} };
    renderDashboard();
    await screen.findByText("Vendas");
    await waitFor(() => expect(mocks.emailStatus).toHaveBeenCalled());
    fireEvent.click(screen.getAllByRole("button", { name: "Mais opções" })[0]);

    for (const texto of ["Adicionar aos favoritos", "Enviar por e-mail", "Atualizar miniatura", "Editar", "Gerenciar acesso", "Excluir"]) {
      expect(await screen.findByText(texto)).toBeTruthy();
    }
  });

  it("as permissoes valem pela colecao do relatorio", async () => {
    mocks.access = { is_admin: false, global_permissions: [], workspace_permissions: { "1": ["relatorio.editar"] } };
    renderDashboard();
    await screen.findByText("Vendas");

    // Vendas esta na colecao 1 e Caixa na 2
    fireEvent.click(screen.getAllByRole("button", { name: "Mais opções" })[0]);
    expect(await screen.findByText("Editar")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Mais opções" })[1]);
    expect(screen.getAllByText("Editar").length).toBe(1);
  });

  it("Gerenciar acesso abre o painel de permissoes do relatorio", async () => {
    mocks.access = { is_admin: true, global_permissions: [], workspace_permissions: {} };
    renderDashboard();
    await screen.findByText("Vendas");
    fireEvent.click(screen.getAllByRole("button", { name: "Mais opções" })[0]);
    fireEvent.click(await screen.findByText("Gerenciar acesso"));

    expect(await screen.findByText("painel-report-10")).toBeTruthy();
  });

  it("Editar busca o relatorio completo e abre o formulario", async () => {
    mocks.access = { is_admin: true, global_permissions: [], workspace_permissions: {} };
    renderDashboard();
    await screen.findByText("Vendas");
    fireEvent.click(screen.getAllByRole("button", { name: "Mais opções" })[0]);
    fireEvent.click(await screen.findByText("Editar"));

    expect(await screen.findByText("form-editar")).toBeTruthy();
    expect(mocks.getReport).toHaveBeenCalledWith(1, 10);
  });

  it("Excluir pede confirmacao antes de apagar", async () => {
    mocks.access = { is_admin: true, global_permissions: [], workspace_permissions: {} };
    renderDashboard();
    await screen.findByText("Vendas");
    fireEvent.click(screen.getAllByRole("button", { name: "Mais opções" })[0]);
    fireEvent.click(await screen.findByText("Excluir"));

    expect(mocks.deleteReport).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Excluir" }));

    await waitFor(() => expect(mocks.deleteReport).toHaveBeenCalledWith(1, 10));
  });

  it("o mesmo relatorio do Power BI favoritado em duas colecoes aparece uma vez so em Favoritos", async () => {
    const pbi = { powerbi_connection_id: 1, pbi_workspace_id: "ws", pbi_report_id: "rep" };
    mocks.favorites = [
      { id: 10, collection_id: 1, name: "Carteira", display_type: "relatorio", thumbnail_url: null, ...pbi },
      { id: 11, collection_id: 2, name: "Carteira", display_type: "relatorio", thumbnail_url: null, ...pbi },
    ];
    renderDashboard("/?tab=favorites");

    expect(await screen.findAllByText("Carteira")).toHaveLength(1);
  });

  it("nenhuma aba mostra o nome de coleção nos relatórios", async () => {
    renderDashboard();
    await screen.findByText("Vendas");

    // Vendas e Caixa estão em Comercial e Financeiro: o nome da coleção não aparece em lugar nenhum
    expect(screen.queryByText("Comercial")).toBeNull();
    expect(screen.queryByText("Financeiro")).toBeNull();
  });
});
