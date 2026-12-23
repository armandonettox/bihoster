<!--
Histórico de versões do BIHoster. A aba Administração > Atualizações lê este arquivo, e a CI usa a seção da versão
para criar a Release no GitHub.

Formato de cada versão (a mais recente primeiro):

## 1.2.3 - 2026-01-31 - Título curto da versão
Texto em Markdown simples: listas com "- ", títulos com "### ", **negrito**, `código`, links http(s), imagens e GIFs.
Imagens e GIFs ficam em backend/app/changelog/img/ e entram do mesmo jeito: ![descrição](img/nome-do-arquivo.png)
Aceita .png, .jpg e .gif (o GIF anima sozinho). Mantenha cada arquivo abaixo de uns 2 MB: eles vão dentro da imagem do sistema.

Toda tag nova precisa de uma seção aqui antes de ser criada.
-->

## 1.64.0 - 2026-12-23 - O BIHoster mudou para a organização bihoster

- **Endereço novo:** o código está em [github.com/bihoster/bihoster](https://github.com/bihoster/bihoster) e as imagens em `ghcr.io/bihoster/bihoster-backend` e `ghcr.io/bihoster/bihoster-frontend`.
- **Quem já tem o sistema instalado precisa atualizar à mão uma única vez.** As versões até a 1.63.3 não enxergam esta atualização, e o botão "Atualizar agora" delas aponta para as imagens antigas.
- **Como atualizar**, na pasta da instalação: faça uma cópia do banco e do `.env`; rode `git remote set-url origin https://github.com/bihoster/bihoster.git` e `git pull`; se o `.env` tiver `APP_VERSION`, mude para `1.64.0`; rode `docker compose pull` e `docker compose up -d`.
- **Sem `git`:** baixe o `docker-compose.yml` novo, ou troque `ghcr.io/armandonettox/` por `ghcr.io/bihoster/` nas duas linhas `image:` do seu, e siga os demais passos.
- Os dados continuam nos mesmos volumes. Depois desta vez, o botão volta a funcionar normalmente.

## 1.63.3 - 2026-12-21 - O portão fixa o IP do serviço contra DNS rebinding

- **O que mudou:** o backend conferia o endereço interno de cada serviço a cada minuto, mas era o roteador (Caddy) que resolvia o nome de novo na hora de conectar. Um nome sob controle de outra pessoa podia apontar para um lugar permitido na conferência e para um proibido na conexão (por exemplo, o serviço de metadados da nuvem). Agora o backend resolve o nome, confere todos os IPs e entrega ao roteador o **IP já conferido** no lugar do nome: o roteador não resolve mais nada.
- **Nomes da rede do Docker** (como `n8n`) não mudam: o backend não está na rede dos serviços, não os resolve, e o roteador segue usando o DNS interno do Docker.
- **Serviços em `https`** continuam validando o certificado pelo nome do serviço, e o serviço continua recebendo o nome no cabeçalho `Host`.
- **IPv6** passa a ser aceito no roteador, entre colchetes.
- **Limites:** havendo vários IPs para o mesmo nome, o portão fixa um só (IPv4 primeiro) e perde o balanceamento. Mudar o IP de um serviço cujo nome o backend resolve pode levar até 1 minuto para o roteador seguir. O `gateway/README.md` explica.
- **Quem usa o roteador** precisa recriar o Caddy e o backend depois de atualizar: `docker compose up -d caddy` (o backend recria junto). Sem o roteador, nada muda.

## 1.63.2 - 2026-12-21 - Serviços não recebem mais os cookies de análise do domínio pai

- **Cookies do domínio pai:** outros sites do mesmo domínio da empresa gravam cookies de análise (Google Analytics, RudderStack, PostHog) no domínio pai, e o navegador os mandava a todo serviço do portão. Alguns carregam dado de pessoa, e o serviço (n8n, Grafana) pode ser de terceiros. O roteador agora apaga esses cookies antes de repassar o pedido; os cookies do próprio serviço passam intactos.
- **Lista configurável:** a variável `GATEWAY_STRIP_COOKIES` do `.env` guarda os nomes a apagar (o padrão cobre `_ga*`, `_gid`, `_gat*`, `_gcl*`, `_fbp`, `_hj*`, `rl_*`, `ajs_*`, `ph_*` e `g_state`). Se os sites da sua empresa gravam outros cookies no domínio pai, acrescente os nomes. O `gateway/README.md` explica o formato.
- **Cookies de login de outros sites:** cookies `HttpOnly` não aparecem para o JavaScript, então confira no navegador (Application > Cookies) e ponha o nome na lista antes de ligar um serviço de terceiros.
- **Quem usa o roteador** precisa recriar só o Caddy depois de atualizar: `docker compose up -d caddy`. Sem o roteador, nada muda.

## 1.63.1 - 2026-12-18 - Segurança dos serviços e aviso da atualização automática

- **Serviços isolados do sistema:** o backend deixou de participar da rede `bihoster-services`. Só o roteador (Caddy) fica nas duas redes, então um serviço comprometido (n8n, Grafana) não alcança mais a API do portal. Quem usa o roteador precisa recriar os contêineres com `docker compose up -d` para valer.
- **Endereço interno mais rígido:** o cadastro de serviço recusa agora os serviços do próprio bihoster em qualquer forma de nome (`caddy`, `backend.qualquer.coisa`, `bihoster-backend-1`) e as faixas de endereço que escondem um IPv4 (NAT64, 6to4, Teredo, entre outras). Endereços da rede privada do Docker continuam aceitos.
- **Aviso na aba Atualizações:** com `ENABLE_AUTO_UPDATE=true` mas sem o socket do Docker ou sem o `docker-compose.yml` do servidor montado em `/deploy`, a administração vê o que falta e o botão "Atualizar agora" fica desligado, em vez de falhar só ao clicar.

![Aba Atualizações avisando que a atualização automática está ligada, mas o socket do Docker não está montado (dados fictícios)](img/atualizacoes-aviso-automatica.jpg)

## 1.63.0 - 2026-12-17 - Serviços: n8n, Grafana e outros abrem pelo login do portal

- **Botão de módulos vira lançador de serviços:** além dos módulos do portal, o botão mostra os serviços externos que a pessoa pode usar (n8n, Grafana e outros), com "Ver todos" para a lista completa. Cada serviço abre em nova aba ou na mesma, conforme a escolha de quem cadastrou.

![Botão de serviços aberto, com Grafana, n8n e Ver todos (dados fictícios)](img/servicos-lancador.jpg)

![Página Serviços com os serviços que a pessoa pode abrir (dados fictícios)](img/servicos-ver-todos.jpg)

- **Administração > Serviços:** cadastro de cada serviço com nome, endereço interno, caminhos públicos (como `/webhook` do n8n, que não pedem login), ligar ou desligar e escolher a aba. O portal só cadastra: ele não sobe nem para os contêineres.

![Administração, aba Serviços, com o endereço de cada serviço (dados fictícios)](img/servicos-administracao.jpg)

- **Quem pode abrir:** nova permissão "Acessar serviços", dada por serviço em Gerenciar permissões, para pessoas e grupos. Sem permissão, o serviço não aparece e não abre.

![Gerenciar permissões de um serviço, com um grupo que pode acessar (dados fictícios)](img/servicos-permissoes.jpg)

- **Um login só:** cada serviço ganha o próprio endereço (`n8n.app.seudominio.com`) e quem não tem sessão passa pelo login do portal e volta ao serviço. Bloquear a pessoa, trocar a senha ou tirar a permissão derruba o acesso no pedido seguinte.
- **Roteador opcional:** o roteador (Caddy, com certificado automático por serviço, sem criar registro de DNS a cada um) vem em `docker-compose.gateway.yml` e só sobe se você pedir. Também funciona atrás de um nginx que já usa as portas 80 e 443. Passo a passo em `gateway/README.md`.
- Sem o roteador configurado, nada muda para você: o botão de módulos segue como antes.

### Atenção a quem usa o botão "Atualizar agora"

O acesso ao Docker do servidor e a pasta do projeto saíram do `docker-compose.yml` padrão e agora só entram pelo arquivo opcional `docker-compose.auto-update.yml`. Quem já usa a atualização automática e fizer `git pull` precisa acrescentar ao `.env`:

`COMPOSE_FILE=docker-compose.yml:docker-compose.auto-update.yml`

e rodar `docker compose up -d` de novo; sem isso o botão deixa de funcionar. Se também usar o roteador, a linha leva os três arquivos (`...:docker-compose.gateway.yml`). Quem não faz `git pull` e só usa o botão não é afetado.

**Se você tem um `docker-compose.override.yml`** (portas só em `127.0.0.1` atrás de um proxy, limites de memória, `CORS_ORIGINS`), coloque-o por último na mesma linha, por exemplo `COMPOSE_FILE=docker-compose.yml:docker-compose.gateway.yml:docker-compose.override.yml`. Definir `COMPOSE_FILE` desliga a leitura automática do override: sem ele na lista, as portas voltam ao padrão e o proxy deixa de achar o sistema. Se o seu override já monta o socket do Docker e a pasta do projeto, não precisa do `docker-compose.auto-update.yml`.

- Muda o banco só com tabelas novas; nenhuma coluna existente é alterada.

## 1.62.11 - 2026-12-17 - Alertas: Criar não trava mais quando o relatório não responde

- **Criar alerta sem travar:** ao criar um alerta o portal lê os filtros que estão aplicados no relatório. Se o relatório não respondia a essa leitura, o botão Criar ficava em "Criando..." para sempre. Agora a leitura tem limite de 8 segundos: passado o tempo, o alerta é criado sem os filtros e o aviso diz que 1 filtro não pôde ser aplicado.
- Não muda nenhuma tela nem o banco.

## 1.62.10 - 2026-12-17 - Alertas: Verificar agora

- **Verificar agora:** no menu "..." de cada alerta, a nova opção confere o valor na hora, sem esperar o intervalo de verificação. A tela mostra o valor encontrado e se a regra foi satisfeita; se o Power BI falhar, mostra o motivo.
- **É a verificação de verdade:** ela grava o último valor e, se a regra for satisfeita e o intervalo entre avisos já tiver passado, envia o e-mail como qualquer outra verificação. Vale também para alerta pausado.
- **Quem pode usar:** quem pode editar aquele alerta. Dois cliques em seguida no mesmo alerta são barrados por 10 segundos, porque cada verificação é uma consulta ao Power BI.

![Menu do alerta com a opção Verificar agora (dados fictícios)](img/alerta-verificar-agora.jpg)

## 1.62.9 - 2026-12-15 - Modo TV: o portal diz a verdade sobre o vídeo que segura a tela acesa

- **Estado de "Tela acesa" confiável:** o vídeo mudo que mantém a TV acordada podia ficar com erro de decodificação ou parado no primeiro quadro enquanto o portal mostrava "Tela acesa: ativa", porque só conferia se o vídeo estava pausado. Agora "ativa" só aparece quando o vídeo não deu erro e o tempo dele está andando; parado ou com erro, o aparelho informa o bloqueio em Aparelhos conectados.
- **Vídeo novo quando a TV perde o decodificador:** se o vídeo der erro ou ficar parado, o painel troca o elemento por um novo, no máximo uma vez a cada 30 segundos, para a TV tentar tocar de novo sem girar sem parar.
- Não muda nenhuma tela nem o banco: é só o painel da TV (`/painel`).

## 1.62.8 - 2026-12-14 - Alertas: a medida mais parecida vem primeiro na lista do modelo

- **Lista do modelo ordenada pelo nome do cartão:** quando o cartão não casa com nenhuma medida e a tela oferece as medidas do modelo (1.62.7), as que mais se parecem com o nome mostrado no cartão vêm primeiro. No relatório Carteira, o cartão que mostra "Receita dos ativos" agora leva `receita_mensal_ativos` ao topo, em vez de deixar a pessoa procurar numa lista alfabética de mais de cem medidas. Singular e plural casam (ativa e ativos), e acento e maiúsculas não contam.

## 1.62.7 - 2026-12-14 - Alertas: escolher a medida quando o cartão não casa com o modelo

- **Cartão sem medida encontrada:** quando o nome mostrado num cartão, KPI ou medidor não casa com nenhuma medida do modelo, a tela deixa de dizer só "este visual não tem um valor" e lista as medidas do modelo para a pessoa escolher a certa. Segmentações continuam com o aviso de antes.
- **Filtro de hierarquia com nível renomeado:** se a verificação de um alerta com filtro de hierarquia ou de várias colunas falha, a mensagem de erro agora orienta a criar o alerta de novo. O filtro não é ignorado de propósito: sem ele o valor seria outro e poderia disparar um e-mail errado.


- **Destaque de visuais dentro de grupos:** o servidor lê a definição do relatório pela API do Fabric (`getDefinition`), descobre o grupo de cada visual e soma a posição dos grupos. Com isso o destaque cai no lugar exato também nos cartões e gráficos agrupados, sem depender da heurística de sobreposição. Precisa que a conta do Power BI tenha acesso de leitura ao relatório na API do Fabric; sem acesso, nada muda: vale a regra da 1.62.5 (sem destaque quando a posição é ambígua). O resultado fica guardado por 30 minutos (5 em caso de falha).
- **Mais filtros vão com o alerta:** filtros sobre o valor de uma medida (o valor do alerta só vale quando a condição é verdadeira, como no cartão), os N primeiros ordenados por coluna (com soma, média, mínimo, máximo ou contagem) e filtros de hierarquia (ano e mês, por exemplo). O nível da hierarquia é tratado como o nome da coluna do modelo, que é o padrão do Power BI; seleção que mistura níveis ou que exclui itens continua de fora, e o aviso depois de criar diz quantos ficaram de fora.
- **Ajuda dos alertas** com link para a documentação da Microsoft.

![Ajuda dos alertas com o link da documentação (dados fictícios)](img/alerta-ajuda.jpg)

## 1.62.5 - 2026-12-10 - Alertas: numeração dos visuais e destaque conferidos no relatório real

- **Numeração igual à do Power BI Service:** conferido no relatório de cobrança, "cardVisual 1, 2, 3…" seguem a ordem alfabética do nome interno de cada visual (por tipo), e não a posição na tela. O portal passa a numerar do mesmo jeito.
- **Cartões "Cartão":** o Power BI devolve "Cartão" como título de cartão que não tem título. O Power BI Service os trata como sem título (aparecem como "card 1", "cardVisual 1"…), e agora o portal também.
- **Destaque do visual:** a API do Power BI não informa em que grupo cada visual está, e a posição de um visual dentro de um grupo vem relativa ao canto do grupo. Era essa a causa do destaque cair num canto. Quando o visual se sobrepõe a outro visual de dados (sinal de posição relativa a um grupo), o portal não desenha o destaque, em vez de desenhar no lugar errado. Visuais fora de grupos continuam destacados.

## 1.62.4 - 2026-12-10 - Alertas: mais filtros do relatório vão junto

- **Datas relativas** ("últimos 7 dias", "este mês", "próximos 3 meses", em dias, semanas, meses, anos e as unidades de calendário) agora vão com o alerta. O período é recalculado pelo servidor a cada verificação, a partir de hoje, então o alerta acompanha o tempo como o relatório. A data de hoje é a do servidor (UTC no serviço do Power BI).
- **Os N primeiros (ou últimos)** por uma medida e **filtros de várias colunas** (combinações de valores) também vão. O N primeiros é calculado já com os outros filtros aplicados, como no Power BI.
- **Continuam de fora:** filtros de hierarquia, filtros sobre uma medida e os N primeiros ordenados por coluna. O aviso depois de criar diz quantos ficaram de fora.
- "Exibir detalhes" descreve cada um dos novos filtros.

## 1.62.3 - 2026-12-10 - Alertas: destaque do visual no lugar certo

- **Corrigido:** em relatórios reais, ao clicar num cartão o destaque podia aparecer num canto sem relação com o cartão. Páginas com tamanho predefinido (16:9, 4:3, Carta) não informam a largura e a altura, e o portal estimava o tamanho da página pelo fim do último visual, o que errava a escala. Agora ele usa as medidas padrão desses tamanhos.
- O destaque também respeita o modo de exibição salvo na página: "Ajustar à página" (centralizado) e "Ajustar à largura" (a partir do topo). Em "Tamanho real", ou quando o tamanho da página não é conhecido, o portal não desenha o destaque em vez de desenhar no lugar errado.

## 1.62.2 - 2026-12-10 - Alertas: ajuda e menu do rodapé

- **Ícone de ajuda** no topo da gaveta de alertas e **menu "..." no rodapé** com "Saiba mais", como no Power BI Service. Os dois abrem uma explicação curta de como o alerta funciona (visual, filtros do relatório, gerenciar).

![Menu "..." no rodapé da gaveta de alertas (dados fictícios)](img/alerta-menu-rodape.jpg)

## 1.62.1 - 2026-12-09 - Alertas: o valor conferido leva os filtros do relatório

- **Mesmos filtros do relatório:** ao criar o alerta, o portal guarda os filtros que valem para o visual naquele momento (filtros do relatório, da página e do visual, e o que está marcado nas segmentações). O servidor consulta a medida com esses filtros, então o valor que ele confere é o mesmo que o cartão mostra, e não o total da medida sem filtro.
- **O que vai junto:** filtros de lista (em, fora de) e de condição (maior que, contém, começa com, está em branco e semelhantes, com e/ou). Filtros que não dá para levar (datas relativas, os N primeiros, hierarquias) ficam de fora, e o aviso depois de criar diz quantos foram.
- **Exibir detalhes:** mostra os filtros guardados no alerta, ou diz que vale o valor total da medida.
- **Alertas que já existem** continuam sem filtro (valor total da medida); para passar a usar os filtros, exclua e crie de novo com o relatório filtrado como você quer.
- Os nomes e valores dos filtros passam por escape antes de entrar na consulta DAX, e há limite de 30 filtros e 500 valores por filtro.

## 1.62.0 - 2026-12-09 - Alertas: escolher o visual como no Power BI Service

Conferido lado a lado com o Power BI Service: a lista de escolha agora é de **visuais**, e as medidas aparecem depois de escolher o visual.

- **Lista "Selecione um visual...":** mostra os visuais da página pelo título (ou "card 1", "cardVisual 2" quando o visual não tem título), em ordem alfabética. Antes ela mostrava medidas soltas e demorava mais de 10 segundos em páginas com muitos visuais; agora abre na hora e só lê as medidas do visual escolhido.
- **Criar um alerta para:** o visual escolhido mostra cada medida dele numa linha própria, com o seu botão **Criar** (um visual com duas medidas, como o gráfico de linhas, cria um alerta para cada uma) e **Cancelar** abaixo.
- **Visual em destaque:** ao escolher um visual (na lista ou clicando nele), o resto do relatório escurece e só ele fica à mostra. O clique continua passando para o relatório, então dá para trocar de visual clicando em outro. O destaque só aparece quando o relatório está sem painel de páginas nem de filtros ao lado, onde a posição do visual é exata.
- **Tela inicial da aba Criar alerta:** sino, "Nunca perca uma alteração importante", a faixa amarela "Clique em um visual no relatório", o "Ou" e "Escolha na lista", como no Power BI.
- **Gerenciar alertas:** "Selecione um alerta para modificar ou remover:" e o botão **Novo alerta** aparecem mesmo sem alertas, e o título da gaveta não repete mais o nome do relatório.

![Aba Criar alerta: sino, faixa amarela e lista de visuais (dados fictícios)](img/alerta-escolher-visual.jpg)

![Visual selecionado com a linha Criar de cada medida (dados fictícios)](img/alerta-visual-selecionado.jpg)

## 1.61.3 - 2026-12-09 - Alertas: campo de e-mail corrigido, erros legíveis e nomes de medida mais tolerantes

- **Campo "Enviar para":** o endereço de e-mail estourava o campo no cartão do alerta e o botão de remover ficava cortado. Agora o rótulo fica acima do campo, que usa a largura toda da gaveta, e e-mails muito compridos terminam em reticências.
- **Erro da verificação:** o cartão mostrava o texto bruto do Power BI. Agora mostra uma frase curta ("Não foi possível consultar a medida no Power BI. Confira se o nome da medida é o do modelo.") e deixa o texto original em **Detalhes**.
- **Nome da medida:** alguns cartões mostram um rótulo diferente do nome real da medida (por exemplo "Vidas ativas" para `vidas_ativas`), e o alerta criado com o rótulo falhava. Agora a lista casa o rótulo com a medida do modelo ignorando maiúsculas, acentos, espaços e sublinhado.
- Alertas que já falham por causa do nome continuam com o nome gravado: exclua e crie de novo clicando no visual.

## 1.61.2 - 2026-12-09 - Alertas: a lista mostra só medidas, sem colunas nem campos de texto

- **Lista de visuais e clique no visual:** antes a lista trazia também colunas, eixos e campos de texto do relatório (por exemplo atendente, prioridade, "Exibindo"), que não servem para alerta. Agora só entram as medidas de verdade do modelo.
- **Gráficos:** ao clicar num gráfico, a lista oferece só as medidas dele, sem o campo do eixo ou da legenda.
- **Visual sem medida:** clicar num visual que só tem colunas (uma segmentação, por exemplo) mostra "Este visual não tem um valor para acompanhar.".
- Nada muda para os alertas que já existem.

## 1.61.1 - 2026-12-09 - Alertas: o nome da medida aparece no lugar do título do visual

- **Lista de visuais e nome do alerta:** passam a mostrar o nome da medida (por exemplo "Contatados"), e não o título do visual. Em muitos relatórios o título é genérico ("Cartão") ou longo, e dois visuais com a mesma medida mostravam o título de só um deles, o que parecia ter escolhido o visual errado. O alerta novo se chama "<medida> Alerta".
- Nada muda para os alertas que já existem.

## 1.61.0 - 2026-12-09 - Alertas: escolha o visual clicando nele, com a gaveta ao lado do relatório

- **Clique no visual:** com a aba **Criar alerta** aberta, clicar num cartão ou gráfico do relatório seleciona a medida dele, como no Power BI Service. A gaveta avisa "Visual selecionado. Clique em outro visual para alternar." e mostra o botão **Criar**.
- **Gaveta ao lado do relatório:** o fundo escurecido saiu. A gaveta fica à direita, o relatório encolhe e continua clicável.
- **Visual com mais de uma medida:** a lista mostra só as medidas dele, para você escolher uma. Visual sem valor para acompanhar (imagem, segmentação) avisa e não seleciona nada.
- **Cancelar:** o quadro "Criar um alerta para" ganhou o botão Cancelar, que limpa a escolha.
- **Mais leve:** o clique lê só o visual escolhido, e não a página inteira. Visual sem título passa a usar o nome da medida no nome do alerta.
- A lista de visuais continua disponível como alternativa. Se o clique não funcionar em algum relatório, escolha pela lista.
- **Fica para a próxima:** guardar os filtros do relatório no alerta.

![Aba Criar alerta ao lado do relatório, sem fundo escurecido (dados fictícios)](img/alerta-ao-lado-do-relatorio.jpg)

## 1.60.0 - 2026-12-09 - Alertas no estilo do Power BI Service: gaveta com abas e novas condições

- **Gaveta de Alertas:** o botão Alertas do relatório abre uma gaveta à direita, como o Power BI Service, com as abas **Criar alerta** e **Gerenciar alertas**. Você escolhe o visual, clica em **Criar** e o alerta já fica salvo, com o nome "<visual> Alerta" e o seu e-mail como destinatário. Depois é só abrir o cartão do alerta para ajustar a regra e clicar em **Aplicar**.
- **Regra "Alterações":** avisa quando o valor **Altera**, **Altera por**, **Aumenta em** ou **Diminui em**, em valor ou em porcentagem. A primeira checagem só guarda o valor de partida e nunca dispara; as seguintes comparam com a checagem anterior.
- **Regra "Torna-se":** Maior que, Maior ou igual a, Menor que, Menor ou igual a, Igual a, Não é igual a e as novas **Dentro do intervalo** e **Fora do intervalo**, com Mín e Máx e a opção Incluir em cada ponta. Enquanto falta o valor aparece "Valor inválido." e o Aplicar fica desligado.
- **No cartão de cada alerta:** renomear, exibir detalhes, pausar, excluir (com a confirmação "Isso removerá o alerta permanentemente e nenhuma outra mensagem será enviada.") e o aviso de alterações não salvas. Assunto, mensagem, intervalo de verificação e intervalo entre disparos ficam em **Mais opções**.
- A página Alertas e o e-mail enviado passam a descrever a regra nova ("dentro do intervalo 5 a 10", "aumentou em pelo menos 10%"). O envio é só por e-mail.
- **Fica para as próximas versões:** escolher o valor clicando no visual e guardar os filtros do relatório no alerta.
- Nada muda para os alertas que já existem: as colunas novas são opcionais.

![Aba Criar alerta com a lista de visuais (dados fictícios)](img/alerta-criar.jpg)

![Regra Dentro do intervalo, com Mín e Máx (dados fictícios)](img/alerta-intervalo.jpg)

![Regra Aumenta em, em porcentagem (dados fictícios)](img/alerta-aumenta-em.jpg)

## 1.59.5 - 2026-12-09 - Correção de um teste que quebrava com a data; leva junto a correção do menu da 1.59.4

- **A versão 1.59.4 não foi publicada:** a verificação automática dela parou num teste da Auditoria que usava uma data fixa e passou a falhar quando o calendário chegou perto dela. A correção do menu dos três pontinhos (descrita abaixo, em 1.59.4) chega nesta versão.
- **Teste da Auditoria:** a data usada no teste do clique num dia agora é antiga e fixa, então ele não depende mais do dia em que roda. Nada muda para quem usa o sistema.

## 1.59.4 - 2026-12-09 - Correção: o menu dos três pontinhos volta a aparecer perto do fim da tela

- **Menu dos três pontinhos:** em telas baixas, ou quando a linha da tabela ficava perto do fim da janela, o menu de ações (Enviar agora, Pausar, Editar, Excluir) abria para cima mas caía fora da tela, com altura quase zero, e parecia que o botão não fazia nada. Agora ele abre para cima no lugar certo. Vale para as Assinaturas e para os outros menus que abrem para cima.
- Só correção de posição: nenhuma tela nova, nada muda no banco.

## 1.59.3 - 2026-12-08 - Assinaturas: o acesso dado pela assinatura agora é retirado quando ela deixa de querer

- **"Dar permissão para ver" tira o que deu:** antes, o acesso só saía pelo painel de acesso do relatório. Agora a assinatura lembra a quem deu e retira o "ver o relatório" quando você desliga a opção, tira a pessoa dos destinatários ou exclui a assinatura.
- **Só retira o que foi dela:** quem já via o relatório por outro caminho (coleção, grupo ou permissão dada por alguém) nunca perde nada. Se alguém mexer no acesso da pessoa pelo painel, o acesso passa a ser dessa decisão e a assinatura não retira mais.
- **Duas assinaturas, mesma pessoa:** o acesso só sai quando a última assinatura que o deu deixa de querer.
- A auditoria registra "ver o relatório retirado de N pessoa(s)", só com a contagem, sem nomes nem e-mails.

![Opção Dar permissão para ver com o novo texto (dados fictícios)](img/assinatura-acesso-retirado.jpg)

## 1.59.2 - 2026-12-08 - Modo TV: a tela acesa vale em todas as telas e o portal mostra se está funcionando

- **Tela acesa também fora do painel:** o vídeo minúsculo que faz a TV achar que há algo sendo assistido (e assim não entrar na economia de energia) agora fica ligado em todas as telas do `/painel`: "Carregando", código de acesso e exibição. Antes ele só existia com o painel já tocando, e na tela do código a TV apagava em 3 minutos.
- **O vídeo religa na hora:** se a TV pausar o vídeo (outro aplicativo na frente, economia de energia), ele volta a tocar imediatamente, sem esperar a conferência de 30 segundos.
- **O portal mostra se está funcionando:** cada aparelho informa no sinal de vida se o vídeo está tocando. Em **Aparelhos conectados**, aparece "Tela acesa: ativa" ou o aviso de que a TV bloqueou o vídeo e pode apagar. Painéis antigos, que não informam, ficam sem a linha.
- Não cobre o "Desligar automaticamente" da TV, que é uma configuração do próprio aparelho (LG).

![Aparelhos conectados com o estado da tela acesa em cada um (dados fictícios)](img/tv-aparelhos-tela-acesa.jpg)

## 1.59.1 - 2026-12-08 - Assinaturas: frequência mensal, após atualização, resumo por IA e permissão para ver

- **Frequência mensal:** escolha o dia do mês (de 1 a 31) e o horário. Em meses sem esse dia, o envio acontece no último dia do mês.
- **Após a atualização dos dados:** o e-mail sai sempre que o Power BI conclui uma atualização do modelo do relatório, sem horário fixo. O portal confere a cada 5 minutos; a primeira conferência só marca o ponto de partida e não envia o que já existia. Falha ao consultar o Power BI não envia nada e tenta de novo na conferência seguinte.
- **Resumo escrito pela IA:** a IA do portal resume os principais números no corpo do e-mail. A opção só aparece para quem tem a permissão **Usar o chat de IA**, que é conferida de novo a cada envio; usa a cota de IA de quem criou a assinatura. Se a IA falhar, o e-mail sai sem o resumo e o histórico da assinatura avisa o motivo. Não vale para relatórios com segurança por linha (RLS).
- **Dar permissão para ver o relatório:** quem recebe e já tem conta no portal passa a poder abrir o relatório. Dá só a permissão de **ver**, só naquele relatório, e só para quem criou a assinatura e pode compartilhá-lo. O acesso dado não é retirado ao desligar a opção; para tirar, use o painel de acesso do relatório.

![Frequência mensal com o dia do mês e a frase que resume a regra (dados fictícios)](img/assinatura-mensal.jpg)

![Mais opções com o resumo pela IA e a permissão para ver o relatório (dados fictícios)](img/assinatura-ia-e-acesso.jpg)

## 1.59.0 - 2026-12-08 - Assinaturas no estilo do Power BI Service

- O botão **Assinar** do relatório agora abre uma **gaveta à direita**, como no Power BI Service: estado vazio com "Criar uma assinatura", escolha do tipo, cada assinatura numa sanfona com lápis, lixeira e interruptor para pausar, avisos "Alterações não salvas" e "Contém erros" e rodapé fixo com **Salvar** e **Nova assinatura**. Sair com alteração pendente pede confirmação.
- **Destinatários em etiquetas:** cada endereço vira uma etiqueta com o "x", dá para escolher pessoas do portal pelo autocompletar ou colar vários endereços de uma vez; endereço inválido ou fora dos domínios aceitos fica em vermelho.
- **Data e hora agendadas:** frequência (diariamente, dias úteis ou semanalmente), hora em 12 horas com AM/PM, fuso horário, datas de início e término e uma frase que resume a regra ("Os e-mails serão enviados toda segunda, quarta e sexta às 09:00...").
- **Conteúdo do e-mail:** anexo **Nenhum**, PDF, PowerPoint ou imagem; botão para **abrir o relatório no BIHoster** (precisa do endereço do site em Administração, na aba E-mail); **imagem da página do relatório** no corpo do e-mail; assunto, mensagem e páginas em "Mais opções", com a prévia de como o e-mail vai chegar.
- Tipo **Dinâmico por destinatário**: cada pessoa recebe a própria exibição do relatório, com a segurança por linha (RLS) dela. Só recebe quem tem conta no portal e uma função mapeada, e vale a chave "Permitir saída de relatório com RLS".
- A janela de criar e editar na página **Assinaturas** usa o mesmo formulário da gaveta.

![Assinatura aberta na gaveta do relatório (dados fictícios)](img/assinatura-lista.jpg)

![Escolha do tipo de assinatura (dados fictícios)](img/assinatura-tipo.jpg)

![Nova assinatura com destinatários em etiquetas e avisos de erro (dados fictícios)](img/assinatura-nova.jpg)

![Mais opções: conteúdo do e-mail (dados fictícios)](img/assinatura-mais-opcoes.jpg)

## 1.58.0 - 2026-12-07 - Modo TV com prévia da transmissão e página mais limpa

- **Prévia da TV** na página de cada TV, numa tela 16:9 na metade direita da página, com a lista da programação na metade esquerda (em tela estreita a prévia vai por cima e acompanha a rolagem). Nunca aparece faixa preta: o relatório preenche a tela como na TV. Tem dois modos:
  - **Simulação:** passa os itens da programação na ordem e no tempo de cada um, como a TV faria, mesmo sem nenhuma TV conectada. Acompanha o que você está editando antes de salvar (ordem, tempo, itens removidos e novos) e tem botões para voltar, pausar e avançar.
  - **Ao vivo na TV:** mostra o item que uma TV conectada está exibindo agora, e a lista da programação marca esse item com "Na TV agora". Com mais de um aparelho conectado, você escolhe qual acompanhar.
- A prévia mostra a **imagem real** das páginas de relatório em modo imagem, mas só para quem também tem acesso ao relatório (e, nos itens com segurança por linha, a mesma função de segurança). Cada visualização de item com segurança por linha fica registrada na Auditoria.
- A TV passa a avisar qual item está mostrando junto com o sinal que já mandava a cada minuto. TVs com a versão antiga do painel continuam funcionando; só não aparecem no "Ao vivo" até recarregarem o `/painel`.
- A página da TV ficou mais limpa: o endereço do `/painel` saiu da página, e o nome, o código de acesso, os aparelhos conectados, quem pode acessar e excluir a TV ficam no menu de três pontinhos do topo, em janelas.
- O botão **Salvar programação** deixa de ficar parado na página: uma barra flutuante no rodapé só aparece quando há algo para salvar, com as opções Descartar e Salvar. Esse passa a ser o padrão para as telas do sistema, que vão migrando aos poucos.
- Os três botões de adicionar (página de relatório, imagem e vídeo do YouTube) viraram um só, **+ Adicionar**, no canto superior direito da programação; ele abre uma janela com as três opções e o formulário de cada uma, onde já se define o tempo na tela.
- Cada item da programação tem o seu menu de três pontinhos: **Editar** (tempo, modo do relatório e som do vídeo), **Atualizar agora**, **Subir**, **Descer** e **Remover**. Todos os itens têm o mesmo tamanho na lista.
- Correção no painel da TV: as imagens de relatório deixam de ser baixadas de novo a cada troca de item.

![Prévia ao vivo: o que a TV conectada está mostrando (dados fictícios)](img/tv-previa-ao-vivo.jpg)

![Prévia em simulação, com os botões de voltar, pausar e avançar (dados fictícios)](img/tv-previa-simulacao.jpg)

![Menu de três pontinhos da TV com Editar, Aparelhos conectados, Acesso, Gerenciar acesso e Excluir (dados fictícios)](img/tv-menu-de-opcoes.jpg)

![Barra de salvar flutuante e a janela do + Adicionar com as três opções (dados fictícios)](img/tv-adicionar-e-salvar.jpg)

## 1.57.8 - 2026-12-07 - Todas as páginas com o mesmo padrão de título

- A página Relatórios deixa de ser a diferente: ocupa a largura toda e tem o título no mesmo tamanho e com o mesmo ícone das outras páginas, em vez da coluna estreita centralizada com o título menor.
- O Chat de IA também passa a usar o título grande com ícone, igual ao das demais páginas.
- Só muda a aparência; nada muda no que cada página faz.
- As versões 1.57.5, 1.57.6 e 1.57.7 não chegaram a ser publicadas: a 1.57.5 e a 1.57.6 por um erro do painel da TV, e a 1.57.7 por um teste automático que dependia da data do dia (corrigido). Esta versão traz tudo delas junto: a TV não apaga a tela enquanto o painel está aberto, o ícone ao lado do título das páginas e o padrão de título de todas as páginas.

![Página Relatórios no mesmo padrão das outras (dados fictícios)](img/relatorios-no-padrao-das-paginas.jpg)

## 1.57.7 - 2026-12-07 - Correção do painel da TV que mantém a tela acesa

- Corrige um erro da v1.57.5: em navegadores que não devolvem uma promessa ao tocar o vídeo que mantém a TV acordada, o painel (`/painel`) podia ficar em branco. Agora a falha é ignorada e o painel segue normal.
- As versões 1.57.5 e 1.57.6 não chegaram a ser publicadas por causa desse erro; esta traz tudo delas junto: a TV não apaga a tela enquanto o painel está aberto e o ícone do módulo ao lado do título das páginas.

## 1.57.6 - 2026-12-07 - Ícone ao lado do título das páginas

- O título grande de cada página agora tem o ícone do módulo ao lado, o mesmo do menu de módulos: Minha conta, Gerenciar usuários, Coleções, Assinaturas, Alertas, Relatórios, Modo TV, Administração, Auditoria e Analíticos.
- Só muda a aparência; nada muda no que cada página faz.

![Página Assinaturas com o ícone ao lado do título (dados fictícios)](img/titulos-com-icones.jpg)

## 1.57.5 - 2026-12-07 - TV não apaga a tela nem entra em economia de energia

- Enquanto o painel (`/painel`) está aberto, a TV deixa de apagar a tela ou ligar o protetor de tela por falta de uso. O painel pede ao navegador da TV para manter a tela acesa (Wake Lock) e, de reserva, toca um vídeo mudo, minúsculo e quase invisível em loop, que o webOS entende como "tem algo sendo assistido".
- Não muda nada na aparência do painel. Para valer, recarregue o `/painel` na TV depois de atualizar o portal.

## 1.57.4 - 2026-12-06 - Lista de medidas dos Alertas funciona em mais modelos

- Ao criar ou editar um alerta, a lista de medidas agora também carrega em modelos do Power BI que recusavam a consulta antiga. Se a primeira forma falhar, o portal tenta outra que já traz o nome da tabela.
- Antes, nesses modelos a lista ficava vazia e o alerta acabava cadastrado só com o rótulo do cartão (por exemplo "Vidas ativas") em vez do nome real da medida, e falhava em toda checagem.

## 1.57.3 - 2026-12-04 - Troca de imagens na TV sem piscar

- As imagens dos relatórios na TV ficam todas prontas na tela e só muda qual está visível: a troca de um item para outro é direta, sem quadro preto nem "Preparando o relatório".
- Quando o Power BI gera uma imagem nova, a anterior continua na tela até a nova estar baixada e pronta.
- "Preparando o relatório" só aparece quando o item ainda não tem nenhuma imagem.

## 1.57.2 - 2026-12-04 - Imagens da TV sem faixas pretas e sem tela de espera na troca

- A imagem do relatório na TV agora ocupa a tela toda, sem as faixas pretas nas laterais.
- A TV baixa de antemão as imagens dos próximos itens da lista: ao trocar de item a imagem aparece direto, sem passar por "Preparando o relatório". Essa tela só aparece quando o item ainda não tem nenhuma imagem.

## 1.57.1 - 2026-12-04 - A TV mostra os relatórios como imagem baixada do Power BI
- **Páginas de relatório como imagem**: na programação da TV, cada página de relatório escolhe como aparece, **Imagem do relatório (mais leve)** ou **Relatório ao vivo**. Em imagem, a TV mostra o PNG da página, baixado do Power BI, sem abrir o relatório: gasta bem menos da TV e as fontes e o layout não saem diferentes do portal.
- **Baixa sozinho quando o relatório atualiza**: o portal pergunta ao Power BI se o modelo do relatório terminou uma atualização nova e, só nesse caso, baixa a imagem de novo. A TV troca a imagem em até 1 minuto, sem piscar.
- **Se o download falhar, a TV não fica em branco**: ela continua com a imagem anterior, e o cadastro da TV mostra o motivo da falha. O portal tenta de novo depois de 15 minutos ou na próxima atualização do modelo.
- **Itens novos nascem como imagem; os que já existem continuam ao vivo** até você trocar, um a um, na programação da TV. Salvar a programação não muda nada sozinho.
- **Atualizar agora**: cada item em imagem mostra "Imagem atualizada há 5 min" e tem um botão para baixar a imagem de novo na hora. Item recém-adicionado mostra "Preparando o relatório" na TV até a primeira imagem chegar.
- **Intervalo da verificação**: em **Administração > Cache e capacidade > Imagens da TV**, de 1 a 240 minutos (padrão 5). A consulta é leve; o que usa a capacidade do Power BI é baixar a imagem, e isso só acontece quando há atualização nova. A mesma página da mesma TV ou de várias TVs é baixada uma vez só.
- **Relatórios com segurança por linha (RLS)** seguem a regra da TV de antes: só com a chave de saída com RLS ligada e com a função escolhida por quem montou a lista, conferida a cada download. A imagem sai com a função, nunca com o e-mail de alguém, e cada download vai para a auditoria.
- **Imagens protegidas**: elas ficam no volume de dados do sistema, fora da pasta pública, e a TV só as lê com a conexão do aparelho dela.
- **Atualizar os dados** (no cadastro da TV) passa a valer só para os itens ao vivo.

### Telas

![A programação da TV com itens em imagem, o estado de cada imagem e o botão Atualizar agora (dados fictícios)](img/tv-programacao-em-imagem.jpg)

![A TV mostrando a página do relatório como imagem (dados fictícios)](img/tv-mostrando-a-imagem.jpg)

![Administração > Cache e capacidade > Imagens da TV, com o intervalo da verificação (dados fictícios)](img/cache-imagens-da-tv.jpg)

## 1.57.0 - 2026-12-03 - Modo TV com página fixa /painel, aparelhos conectados e tela de código da marca
- **Página fixa `/painel`**: toda TV abre o mesmo endereço e digita só o **código de 6 dígitos**, que muda a cada 5 minutos. O código diz de qual TV se trata, então o link aleatório acabou: o botão **Trocar o link** saiu do cadastro e o endereço para copiar é sempre `/painel`.
- **Mais seguro**: errar o código várias vezes tranca aquela origem (IP) por alguns minutos, e se duas TVs tiverem o mesmo código na mesma hora nenhuma conecta, e a pessoa espera o código mudar.
- **TV que já estava ligada continua ligada**: quem abrir o link antigo (`/tv/p/...`) vai para o `/painel` levando a conexão que já tinha, sem digitar o código de novo.
- **Quem está usando cada TV**: a TV manda um sinal por minuto e a lista mostra **Em exibição agora**, **Sem sinal há 12 min** ou **Nunca conectada**, com quantos aparelhos estão em exibição.
- **Aparelhos conectados**: no cadastro da TV, cada aparelho que digitou o código aparece com um nome curto (por exemplo "Chrome em Windows" ou "Smart TV"), o estado e quando conectou. Dá para **desconectar um aparelho** sem derrubar os outros, e **Desconectar a TV** continua derrubando todos.
- **Tela do código personalizável**: em **Administração > Marca > Painel de TV**, o título, a mensagem, o texto do botão, a mensagem de conexão encerrada, a cor de fundo e a imagem de fundo, com a prévia ao lado (a mesma tela que a TV mostra). O logo é o da marca, e o botão usa a cor da marca, ou a cor do texto quando ela some no fundo escolhido.

### Telas

![A lista de TVs com o estado de uso de cada uma (dados fictícios)](img/tv-lista-com-status.jpg)

![O cadastro da TV com os aparelhos conectados e o botão de desconectar cada um (dados fictícios)](img/tv-aparelhos-conectados.jpg)

![Administração > Marca > Painel de TV, com a prévia da tela do código (dados fictícios)](img/painel-de-tv-marca.jpg)

![A página /painel com o visual da marca, onde a TV digita o código](img/painel-da-tv.jpg)

## 1.56.5 - 2026-12-03 - Sai o card "Homepage" da Administração
- O card **Homepage** (coleção que abria primeiro e atalho para quem só tem uma coleção) saiu de **Administração > Geral**: desde a 1.56.2 o Início mostra só relatórios e nunca leva a uma coleção, então a opção não tinha mais efeito.
- Sem mudança de banco, de permissões ou do que cada pessoa enxerga.

![A aba Geral da Administração sem o card Homepage (dados fictícios)](img/administracao-sem-homepage.jpg)

## 1.56.4 - 2026-12-03 - Ícones nas abas da Administração
- Cada aba da **Administração** ganhou um ícone ao lado do nome: Geral, Marca, Autenticação, E-mail, IA, Atualizações e Cache e capacidade.
- Só visual: sem mudança de banco, de permissões ou de comportamento.

![A Administração com um ícone ao lado de cada aba (dados fictícios)](img/administracao-com-icones.jpg)

## 1.56.3 - 2026-12-03 - "Pasta" vira "coleção" e "subcoleção" em todo o sistema
- Nenhuma tela ou mensagem usa mais a palavra **pasta** para falar de coleção: agora é **coleção**, e a que fica dentro de outra é **subcoleção** (a que não tem pai é a **coleção de topo**).
- **Telas**: a coluna e a janela "Coleções" do módulo Relatórios, "Coleções do relatório" ao editar, "Nenhuma coleção (volta para a Raiz)", "Subcoleções" dentro de uma coleção, "Caminho das coleções", "Pela coleção" nas permissões, "Nenhuma (coleção de topo)" em "Dentro de".
- **Permissões**: "Criar subpastas" passou a se chamar **Criar subcoleções**, e as descrições dos itens falam em coleções.
- **Mensagens de erro e avisos** da API (por exemplo "Escolha coleções que existem; a Raiz não é uma coleção") seguem o mesmo vocabulário.
- A "pasta de backups" do servidor continua com esse nome, porque é uma pasta de arquivos de verdade.
- Só texto: sem mudança de banco, de permissões ou de comportamento.

![O módulo Relatórios com a coluna Coleções (dados fictícios)](img/relatorio-em-colecoes.jpg)

## 1.56.2 - 2026-12-03 - O Início mostra só relatórios, sem coleções
- **Sem nome de coleção no Início**: os cartões e as linhas de Relatórios, Recomendado, Recentes e Favoritos mostram só o nome do relatório. A coleção só aparece dentro da página Coleções.
- **Sem desvio para a coleção**: quem tem uma coleção só, ou quando existe "coleção inicial" configurada, agora também cai na lista de relatórios. O atalho "ir direto para a coleção" deixou de ter efeito no Início.
- O texto acima da lista passou a dizer "Os relatórios que você pode abrir."
- Sem mudança de banco nem de permissões.

![O Início só com relatórios: cartões com miniatura, nome e menu de três pontinhos, sem nome de coleção (dados fictícios)](img/inicio-so-relatorios.jpg)

## 1.56.1 - 2026-12-03 - Cada relatório aparece uma vez só no Início
- **Relatório repetido no Início**: o mesmo relatório do Power BI cadastrado em várias coleções (por exemplo Carteira em Diretoria, Comercial e Credenciamento) aparecia uma vez por coleção. Agora aparece **uma vez só** em Relatórios, Recomendado, Recentes e Favoritos. Relatórios diferentes que só têm o mesmo nome continuam separados.
- **Qual cadastro aparece**: o que a pessoa favoritou, se houver, senão o mais antigo entre os que ela acessa. Abrir o relatório por qualquer coleção conta para o mesmo relatório em Recentes e Recomendado.
- Correção sem tela nova: sem imagem nesta versão. Sem mudança de banco nem de permissões.

## 1.56.0 - 2026-12-03 - Início com relatórios e menu completo em cada um
- **Início agora mostra relatórios, não coleções**: as abas **Relatórios**, **Recomendado**, **Recentes** e **Favoritos** listam os relatórios que a pessoa pode abrir, sempre pelo acesso às coleções (um relatório em várias pastas aparece uma vez). A aba Coleções saiu do Início, e cada aba ganhou um ícone ao lado do nome.
- **Recomendado** passa a ser os relatórios mais abertos nos últimos 30 dias entre os que a pessoa acessa, e **Recentes** os últimos relatórios que ela abriu.
- **Cartões de relatório** iguais aos de dentro das coleções (miniatura grande, tela cheia ao passar o mouse) e, em cada um, o menu de três pontinhos: favoritar, enviar por e-mail, atualizar miniatura, editar, excluir e o novo **Gerenciar acesso**. Cada opção só aparece para quem tem a permissão na coleção do relatório.
- **Nova coleção** foi para a página **Coleções**, que agora também abre para quem só tem a permissão de criar coleção (essa pessoa vê as coleções que acessa).
- **Gerenciar permissões**: interrogação no topo que explica cada nível (Ver, Ver e exportar, Gerenciar...), lista do "Personalizar" agrupada em seções (Relatório, Assinaturas, Alertas) com contador, "Marcar todos" e "Limpar", descrição de cada item e seletores sempre alinhados.
- Backend: `GET /home/reports`, `GET /home/recent` e `GET /home/recommended` passam a devolver relatórios (antes, coleções). Sem mudança de banco nem de permissões.

![O Início com as abas Relatórios, Recomendado, Recentes e Favoritos e os cartões de relatório (dados fictícios)](img/inicio-relatorios.jpg)

![O menu de três pontinhos de um relatório no Início, com favoritar, enviar por e-mail, miniatura, editar, gerenciar acesso e excluir (dados fictícios)](img/inicio-menu-do-relatorio.jpg)

![A janela Gerenciar permissões aberta pelo Início, com a explicação dos níveis e a lista Personalizar em seções (dados fictícios)](img/inicio-gerenciar-acesso.jpg)

## 1.55.8 - 2026-12-02 - Acentos nas telas de entrada, Início, Coleções e Conta
- **Login, Cadastro e Redefinir senha**: textos com acento ("Você já pode entrar", "Mínimo 8 caracteres", "Link inválido", "As senhas não coincidem").
- **Início e Coleções**: "Olá", "Coleções", "+ Nova coleção", "Nenhuma coleção disponível", "Você ainda não visitou nenhuma coleção", avisos de exclusão e de relatório adicionado, busca e menu "Mais opções".
- **Conta**: "Usuário", "Último login", avisos sobre senha e e-mail e a regra de senha ("A confirmação não é igual a nova senha").
- Em **todas as telas**, as mensagens de erro "Não foi possível..." agora têm acento. As demais telas (Administração, Auditoria, TVs, chat) ainda têm textos sem acento e saem nas próximas versões.
- Mudança só de texto (frontend): sem mudança de banco, de permissões ou de comportamento.

![A tela Início com os textos acentuados: Olá, Coleções, Nova coleção e menu lateral (dados fictícios)](img/inicio-com-acentos.jpg)

## 1.55.7 - 2026-12-01 - Acentos na tela de Consumo da IA
- A janela **Consumo da IA** (Administração > IA) agora está toda com acento: "Período", "Últimos 30 dias", "Orçamento do mês", "saída", "Não foi possível carregar o consumo" e os avisos sobre preço e orçamento atingido.
- Mudança só de texto (frontend): sem mudança de banco, de permissões ou de comportamento.

![A janela Consumo da IA com os textos acentuados, o consumo por pessoa e o controle de linhas por página (dados fictícios)](img/consumo-da-ia.jpg)

![A janela Sincronizar do Power BI, com a escolha dos workspaces que entram no portal (dados fictícios)](img/janela-sincronizar.jpg)

## 1.55.6 - 2026-11-30 - Escolher quantas linhas ver na Auditoria e nos Relatórios
- A **Auditoria** (aba Registros) e a lista de itens do módulo **Relatórios** ganharam o controle **Linhas por página** (10, 20, 50 ou 100) no fim da tabela, igual ao das outras tabelas. Antes mostravam sempre 25 linhas.
- Em Relatórios, o rodapé agora aparece **sempre que há linhas**, e não só quando passava de uma página.
- A quantidade escolhida fica guardada no navegador e vale para todas as tabelas. Trocar a quantidade volta para a primeira página. O padrão passou de 25 para **20** nessas duas telas, como nas demais.
- Ajuste só de tela (frontend): sem mudança de banco, de permissões ou de comportamento.

![A Auditoria com 10 linhas por página e a escolha de linhas no fim da tabela (dados fictícios)](img/auditoria-linhas-por-pagina.jpg)

![A lista de itens de um workspace do módulo Relatórios, com o controle de linhas por página (dados fictícios)](img/relatorios-linhas-por-pagina.jpg)

## 1.55.5 - 2026-11-30 - Agenda com acento e passeio pelo sistema atualizado
- Na coluna **Agenda** das assinaturas, o texto agora vem com acento: "seg, qua, sex **às** 08:00" e "**sáb**" no lugar de "sab". O mesmo texto aparece nos registros novos da Auditoria. Os registros antigos continuam como foram gravados.
- O **GIF do passeio pelo sistema** foi gravado de novo, com as telas atuais: pastas dentro da coleção, módulo Relatórios, assinaturas e alertas com acento, Modo TV com atualização de dados e Cache e capacidade.
- Mudança só de texto (backend) e de imagem: sem mudança de banco, de permissões ou de comportamento.

![Um passeio pelo sistema, com as telas atuais: coleções, um relatório, Exportar, menu de módulos, Alertas, Assinaturas, Modo TV, Gerenciar usuários, Auditoria e Administração (dados fictícios)](img/passeio-pelo-sistema.gif)

## 1.55.4 - 2026-11-30 - Linhas por página lembradas e acentos nas Assinaturas e Alertas
- A quantidade de **Linhas por página** escolhida agora fica **guardada no navegador**: ao recarregar a página, ou ao abrir outra tabela, ela continua a mesma. Vale para todas as tabelas com páginas, e cada pessoa tem a sua escolha neste navegador.
- As abas **Assinaturas** e **Alertas** da Administração ganharam os **acentos** que faltavam (Coleção, Relatório, Próximo envio, Último status, Situação, Ações e as mensagens de erro).
- Ajuste só de tela (frontend): sem mudança de banco, de permissões ou de comportamento.

## 1.55.3 - 2026-11-30 - Dias do horário legíveis e imagens nas versões novas
- No editor de **horário de acesso** (de uma pessoa, de um grupo ou de um relatório), os dias marcados apareciam **sem texto**: a letra tinha a mesma cor do fundo azul no tema claro. Agora aparecem em branco.
- O histórico ganhou **imagens** das versões 1.47.0 a 1.55.2 (módulo Relatórios, permissões por relatório e por conta, pastas, segurança dos dados, horário do relatório, cache e capacidade, saída com RLS e as tabelas com páginas). Todas feitas com dados fictícios.
- Ajuste só de tela (frontend): sem mudança de banco, de permissões ou de comportamento.

![O horário de acesso do relatório, com os dias marcados legíveis (dados fictícios)](img/horario-do-relatorio.jpg)

## 1.55.2 - 2026-11-30 - Mais tabelas com páginas e escolha de quantas linhas ver
- As tabelas de **Assinaturas**, **Alertas**, **Grupos**, **Aberturas por hora** (aba Cache e capacidade) e **Uso da IA por pessoa** (aba IA) agora têm páginas, como a de Membros: **20 linhas por página**, com botões Anterior, Próxima e números de página.
- Em cada uma, a opção **Linhas por página** deixa escolher 10, 20, 50 ou 100. Trocar a quantidade, a busca ou o período volta para a primeira página.
- Ajuste só de tela (frontend): sem mudança de banco, de permissões ou de comportamento. A quantidade escolhida não fica salva: ao recarregar a página, volta para 20.

![A página Assinaturas com 10 linhas por página, a escolha de linhas por página e os números das páginas (dados fictícios)](img/assinaturas-com-paginas.jpg)

## 1.55.1 - 2026-11-28 - Título repetido no horário do relatório
- Na seção de **horário de acesso do relatório** (painel de permissões), o título aparecia duas vezes. Agora aparece só uma.
- Ajuste só de aparência (frontend): sem mudança de banco, de permissões ou de comportamento.

![O horário de acesso do relatório, agora com o título uma vez só (dados fictícios)](img/horario-do-relatorio.jpg)

## 1.55.0 - 2026-11-25 - Saída de relatório com RLS (desligada por padrão)
- Nova chave em **Administração > Geral: Permitir saída de relatório com RLS**. Ela vem **desligada** e, desligada, tudo continua como antes: relatório com segurança por linha (RLS) não sai por e-mail, arquivo nem TV.
- Ligada, a identidade de cada saída é a de **quem recebe**, nunca a de quem criou: **assinaturas e envio por e-mail** geram **um arquivo por destinatário**, com as funções de cada um, e só recebe quem tem conta no portal e função mapeada no modelo; a **exportação** (PowerPoint, PDF e imagem) usa as funções de **quem exporta**; no **Modo TV** quem monta a lista escolhe uma **função de segurança** entre as que ele mesmo tem, e a TV confere de novo, na hora de passar, se essa pessoa ainda a tem.
- **Falha fechada**: sem função mapeada no modelo, ou com a pessoa sem nenhuma função, nada sai. O chat de IA continua fora.
- Cada envio ou exportação com RLS vai para a **auditoria**, com o id de quem recebeu e as funções usadas (nunca os endereços de e-mail).

![A chave Saída de relatório com RLS na Administração, desligada por padrão](img/chave-saida-com-rls.jpg)

## 1.54.0 - 2026-11-25 - Cache e capacidade: aberturas por hora, aquecimento só do que é usado e pausa da capacidade (desligada)
- A aba **Cache** virou **Cache e capacidade**. Ela mostra as **aberturas por hora** de cada relatório (só a contagem; nunca quem abriu) e tem a opção **Aquecer só os relatórios abertos recentemente** (nas últimas 72 horas, ajustável). Ela vem **desligada**: por padrão tudo continua sendo aquecido, como antes.
- O token de embed e os dados do relatório agora são guardados **por relatório**, e não pela pasta por onde a pessoa chegou. O mesmo relatório em várias pastas deixa de gerar um token por pasta, e quando o modelo tem funções de segurança mapeadas elas continuam fazendo parte da chave. O acesso continua sendo conferido antes de qualquer cache.
- **Pré-carga do Power BI no navegador** ganhou uma chave (Administração > Cache e capacidade). Ela já rodava sempre, então **vem ligada**; desligue se a rede for restrita. Há ainda uma orientação sobre o **cache de consultas do modelo**, que é um ajuste do próprio Power BI (só modelos Import em capacidade Premium ou Embedded) e que o BIHoster não liga por você.
- **Pausar e retomar a capacidade do Power BI pelo Azure**, por agenda ou por botão: tudo **desligado** por padrão e em **modo simulado**, que só registra o que seria feito. Só chama o Azure de verdade com a chave geral ligada, os campos do Azure da conta preenchidos e o modo real escolhido com confirmação. Cada ação fica na auditoria.

![A aba Cache e capacidade da Administração (dados fictícios)](img/cache-e-capacidade.jpg)

![A janela de aberturas por hora de cada relatório, só com a contagem (dados fictícios)](img/aberturas-por-hora.jpg)

## 1.53.0 - 2026-11-25 - Assinaturas e alertas por relatório e horário de acesso de cada relatório
- **Assinaturas e alertas por relatório.** Quem recebe `assinatura.*` ou `alerta.*` **só num relatório** (por Gerenciar permissões ou por Gerenciar usuários) passa a poder usar ali: ver, criar, editar, excluir e enviar agora, sem abrir os outros relatórios da pasta. Vale a soma do que foi dado no relatório com o que a pasta dá. A regra do que é da própria pessoa continua: "editar" mexe só no que ela criou, e "editar as de outras pessoas" precisa estar dado **naquele relatório**. As listas do módulo Assinaturas e Alertas oferecem só os relatórios em que a pessoa pode criar.
- **Horário de acesso por relatório.** Em Gerenciar permissões de um relatório (para quem pode definir horários), a seção **Horário de acesso do relatório** define os dias e horas em que ele pode ser **aberto ou exportado**. Fora das faixas, a pessoa vê o horário permitido e quando volta. Sem faixas, não há limite (o padrão). Administradores da plataforma nunca são limitados, uma liberação temporária aprovada abre o relatório até o prazo, e gerenciar ou editar o relatório não depende do horário. O horário soma-se ao horário de acesso de cada pessoa.

![O horário de acesso de um relatório, dentro do painel de permissões dele (dados fictícios)](img/horario-do-relatorio.jpg)

## 1.52.0 - 2026-11-25 - Permissão por conta do Power BI e agenda da sincronização à vista
- A permissão **Sincronizar o catálogo** agora pode ser dada **só numa conta do Power BI**, a grupos e a pessoas, além de continuar valendo em todas as contas quando é dada no geral. Quem recebe numa conta só sincroniza **aquela** conta: o botão Sincronizar, o acompanhamento, a escolha dos workspaces e a agenda dessa conta passam a conferir a permissão dela, e as outras contas continuam fechadas.
- Dá para gerenciar isso no cartão da conta (menu **"..." > Gerenciar permissões**, para quem edita permissões) e também em **Gerenciar usuários**, na seção nova **Contas do Power BI** de cada pessoa e de cada grupo, com **Adicionar conta** por busca. É o mesmo dado nos dois lugares. Só se dá o que se tem, e o grupo Administradores não precisa de linhas. Contas **não** têm convite por e-mail: a pessoa precisa já ter conta no portal.
- Cada cartão de conta mostra a **agenda da sincronização automática**: "desligada" (o padrão) ou "a cada 6 horas · próxima em ... · última em ...". A janela Sincronizar mostra a **próxima rodada automática**. A rotina de fundo continua **desligada por padrão**: só sincroniza sozinha a conta em que alguém escolheu um intervalo, e um erro numa rodada não derruba a rotina.
- Excluir uma conta, uma pessoa ou um grupo apaga as permissões de conta que eles tinham.

![O cartão da conta do Power BI, com a agenda da sincronização à vista (dados fictícios)](img/conta-power-bi.jpg)

![O painel de permissões de uma conta do Power BI: quem pode sincronizar (dados fictícios)](img/permissoes-da-conta.jpg)

## 1.51.0 - 2026-11-25 - Módulo Relatórios refeito, com permissões de modelo semântico
- O **Catálogo** e a tela **Acessos aos relatórios** viraram **um módulo só, Relatórios**, parecido com o Power BI Service. A entrada é a **lista dos workspaces do tenant** (nome, quantos relatórios e modelos, última sincronização) com busca; ao abrir um, aparecem os **relatórios e os modelos semânticos** dele numa tabela só. O endereço `/catalog` continua valendo e `/report-access` leva para ele.
- Dentro do workspace há **um botão principal, Sincronizar**, filtros por tipo (Todos, Relatórios, Modelos semânticos), busca instantânea e as colunas Nome, Tipo, Pastas, Atualizado, **Acesso** (pilha de rostos com a contagem) e **RLS**. A coluna de próxima atualização só aparece quando o sistema já tem a informação. Ao passar o mouse numa linha surgem **Abrir** e **Compartilhar**, e o menu **"..."** tem Gerenciar permissões, Segurança dos dados, Pastas, **Atualizar agora** e **Histórico de atualização** (nos modelos).
- **Gerenciar permissões** abre um **painel lateral**: a lista de quem tem acesso (pessoas e grupos, com rosto, nome, o nível e **de onde vem o acesso**: direto, pasta ou herdado de uma pasta de cima), um campo só para **adicionar pessoas ou grupos** com autocompletar e, se você digitar um **e-mail** sem cadastro, a opção de **convidar**. Os níveis são **Ver**, **Ver e exportar** (modelos: **Ver e atualizar**) e **Gerenciar**, e **Personalizar** abre os itens um a um. Cada mudança **grava na hora e dá para desfazer**.
- **Seleção em várias linhas** mostra uma barra com **Compartilhar** e **Pastas**, e as duas pedem a **confirmação do que vai mudar** antes de gravar (inclusive quando relatórios do catálogo passam a ser publicados). Tudo entra ou nada entra.
- Um indicador discreto mostra **quantos relatórios novos estão sem acesso** (por workspace e no topo) e filtra com um clique. Um botão alterna entre **Lista** e **Linhagem** (cada modelo com os relatórios que o usam). A lista é paginada e ordenável no servidor: nunca traz tudo de uma vez.
- **Modelos semânticos apareciam vazios.** A causa: a lista só olhava o que a sincronização trouxe, e nenhuma sincronização tinha rodado, embora os relatórios já cadastrados apontassem para modelos. Agora o modelo é a **união** do que a sincronização trouxe com o modelo de cada relatório cadastrado; o nome vem do Power BI quando a sincronização roda e, até lá, aparece o **código curto do modelo**. Nada some por não ter sido sincronizado.
- **Permissões de modelo semântico**, para pessoas e grupos, por modelo: **Ver o modelo**, **Atualizar o modelo**, **Ver o histórico de atualização**, **Configurar a segurança do modelo** (a mesma permissão geral continua valendo em todos) e **Compartilhar o modelo**. Só soma, só se dá o que se tem, tem convite por e-mail e entra na auditoria. **Ver o modelo não dá acesso aos relatórios que o usam.** Quem só recebeu um relatório ou um modelo também vê o módulo, só com o que recebeu. Pedir a atualização e ver o histórico passam a conferir a permissão do modelo.
- Em **Gerenciar usuários**, a tela de cada pessoa e de cada grupo ganhou as seções **Relatórios** e **Modelos semânticos**: a lista do que foi dado direto, o nível de cada um (edita no lugar, com desfazer) e **Adicionar relatório/modelo** por busca. É a **mesma informação** do painel do módulo: mudar num lugar muda no outro. Na pessoa, **"O que esta pessoa vê e por quê"** agora é paginado e com busca, **sem o limite de 2000**.
- A pilha de rostos, o painel e a tabela foram revisados nos temas claro e escuro e no celular.

![O módulo Relatórios com relatórios e modelos semânticos na mesma lista, as pastas de cada um e quem tem acesso (dados fictícios)](img/relatorios-lista.jpg)

## 1.50.0 - 2026-11-25 - Funções de RLS e OLS por grupo e por pessoa
- No **Catálogo > Modelos semânticos**, cada modelo ganhou o botão **Segurança** (para quem tem a nova permissão **Configurar a segurança dos modelos**): dá para dizer que **função** do Power BI cada **grupo** e cada **pessoa** recebe naquele modelo. As funções (de RLS e, no Power BI, também de OLS) precisam existir no modelo: o portal **não cria nem altera** funções, só escolhe quem recebe qual.
- Ao abrir um relatório do modelo, o portal manda no token a **soma das funções** dos grupos da pessoa e das dadas a ela, além do e-mail que já mandava. Quem recebe mais de uma função vê a soma delas, como no Power BI.
- **Falha fechada:** com ao menos uma função mapeada, o modelo passa a **exigir função**: quem não receber nenhuma **não abre** os relatórios dele (nunca cai para "ver tudo"), **nem administradores**. Para os administradores, crie no modelo uma função **sem filtro** e dê a ela o grupo Administradores.
- **Sem nenhuma função mapeada, nada muda:** o modelo continua funcionando exatamente como antes. A tela avisa isso e a lista de modelos mostra quantas funções cada um tem.
- O botão **Testar função** pede ao Power BI um token com aquela função e mostra se ele a aceitou (o token nunca é mostrado nem guardado). Ele confirma que o nome existe, mas **não** o que a função deixa ver: isso se confere abrindo o relatório como a pessoa.
- Mudou o mapeamento ou saiu do grupo? O token antigo **não é reaproveitado**: as funções fazem parte da chave do cache, e gravar a segurança descarta o que estava guardado. Quem sai do grupo deixa de abrir o relatório na hora, mesmo com token ainda válido no cache.
- Opção **RLS só por função** (desligada por padrão): para modelos em que nenhuma regra usa o usuário (como `USERNAME()`), pessoas com o mesmo conjunto de funções dividem o mesmo token e gastam menos capacidade. O token compartilhado usa um nome de usuário neutro, então uma regra que dependa do usuário não mostra dado de ninguém. **Em dúvida, deixe desmarcada.**
- Excluir um grupo ou uma pessoa apaga as funções mapeadas para eles. Cada mudança de segurança entra na auditoria.
- **Continuam bloqueados** nos relatórios com RLS: assinatura por e-mail, exportação (PowerPoint, PDF e imagem), Modo TV e chat de IA. Liberar essas saídas exige identidade por destinatário e validação com dados reais, e fica para quando houver como testar.

![A lista de modelos semânticos, com o selo das funções de RLS do modelo de vendas (dados fictícios)](img/modelos-com-funcoes-de-rls.jpg)

![A janela Segurança dos dados de um modelo: quem recebe qual função do Power BI (dados fictícios)](img/seguranca-do-modelo.jpg)

## 1.49.0 - 2026-11-25 - Pastas dentro de pastas e relatório em várias pastas
- As coleções agora podem ficar **dentro de outras coleções**, em até **5 níveis**. Ao criar ou editar uma coleção há o campo **Dentro de**; mover uma pasta leva junto tudo o que está dentro dela. Não dá para pôr uma pasta dentro dela mesma nem de uma pasta que ela contém.
- **As pastas de dentro herdam o acesso da pasta de cima.** Quem vê "Financeiro" vê também "Financeiro > Faturamento" e os relatórios delas, e uma subpasta pode ter uma permissão extra, só dela. A herança **só soma**: por isso não existe jeito de esconder uma subpasta de quem vê a pasta de cima. Para ter uma pasta restrita, crie-a no topo ou dentro de uma pasta que essa pessoa não vê.
- Quem só tem acesso a uma subpasta vê as pastas de cima **apenas como caminho de navegação** (só o nome, sem o conteúdo e sem poder abrir). Dentro de uma coleção aparecem o **caminho** (Financeiro / Faturamento) e as **subpastas** que a pessoa acessa; na tela inicial ficam só as pastas de topo.
- Novo item de permissão **Criar subpastas**, dado numa pasta (vale também nas de dentro): é ele que permite criar pastas lá dentro e mover pastas para lá. Criar uma pasta de topo continua sendo **Criar coleções**.
- **O mesmo relatório pode aparecer em várias pastas, sem ser cadastrado de novo.** Ao editar um relatório, o campo **Aparece em** escolhe as pastas (precisa de "Publicar relatório" em cada pasta que ganha ou perde o relatório). O acesso vale por qualquer uma das pastas: quem vê uma ou outra abre o relatório, e não ganha acesso aos outros relatórios dela. Dar uma pasta a um relatório da **Raiz** o **publica** nela; tirar de todas as pastas o devolve para a Raiz.
- **Excluir uma pasta nunca apaga relatório.** Os relatórios dela passam para a outra pasta em que já apareciam ou, sem outra, voltam para a **Raiz**, com as permissões dadas direto neles. Uma pasta com subpastas só é excluída depois de mover ou excluir as de dentro. Excluir um relatório pelo caminho de uma pasta onde ele só aparece tira apenas daquela pasta.
- A busca encontra os relatórios pela pasta em que a pessoa os vê, e o aviso de quanto uma permissão de coleção libera agora conta as subpastas e os relatórios vinculados. "Redirecionar quando há uma coleção só" passa a contar as pastas de topo.
- Tudo é inerte até alguém usar: nenhuma pasta fica dentro de outra e nenhum relatório aparece em mais de uma pasta por conta própria.

![Uma coleção com as pastas de dentro dela e os seus relatórios (dados fictícios)](img/pastas-na-colecao.jpg)

## 1.48.0 - 2026-11-25 - Acesso por relatório
- Agora dá para dar acesso a **um relatório só**, a grupos e a pessoas, sem abrir a coleção inteira. Quem recebe um relatório abre esse relatório e **nenhum outro** da mesma coleção: a coleção não aparece para ela e a lista dela continua escondida.
- O acesso a um relatório é a **soma** do que foi dado nele com o que a coleção dele já dá. Tudo o que foi dado por coleção até hoje **continua valendo, sem nenhuma ação sua**.
- Itens que valem num relatório: **ver**, **compartilhar**, exportar, editar os dados, excluir, atualizar os dados no Power BI, assinaturas e alertas. Cada item já traz o que ele exige (exportar exige ver). Tirar o **ver** de um relatório tira também o que depende dele.
- Nova página **Acessos aos relatórios** (menu de módulos): uma matriz **relatório por grupo**, com o que cada grupo tem direto e o que vem da coleção, busca, filtro de **Raiz** ou coleções e paginação. Dá para marcar vários relatórios e **dar ou tirar o mesmo acesso a um grupo ou a uma pessoa de uma vez**. Antes de gravar, a tela avisa quando entre os escolhidos há relatórios da Raiz: **dar acesso a um relatório da Raiz é a forma de publicar o que veio do tenant**.
- Na mesma página, a aba **O que uma pessoa vê** mostra cada relatório que ela abre e **de onde vem o acesso**: direto na pessoa, por um grupo ou pela coleção.
- Na tela inicial, quem recebeu relatórios soltos ganha a aba **Compartilhados**, que só aparece quando há algum.
- Só se dá e só se tira o que se tem: quem tem **Compartilhar** num relatório dá a outros só o que ele mesmo tem **naquele relatório**, e nunca mexe em outro. O grupo Administradores não recebe linhas (já vê tudo).
- Dá para **convidar por e-mail já com acesso a relatórios**: quem já tem conta recebe na hora, e quem ainda não tem fica reservado no convite.
- Os botões de exportar, atualizar dados e a abertura do relatório passam a conferir o acesso **ao relatório**, e não só à coleção.
- Excluir um relatório, uma coleção, um grupo ou uma pessoa apaga também os acessos por relatório que eles tinham. Cada mudança de acesso entra na auditoria.
- **Ainda não** vale por relatório: assinaturas e alertas (continuam pela coleção), horário de acesso por relatório e permissão por conta do Power BI. Ficam para uma versão seguinte.

![O painel Gerenciar permissões de um relatório: cada grupo e pessoa com o seu acesso, e o horário de acesso do relatório (dados fictícios)](img/permissoes-do-relatorio.jpg)

## 1.47.0 - 2026-11-25 - Catálogo do Power BI e sincronização do tenant
- Cada conta do Power BI ganhou o botão **Sincronizar** (Administração, Contas do Power BI). Ele traz para o portal os relatórios e os **modelos semânticos** publicados no tenant, em segundo plano e com andamento na tela. Rodar duas vezes seguidas não duplica nada.
- O que vem do tenant entra numa coleção interna chamada **Raiz**, que **só administradores enxergam**. Ela não aparece como coleção em lista nenhuma, não pode ser editada nem excluída, e **ninguém recebe acesso a um relatório importado** até você dar a permissão: importar não publica nada.
- Relatórios que já estavam cadastrados à mão **ficam onde estão, com o mesmo nome e as mesmas permissões**: o sistema só anota a data da sincronização e o workspace de origem.
- Relatório que deixa de aparecer no Power BI fica marcado como **Não encontrado**, mas continua no portal com as permissões. Nada é apagado. Se uma leitura falhar (sem permissão no workspace, por exemplo), os relatórios daquele workspace **não** são marcados como removidos.
- Na janela do botão dá para **escolher quais workspaces importar** (por padrão, todos) e ligar a **sincronização automática** (a cada hora, 6, 12 horas, todos os dias ou toda semana). Por padrão ela vem **desligada**: só roda quando você clicar. Quando o Power BI limita as chamadas, a sincronização espera e tenta de novo.
- Novo módulo **Catálogo** no menu de módulos, com a lista de **relatórios** (workspace de origem, onde está, estado e data da última sincronização) e a lista de **modelos semânticos** (quantos relatórios usam e se exigem segurança por linha). Tem busca, filtros e paginação.
- Três permissões novas, que só somam: **Sincronizar o catálogo** (`conexao.sincronizar`), **Ver o catálogo de relatórios** (`relatorio.catalogo`) e **Ver o catálogo de modelos semânticos** (`modelo.catalogo`). Nenhuma delas dá acesso ao conteúdo dos relatórios.
- O aquecimento de cache **não** aquece os relatórios importados: o catálogo pode ter centenas e ninguém os abriu ainda.
- Cada sincronização e cada mudança de configuração entram na auditoria.

![A lista de workspaces do tenant no módulo Relatórios (dados fictícios)](img/relatorios-workspaces.jpg)

## 1.46.0 - 2026-11-24 - Modo TV sem recarregar
- Na TV, páginas seguidas do mesmo relatório agora só trocam de página: o relatório não recarrega mais a cada troca.
- Novo campo **Atualizar os dados** no cadastro da TV: de quanto em quanto tempo (de 1 minuto a 1 hora) o relatório que está na tela busca os dados novos, sem recarregar e sem perder a página. O padrão é não atualizar sozinho.
- O fundo preto da tela da TV não aparece mais atrás dos visuais do relatório: o fundo agora é o mesmo do portal.

## 1.45.1 - 2026-11-24 - Imagens no histórico e passeio refeito
- O histórico de versões ganhou imagens das telas de várias versões: o novo **Modo TV**, o botão **Exportar**, os módulos na barra lateral e no topo, o menu de 3 pontinhos, **Alertas**, **Assinaturas**, **Gerenciar usuários**, **Auditoria** e as abas **Cache** e **IA**. Clique numa imagem para ampliar.
- O GIF do passeio pelo sistema foi refeito com as telas novas e sem os rótulos que a ferramenta de gravação deixava nos quadros.

## 1.45.0 - 2026-11-24 - Novo Modo TV, com TVs cadastradas, link secreto e código de acesso
- O **Modo TV** saiu de dentro das coleções e virou um **módulo próprio**, no menu de módulos do topo e na barra lateral.
- Cada **TV** é cadastrada com um nome e tem a sua própria **programação**: páginas de vários relatórios (até de coleções diferentes), **imagens** (PNG, JPG, GIF ou WebP, até 10 MB) e **vídeos do YouTube por link**, cada item com o seu **tempo** e na ordem que você escolher. Cada vídeo pode tocar com ou sem som.
- Agora a TV troca **de página**, e não só de relatório: cada item da lista é uma página, então um relatório com várias páginas passa por todas elas.
- Cada TV tem um **link secreto**, que dá para copiar ou abrir em outra aba, e que não precisa de login. Ao abrir o link, a TV pede um **código de 6 dígitos que muda a cada 5 minutos** (como a dupla autenticação). O código aparece no cadastro da TV. Depois do código certo, a TV fica conectada pelo **tempo configurado na própria TV**, que pode ser "para sempre". Toda nova conexão pede o código.
- Dá para **desconectar** a TV a qualquer hora e **trocar o link** (o antigo para de funcionar). Errar o código muitas vezes tranca a TV por alguns minutos.
- **Permissões por TV**, para pessoas ou grupos: **ver e utilizar** (ver a programação, abrir o link, ver o código e desconectar) e **modificar** (também editar, trocar o link, mudar o tempo de conexão e excluir). Quem assiste a TV não precisa ter acesso às coleções dos relatórios. Criar TVs é uma permissão geral nova, **Criar TVs**, e quem cria recebe "modificar" na própria TV.
- Quem monta a programação só escolhe relatórios que ele mesmo pode ver. Relatórios com segurança por linha (RLS) não passam na TV.
- Os relatórios que estavam marcados como "Modo TV" nas coleções foram movidos para a seção **Painéis**, e o tempo da TV deixou de existir nas coleções: monte a TV nova no módulo.
- As ações das TVs (criar, editar, conectar, desconectar, trocar o link, mudar permissões) entram na auditoria.

![A lista de TVs do módulo Modo TV, com a programação e o estado de cada uma (dados fictícios)](img/modo-tv-lista.jpg)

![O cadastro de uma TV: link secreto, código de acesso que muda com o tempo, tempo de conexão e a programação](img/modo-tv-editor.jpg)

![A tela que a TV mostra ao abrir o link secreto: ela pede o código de acesso](img/modo-tv-codigo.jpg)

![A TV passando uma página de relatório, com a barra de progresso no topo](img/modo-tv-passando.jpg)

## 1.44.0 - 2026-11-24 - Escolher quais páginas e quais tabelas exportar
- Nas janelas de **PowerPoint, PDF e imagem**, a caixa "Exportar somente a página atual" deu lugar a uma **lista suspensa com todas as páginas do relatório**, com seleção múltipla e busca. Marque as páginas que quer, e só elas são exportadas. Sem nada marcado, vai o relatório inteiro.
- Na janela do **Excel**, uma lista suspensa igual deixa escolher **quais tabelas** da página saem na planilha, cada uma numa aba.
- A lista de páginas mostra só as páginas que a pessoa pode ver no relatório (as escolhidas para ele, sem as ocultas) e é lida assim que o relatório carrega.

## 1.43.0 - 2026-11-24 - Exportar mais parecido com o Power BI, com PowerPoint
- O botão **Exportar** agora funciona como o do Power BI: abre uma lista de formatos, cada um com o seu **logo** (Excel, PowerPoint, PDF e imagem), e ao escolher abre a janela do formato.
- Novo formato: **PowerPoint (.pptx)**, gerado pelo Power BI.
- A opção **CSV** foi retirada: as tabelas agora saem só em **Excel**.
- Nas janelas de PowerPoint, PDF e imagem você escolhe **Valores Atuais** (com os filtros e seleções que estão na tela) ou **Valores Padrão**, e pode **exportar somente a página atual**.
- A janela do Excel mostra qual tabela exportar, e as tabelas da página agora são lidas assim que a página desenha, então a janela abre na hora, sem esperar a procura.
- Ao clicar em **Exportar**, a janela **fecha na hora** e a exportação segue **em segundo plano**: um aviso animado no canto da tela mostra o andamento (com a porcentagem quando o Power BI informa), o botão do topo gira enquanto exporta e o arquivo baixa sozinho. Dá para continuar usando o relatório, ou até sair dele, e pedir outro formato ao mesmo tempo. Se falhar, o aviso fica na tela com o motivo.
- A exportação ficou mais rápida: o sistema passou a perguntar ao Power BI se o arquivo já está pronto a cada 1 segundo (antes eram 3) e a tela a cada 1 segundo (antes eram 2), com a primeira consulta em meio segundo. O tempo que o próprio Power BI leva para gerar o arquivo não muda.

![A lista de formatos do botão Exportar: Excel, PowerPoint, PDF e imagem, cada um com o seu logo](img/exportar-formatos.jpg)

## 1.42.1 - 2026-11-24 - Módulos de volta ao topo
- O botão de quadradinho dos módulos voltou para a barra do topo. Os módulos agora aparecem nos dois lugares: no topo e na barra lateral.

![O botão de módulos do topo aberto, com o Modo TV entre os módulos](img/modulos-menu-topo.jpg)

## 1.42.0 - 2026-11-24 - Módulos na barra lateral
- Os módulos (Gerenciar usuários, Coleções, Assinaturas, Alertas, Administração e Auditoria) agora também ficam na **barra lateral**, logo abaixo de Início e Chat de IA. Cada um só aparece para quem tem permissão, e o módulo da página aberta fica destacado. (Nesta versão o botão de quadradinho do topo sumiu por engano; a 1.42.1 o devolve.)
- A lista de coleções saiu da barra lateral, já que agora existe o módulo **Coleções**. As coleções continuam acessíveis pelos cartões da página Início e pelos Favoritos.

![Os módulos na barra lateral, logo abaixo de Início e do Chat de IA](img/modulos-barra-lateral.jpg)

## 1.41.2 - 2026-11-24 - Ícones em todos os menus dos 3 pontinhos
- Todas as opções dos menus dos 3 pontinhos agora têm ícone: cartão da coleção, ações do relatório (favoritar, enviar por e-mail, atualizar miniatura, editar, excluir), topo da página da coleção, conexões do Power BI e campo de imagem.

![O menu de 3 pontinhos de um relatório, com um ícone em cada opção](img/menu-tres-pontinhos.jpg)

## 1.41.1 - 2026-11-24 - Janela Exportar abria escondida
- Corrige o botão **Exportar** da versão 1.41.0: a janela abria, mas ficava atrás da tela cheia do relatório e por isso parecia que nada acontecia. Agora ela aparece por cima.

## 1.41.0 - 2026-11-23 - Exportar em janela, com Excel, PDF e imagem
- O botão **Exportar** do topo do relatório agora abre uma janela suspensa, onde você escolhe **o que exportar** (tabelas da página, página atual ou relatório inteiro) e **como** (CSV ou Excel para as tabelas; PDF ou imagem para a página e o relatório).
- **Excel (.xlsx):** as tabelas saem como planilha, com o cabeçalho em negrito e a primeira linha congelada. Ao exportar todas as tabelas, cada uma vira uma aba do mesmo arquivo.
- **PDF e imagem:** o Power BI gera o arquivo, o que leva alguns segundos (a janela mostra o andamento), e o download começa sozinho. Imagem do relatório inteiro vem num zip, com uma imagem por página.
- PDF e imagem pedem a permissão de exportar da coleção e não funcionam em relatórios com segurança por linha (RLS), como o envio por e-mail. Quem não tem a permissão continua exportando as tabelas.
- Cada exportação de PDF ou imagem fica registrada na auditoria.

## 1.40.0 - 2026-11-23 - Imagens do histórico pequenas e padronizadas
- As imagens e GIFs do histórico de versões agora aparecem todas no mesmo tamanho pequeno, alinhadas à esquerda, em vez de cada uma com um tamanho diferente.
- Clique numa imagem para ampliar numa janela, com os botões **Abrir em outra aba** e **Fechar** (o Esc e o clique fora também fecham).

## 1.39.0 - 2026-11-23 - Ações de alertas e assinaturas no menu dos 3 pontinhos
- Nas páginas **Alertas** e **Assinaturas**, as ações de cada linha (Enviar agora, Pausar ou Reativar, Editar e Excluir) ficam agora numa janela suspensa dos 3 pontinhos, cada opção com seu ícone. A tabela fica mais limpa e igual ao resto do sistema.
- O botão dos 3 pontinhos só aparece quando a pessoa pode usar alguma ação daquela linha, e a janela abre solta da tela, sem ser cortada nas últimas linhas.

## 1.38.0 - 2026-11-23 - Módulo Alertas e assinaturas editáveis
- Novo módulo **Alertas** (menu de módulos, para quem tem a permissão "Ver os alertas de todo o portal"): lista os alertas de todas as coleções, com filtro e resumo de quantos estão ativos ou com erro.
- Dá para **criar** um alerta novo escolhendo o relatório, **editar**, **pausar** ou **reativar** e **excluir**, tudo na própria página. Se o sistema não conseguir listar as medidas do relatório, basta digitar o nome da medida.
- A página **Assinaturas** deixou de ser só de consulta: agora também cria assinaturas (escolhendo o relatório), edita, pausa, envia na hora e exclui.
- Cada botão só aparece quando a pessoa pode usá-lo naquela coleção, e o servidor confere de novo. Quem só é editor de uma coleção continua mexendo apenas no que criou, a não ser que tenha a permissão de mexer no de outras pessoas.

![O módulo Alertas, com todos os alertas de medidas e o estado de cada um (dados fictícios)](img/alertas.jpg)

![A página Assinaturas, com os envios recorrentes de todas as coleções (dados fictícios)](img/assinaturas.jpg)

## 1.37.0 - 2026-11-23 - Imagens e GIFs no histórico de versões
- O histórico passou a mostrar imagens das telas em várias versões (Marca, E-mail, Geral, miniaturas das coleções e a própria aba Atualizações). Clique numa imagem para vê-la ampliada.
- Também aceita GIFs animados, como o passeio pelo sistema abaixo.
- A imagem da aba Atualizações, que já estava prevista na versão 1.33.0, só chegava ao sistema agora.

![Um passeio pelo sistema: coleções, um relatório, a lista de formatos do Exportar, o menu de módulos, Alertas, Assinaturas, Modo TV, Gerenciar usuários, Auditoria e a Administração (dados fictícios)](img/passeio-pelo-sistema.gif)

![O histórico de versões com as imagens das telas](img/aba-atualizacoes.jpg)

## 1.36.0 - 2026-11-23 - Fim do pedido para traduzir a página
- O navegador não oferece mais traduzir o sistema. A página dizia ser em inglês (`lang="en"`), mesmo toda em português, e por isso o navegador perguntava se queria traduzir.
- Traduzir quebrava a tela, principalmente os ícones, que são texto em inglês trocado por uma fonte de ícones. Agora a página se declara em português do Brasil e pede ao navegador para não traduzir.

## 1.35.0 - 2026-11-23 - Janela da tela de login e de cores e logos mais legíveis
- Na janela da tela de login, as duas opções de layout agora ficam uma embaixo da outra, com o texto inteiro. Antes ficavam lado a lado e o texto quebrava uma palavra por linha e saía do cartão.
- Na janela de cores e logos, o logo e o favicon ficam um por linha, e o botão de enviar imagem não quebra mais em duas linhas.

![A janela da tela de login, com as duas opções de layout uma embaixo da outra e a prévia ao lado](img/marca-tela-de-login.jpg)

## 1.34.0 - 2026-11-23 - Cópia do banco antes de atualizar
- Ao atualizar pelo botão **Atualizar agora**, o sistema copia o banco (e o `.env`) para a pasta de backups do servidor antes de começar. Ficam guardadas as 5 cópias mais novas.
- Se a cópia falhar, a atualização nem começa, e a mensagem diz o motivo.
- A confirmação da atualização avisa sobre a cópia, e a auditoria registra o nome do arquivo.

## 1.33.0 - 2026-11-21 - Histórico de versões completo e botões de atualização
- O histórico da aba Atualizações agora traz todas as versões, de 1.0.0 até a atual, e bate sempre com a versão instalada. Antes ele vinha das Releases do GitHub, que pararam na 1.7.0.
- O texto de cada versão aceita imagens, que abrem ampliadas ao clicar.
- Novo botão **Verificar atualizações**, que consulta o GitHub na hora. O botão **Atualizar agora** aparece sempre para o administrador e explica por que está desligado quando não há versão nova ou a atualização automática está desligada.
- A versão mais nova passou a ser descoberta pelas tags do GitHub, e a CI agora cria a Release de cada versão a partir do mesmo histórico.
- Mostra as 10 versões mais recentes, com um botão para ver as anteriores.

![A aba Atualizações, com a versão instalada, os botões de verificar e atualizar e o histórico de versões](img/aba-atualizacoes.jpg)
- A atualização pelo botão ficou mais segura: ela passou a rodar num container auxiliar, que sobrevive à troca do backend, e usa o nome do projeto e os arquivos do compose (inclusive o override) da pilha que já está rodando, em vez de criar uma pilha paralela.

## 1.32.0 - 2026-11-21 - Servidor, teste e logo do e-mail em janelas
- Na aba E-mail, o servidor (SMTP), o envio de teste e o logo dos e-mails viraram linhas com o estado atual e um botão que abre a janela de edição.
- A janela do servidor só liga o Salvar quando algo muda e mostra o erro do servidor de e-mail dentro dela, sem perder o que foi digitado.

![A aba E-mail, com o servidor, o e-mail de teste e o logo dos e-mails em linhas](img/aba-email.jpg)

## 1.31.0 - 2026-11-21 - Cache e IA em lista com janela
- As abas Cache (aquecimento, status e reset) e IA (provedor, registro, relatórios, opções do chat e consumo) passaram para o estilo de lista com janela de edição.
- Os blocos da IA mantêm os próprios botões de salvar dentro da janela.

![A aba Cache da Administração, em lista](img/administracao-cache.jpg)

![A aba IA da Administração, em lista](img/administracao-ia.jpg)

## 1.30.0 - 2026-11-21 - Geral e Autenticação em lista com janela
- As abas Geral (dados do aplicativo, HTTPS e homepage) e Autenticação (criação de conta e login com Google) agora mostram o estado de cada parte e abrem uma janela para editar.
- Desligar a criação de conta passou a valer depois de salvar, e não mais no clique.

![A aba Geral, com os dados do aplicativo, o acesso seguro e a homepage em linhas](img/administracao-geral.jpg)

## 1.29.0 - 2026-11-21 - Marca em lista com janela e prévia
- A aba Marca virou uma lista com uma linha por tela: cores e logos, tela de login, página não encontrada, "Algo deu errado", fora do horário e sem acesso a nenhuma coleção.
- Cada janela mostra a prévia da tela ao lado dos campos e salva só o que é dela. Cada linha indica se está no padrão ou personalizada.

![A aba Marca, com uma linha para cada tela](img/marca-lista.jpg)

![A janela de cores e logos, com a prévia do sistema ao lado das paletas](img/marca-cores-e-logos.jpg)

## 1.28.0 - 2026-11-21 - Logo próprio para os e-mails
- Dá para enviar um logo só para os e-mails, na aba E-mail. Sem ele, os e-mails usam o logo da marca.
- A prévia dos e-mails passou a mostrar a logo corretamente.

## 1.27.0 - 2026-11-21 - Todos os e-mails no layout da marca
- Os avisos de assinatura pausada e de alerta de medida agora têm texto editável na aba E-mail.
- Os relatórios enviados por assinatura ou pelo botão de enviar saem no mesmo layout HTML, com o assunto e a mensagem de cada envio.

## 1.26.0 - 2026-11-20 - E-mails em HTML com a marca e texto editável
- Os e-mails de conta e acesso (adicionado, convite, nova senha, pedido de mais tempo, horário liberado, pedido recusado e teste) saem em HTML com nome, cor e logo da marca, e também em texto puro.
- Na aba E-mail dá para ajustar assunto, mensagem e texto do botão de cada um, ver a prévia e mandar um teste.

## 1.25.0 - 2026-11-20 - Telas de aviso personalizáveis
- A tela "Algo deu errado" passou a usar o logo da marca.
- As telas de fora do horário de acesso e de sem acesso a nenhuma coleção têm título, mensagem e botão personalizáveis na aba Marca.

## 1.24.1 - 2026-11-20 - Acentos nos menus
- Acentos corrigidos nos rótulos do menu de módulos, da Auditoria e das abas da Administração.

## 1.24.0 - 2026-11-20 - Coleções e Assinaturas ganham página própria
- Coleções e Assinaturas saíram da Administração e ganharam página e item próprios no menu de módulos.
- O título da página passou de "Configurações" para "Administração".

## 1.23.1 - 2026-11-20 - E-mail para quem pediu mais tempo
- Quem pediu mais tempo fora do horário recebe um e-mail quando o pedido é aprovado (com o prazo) ou recusado.
- O grupo Administradores mostra o aviso de que nunca é limitado por horário.

## 1.23.0 - 2026-11-19 - Pedir mais tempo fora do horário
- Quem cai na tela de fora do horário pode escrever o motivo e pedir mais tempo.
- Quem tem a permissão de liberar acesso vê os pedidos em Gerenciar usuários e aprova por um prazo ou recusa. A liberação acaba sozinha.

## 1.22.0 - 2026-11-19 - Assinaturas e alertas: seus e de outras pessoas
- Assinaturas e alertas passaram a separar o que é da própria pessoa do que foi criado por outras, com permissões próprias para cada ação.
- As janelas mostram só as ações permitidas em cada item e quem o criou.

## 1.21.0 - 2026-11-19 - Horário de acesso
- Cada grupo pode ter faixas de dias e horas em que as pessoas podem usar o sistema, e cada pessoa pode ter uma exceção individual.
- Fora do horário a sessão cai e uma tela mostra o horário permitido e quando o acesso volta. Administradores nunca são limitados.

## 1.20.1 - 2026-11-19 - Foto e nomes padronizados
- A lista de pessoas traz a foto de perfil e os nomes aparecem formatados em todo o sistema.

## 1.20.0 - 2026-11-19 - Bloquear pessoas e e-mails de conta
- Menu de três pontinhos em cada pessoa para bloquear e desbloquear, e para enviar o aviso de acesso e o link de nova senha.
- Ao adicionar um membro dá para ligar o aviso por e-mail com o link para entrar.

## 1.19.1 - 2026-11-19 - Botão único em Gerenciar usuários
- Um botão só no topo de Gerenciar usuários: Adicionar membro na visão por membro e Adicionar grupo na visão por grupo.

## 1.19.0 - 2026-11-19 - Permissões separadas e Gerenciar usuários
- Cada coisa que dá para fazer ganhou a sua permissão, por grupo e por pessoa, no sistema todo ou numa coleção.
- Nova página Gerenciar usuários, fora da Administração, com membros, grupos e permissões juntos.
- Quem atualiza não perde nada: os papéis antigos são convertidos nas permissões novas no primeiro boot.

![A página Gerenciar usuários, com as pessoas, os grupos e as permissões de cada uma (dados fictícios)](img/gerenciar-usuarios.jpg)

## 1.18.2 - 2026-11-17 - Tabela de membros
- A tabela de membros ganhou o mesmo estilo da tabela da auditoria e a busca ganhou um ícone.

## 1.18.1 - 2026-11-17 - Membros com paginação
- Aba Membros com paginação de 20 linhas, grupos num quadrado de tamanho fixo e escolha de grupos na janela de adicionar.

## 1.18.0 - 2026-11-17 - Marca com prévia e telas de erro
- A aba Marca mostra a prévia ao lado de cada assunto, e a imagem de login ficou compacta.
- Os textos das telas de erro passaram a ser personalizáveis.

## 1.17.3 - 2026-11-17 - Coleções com acesso dos grupos
- A aba Coleções ganhou ícones no menu e o acesso dos grupos dentro da janela de editar, gravado junto com o Salvar.

## 1.17.2 - 2026-11-17 - Aba Geral mais clara
- A aba Geral salva tudo com um Salvar só, avisa mudanças não salvas e confirma antes de ligar o HTTPS.
- Interruptores acessíveis, dicas nos campos e textos acentuados.

## 1.17.1 - 2026-11-17 - Segurança das dependências
- Atualização do `requests` para corrigir dois avisos de segurança do pip-audit.

## 1.17.0 - 2026-11-16 - Revisão das colunas que a IA pode ver
- O sistema sugere colunas para bloquear no chat por nome de dado pessoal e por texto com muitos valores. Só sinaliza: o administrador confirma.
- Relatório novo nasce fechado ao chat até ser revisado.
- Quando a pergunta precisa de uma coluna bloqueada, o chat recusa em linguagem de negócio e o registro do administrador mostra o desfecho.

## 1.16.0 - 2026-11-13 - Filtros por visual na auditoria
- Cada visual personalizado do painel de analíticos ganhou filtros próprios, combinados com os da página.
- Removida a aba Permissões antiga, que nenhuma regra do servidor usava.

## 1.15.1 - 2026-11-12 - Painel para quem só vê analíticos
- Quem só tem permissão de ver analíticos e não está em nenhuma coleção vê o painel, em vez da tela de boas-vindas.

## 1.15.0 - 2026-11-12 - Permissões dos analíticos
- Permissões por grupo para ver, criar, editar e excluir analíticos, aplicadas pelo servidor. Quem só lê não vê o e-mail das pessoas.

## 1.14.0 - 2026-11-12 - Visuais interativos
- Os visuais do painel mostram o valor ao passar o cursor e o clique neles filtra a página.

## 1.13.0 - 2026-11-11 - Visuais personalizados nos analíticos
- É possível adicionar, configurar e remover visuais no painel de analíticos, escolhendo tipo, medida, agrupamento, título e cor.

## 1.12.1 - 2026-11-11 - Segurança do frontend
- Dependências do frontend atualizadas para corrigir as vulnerabilidades apontadas pelo npm audit.

## 1.12.0 - 2026-11-11 - Painel de analíticos
- Painel de analíticos compartilhado, com visuais que se arrastam e redimensionam e ficam salvos no servidor.

## 1.11.0 - 2026-11-11 - Reverter ações pela auditoria
- Dá para reverter ações pela auditoria (coleção, relatório, acesso, permissões de grupo e membros), com aviso de conflito.

## 1.10.0 - 2026-11-11 - Página de Auditoria
- Página própria com registros filtráveis, analíticos, relatórios mais visitados e cartão da pessoa.

![A página de Auditoria, com os registros filtráveis das ações do sistema](img/auditoria.jpg)

## 1.9.0 - 2026-11-11 - Login com Google traz a foto
- O login com Google traz a foto e um resumo da conta, e trava nome, e-mail e senha, que o Google controla.
- Nomes padronizados em todo o sistema.

## 1.8.4 - 2026-11-11 - Minha conta em página própria
- Minha conta virou uma página própria e as Configurações ficaram só com a administração.

## 1.8.3 - 2026-11-11 - Menu de módulos e menu do perfil
- O menu de módulos (administração e chat de IA) ficou separado do menu do perfil (minha conta e sair).

## 1.8.2 - 2026-11-11 - Versão no rodapé
- A versão em produção aparece no rodapé da barra lateral.

## 1.8.1 - 2026-11-10 - Registro das respostas da IA
- O administrador vê o registro das respostas do chat.
- Correções para modelos que raciocinam, mensagens de correção e linguagem de negócio nas respostas.

## 1.8.0 - 2026-11-10 - O que a IA enxerga por relatório
- Tela do que a IA enxerga em cada relatório, com orientações e colunas bloqueadas por relatório.
- O chat passa a considerar a página que está aberta, inclusive a imagem dela.

## 1.7.5 - 2026-11-10 - Chat de IA no relatório
- Botão do chat no relatório em tela cheia, painel mais estreito e menu que abre o painel.

## 1.7.4 - 2026-11-10 - Consultas mais precisas
- A IA passa a ver a quantidade de valores das colunas de texto e refaz a consulta quando agrupa em linhas demais.

## 1.7.3 - 2026-11-10 - Painel lateral do chat
- Indicador de espera com três pontinhos e frases que trocam com o tempo.
- Painel lateral do chat em meia tela, com a mesma conversa da página.

## 1.7.2 - 2026-11-10 - Respostas vazias da IA
- Quando o resultado volta vazio ou nulo, o chat refaz a consulta uma vez, com mais espaço para a resposta.

## 1.7.1 - 2026-11-10 - Provedores e modelos de IA
- Listas suspensas de provedores e de modelos na aba IA, com os modelos buscados no próprio provedor.

## 1.7.0 - 2026-11-10 - Chat de IA
- Página do chat com histórico, tabela de resultado e painel de consumo.
- Histórico de conversas com retenção, limite por dia e orçamento do OpenRouter.
- Motor do chat com escolha de relatório, DAX que se corrige e provedor padrão.
- Bloqueio de relatórios com segurança por linha (RLS) e permissões de IA por grupo.
- Cadastro de provedores de IA com a chave cifrada.

## 1.6.38 - 2026-11-06 - Embed sem fundo
- Fundo transparente e barra de ação oculta no relatório incorporado do Power BI.

## 1.6.37 - 2026-11-06 - Ajuste interno
- Ajuste interno de testes.

## 1.6.36 - 2026-11-06 - Painel do cache
- Aba Cache na administração para acompanhar e limpar o cache de embed do Power BI.

## 1.6.35 - 2026-11-06 - Miniaturas carregam
- Correção para as imagens estáticas serem entregues pelo servidor web.

## 1.6.34 - 2026-11-06 - Miniaturas pelo Power BI
- A miniatura do relatório é gerada em segundo plano a partir de uma exportação PNG do Power BI.

## 1.6.33 - 2026-11-06 - Miniaturas dos relatórios
- Miniaturas estáticas dos relatórios.

![Uma coleção com a miniatura de cada relatório](img/colecao-com-capas.jpg)

## 1.6.32 - 2026-11-06 - Seta da barra superior
- Seta de ocultar a barra superior maior.

## 1.6.31 - 2026-11-06 - Barra superior ocultável
- A barra superior pode ser ocultada no relatório em tela cheia.

## 1.6.30 - 2026-11-06 - Zoom corrigido
- O zoom do relatório usa o recurso do próprio Power BI, em vez de ampliar a tela.

## 1.6.29 - 2026-11-06 - Zoom em tela cheia
- Controles de zoom no relatório em tela cheia.

## 1.6.28 - 2026-11-05 - Alertas: leitura do valor
- Correção na leitura do valor da medida dos alertas.

## 1.6.27 - 2026-11-05 - Alertas: medidas do relatório
- Os alertas leem as medidas dos visuais do relatório incorporado.

## 1.6.26 - 2026-11-05 - Alertas: lista de medidas
- Ajuste na listagem de medidas dos alertas.

## 1.6.25 - 2026-11-05 - Alertas: lista de medidas
- Ajuste na listagem de medidas dos alertas.

## 1.6.24 - 2026-11-05 - Alertas: erro real
- Quando não consegue carregar as medidas, o alerta mostra o erro real.

## 1.6.23 - 2026-11-05 - Alertas de medidas
- Alertas de medidas do Power BI: o sistema confere o valor de uma medida e avisa por e-mail quando a condição é satisfeita.

## 1.6.22 - 2026-11-05 - Ajuste interno
- Ajuste interno de testes.

## 1.6.21 - 2026-11-05 - Assinaturas mais completas
- Prévia do e-mail antes de salvar a assinatura.
- Arquivos nomeados pelo nome da página ou do relatório e escolha das páginas de cada assinatura.

## 1.6.20 - 2026-11-05 - Ajuste interno
- Ajuste interno de testes.

## 1.6.19 - 2026-11-05 - Ajuste interno
- Ajuste interno de testes.

## 1.6.18 - 2026-11-05 - Níveis de permissão
- Sistema de níveis de permissão por usuário (substituído depois pelas permissões separadas).

## 1.6.17 - 2026-11-05 - Exportar CSV por visual
- Seletor de visual para exportar CSV e opção de mostrar o menu nativo dos visuais.

## 1.6.16 - 2026-11-05 - Exportar CSV
- Exportar os dados de uma tabela como CSV direto do visual incorporado.

## 1.6.15 - 2026-11-05 - Ícones no menu
- Ícones nos itens do menu e Configurações renomeado para Administração.

## 1.6.14 - 2026-11-05 - Tema e assinaturas
- Alternar o tema pelo ícone de lua e sol na barra superior.
- Visão de administrador das assinaturas, seletor de fuso e ordenação da lista.

## 1.6.13 - 2026-11-04 - Exportação em andamento
- Tratamento do aviso do Power BI de que a exportação ainda está em andamento.

## 1.6.12 - 2026-11-04 - Assinaturas por e-mail
- Envio recorrente de relatórios por e-mail, em dias e horários escolhidos.
- Tela de assinaturas no relatório em tela cheia.

## 1.6.11 - 2026-11-04 - Senha de app no e-mail
- O login SMTP mostra a resposta real do servidor e aceita senha de aplicativo com espaços.

## 1.6.10 - 2026-11-04 - Erros de e-mail mais claros
- A mensagem de erro do SMTP informa a etapa e a resposta do servidor.

## 1.6.9 - 2026-11-04 - Enviar relatório por e-mail
- Servidor SMTP nas configurações e envio de relatório exportado por e-mail, com acompanhamento do envio.
- Aba E-mail com envio de teste.

## 1.6.8 - 2026-11-04 - Tela cheia
- Cabeçalho com a logo, botão Sair com ícone e tela cheia como página própria.

## 1.6.7 - 2026-11-04 - Embed mais rápido
- Serviço do Power BI compartilhado, pré-carga e liberação do que está parado.

## 1.6.6 - 2026-11-04 - Status de atualização
- A última atualização dos dados sai dos cartões e aparece numa tabela pelo menu da coleção.

## 1.6.5 - 2026-11-04 - Menos consultas ao Power BI
- A última atualização da coleção inteira vem numa requisição só.
- O token sem RLS é compartilhado e os caches são aquecidos.

## 1.6.4 - 2026-11-03 - Mais rápido
- Compressão gzip para JS, CSS e JSON e reaproveitamento das conexões com o Power BI.
- O campo vazio do tempo do Modo TV volta ao valor salvo.

## 1.6.3 - 2026-11-03 - Segurança do login
- Troca da biblioteca de JWT por uma sem vulnerabilidade conhecida.

## 1.6.2 - 2026-10-27 - Correção
- Correção para bases que ainda não tinham as novas opções do relatório.

## 1.6.1 - 2026-10-27 - Opções de exibição do relatório
- Opções para mostrar o painel de filtros e a barra de navegação de páginas.
- A coleção abre em blocos por padrão.

## 1.6.0 - 2026-10-27 - Coleção única
- Quem tem acesso a uma coleção só entra direto nela.

## 1.5.1 - 2026-10-27 - Ajustes visuais da busca
- Destaque da busca em azul e título legível no tema escuro.

## 1.5.0 - 2026-10-14 - Minha conta e busca melhor
- A própria pessoa troca o nome e a senha.
- Busca com ranking por relevância, coleções nos resultados e destaque sem acento.

## 1.4.0 - 2026-10-14 - Várias abas do relatório
- Seleção de várias abas do relatório, com lista suspensa e barra de abas.

## 1.3.0 - 2026-09-29 - Modo TV e filtros
- Modo TV com pausa, setas e barra de progresso, e botões para reordenar os relatórios.
- Filtro por nome nas listas de relatórios e de coleções, favoritos mais rápidos e abas guardadas na URL.

## 1.2.0 - 2026-09-29 - Sessão e embed mais estáveis
- Sessão que se renova sozinha e token de embed renovado antes de vencer, sem recarregar o relatório.
- Modo TV atualiza a playlist sozinho.
- Auditoria guarda o e-mail de quem agiu e a aba Atualizações ganha cache e trava contra duas atualizações.
- Várias correções de busca, datas e telas.

## 1.1.0 - 2026-09-29 - Identidade visual
- Identidade visual do BIHoster: favicon, logo padrão e páginas de erro.
- Escolha de abas específicas ao publicar um relatório.
- Correção na migração automática do banco para instalações existentes.

## 1.0.0 - 2026-09-28 - Primeira versão
- Portal self-hosted para hospedar relatórios do Power BI, com login, controle de acesso e relatórios incorporados sem exigir conta no Power BI.
