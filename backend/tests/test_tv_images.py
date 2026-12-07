"""Modo TV com imagens (v1.57.1): a pagina do relatorio aparece na TV como a imagem baixada do Power BI, refeita quando o modelo
termina uma atualizacao nova. Nenhum teste fala com o Power BI: a exportacao e o historico de atualizacao sao simulados."""

import io
import os
import time
import zipfile
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest

from app.core import dataset_security, powerbi, rls_output, tv_images
from app.models.tv import Tv, TvItem
from tests.test_tvs import PNG, _headers, _pbi, cenario, tvs  # noqa: F401  (cenario e tvs sao fixtures)

OUTRO_PNG = b"\x89PNG\r\n\x1a\n" + b"1" * 32


def _item(tvs, pagina="P1", **extra):
    return {"kind": "report_page", "seconds": 30, "report_id": tvs.rel["id"], "page_name": pagina, **extra}


def _salvar(client, tvs, itens, tv_id=None, headers=None):
    p1, p2 = _pbi()
    with p1, p2:
        resp = client.put(f"/tvs/{tv_id or tvs.tv['id']}/items", json={"items": itens}, headers=headers or tvs.admin)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _linhas(db_session, tv_id=None):
    query = db_session.query(TvItem).order_by(TvItem.id)
    return query.filter(TvItem.tv_id == tv_id).all() if tv_id else query.all()


def _exportar(dados=PNG):
    return patch.object(powerbi, "export_report", return_value=dados)


def _conectar(client, tvs, tv_id=None):
    codigo = client.get(f"/tvs/{tv_id or tvs.tv['id']}/code", headers=tvs.admin).json()["code"]
    token = client.post("/tv-player/connect", json={"code": codigo}).json()["token"]
    return {"Authorization": f"Bearer {token}"}


class TestModoDoItem:
    def test_item_novo_sem_modo_nasce_como_imagem_e_pede_o_download(self, client, tvs, _imagens_da_tv_isoladas):
        tv = _salvar(client, tvs, [_item(tvs)])

        item = tv["items"][0]
        assert (item["display_mode"], item["image_state"]) == ("image", "pending")
        assert _imagens_da_tv_isoladas == [[item["id"]]]

    def test_modo_ao_vivo_nao_baixa_nada(self, client, tvs, _imagens_da_tv_isoladas):
        tv = _salvar(client, tvs, [_item(tvs, display_mode="live")])

        item = tv["items"][0]
        assert (item["display_mode"], item["image_state"]) == ("live", None)
        assert not any(_imagens_da_tv_isoladas)  # nenhum pedido com itens

    def test_modo_invalido_e_recusado(self, client, tvs):
        p1, p2 = _pbi()
        with p1, p2:
            resp = client.put(f"/tvs/{tvs.tv['id']}/items", json={"items": [_item(tvs, display_mode="video")]}, headers=tvs.admin)

        assert resp.status_code == 422

    def test_item_de_antes_da_versao_sem_modo_continua_ao_vivo(self, client, db_session, tvs):
        db_session.add(TvItem(tv_id=tvs.tv["id"], position=0, kind="report_page", seconds=20, report_id=tvs.rel["id"], page_name="P1"))
        db_session.commit()

        item = client.get(f"/tvs/{tvs.tv['id']}", headers=tvs.admin).json()["items"][0]

        assert item["display_mode"] == "live" and item["image_state"] is None

    def test_item_de_youtube_e_de_imagem_nao_tem_modo(self, client, tvs):
        tv = _salvar(client, tvs, [{"kind": "youtube", "seconds": 60, "video_url": "https://youtu.be/dQw4w9WgXcQ"}])

        assert tv["items"][0]["display_mode"] is None


