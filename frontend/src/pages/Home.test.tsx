import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Home from "./Home";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-router-dom")>();
  return { ...original, useNavigate: () => mockNavigate };
});

const mocks = vi.hoisted(() => ({
  settings: null as Record<string, unknown> | null,
  loaded: false,
  workspaces: [] as { id: number; name: string }[],
  workspacesLoading: false,
  currentWorkspaceId: undefined as number | undefined,
  selectWorkspace: vi.fn(),
  userName: "Joao Silva",
}));

vi.mock("../context/BrandingContext", () => ({
  useBranding: () => ({
    settings: mocks.settings,
    loaded: mocks.loaded,
    reload: vi.fn(),
  }),
}));

vi.mock("../context/WorkspaceContext", () => ({
  useWorkspace: () => ({
    workspaces: mocks.workspaces,
    loading: mocks.workspacesLoading,
    currentWorkspace: mocks.currentWorkspaceId ? { id: mocks.currentWorkspaceId } : null,
    selectWorkspace: mocks.selectWorkspace,
  }),
}));

vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { name: mocks.userName } }),
}));

vi.mock("./HomeDashboard", () => ({ default: () => <div data-testid="home-dashboard" /> }));

function renderHome() {
  return render(
    <MemoryRouter>
      <Home />
    </MemoryRouter>,
  );
}

function settingsBase(overrides = {}) {
  return {
    default_workspace_id: null,
    single_collection_redirect: false,
    ...overrides,
  };
}

beforeEach(() => {
  mockNavigate.mockClear();
  mocks.selectWorkspace.mockClear();
  mocks.settings = null;
  mocks.loaded = false;
  mocks.workspaces = [];
  mocks.workspacesLoading = false;
  mocks.currentWorkspaceId = undefined;
});

describe("Home - carregando", () => {
  it("nao renderiza nada enquanto settings ainda nao carregou", () => {
    mocks.loaded = false;
    mocks.workspacesLoading = false;
    renderHome();
    expect(screen.queryByTestId("home-dashboard")).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("nao renderiza nada enquanto workspaces ainda carrega", () => {
    mocks.loaded = true;
    mocks.workspacesLoading = true;
    mocks.settings = settingsBase();
    renderHome();
    expect(screen.queryByTestId("home-dashboard")).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe("Home - o Início nunca leva para uma coleção", () => {
  beforeEach(() => {
    mocks.loaded = true;
    mocks.workspacesLoading = false;
  });

  it("com uma coleção só e o atalho ligado, mostra a lista de relatórios", () => {
    mocks.settings = settingsBase({ single_collection_redirect: true });
    mocks.workspaces = [{ id: 5, name: "Vendas" }];
    renderHome();

    expect(screen.getByTestId("home-dashboard")).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mocks.selectWorkspace).not.toHaveBeenCalled();
  });

  it("com coleção inicial configurada, mostra a lista de relatórios", () => {
    mocks.settings = settingsBase({ default_workspace_id: 3, single_collection_redirect: true });
    mocks.workspaces = [
      { id: 3, name: "RH" },
      { id: 4, name: "TI" },
    ];
    renderHome();

    expect(screen.getByTestId("home-dashboard")).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("sem nenhuma coleção, mostra a lista de relatórios", () => {
    mocks.settings = settingsBase();
    mocks.workspaces = [];
    renderHome();

    expect(screen.getByTestId("home-dashboard")).toBeTruthy();
  });
});
