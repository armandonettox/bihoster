# Roteador do portao de servicos

Deixa servicos como n8n e Grafana abrirem pelo login do sistema, cada um no seu subdominio
(`n8n.app.exemplo.com`), sem criar um registro de DNS por servico. O sistema so cadastra o servico; o
Caddy faz o resto. Funciona com qualquer provedor de DNS: so precisa de um registro curinga.

## Como um pedido e decidido

1. O navegador abre `n8n.app.exemplo.com`. O Caddy pergunta ao backend (`/gateway/check`) se pode.
2. Sem sessao, o backend manda a pessoa ao portal (`/gateway/authorize`), que ja esta logada, pede um
   codigo de uso unico e volta ao servico em `/__gw/callback`.
3. O backend troca o codigo por uma sessao so daquele servico (cookie `__Host-`, sem Domain).
4. Dai em diante cada pedido e conferido de novo (conta bloqueada, senha trocada, horario, permissao) e so
   entao repassado ao servico, com `X-BH-User-Id` e `X-BH-User-Email` (o servico pode confiar neles).

O Caddy so repassa o que o backend liberou. Qualquer erro, falta de resposta ou endereco estranho resulta em recusa.

## Subir (producao)

1. DNS: dois registros A apontando para o servidor: `app` e `*.app` (ex.: `app.exemplo.com` e `*.app.exemplo.com`).
2. No `.env` (o mesmo valor do segredo vale para o backend e para o Caddy):

   ```
   GATEWAY_BASE_DOMAIN=app.exemplo.com
   GATEWAY_PORTAL_URL=https://bi.exemplo.com
   GATEWAY_SHARED_SECRET=<python -c "import secrets; print(secrets.token_urlsafe(48))">
   ACME_EMAIL=voce@exemplo.com
   COMPOSE_FILE=docker-compose.yml:docker-compose.gateway.yml
   ```

   `GATEWAY_PORTAL_URL` sem barra no final. Em Windows o separador do `COMPOSE_FILE` e `;`.

   `COMPOSE_FILE` e uma variavel so. Se voce tambem usa o botao "Atualizar agora", a linha leva os tres arquivos, senao o
   socket e a pasta do projeto deixam de ser montados e o botao quebra:
   `COMPOSE_FILE=docker-compose.yml:docker-compose.auto-update.yml:docker-compose.gateway.yml`.

   Se voce tem um `docker-compose.override.yml`, ponha-o por ultimo na mesma linha: definir `COMPOSE_FILE` desliga a leitura
   automatica dele, e as portas, o `CORS_ORIGINS` e os limites de memoria que ele define voltariam ao padrao.

   Ajustes opcionais (valor padrao entre parenteses): `GATEWAY_SESSION_HOURS` (12), `GATEWAY_CODE_SECONDS` (60),
   `GATEWAY_CACHE_SECONDS` (30) e `GATEWAY_BLOCKED_HOSTS` (vazio; nomes de host, separados por virgula, que nunca podem ser
   endereco interno de um servico, alem dos que ja vem bloqueados).
3. `docker compose up -d`. As portas 80 e 443 da maquina precisam estar livres.
4. Suba o servico (exemplo abaixo), cadastre em Administracao > Servicos e de acesso pela permissao
   "Acessar servicos".

O primeiro acesso a um servico novo demora alguns segundos: e quando o Caddy pede o certificado dele.
O Let's Encrypt limita a 50 certificados por semana por dominio registrado, folga de sobra para servicos internos.

## Atras de um nginx que ja usa as portas 80 e 443

Se a maquina ja tem um nginx nas portas 80 e 443 (com outros sites), o Caddy nao consegue ocupa-las. Em vez de migrar
os outros sites, o nginx separa o trafego pelo nome do site, sem abrir o TLS, e entrega ao Caddy so o que e do portao:

1. No `.env`, alem das variaveis acima, o Caddy sobe em portas internas e usa o arquivo com o protocolo PROXY:

   ```
   GATEWAY_HTTP_BIND=127.0.0.1:8080
   GATEWAY_HTTPS_BIND=127.0.0.1:8443
   GATEWAY_CADDYFILE=Caddyfile.atras-do-proxy
   ```

2. No nginx, um bloco `stream` no nivel de cima do `nginx.conf` (fora do `http`) fica com a porta 443:

   ```nginx
   stream {
       map $ssl_preread_server_name $destino {
           ~*^(.+\.)?app\.exemplo\.com$  caddy;
           default                       nginx_http;
       }
       upstream caddy      { server 127.0.0.1:8443; }
       upstream nginx_http { server 127.0.0.1:8444; }
       server {
           listen 443;
           listen [::]:443;
           ssl_preread on;
           proxy_pass $destino;
           proxy_protocol on;
       }
   }
   ```

3. Os sites que ja existiam trocam so a linha `listen 443 ssl;` por `listen 127.0.0.1:8444 ssl proxy_protocol;` e, no
   `http`, entram `set_real_ip_from 127.0.0.1;` e `real_ip_header proxy_protocol;` para o nginx continuar vendo o IP real.
4. Na porta 80, um `server` do nginx para `app.exemplo.com` e `*.app.exemplo.com` repassa para `http://127.0.0.1:8080`.

O protocolo PROXY faz o Caddy ver o IP real de quem chegou, que o limite de tentativas e a auditoria usam. O Caddy so aceita
o cabecalho de origens em `GATEWAY_PROXY_ALLOW` (padrao: redes privadas do Docker) e a porta so e publicada em `127.0.0.1`.
Para testar a emissao sem gastar o limite do Let's Encrypt real, ponha no `.env`
`GATEWAY_ACME_CA=https://acme-staging-v02.api.letsencrypt.org/directory` (o navegador vai reclamar do certificado de teste)
e tire a linha depois.