class TestSalvarAListaDeNovo:
    def _com_imagem(self, client, db_session, tvs):
        tv = _salvar(client, tvs, [_item(tvs, "P1"), _item(tvs, "P2")])
        linhas = _linhas(db_session, tvs.tv["id"])
        with _exportar():
            tv_images.refresh_items(db_session, linhas)
        return tv, [i.image_file for i in _linhas(db_session, tvs.tv["id"])]

    def test_o_item_igual_leva_a_imagem_e_nao_baixa_de_novo(self, client, db_session, tvs, _imagens_da_tv_isoladas):
        _, arquivos = self._com_imagem(client, db_session, tvs)
        _imagens_da_tv_isoladas.clear()

        tv = _salvar(client, tvs, [_item(tvs, "P2", seconds=45), _item(tvs, "P1")])  # so mudou a ordem e o tempo

        assert [i["image_state"] for i in tv["items"]] == ["ready", "ready"]
        assert {i.image_file for i in _linhas(db_session, tvs.tv["id"])} == set(arquivos)
        assert not any(_imagens_da_tv_isoladas)

    def test_item_tirado_da_lista_apaga_a_imagem(self, client, db_session, tvs):
        _, arquivos = self._com_imagem(client, db_session, tvs)
        pasta = tv_images.shots_dir()
        assert all((pasta / nome).is_file() for nome in arquivos)

        _salvar(client, tvs, [_item(tvs, "P1")])

        restante = [i.image_file for i in _linhas(db_session, tvs.tv["id"])]
        assert restante == [arquivos[0]]
        assert (pasta / arquivos[0]).is_file() and not (pasta / arquivos[1]).exists()

    def test_trocar_para_ao_vivo_apaga_a_imagem(self, client, db_session, tvs):
        _, arquivos = self._com_imagem(client, db_session, tvs)

        _salvar(client, tvs, [_item(tvs, "P1", display_mode="live")])

        assert not any((tv_images.shots_dir() / nome).exists() for nome in arquivos)

    def test_excluir_a_tv_apaga_as_imagens(self, client, db_session, tvs):
        _, arquivos = self._com_imagem(client, db_session, tvs)

        assert client.delete(f"/tvs/{tvs.tv['id']}", headers=tvs.admin).status_code == 204

        assert not any((tv_images.shots_dir() / nome).exists() for nome in arquivos)


class TestAtualizarAgora:
    def test_pede_o_download_so_desse_item(self, client, tvs, _imagens_da_tv_isoladas):
        tv = _salvar(client, tvs, [_item(tvs, "P1"), _item(tvs, "P2")])
        _imagens_da_tv_isoladas.clear()
        item_id = tv["items"][1]["id"]

        resp = client.post(f"/tvs/{tvs.tv['id']}/items/{item_id}/refresh-image", headers=tvs.admin)

        assert resp.status_code == 202 and _imagens_da_tv_isoladas == [[item_id]]

    def test_item_ao_vivo_nao_tem_imagem_para_atualizar(self, client, tvs):
        tv = _salvar(client, tvs, [_item(tvs, display_mode="live")])

        resp = client.post(f"/tvs/{tvs.tv['id']}/items/{tv['items'][0]['id']}/refresh-image", headers=tvs.admin)

        assert resp.status_code == 400

    def test_item_que_nao_e_da_tv_responde_404(self, client, tvs):
        _salvar(client, tvs, [_item(tvs)])

        assert client.post(f"/tvs/{tvs.tv['id']}/items/99999/refresh-image", headers=tvs.admin).status_code == 404

    def test_quem_so_ve_a_tv_nao_atualiza(self, client, tvs):
        tv = _salvar(client, tvs, [_item(tvs)])
        client.put(f"/tvs/{tvs.tv['id']}/grants", json={"grants": [{"user_id": tvs.outra_id, "level": "ver"}]}, headers=tvs.admin)

        resp = client.post(f"/tvs/{tvs.tv['id']}/items/{tv['items'][0]['id']}/refresh-image", headers=tvs.outra)

        assert resp.status_code == 403


