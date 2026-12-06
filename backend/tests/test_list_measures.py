"""Lista de medidas do dataset: a forma antiga (INFO.MEASURES + INFO.TABLES) e a alternativa para os modelos que a recusam."""

import pytest

from app.core import powerbi


class _Conexao:
    pass


def _fake(respostas):
    chamadas = []

    def execute(connection, workspace_id, dataset_id, dax):
        chamadas.append(dax)
        for trecho, resposta in respostas.items():
            if trecho in dax:
                if isinstance(resposta, Exception):
                    raise resposta
                return resposta
        raise AssertionError(f"consulta inesperada: {dax}")

    return execute, chamadas


def test_usa_info_measures_quando_funciona(monkeypatch):
    execute, chamadas = _fake(
        {
            "INFO.MEASURES": [{"[Name]": "Vendas", "[TableID]": 1}],
            "INFO.TABLES": [{"[ID]": 1, "[Name]": "Fato"}],
        }
    )
    monkeypatch.setattr(powerbi, "execute_dax_query", execute)

    assert powerbi.list_measures(_Conexao(), "ws", "ds") == [{"measure_name": "Vendas", "table_name": "Fato"}]
    assert not any("INFO.VIEW" in c for c in chamadas)


def test_cai_para_info_view_quando_o_modelo_recusa_info_measures(monkeypatch):
    execute, chamadas = _fake(
        {
            "INFO.VIEW.MEASURES": [
                {"[Name]": "vidas_ativas", "[Table]": "_Medidas"},
                {"[Name]": "entradas", "[Table]": "_Medidas"},
            ],
            "INFO.MEASURES": powerbi.PowerBIError("Falha ao executar query DAX: HTTP 400"),
        }
    )
    monkeypatch.setattr(powerbi, "execute_dax_query", execute)

    medidas = powerbi.list_measures(_Conexao(), "ws", "ds")

    assert medidas == [
        {"measure_name": "entradas", "table_name": "_Medidas"},
        {"measure_name": "vidas_ativas", "table_name": "_Medidas"},
    ]


def test_se_as_duas_formas_falham_o_erro_sobe(monkeypatch):
    erro = powerbi.PowerBIError("Falha ao executar query DAX: HTTP 400")
    execute, _ = _fake({"INFO.VIEW.MEASURES": erro, "INFO.MEASURES": erro})
    monkeypatch.setattr(powerbi, "execute_dax_query", execute)

    with pytest.raises(powerbi.PowerBIError):
        powerbi.list_measures(_Conexao(), "ws", "ds")
