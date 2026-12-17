import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminService } from "../../api/services";
import ServicesTab from "./ServicesTab";

const mocks = vi.hoisted(() => ({
  listServices: vi.fn(),
  createService: vi.fn(),
  updateService: vi.fn(),
  deleteService: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock("../../api/services", () => ({
  listServices: mocks.listServices,
  createService: mocks.createService,
  updateService: mocks.updateService,
  deleteService: mocks.deleteService,
}));
vi.mock("../../context/ToastContext", () => ({ useToast: () => ({ showToast: mocks.showToast }) }));

function servico(extra: Partial<AdminService> = {}): AdminService {
  return {
    id: 1,
    name: "n8n",
    slug: "n8n",
    upstream_url: "http://n8n:5678",
    description: null,
    icon: "hub",
    open_in_new_tab: true,
    enabled: true,
    public_paths: [],
    url: "https://n8n.app.exemplo.com",
    ...extra,
  };
}

const campo = (nome: RegExp | string) => screen.getByLabelText(nome) as HTMLInputElement;

async function abrirMenu(nome: string) {
  const cartao = (await screen.findByText(nome)).closest(".card") as HTMLElement;
  fireEvent.click(within(cartao).getByRole("button", { name: "Mais opções" }));
}

beforeEach(() => {
  Object.values(mocks).forEach((fn) => fn.mockReset());
  mocks.listServices.mockResolvedValue([servico()]);
  mocks.createService.mockResolvedValue(servico());
  mocks.updateService.mockResolvedValue(servico());
  mocks.deleteService.mockResolvedValue(undefined);
});

describe("ServicesTab - lista", () => {
  it("mostra o servico com o endereco de fora, o interno e como abre", async () => {
    render(<ServicesTab />);

    expect(await screen.findByText("n8n")).toBeTruthy();
    expect(screen.getByText(/https:\/\/n8n\.app\.exemplo\.com -> http:\/\/n8n:5678/)).toBeTruthy();
    expect(screen.getByText(/Abre em nova aba/)).toBeTruthy();
  });

  it("sem servicos, diz que nao ha nenhum", async () => {
    mocks.listServices.mockResolvedValue([]);
    render(<ServicesTab />);

    expect(await screen.findByText("Nenhum serviço cadastrado ainda.")).toBeTruthy();
  });

  it("servico desligado aparece marcado, e os caminhos publicos aparecem na linha", async () => {
    mocks.listServices.mockResolvedValue([servico({ enabled: false, open_in_new_tab: false, public_paths: ["/webhook"] })]);
    render(<ServicesTab />);

    expect(await screen.findByText("(desligado)")).toBeTruthy();
    expect(screen.getByText(/Abre na mesma aba · Públicos: \/webhook/)).toBeTruthy();
  });

  it("se a busca falhar, avisa", async () => {
    mocks.listServices.mockRejectedValue(new Error("falhou"));
    render(<ServicesTab />);

    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith("Não foi possível carregar os serviços.", "error"));
  });
});

describe("ServicesTab - novo servico", () => {
  async function abrirFormulario() {
    render(<ServicesTab />);
    fireEvent.click(await screen.findByRole("button", { name: "+ Novo serviço" }));
  }

  it("o endereco acompanha o nome ate a pessoa mexer nele", async () => {
    await abrirFormulario();
    fireEvent.change(campo(/^Nome/), { target: { value: "Automação de Dados" } });
    expect(campo(/Endereço \(subdomínio\)/).value).toBe("automacao-de-dados");

    fireEvent.change(campo(/Endereço \(subdomínio\)/), { target: { value: "dados" } });
    fireEvent.change(campo(/^Nome/), { target: { value: "Outro nome" } });
    expect(campo(/Endereço \(subdomínio\)/).value).toBe("dados");
  });

  it("salva mandando o endereco, o interno e os caminhos publicos, uma linha cada", async () => {
    await abrirFormulario();
    fireEvent.change(campo(/^Nome/), { target: { value: "Grafana" } });
    fireEvent.change(campo(/Endereço interno/), { target: { value: " http://grafana:3000 " } });
    fireEvent.change(campo(/Caminhos públicos/), { target: { value: "/webhook\n\n /hooks \n" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(mocks.createService).toHaveBeenCalledTimes(1));
    expect(mocks.createService).toHaveBeenCalledWith({
      name: "Grafana",
      slug: "grafana",
      upstream_url: "http://grafana:3000",
      description: null,
      icon: null,
      open_in_new_tab: true,
      enabled: true,
      public_paths: ["/webhook", "/hooks"],
    });
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith("Serviço cadastrado."));
    expect(mocks.listServices).toHaveBeenCalledTimes(2); // recarregou a lista
  });

  it("erro do servidor (ex.: endereco interno proibido) aparece no formulario e ele continua aberto", async () => {
    mocks.createService.mockRejectedValue({ response: { data: { detail: "Endereco interno nao permitido" } } });
    await abrirFormulario();
    fireEvent.change(campo(/^Nome/), { target: { value: "Metadados" } });
    fireEvent.change(campo(/Endereço interno/), { target: { value: "http://169.254.169.254" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    expect((await screen.findByText("Endereco interno nao permitido")).textContent).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("escolher abrir na mesma aba e deixar desligado vai no cadastro", async () => {
    await abrirFormulario();
    fireEvent.change(campo(/^Nome/), { target: { value: "Painel" } });
    fireEvent.change(campo(/Endereço interno/), { target: { value: "http://painel:80" } });
    fireEvent.click(screen.getByLabelText("Abrir em uma nova aba"));
    fireEvent.click(screen.getByLabelText(/Serviço ligado/));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(mocks.createService).toHaveBeenCalled());
    expect(mocks.createService.mock.calls[0][0]).toMatchObject({ open_in_new_tab: false, enabled: false });
  });
});

describe("ServicesTab - editar, ligar e excluir", () => {
  it("editar: o endereco fica travado e o cadastro vai sem o slug", async () => {
    render(<ServicesTab />);
    await abrirMenu("n8n");
    fireEvent.click(screen.getByRole("button", { name: /Editar/ }));

    expect(campo(/Endereço \(subdomínio\)/).disabled).toBe(true);
    fireEvent.change(campo(/^Nome/), { target: { value: "n8n novo" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(mocks.updateService).toHaveBeenCalledTimes(1));
    const [id, corpo] = mocks.updateService.mock.calls[0];
    expect(id).toBe(1);
    expect(corpo.name).toBe("n8n novo");
    expect(corpo).not.toHaveProperty("slug");
    expect(mocks.createService).not.toHaveBeenCalled();
  });

  it("desligar manda so o enabled falso, e ligar manda verdadeiro", async () => {
    // Primeira busca: ligado. A recarga depois de desligar ja traz o servico desligado.
    mocks.listServices.mockResolvedValueOnce([servico()]).mockResolvedValue([servico({ enabled: false })]);
    render(<ServicesTab />);
    await abrirMenu("n8n");
    fireEvent.click(screen.getByRole("button", { name: /Desligar/ }));
    await waitFor(() => expect(mocks.updateService).toHaveBeenCalledWith(1, { enabled: false }));

    mocks.updateService.mockClear();
    await waitFor(() => expect(screen.getByText("(desligado)")).toBeTruthy());
    await abrirMenu("n8n");
    fireEvent.click(screen.getByRole("button", { name: /^Ligar/ }));
    await waitFor(() => expect(mocks.updateService).toHaveBeenCalledWith(1, { enabled: true }));
  });

  it("excluir pede confirmacao e so apaga depois dela", async () => {
    render(<ServicesTab />);
    await abrirMenu("n8n");
    fireEvent.click(screen.getByRole("button", { name: /Excluir/ }));

    expect(screen.getByText(/O contêiner em si não é apagado/)).toBeTruthy();
    expect(mocks.deleteService).not.toHaveBeenCalled();

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Excluir" }));
    await waitFor(() => expect(mocks.deleteService).toHaveBeenCalledWith(1));
  });

  it("cancelar a exclusao nao apaga nada", async () => {
    render(<ServicesTab />);
    await abrirMenu("n8n");
    fireEvent.click(screen.getByRole("button", { name: /Excluir/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }));

    expect(mocks.deleteService).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