class TestEntregaParaATv:
    def _pronto(self, client, db_session, tvs):
        tv = _salvar(client, tvs, [_item(tvs, "P1")])
        with _exportar():
            tv_images.refresh_items(db_session, _linhas(db_session, tvs.tv["id"]))
        return tv["items"][0]["id"]

    def test_a_lista_diz_o_modo_e_a_versao_da_imagem(self, client, db_session, tvs):
        _salvar(client, tvs, [_item(tvs, "P1")])
        cab = _conectar(client, tvs)

        antes = client.get("/tv-player/playlist", headers=cab).json()["items"][0]
        with _exportar():
            tv_images.refresh_items(db_session, _linhas(db_session, tvs.tv["id"]))
        depois = client.get("/tv-player/playlist", headers=cab).json()["items"][0]

        assert (antes["display_mode"], antes["image_version"]) == ("image", None)
        assert depois["display_mode"] == "image" and depois["image_version"]

    def test_a_tv_baixa_a_imagem_com_o_token_dela(self, client, db_session, tvs):
        item_id = self._pronto(client, db_session, tvs)
        cab = _conectar(client, tvs)

        resp = client.get(f"/tv-player/items/{item_id}/image", headers=cab)

        assert resp.status_code == 200 and resp.content == PNG
        assert resp.headers["content-type"] == "image/png" and "no-store" in resp.headers["cache-control"]

    def test_sem_token_ou_com_token_de_pessoa_nao_baixa(self, client, db_session, tvs):
        item_id = self._pronto(client, db_session, tvs)

        assert client.get(f"/tv-player/items/{item_id}/image").status_code == 401
        assert client.get(f"/tv-player/items/{item_id}/image", headers=tvs.admin).status_code == 401

    def test_item_de_outra_tv_ou_ao_vivo_ou_sem_imagem_responde_404(self, client, db_session, tvs):
        item_id = self._pronto(client, db_session, tvs)
        outra = client.post("/tvs", json={"name": "Outra"}, headers=tvs.admin).json()
        cab_outra = _conectar(client, tvs, outra["id"])
        pendente = _salvar(client, tvs, [_item(tvs, "P9")], tv_id=outra["id"])["items"][0]["id"]
        ao_vivo = _salvar(client, tvs, [_item(tvs, "P1", display_mode="live")], tv_id=outra["id"])["items"][0]["id"]

        assert client.get(f"/tv-player/items/{item_id}/image", headers=cab_outra).status_code == 404  # e de outra TV
        assert client.get(f"/tv-player/items/{pendente}/image", headers=cab_outra).status_code == 404  # ainda sem imagem
        assert client.get(f"/tv-player/items/{ao_vivo}/image", headers=cab_outra).status_code == 404

    def test_a_imagem_nunca_fica_em_static(self, client, db_session, tvs):
        item_id = self._pronto(client, db_session, tvs)
        nome = db_session.get(TvItem, item_id).image_file

        assert "/static/" not in str(tv_images.shots_dir()).replace("\\", "/")
        assert client.get(f"/static/uploads/tv/{nome}").status_code == 404
        assert client.get(f"/static/tv-shots/{nome}").status_code == 404


