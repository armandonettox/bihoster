"""Validacao do nome e do endereco interno dos servicos do portao de entrada. Nenhum teste faz consulta de DNS de verdade."""

import pytest

from app.core import service_upstream
from app.core.service_upstream import PinnedUpstream, check_host_allowed, check_slug, check_upstream_url, pin_upstream


def _dns(tabela: dict[str, list[str]]):
    return lambda host: tabela.get(host, [])


class TestSlug:
    @pytest.mark.parametrize("slug", ["n8n", "grafana", "meu-servico", "a", "a1", "servico-123", "x" * 30])
    def test_nomes_bons(self, slug):
        assert check_slug(slug) == slug

    def test_aceita_maiuscula_e_espaco_nas_pontas_e_devolve_limpo(self):
        assert check_slug("  N8N ") == "n8n"

    @pytest.mark.parametrize(
        "slug",
        ["", " ", "-n8n", "n8n-", "n8n.teste", "n8n_teste", "n8n/x", "n8n teste", "x" * 31, "xn--abc", "a--b", "n8n\nx", "n8n\r\nhost", "çã", "../etc", "n8n;ls"],
    )
    def test_nomes_ruins(self, slug):
        with pytest.raises(ValueError):
            check_slug(slug)

    @pytest.mark.parametrize("slug", ["www", "app", "bi", "admin", "api", "auth", "gateway", "localhost", "mail"])
    def test_nomes_reservados(self, slug):
        with pytest.raises(ValueError, match="reservado"):
            check_slug(slug)