## Exemplo: n8n atras do portao

```yaml
services:
  n8n:
    image: n8nio/n8n
    # Sem "ports:". O unico caminho ate o n8n e o Caddy.
    environment:
      N8N_HOST: n8n.app.exemplo.com
      N8N_PROTOCOL: https
      WEBHOOK_URL: https://n8n.app.exemplo.com/
    networks: [bihoster-services]

networks:
  bihoster-services:
    external: true
```

No cadastro: endereco `n8n`, endereco interno `http://n8n:5678`, e em caminhos publicos `/webhook` e
`/webhook-test`, para as chamadas de fora nao pedirem login.

## O que nunca pode acontecer

- Servico com `ports:` publicado: ele ficaria alcancavel sem passar pelo portao. Confira com `docker ps`.
- Os cabecalhos `X-BH-*` vindos do navegador: o Caddy apaga todos antes de perguntar ao backend.
- O cookie de sessao do portao chegando ao servico: depois da pergunta ao backend, o Caddy o tira do pedido. Os
  cookies do proprio servico passam intactos.
- Cookies do dominio pai chegando ao servico: outros sites do mesmo dominio (`.empresa.com`) gravam cookies de analise
  (Google Analytics, RudderStack, PostHog) e o navegador os manda a todo servico do portao. Alguns carregam dado de
  pessoa (`rl_user_id`, `rl_trait`), e o servico pode ser de terceiros. O Caddy os apaga antes de repassar o pedido; os
  cookies do proprio servico passam intactos. A lista e a variavel `GATEWAY_STRIP_COOKIES` do `.env`: um trecho de
  expressao regular com os nomes, separados por `|`, no formato `nome|prefixo[^=;]*` (o padrao cobre `_ga*`, `_gid`,
  `_gat*`, `_gcl*`, `_fbp`, `_hj*`, `rl_*`, `ajs_*`, `ph_*` e `g_state`). Se os sites da sua empresa gravam outros cookies no
  dominio pai, acrescente os nomes (a variavel substitui o padrao inteiro). Para desligar, use um nome que nunca existe.
  Cookie de LOGIN de outro site no dominio pai (principalmente `HttpOnly`, que o JavaScript nao ve) tambem chegaria ao
  servico: confira no navegador (Application > Cookies) e ponha o nome na lista antes de ligar um servico de terceiros.
- Um nome sob controle de outra pessoa passar a apontar para um lugar proibido depois de conferido (DNS rebinding). O
  backend resolve o nome do endereco interno, confere todos os IPs (loopback, metadados da nuvem e outras faixas
  proibidas) e entrega ao Caddy o **IP ja conferido** no lugar do nome: o Caddy nao resolve nada na hora de conectar. A
  conferencia se repete a cada minuto. Nome que o backend nao resolve (como `n8n`, que so existe na rede do Docker)
  segue como nome e usa o DNS interno do Docker. Em `https` com IP fixado, o nome original vai so para validar o
  certificado e o servico continua recebendo o nome no `Host`. Limites: com varios IPs no mesmo nome, fixa um so (IPv4
  primeiro) e perde o balanceamento; mudar o IP do servico (recriar o conteiner, por exemplo) pode levar ate 1 minuto
  para o Caddy seguir o novo endereco, quando o nome e resolvido pelo backend.
- Um servico na rede `bihoster-services` alcancar o backend: so o Caddy fica nas duas redes e o backend nao entra em `bihoster-services`. Nao ponha o backend nem o frontend nessa rede, e nao ponha um servico na rede padrao do bihoster.
- Chamar `/api/gateway/check`, `/api/gateway/callback` ou `/api/gateway/ask` pela internet: o nginx do frontend responde
  404 e o backend exige o segredo. **Se o seu nginx da frente manda `/api/` direto ao backend** (sem passar pelo container
  do frontend), a regra do frontend e pulada e essas rotas chegam ao backend (que responde 403 por falta do segredo, o que
  protege, mas deixa de ser a segunda camada). Nesse caso repita a regra no site do nginx da frente, dentro do `server` do
  portal:

  ```nginx
  location ~ ^/api/gateway/(check|callback|ask)(/|$) { return 404; }
  ```

  Depois do `nginx -t` e do reload, confira de fora (sem login) que as tres rotas dao 404. Teste so depois de alguns
  segundos do reload: logo depois, processos antigos do nginx ainda podem atender com a configuracao antiga.

## Teste local

Com o backend rodando (`GATEWAY_*` no `.env`) e o binario do Caddy (versao 2):

```
caddy validate --config gateway/Caddyfile.local --adapter caddyfile
caddy run --config gateway/Caddyfile.local --adapter caddyfile
curl -k --resolve n8n.app.localhost:8443:127.0.0.1 https://n8n.app.localhost:8443/
```

Servico cadastrado e sem sessao deve responder `302` para o portal; servico desconhecido nao deve nem
completar o certificado. Teste com navegador pede o Caddy na porta 443 (ver o topo de `Caddyfile.local`).

O endereco interno do servico precisa ser alcancavel pelo Caddy e nao pode ser `127.0.0.1` (o backend recusa de
proposito, para ninguem apontar o portao para a propria maquina). Num teste local, suba o servico de teste no IP da
rede (ex.: `192.168.x.x`) e cadastre esse endereco.

Verificado com o Caddy 2.11 e o backend real: handshake completo, codigo de uso unico (um segundo uso e recusado),
cabecalhos de identidade falsificados com e sem sessao, caminhos publicos e tentativas de escapar deles, nomes de
dominio que nao existem (sem certificado), desligar o servico e sair da conta cortando a sessao na hora, state
trocado entre navegadores, codigo escondido no log e cookie do portao removido antes do servico.