class TestPreviaDoCadastro:
    """A previa do cadastro mostra a imagem real, mas so para quem ve a TV E o relatorio (e, com RLS, tem a funcao)."""

    def _pronto(self, client, db_session, tvs):
        tv = _salvar(client, tvs, [_item(tvs, "P1")])
        with _exportar():
            tv_images.refresh_items(db_session, _linhas(db_session, tvs.tv["id"]))
        return tv["items"][0]["id"]

    def _url(self, tvs, item_id):
        return f"/tvs/{tvs.tv['id']}/items/{item_id}/image"

    def test_quem_ve_a_tv_e_o_relatorio_recebe_a_imagem(self, client, db_session, tvs):
        item_id = self._pronto(client, db_session, tvs)

        resp = client.get(self._url(tvs, item_id), headers=tvs.admin)

        assert resp.status_code == 200 and resp.content == PNG
        assert resp.headers["content-type"] == "image/png" and "no-store" in resp.headers["cache-control"]

    def test_sem_acesso_a_tv_responde_404_e_sem_login_401(self, client, db_session, tvs):
        item_id = self._pronto(client, db_session, tvs)

        assert client.get(self._url(tvs, item_id), headers=tvs.outra).status_code == 404
        assert client.get(self._url(tvs, item_id)).status_code in (401, 403)

    def test_ve_a_tv_mas_nao_ve_o_relatorio_nao_recebe_a_imagem(self, client, db_session, tvs):
        item_id = self._pronto(client, db_session, tvs)
        client.put(f"/tvs/{tvs.tv['id']}/grants", json={"grants": [{"user_id": tvs.outra_id, "level": "ver"}]}, headers=tvs.admin)
        from tests.test_tvs import _tirar_a_leitura_do_grupo_padrao

        _tirar_a_leitura_do_grupo_padrao(client, tvs)

        assert client.get(self._url(tvs, item_id), headers=tvs.outra).status_code == 403

    def test_ve_a_tv_e_o_relatorio_recebe(self, client, db_session, tvs):
        item_id = self._pronto(client, db_session, tvs)
        client.put(f"/tvs/{tvs.tv['id']}/grants", json={"grants": [{"user_id": tvs.outra_id, "level": "ver"}]}, headers=tvs.admin)

        assert client.get(self._url(tvs, item_id), headers=tvs.outra).status_code == 200

    def test_item_ao_vivo_pendente_ou_de_outra_tv_responde_404(self, client, db_session, tvs):
        item_id = self._pronto(client, db_session, tvs)
        outra = client.post("/tvs", json={"name": "Outra"}, headers=tvs.admin).json()
        pendente = _salvar(client, tvs, [_item(tvs, "P9")], tv_id=outra["id"])["items"][0]["id"]
        ao_vivo = _salvar(client, tvs, [_item(tvs, "P1", display_mode="live")], tv_id=outra["id"])["items"][0]["id"]

        assert client.get(f"/tvs/{outra['id']}/items/{item_id}/image", headers=tvs.admin).status_code == 404  # item de outra TV
        assert client.get(f"/tvs/{outra['id']}/items/{pendente}/image", headers=tvs.admin).status_code == 404
        assert client.get(f"/tvs/{outra['id']}/items/{ao_vivo}/image", headers=tvs.admin).status_code == 404

    def _item_rls_pronto(self, db_session, tvs):
        nome = "previa-rls.png"
        (tv_images.shots_dir() / nome).write_bytes(PNG)
        item = TvItem(
            tv_id=tvs.tv["id"], position=0, kind="report_page", seconds=20, report_id=tvs.rel["id"], page_name="P1",
            display_mode="image", rls_role="Vendas SP", rls_role_user_id=tvs.pessoa_id, image_file=nome,
        )
        db_session.add(item)
        db_session.commit()
        return item.id

    def test_item_com_rls_so_para_quem_tem_a_funcao_nem_o_administrador_escapa(self, client, db_session, tvs):
        item_id = self._item_rls_pronto(db_session, tvs)

        with patch.object(rls_output, "roles_held_by", return_value=[]):
            assert client.get(self._url(tvs, item_id), headers=tvs.admin).status_code == 403
        with patch.object(rls_output, "roles_held_by", return_value=["Vendas SP"]):
            resp = client.get(self._url(tvs, item_id), headers=tvs.admin)

        assert resp.status_code == 200 and resp.content == PNG

    def test_a_previa_de_item_com_rls_fica_na_auditoria(self, client, db_session, tvs):
        from app.models.audit_log import AuditLog

        item_id = self._item_rls_pronto(db_session, tvs)

        with patch.object(rls_output, "roles_held_by", return_value=["Vendas SP"]):
            client.get(self._url(tvs, item_id), headers=tvs.admin)

        linhas = db_session.query(AuditLog).filter(AuditLog.action == "rls_output_tv_preview").all()
        assert len(linhas) == 1 and "Vendas SP" in (linhas[0].details or "")