class TestEnderecoInterno:
    def test_nome_so_do_docker_e_aceito_mesmo_sem_resolver(self):
        assert check_upstream_url("http://n8n:5678", resolver=_dns({})) == "http://n8n:5678"

    def test_devolve_a_forma_limpa(self):
        assert check_upstream_url("  HTTP://N8N:5678/ ", resolver=_dns({})) == "http://n8n:5678"
        assert check_upstream_url("https://grafana.interno.empresa.com", resolver=_dns({"grafana.interno.empresa.com": ["10.0.0.7"]})) == "https://grafana.interno.empresa.com"

    @pytest.mark.parametrize("url", ["http://10.0.0.5:8080", "http://172.18.0.9:3000", "http://192.168.1.20", "http://[fd12:3456::1]:8080"])
    def test_ip_de_rede_privada_e_permitido(self, url):
        assert check_upstream_url(url, resolver=_dns({}))

    @pytest.mark.parametrize(
        "url",
        [
            "http://127.0.0.1:8000", "http://127.1.2.3", "http://localhost:8000", "http://LOCALHOST", "http://x.localhost",
            "http://[::1]:8000", "http://0.0.0.0", "http://[::]", "http://169.254.169.254/", "http://169.254.169.254",
            "http://100.100.100.200", "http://[fd00:ec2::254]", "http://[::ffff:127.0.0.1]", "http://[::ffff:169.254.169.254]",
            "http://224.0.0.1", "http://255.255.255.255", "http://metadata.google.internal", "http://host.docker.internal:8080",
            "http://backend:8000", "http://frontend", "http://kubernetes.default",
        ],
    )
    def test_destinos_perigosos_sao_recusados(self, url):
        with pytest.raises(ValueError):
            check_upstream_url(url, resolver=_dns({}))

    @pytest.mark.parametrize("url", ["http://2130706433", "http://0x7f.1", "http://0x7f000001", "http://127.1", "http://1.2.3", "http://017700000001"])
    def test_ip_escrito_de_forma_estranha_e_recusado(self, url):
        with pytest.raises(ValueError):
            check_upstream_url(url, resolver=_dns({}))

    @pytest.mark.parametrize("url", ["ftp://n8n", "file:///etc/passwd", "gopher://n8n", "javascript:alert(1)", "n8n:5678", "//n8n", "", "   ", "http://"])
    def test_so_http_e_https(self, url):
        with pytest.raises(ValueError):
            check_upstream_url(url, resolver=_dns({}))

    @pytest.mark.parametrize(
        "url",
        ["http://user:senha@n8n:5678", "http://user@n8n", "http://n8n:5678/caminho", "http://n8n:5678/?a=1", "http://n8n:5678#x", "http://n8n:5678?x", "http://n8n@127.0.0.1"],
    )
    def test_sem_usuario_nem_caminho_nem_consulta(self, url):
        with pytest.raises(ValueError):
            check_upstream_url(url, resolver=_dns({}))

    @pytest.mark.parametrize("url", ["http://n8n:0", "http://n8n:65536", "http://n8n:abc", "http://n8n:-1"])
    def test_porta_invalida(self, url):
        with pytest.raises(ValueError):
            check_upstream_url(url, resolver=_dns({}))

    @pytest.mark.parametrize("porta", [22, 25, 3306, 5432, 6379, 2375, 2376, 27017])
    def test_portas_de_servicos_que_nao_sao_web_sao_recusadas(self, porta):
        with pytest.raises(ValueError, match="porta"):
            check_upstream_url(f"http://n8n:{porta}", resolver=_dns({}))

    @pytest.mark.parametrize("url", ["http://n8n .com", "http://n8n\t:80", "http://n8n\n:80", "http://n8n:80\r\nHost: x", "http://n8n\x00", "http://n8n" + "a" * 400])
    def test_espaco_controle_e_tamanho(self, url):
        with pytest.raises(ValueError):
            check_upstream_url(url, resolver=_dns({}))

    def test_nome_que_resolve_para_endereco_perigoso_e_recusado(self):
        resolver = _dns({"parece-inocente.exemplo.com": ["10.0.0.5", "169.254.169.254"]})
        with pytest.raises(ValueError, match="aponta para um endereco nao permitido"):
            check_upstream_url("http://parece-inocente.exemplo.com", resolver=resolver)

    def test_nome_que_resolve_para_loopback_ou_ipv4_mapeado_e_recusado(self):
        with pytest.raises(ValueError):
            check_upstream_url("http://a.exemplo.com", resolver=_dns({"a.exemplo.com": ["127.0.0.1"]}))
        with pytest.raises(ValueError):
            check_upstream_url("http://b.exemplo.com", resolver=_dns({"b.exemplo.com": ["::ffff:10.0.0.1", "::ffff:127.0.0.1"]}))

    def test_resposta_de_dns_ilegivel_e_recusada(self):
        with pytest.raises(ValueError):
            check_upstream_url("http://c.exemplo.com", resolver=_dns({"c.exemplo.com": ["nao-e-ip"]}))

    def test_hosts_extras_bloqueados_pela_configuracao(self, monkeypatch):
        monkeypatch.setattr(service_upstream.settings, "gateway_blocked_hosts", "painel-interno, Banco-De-Dados")
        for host in ("painel-interno", "banco-de-dados"):
            with pytest.raises(ValueError):
                check_host_allowed(host, resolver=_dns({}))
        assert check_host_allowed("n8n", resolver=_dns({})) is None

    def test_ponto_final_no_nome_nao_burla_a_lista(self):
        with pytest.raises(ValueError):
            check_host_allowed("localhost.", resolver=_dns({}))
        with pytest.raises(ValueError):
            check_upstream_url("http://BACKEND.:8000", resolver=_dns({}))

    @pytest.mark.parametrize(
        "host",
        ["caddy", "docker", "backend.bihoster-services", "frontend.interno", "bihoster-backend-1", "bihoster_caddy_1", "outro-projeto-frontend-2", "bihoster-backend"],
    )
    def test_servicos_do_proprio_bihoster_sao_recusados_em_qualquer_forma_de_nome(self, host):
        with pytest.raises(ValueError):
            check_upstream_url(f"http://{host}:8000", resolver=_dns({}))

    @pytest.mark.parametrize("host", ["meu-backend", "backend-novo", "caddyfile", "n8n-1", "grafana-2"])
    def test_nomes_parecidos_mas_de_outros_servicos_continuam_aceitos(self, host):
        assert check_upstream_url(f"http://{host}:8000", resolver=_dns({})) == f"http://{host}:8000"

    @pytest.mark.parametrize(
        "ip",
        ["0.1.2.3", "192.0.0.192", "64:ff9b::a9fe:a9fe", "2002:a9fe:a9fe::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "fec0::1"],
    )
    def test_faixas_de_traducao_e_reservadas_sao_recusadas(self, ip):
        with pytest.raises(ValueError):
            check_upstream_url(f"http://[{ip}]:8000", resolver=_dns({}))
        with pytest.raises(ValueError):
            check_upstream_url("http://nome.exemplo.com", resolver=_dns({"nome.exemplo.com": [ip]}))

    def test_enderecos_de_rede_privada_do_docker_continuam_aceitos(self):
        assert check_upstream_url("http://172.18.0.5:5678", resolver=_dns({})) == "http://172.18.0.5:5678"

    def test_o_resolvedor_padrao_nao_estoura_com_nome_inexistente(self):
        assert service_upstream._resolve("nome-que-nao-existe.invalid") == []


class TestFixarOIp:
    """O roteador recebe o IP ja conferido no lugar do nome: sem resolver de novo, nao ha janela para o DNS rebinding."""

    def test_nome_que_resolve_vira_o_ip_conferido(self):
        resolver = _dns({"grafana.interno.empresa.com": ["10.0.0.7"]})
        assert pin_upstream("http://grafana.interno.empresa.com:3000", resolver) == PinnedUpstream("http://10.0.0.7:3000")

    def test_https_leva_o_nome_original_para_validar_o_certificado(self):
        resolver = _dns({"grafana.interno.empresa.com": ["10.0.0.7"]})
        assert pin_upstream("https://grafana.interno.empresa.com", resolver) == PinnedUpstream("https://10.0.0.7", "grafana.interno.empresa.com")

    def test_http_nao_leva_nome_de_certificado(self):
        resolver = _dns({"a.exemplo.com": ["10.0.0.7"]})
        assert pin_upstream("http://a.exemplo.com", resolver).server_name is None

    def test_nome_do_docker_que_nao_resolve_aqui_segue_como_nome(self):
        assert pin_upstream("http://n8n:5678", _dns({})) == PinnedUpstream("http://n8n:5678")
        assert pin_upstream("https://n8n:5678", _dns({})) == PinnedUpstream("https://n8n:5678")

    def test_ip_escrito_no_cadastro_nao_muda(self):
        assert pin_upstream("http://172.18.0.5:5678", _dns({})) == PinnedUpstream("http://172.18.0.5:5678")

    def test_varios_ips_fixa_um_so_e_prefere_ipv4(self):
        resolver = _dns({"a.exemplo.com": ["2001:db8::5", "10.0.0.9", "10.0.0.7"]})
        assert pin_upstream("http://a.exemplo.com:80", resolver).url == "http://10.0.0.7:80"

    def test_so_ipv6_sai_entre_colchetes(self):
        resolver = _dns({"a.exemplo.com": ["2001:db8::5"]})
        assert pin_upstream("http://a.exemplo.com:8080", resolver) == PinnedUpstream("http://[2001:db8::5]:8080")
        assert pin_upstream("https://a.exemplo.com", resolver) == PinnedUpstream("https://[2001:db8::5]", "a.exemplo.com")

    def test_um_ip_proibido_entre_varios_recusa_tudo(self):
        resolver = _dns({"a.exemplo.com": ["10.0.0.7", "169.254.169.254"]})
        with pytest.raises(ValueError, match="nao permitido"):
            pin_upstream("http://a.exemplo.com", resolver)

    @pytest.mark.parametrize("url", ["http://localhost:8000", "http://backend:8000", "ftp://a.exemplo.com", "http://a.exemplo.com:22", "", "http://"])
    def test_o_que_a_conferencia_recusa_continua_recusado(self, url):
        with pytest.raises(ValueError):
            pin_upstream(url, _dns({"a.exemplo.com": ["10.0.0.7"]}))

    def test_o_nome_e_resolvido_uma_vez_so_e_o_ip_e_da_lista_conferida(self):
        """Um resolvedor que muda de resposta a cada chamada (o rebinding) nao pode fazer o IP fixado diferir do conferido."""
        respostas = iter([["10.0.0.7"], ["169.254.169.254"], ["169.254.169.254"]])
        chamadas = []

        def resolver(host):
            chamadas.append(host)
            return next(respostas)

        assert pin_upstream("http://a.exemplo.com", resolver).url == "http://10.0.0.7"
        assert chamadas == ["a.exemplo.com"]
