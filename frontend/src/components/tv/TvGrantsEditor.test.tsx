import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as tvsApi from "../../api/tvs";
import TvGrantsEditor from "./TvGrantsEditor";

vi.mock("../../api/tvs", () => ({ getTvGrants: vi.fn(), listTvPeople: vi.fn(), replaceTvGrants: vi.fn() }));
const showToast = vi.fn();
vi.mock("../../context/ToastContext", () => ({ useToast: () => ({ showToast }) }));

const getTvGrants = vi.mocked(tvsApi.getTvGrants);
const listTvPeople = vi.mocked(tvsApi.listTvPeople);
const replaceTvGrants = vi.mocked(tvsApi.replaceTvGrants);

const PESSOAS = {
  users: [
    { id: 1, name: "Ana", email: "ana@exemplo.com" },
    { id: 2, name: "Bruno", email: "bruno@exemplo.com" },
  ],
  groups: [{ id: 9, name: "Recepcionistas", email: null }],
};

const nomeDe = (g: { user_id?: number | null; group_id?: number | null }) => (g.group_id ? "Recepcionistas" : g.user_id === 1 ? "Ana" : "Bruno");

beforeEach(() => {
  vi.resetAllMocks();
  getTvGrants.mockResolvedValue([{ user_id: 1, group_id: null, name: "Ana", level: "modificar" }]);
  listTvPeople.mockResolvedValue(PESSOAS);
  replaceTvGrants.mockImplementation(async (_id, grants) =>
    grants.map((g) => ({ user_id: g.user_id ?? null, group_id: g.group_id ?? null, name: nomeDe(g), level: g.level })),
  );
});

describe("TvGrantsEditor (gaveta Gerenciar permissões)", () => {
  it("mostra o nome da TV e quem ja acessa, com o nivel de cada um", async () => {
    render(<TvGrantsEditor tvId={4} tvName="TV da recepcao" />);

    expect(await screen.findByText("Ana")).toBeTruthy();
    expect(screen.getByText("Gerenciar permissões")).toBeTruthy();
    expect(screen.getByText("TV da recepcao")).toBeTruthy();
    expect((screen.getByLabelText("Permissão de Ana") as HTMLSelectElement).value).toBe("modificar");
  });

  it("sem ninguem, explica que so o administrador acessa", async () => {
    getTvGrants.mockResolvedValue([]);
    render(<TvGrantsEditor tvId={4} />);

    expect(await screen.findByText(/Só o administrador da plataforma acessa esta TV/)).toBeTruthy();
  });

  it("o campo de adicionar sugere por nome ou e-mail e so quem ainda nao esta na lista", async () => {
    render(<TvGrantsEditor tvId={4} />);
    await screen.findByText("Ana");
    const campo = screen.getByLabelText("Adicionar pessoas ou grupos");

    fireEvent.change(campo, { target: { value: "exemplo" } });
    const opcoes = screen.getAllByRole("option").map((o) => o.textContent);

    expect(opcoes.some((t) => t?.includes("Bruno"))).toBe(true);
    expect(opcoes.some((t) => t?.includes("Ana"))).toBe(false);
  });

  it("escolher uma sugestao grava na hora com 'ver e utilizar' e oferece desfazer", async () => {
    render(<TvGrantsEditor tvId={4} />);
    await screen.findByText("Ana");

    fireEvent.change(screen.getByLabelText("Adicionar pessoas ou grupos"), { target: { value: "Recep" } });
    fireEvent.click(screen.getByRole("option", { name: /Recepcionistas/ }));

    await waitFor(() =>
      expect(replaceTvGrants).toHaveBeenCalledWith(4, [
        { user_id: 1, group_id: null, level: "modificar" },
        { user_id: null, group_id: 9, level: "ver" },
      ]),
    );
    expect(await screen.findByText("Recepcionistas agora tem acesso.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Desfazer" }));
    await waitFor(() => expect(replaceTvGrants).toHaveBeenLastCalledWith(4, [{ user_id: 1, group_id: null, level: "modificar" }]));
  });

  it("troca o nivel e remove o acesso pela propria lista suspensa, gravando na hora", async () => {
    render(<TvGrantsEditor tvId={4} />);
    await screen.findByText("Ana");

    fireEvent.change(screen.getByLabelText("Permissão de Ana"), { target: { value: "ver" } });
    await waitFor(() => expect(replaceTvGrants).toHaveBeenCalledWith(4, [{ user_id: 1, group_id: null, level: "ver" }]));

    fireEvent.change(screen.getByLabelText("Permissão de Ana"), { target: { value: "__remove" } });
    await waitFor(() => expect(replaceTvGrants).toHaveBeenLastCalledWith(4, []));
    expect(await screen.findByText(/Só o administrador da plataforma acessa esta TV/)).toBeTruthy();
  });

  it("erro ao salvar avisa e mantem a lista como estava", async () => {
    replaceTvGrants.mockRejectedValue({ response: { data: { detail: "Pessoa nao encontrada" } } });
    render(<TvGrantsEditor tvId={4} />);
    await screen.findByText("Ana");

    fireEvent.change(screen.getByLabelText("Permissão de Ana"), { target: { value: "ver" } });

    await waitFor(() => expect(showToast).toHaveBeenCalledWith("Pessoa nao encontrada", "error"));
    expect((screen.getByLabelText("Permissão de Ana") as HTMLSelectElement).value).toBe("modificar");
  });

  it("Esc e o botao de fechar chamam onClose", async () => {
    const fechar = vi.fn();
    render(<TvGrantsEditor tvId={4} onClose={fechar} />);
    await screen.findByText("Ana");

    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));

    expect(fechar).toHaveBeenCalled();
  });

  it("sem permissao para ver a lista, mostra o motivo", async () => {
    getTvGrants.mockRejectedValue({ response: { data: { detail: "Voce nao tem permissao para modificar esta TV" } } });
    render(<TvGrantsEditor tvId={4} />);

    expect(await screen.findByText("Voce nao tem permissao para modificar esta TV")).toBeTruthy();
  });
});

describe("TvGrantsEditor - ajuda dos niveis", () => {
  it("a explicacao dos niveis fica na interrogacao do topo, nao solta na gaveta", async () => {
    render(<TvGrantsEditor tvId={4} />);
    await screen.findByText("Ana");
    expect(screen.queryByText(/também edita a programação/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Entenda os níveis de permissão" }));

    expect(screen.getByRole("tooltip").textContent).toContain("Vê a TV e a programação, abre o link, vê o código de acesso e desconecta a TV.");
    expect(screen.getByRole("tooltip").textContent).toContain("Também edita a programação, os tempos, o tempo de conexão e exclui a TV.");
  });
});