class TestBaixarAImagem:
    def _itens(self, client, db_session, tvs, paginas=("P1",)):
        _salvar(client, tvs, [_item(tvs, p) for p in paginas])
        return _linhas(db_session, tvs.tv["id"])

    def test_exporta_a_pagina_como_png_e_guarda(self, client, db_session, tvs):
        itens = self._itens(client, db_session, tvs)

        with _exportar() as exportar:
            feitas = tv_images.refresh_items(db_session, itens, "2026-12-04T10:00:00Z")

        assert feitas == 1
        args = exportar.call_args
        assert args.args[1:5] == ("pbi-ws", "pbi-rel", "PNG", ["P1"])
        item = db_session.get(TvItem, itens[0].id)
        assert (tv_images.shots_dir() / item.image_file).read_bytes() == PNG
        assert item.image_source_refresh == "2026-12-04T10:00:00Z" and item.image_error is None and item.image_updated_at

    def test_o_pedido_sem_rls_nao_leva_identidade(self, client, db_session, tvs):
        itens = self._itens(client, db_session, tvs)

        with _exportar() as exportar:
            tv_images.refresh_items(db_session, itens)

        assert exportar.call_args.kwargs.get("identities") is None

    def test_o_power_bi_devolvendo_zip_usa_o_primeiro_png(self, client, db_session, tvs):
        itens = self._itens(client, db_session, tvs)
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as zf:
            zf.writestr("Pagina 1.png", OUTRO_PNG)

        with _exportar(buffer.getvalue()):
            tv_images.refresh_items(db_session, itens)

        item = db_session.get(TvItem, itens[0].id)
        assert (tv_images.shots_dir() / item.image_file).read_bytes() == OUTRO_PNG

    def test_a_imagem_nova_troca_e_apaga_a_antiga(self, client, db_session, tvs):
        itens = self._itens(client, db_session, tvs)
        with _exportar(PNG):
            tv_images.refresh_items(db_session, itens)
        antiga = db_session.get(TvItem, itens[0].id).image_file

        with _exportar(OUTRO_PNG):
            tv_images.refresh_items(db_session, itens)

        nova = db_session.get(TvItem, itens[0].id).image_file
        assert nova != antiga and not (tv_images.shots_dir() / antiga).exists()
        assert (tv_images.shots_dir() / nova).read_bytes() == OUTRO_PNG

    def test_falha_mantem_a_imagem_anterior_e_guarda_o_motivo(self, client, db_session, tvs):
        itens = self._itens(client, db_session, tvs)
        with _exportar():
            tv_images.refresh_items(db_session, itens)
        antes = db_session.get(TvItem, itens[0].id).image_file

        with patch.object(powerbi, "export_report", side_effect=powerbi.PowerBIError("capacidade pausada")):
            feitas = tv_images.refresh_items(db_session, itens)

        item = db_session.get(TvItem, itens[0].id)
        assert feitas == 0 and item.image_file == antes and (tv_images.shots_dir() / antes).is_file()
        assert item.image_error == "capacidade pausada" and item.image_checked_at
        assert client.get(f"/tvs/{tvs.tv['id']}", headers=tvs.admin).json()["items"][0]["image_state"] == "ready"

    def test_falha_sem_imagem_nenhuma_aparece_como_falha(self, client, db_session, tvs):
        itens = self._itens(client, db_session, tvs)

        with patch.object(powerbi, "export_report", side_effect=powerbi.PowerBIError("sem capacidade")):
            tv_images.refresh_items(db_session, itens)

        item = client.get(f"/tvs/{tvs.tv['id']}", headers=tvs.admin).json()["items"][0]
        assert (item["image_state"], item["image_error"]) == ("failed", "sem capacidade")

    def test_resposta_que_nao_e_imagem_e_recusada(self, client, db_session, tvs):
        itens = self._itens(client, db_session, tvs)

        with _exportar(b"<html>erro</html>"):
            tv_images.refresh_items(db_session, itens)

        item = db_session.get(TvItem, itens[0].id)
        assert item.image_file is None and "nao e uma imagem" in item.image_error

    def test_a_mesma_pagina_em_duas_tvs_e_exportada_uma_vez(self, client, db_session, tvs):
        outra = client.post("/tvs", json={"name": "Outra"}, headers=tvs.admin).json()
        _salvar(client, tvs, [_item(tvs, "P1")])
        _salvar(client, tvs, [_item(tvs, "P1")], tv_id=outra["id"])

        with _exportar() as exportar:
            feitas = tv_images.refresh_items(db_session, _linhas(db_session))

        assert feitas == 1 and exportar.call_count == 1
        arquivos = [i.image_file for i in _linhas(db_session)]
        assert len(set(arquivos)) == 2 and all(arquivos)  # cada item com o proprio arquivo

    def test_item_ao_vivo_e_ignorado(self, client, db_session, tvs):
        _salvar(client, tvs, [_item(tvs, display_mode="live")])

        with _exportar() as exportar:
            feitas = tv_images.refresh_items(db_session, _linhas(db_session))

        assert feitas == 0 and exportar.call_count == 0


class TestRelatorioComRls:
    def _item_rls(self, db_session, tvs, quem=None):
        item = TvItem(
            tv_id=tvs.tv["id"], position=0, kind="report_page", seconds=20, report_id=tvs.rel["id"], page_name="P1",
            display_mode="image", rls_role="Vendas SP", rls_role_user_id=quem if quem is not None else tvs.pessoa_id,
        )
        db_session.add(item)
        db_session.commit()
        return item

    def test_chave_desligada_nao_baixa(self, client, db_session, tvs):
        item = self._item_rls(db_session, tvs)

        with patch.object(rls_output, "switch_on", return_value=False), _exportar() as exportar:
            tv_images.refresh_items(db_session, [item])

        assert exportar.call_count == 0 and "chave" in db_session.get(TvItem, item.id).image_error

    def test_quem_escolheu_a_funcao_nao_a_tem_mais_nao_baixa(self, client, db_session, tvs):
        item = self._item_rls(db_session, tvs)

        with patch.object(rls_output, "switch_on", return_value=True), patch.object(rls_output, "roles_held_by", return_value=[]), _exportar() as exportar:
            tv_images.refresh_items(db_session, [item])

        assert exportar.call_count == 0 and "nao a tem mais" in db_session.get(TvItem, item.id).image_error

    def test_sem_quem_escolheu_a_funcao_nao_baixa(self, client, db_session, tvs):
        item = self._item_rls(db_session, tvs)
        item.rls_role_user_id = None
        db_session.commit()

        with patch.object(rls_output, "switch_on", return_value=True), _exportar() as exportar:
            tv_images.refresh_items(db_session, [item])

        assert exportar.call_count == 0 and db_session.get(TvItem, item.id).image_file is None

    def test_com_tudo_certo_o_pedido_leva_a_funcao_e_um_nome_neutro(self, client, db_session, tvs):
        item = self._item_rls(db_session, tvs)

        with patch.object(rls_output, "switch_on", return_value=True), patch.object(rls_output, "roles_held_by", return_value=["Vendas SP"]), _exportar() as exportar:
            feitas = tv_images.refresh_items(db_session, [item])

        assert feitas == 1
        identidades = exportar.call_args.kwargs["identities"]
        assert identidades == [{"username": dataset_security.SHARED_USERNAME, "roles": ["Vendas SP"], "datasets": ["ds-1"]}]
        assert "example.com" not in str(identidades)

    def test_a_saida_com_rls_vai_para_a_auditoria(self, client, db_session, tvs):
        from app.models.audit_log import AuditLog

        item = self._item_rls(db_session, tvs)

        with patch.object(rls_output, "switch_on", return_value=True), patch.object(rls_output, "roles_held_by", return_value=["Vendas SP"]), _exportar():
            tv_images.refresh_items(db_session, [item])

        registro = db_session.query(AuditLog).filter(AuditLog.action == "rls_output_tv_image").one()
        assert "Vendas SP" in registro.details and "@" not in registro.details


class TestQuandoBaixar:
    AGORA = datetime(2026, 12, 4, 12, 0, tzinfo=timezone.utc)

    def _com_imagem(self, client, db_session, tvs, **campos):
        _salvar(client, tvs, [_item(tvs)])
        item = _linhas(db_session, tvs.tv["id"])[0]
        with _exportar():
            tv_images.refresh_items(db_session, [item], "R1")
        item = db_session.get(TvItem, item.id)
        for nome, valor in campos.items():
            setattr(item, nome, valor)
        db_session.commit()
        return item

    def test_sem_imagem_precisa(self, client, db_session, tvs):
        _salvar(client, tvs, [_item(tvs)])

        assert tv_images.needs_image(_linhas(db_session)[0], "R1", self.AGORA) is True

    def test_mesma_atualizacao_do_modelo_nao_precisa(self, client, db_session, tvs):
        item = self._com_imagem(client, db_session, tvs)

        assert tv_images.needs_image(item, "R1", self.AGORA) is False

    def test_atualizacao_nova_do_modelo_precisa(self, client, db_session, tvs):
        item = self._com_imagem(client, db_session, tvs)

        assert tv_images.needs_image(item, "R2", self.AGORA) is True

    def test_arquivo_que_sumiu_do_disco_precisa(self, client, db_session, tvs):
        item = self._com_imagem(client, db_session, tvs)
        (tv_images.shots_dir() / item.image_file).unlink()

        assert tv_images.needs_image(item, "R1", self.AGORA) is True

    def test_depois_de_falhar_espera_antes_de_tentar_de_novo(self, client, db_session, tvs):
        recente = self.AGORA - timedelta(minutes=5)
        antiga = self.AGORA - timedelta(minutes=16)
        item = self._com_imagem(client, db_session, tvs, image_error="falhou", image_checked_at=recente)
        assert tv_images.needs_image(item, "R2", self.AGORA) is False

        item.image_checked_at = antiga

        assert tv_images.needs_image(item, "R2", self.AGORA) is True

    def test_modelo_sem_historico_refaz_depois_de_uma_hora(self, client, db_session, tvs):
        item = self._com_imagem(client, db_session, tvs, image_updated_at=self.AGORA - timedelta(minutes=59))
        assert tv_images.needs_image(item, None, self.AGORA) is False

        item.image_updated_at = self.AGORA - timedelta(minutes=61)

        assert tv_images.needs_image(item, None, self.AGORA) is True


class TestRodadaAgendada:
    def _preparar(self, client, db_session, tvs):
        _salvar(client, tvs, [_item(tvs, "P1"), _item(tvs, "P2")])

    def _historico(self, *entradas):
        return patch.object(powerbi, "get_refresh_history", return_value=list(entradas))

    def test_baixa_na_primeira_vez_e_so_de_novo_quando_o_modelo_atualiza(self, client, db_session, tvs):
        self._preparar(client, db_session, tvs)
        r1 = {"status": "Completed", "endTime": "2026-12-04T10:00:00Z"}
        r2 = {"status": "Completed", "endTime": "2026-12-04T11:00:00Z"}

        with self._historico(r1), _exportar() as exportar:
            primeira = tv_images.run_scheduled_once(db=db_session)
        with self._historico(r1), _exportar() as exportar2:
            segunda = tv_images.run_scheduled_once(db=db_session)
        with self._historico(r2), _exportar() as exportar3:
            terceira = tv_images.run_scheduled_once(db=db_session)

        assert (primeira, exportar.call_count) == (2, 2)  # duas paginas
        assert (segunda, exportar2.call_count) == (0, 0)
        assert (terceira, exportar3.call_count) == (2, 2)
        assert {i.image_source_refresh for i in _linhas(db_session)} == {"2026-12-04T11:00:00Z"}

    def test_atualizacao_que_falhou_no_power_bi_nao_conta(self, client, db_session, tvs):
        self._preparar(client, db_session, tvs)
        historico = [{"status": "Failed", "endTime": "2026-12-04T12:00:00Z"}, {"status": "Completed", "endTime": "2026-12-04T09:00:00Z"}]

        with self._historico(*historico), _exportar():
            tv_images.run_scheduled_once(db=db_session)

        assert {i.image_source_refresh for i in _linhas(db_session)} == {"2026-12-04T09:00:00Z"}

    def test_consulta_que_falha_nao_baixa_de_novo_quem_ja_tem_imagem(self, client, db_session, tvs):
        self._preparar(client, db_session, tvs)
        with self._historico({"status": "Completed", "endTime": "R1"}), _exportar():
            tv_images.run_scheduled_once(db=db_session)

        with patch.object(powerbi, "get_refresh_history", side_effect=powerbi.PowerBIError("429")), _exportar() as exportar:
            feitas = tv_images.run_scheduled_once(db=db_session)

        assert feitas == 0 and exportar.call_count == 0
        assert all(i.image_file for i in _linhas(db_session))

    def test_consulta_que_falha_ainda_baixa_o_que_nunca_teve_imagem(self, client, db_session, tvs):
        self._preparar(client, db_session, tvs)

        with patch.object(powerbi, "get_refresh_history", side_effect=powerbi.PowerBIError("429")), _exportar():
            feitas = tv_images.run_scheduled_once(db=db_session)

        assert feitas == 2

    def test_apaga_imagem_solta_que_nenhum_item_usa(self, client, db_session, tvs):
        solta = tv_images.shots_dir() / "999-solta.png"
        solta.write_bytes(PNG)
        antiga = time.time() - 3600
        os.utime(solta, (antiga, antiga))

        with self._historico():
            tv_images.run_scheduled_once(db=db_session)

        assert not solta.exists()

    def test_imagem_solta_muito_nova_fica(self, client, db_session, tvs):
        """Pode ser uma imagem que acabou de ser escrita e ainda nao foi gravada no banco."""
        nova = tv_images.shots_dir() / "998-nova.png"
        nova.write_bytes(PNG)

        with self._historico():
            tv_images.run_scheduled_once(db=db_session)

        assert nova.exists()

    def test_item_ao_vivo_nunca_e_consultado(self, client, db_session, tvs):
        _salvar(client, tvs, [_item(tvs, display_mode="live")])

        with patch.object(powerbi, "get_refresh_history") as historico, _exportar() as exportar:
            feitas = tv_images.run_scheduled_once(db=db_session)

        assert feitas == 0 and historico.call_count == 0 and exportar.call_count == 0


class TestIntervaloDaVerificacao:
    def test_padrao_e_cinco_minutos(self, client, db_session):
        assert tv_images.check_minutes(db_session) == 5
        assert client.get("/settings/").json()["tv_image_check_minutes"] == 5

    def test_administrador_muda_e_a_rotina_le(self, client, db_session):
        admin = _headers(client, "admin@example.com")

        resp = client.put("/settings/", json={"tv_image_check_minutes": 15}, headers=admin)

        assert resp.status_code == 200 and resp.json()["tv_image_check_minutes"] == 15
        assert tv_images.check_minutes(db_session) == 15

    @pytest.mark.parametrize("valor", [0, -1, 241])
    def test_valor_fora_do_limite_e_recusado(self, client, valor):
        resp = client.put("/settings/", json={"tv_image_check_minutes": valor}, headers=_headers(client, "admin@example.com"))

        assert resp.status_code == 422

    def test_quem_nao_e_administrador_nao_muda(self, client, tvs):
        resp = client.put("/settings/", json={"tv_image_check_minutes": 10}, headers=tvs.outra)

        assert resp.status_code in (401, 403)


def test_a_tv_sem_itens_de_imagem_nao_faz_rodada(client, db_session, tvs):
    assert db_session.query(Tv).count() == 1

    with patch.object(powerbi, "get_refresh_history") as historico:
        assert tv_images.run_scheduled_once(db=db_session) == 0

    assert historico.call_count == 0
