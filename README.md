# Concord

App de transmissão de tela a **60 fps** no estilo Discord: servidores, salas de voz, chat em tempo real, cargos e permissões. Você hospeda tudo.

## Funcionalidades

- **Transmissão de tela, janela ou aba**: 720p, 1080p, 1440p ou resolução nativa (até 4K) a 60 fps, com áudio do sistema/aba, modo *Fluidez* (jogos) ou *Nitidez* (texto) e codec H.264 (GPU), VP9, AV1 ou VP8.
- **Vários espectadores sem pesar seu upload**: o LiveKit (SFU) repassa o vídeo e usa simulcast, então quem tem conexão fraca recebe uma camada 720p.
- **Assistir sob demanda**, como no Discord: só baixa o vídeo de quem você clicar em "Assistir". Tem modo foco, tela cheia, volume da transmissão e estatísticas ao vivo (fps, resolução, Mbps, codec).
- **Voz**: microfone, ensurdecer, câmera, indicador de quem está falando, volume por pessoa, supressão de ruído, escolha de dispositivos e sons de entrada e saída.
- **Servidores e convites**: link com validade e limite de usos.
- **Canais de texto**: mensagens em tempo real, edição, exclusão, "digitando…", links e prévia de imagens.
- **Fóruns**: canais onde cada assunto vira um post com título, etiqueta (ideia, bug, feedback, pergunta), votos (+1) e respostas. A moderação marca o status (em análise, planejado, em andamento, feito, não vai rolar), fixa e tranca posts, e quem postou é avisado. Dá para ordenar por em alta, mais votados, recentes ou com atividade.
- **Modelo "Comunidade"**: ao criar um servidor, já vem com #anúncios e #boas-vindas (só a moderação escreve), os fóruns ideias, bugs, feedback e ajuda, chat e salas de voz.
- **Cargos e permissões em bits**: hierarquia, cor, exibição separada e sobrescritas por canal (permitir / herdar / negar). Também dá para criar canais privados.
- **Moderação**: silenciar na sala, encerrar transmissão, desconectar da sala e expulsar, respeitando a hierarquia de cargos.

## App desktop (Windows)

A pasta [desktop/](desktop/) tem o Concord para Windows, feito em Electron. Ele abre o mesmo servidor do site e acrescenta o que o navegador não consegue fazer:

- **Áudio da transmissão sem retorno de voz.** No navegador, o "áudio do sistema" captura tudo o que sai no PC, inclusive as vozes da sala, e quem assiste ouve a própria voz de volta. O app usa a captura **por processo** do Windows (WASAPI *process loopback*, a mesma técnica do Discord), com o capturador nativo [audio-capture.cpp](desktop/native/audio-capture.cpp):
  - ao transmitir a **tela**: todo o som do PC, **menos o do próprio Concord**;
  - ao transmitir uma **janela**: **só o som daquele programa** (por exemplo, só o jogo).
- **Seletor próprio** de telas e janelas, com miniaturas.

O áudio sem retorno exige **Windows 11**, ou Windows 10 a partir do build 20348.

O workflow [desktop.yml](.github/workflows/desktop.yml) compila o capturador, gera o instalador e o publica em `https://SEU-DOMINIO/downloads/Concord-Setup.exe`. No site aparece um botão de download na barra da esquerda. O instalador não é assinado digitalmente, então o Windows pode exibir o aviso do SmartScreen: clique em "Mais informações" e depois em "Executar assim mesmo".

**Atualizações assinadas.** O app se atualiza sozinho baixando o instalador novo de `<servidor>/downloads/`, mas só instala o que tem a assinatura do Concord: o CI assina a versão e o SHA-512 de cada instalador com uma chave Ed25519 (segredo `DESKTOP_UPDATE_KEY`), e o app confere com a chave pública que vai dentro dele ([desktop/update-key.pub](desktop/update-key.pub)). Assim, nem quem invadir a VPS nem uma página que troque o servidor do app consegue instalar um programa no PC das pessoas. Trocar de servidor no app também pede confirmação numa janela do Windows.

- **Guarde uma cópia da chave privada fora do GitHub** (num gerenciador de senhas). Sem ela não sai mais atualização: os apps instalados recusam qualquer outra chave, e cada pessoa teria que baixar o instalador de novo no site.
- Para trocar a chave (por exemplo, se vazou): gere um par novo, troque o `update-key.pub` e o segredo no mesmo PR. Quem tem o app instalado precisa reinstalar pelo site, porque a versão instalada só aceita a chave antiga.

## Na sala de voz

- **Mesa de sons:** cada servidor tem até 50 sons (MP3, OGG, WAV ou WEBM, até 15 segundos). Quem está na sala toca para todos ouvirem. Também dá para usar `/sound nome` no chat.
- **Efeitos de voz:** voz grossa, esquilo, robô, rádio, megafone, eco e caverna, aplicados no seu microfone.
- **Zoom na transmissão:** a rolagem do mouse aproxima onde está o cursor, e arrastar move a imagem.
- **Janela separada:** a live abre em outra janela, para levar a outro monitor e pôr em tela cheia.
- **Painel lateral** com o chat da sala e a lista de membros.

## Mais na sala e no chat

- **Reações flutuantes:** escolha um emoji no botão de coração e clique na tela. Uma rajada sobe a partir do ponto clicado, para todos da sala.
- **Minigames:** roleta, dado e cara ou coroa, pelo botão **+** do chat ou por `/roleta a, b, c`, `/dado 2d6` e `/moeda`. O servidor sorteia o resultado, então todo mundo vê a mesma roleta parar no mesmo lugar.
- **Figurinhas no chat:** importe packs do WhatsApp (arquivo `.wastickers`/`.zip` de apps como o Sticker Maker, ou as imagens soltas da pasta "WhatsApp Stickers" do Android e do "Salvar imagem" do WhatsApp Web) pelo botão de figurinha do chat. As animadas continuam animadas. Os packs são seus: valem em qualquer servidor e nas mensagens privadas, e quem recebe uma figurinha pode salvar o pack com um clique.
- **Mensagens privadas:** pelo botão de balão no topo da barra de servidores, ou por "Mensagem" no perfil de alguém de um servidor em comum.
- **Supressão de ruído por IA:** GTCRN (padrão, "IA natural": melhor preservação da voz nos testes com voz real), [DeepFilterNet 3](https://github.com/Rikorose/DeepFilterNet) ("IA máxima", com controle de intensidade; servido pelo próprio Concord) ou RNNoise, todas rodando no seu PC. Opcionais: portão de voz (sensibilidade automática ou manual, com medidor) e nivelador de volume depois da limpeza.
- **Trocar microfone, saída e câmera** pela setinha ao lado de cada ícone, na barra de baixo.
- **Atalhos de teclado** configuráveis em Configurações → Atalhos. Ctrl+K abre a busca rápida. No app desktop, silenciar e ensurdecer funcionam com o app em segundo plano.

## Comandos no chat

Digite `/` no campo de mensagem para ver a lista. Os comandos são `/nudge`, `/all`, `/me`, `/shrug`, `/sound`, `/nick`, `/status`, `/dnd`, `/online`, `/leave` e, para moderação, `/mute`, `/unmute`, `/disconnect` e `/kick`. Menções funcionam com `@usuario`, e `@todos` exige a permissão "Mencionar todos". Quem é mencionado recebe som e notificação.

## Atividades

O app desktop mostra para os outros **o jogo que você está jogando pela Steam** e **a música tocando no Spotify**, sem precisar de login: ele lê o registro da Steam e o título da janela do Spotify. Isso pode ser desligado em Configurações → Perfil. No site, dá para definir um **status personalizado**.

## Bots

Crie bots em **Configurações → Bots** e controle-os pela API com um token. Veja o guia em [docs/bots.md](docs/bots.md) e o exemplo pronto em [examples/bot](examples/bot).

## Esqueci minha senha

As contas não usam e-mail. Ao criar a conta, a pessoa recebe um **código de recuperação**, que aparece uma única vez. Com ele, dá para criar uma senha nova pela tela de login, em "Esqueci minha senha". Depois de usado, o código é trocado por outro. Também dá para gerar um código novo em Configurações → Conta. Se o código se perder, quem hospeda o Concord pode gerar uma senha temporária:

```bash
docker compose exec app node src/cli.ts reset-password <usuário>
docker compose exec app node src/cli.ts users   # lista as contas
```

## Chamar atenção

Inspirado no MSN. No perfil de alguém, o botão **Chamar atenção** faz a tela da pessoa tremer (no app desktop, a janela chacoalha), toca um som e mostra uma notificação do Windows. Para quem recebe, aparece um cartão com **"Ir até lá"** e **"Chamar de volta"**.

Para não incomodar:
- o status **Não perturbe** bloqueia os chamados, e quem tentou chamar é avisado;
- o **sininho** no perfil de uma pessoa silencia só ela, sem que ela saiba;
- dá para desligar a tremida, o som e a notificação separadamente, em Configurações → Notificações;
- cada pessoa só pode chamar a mesma pessoa uma vez a cada 15 segundos.

## Personalização

- **Perfil:** foto, cor do banner, "sobre mim" e **apelido por servidor**.
- **Aparência:** 7 temas, cor de destaque, **imagem de fundo** (com desfoque e escurecimento), tamanho da interface e **CSS personalizado**. Tudo fica salvo no perfil, então vale no navegador e no app desktop.
- **Servidor:** ícone com imagem, além dos cargos, cores e permissões.

Um tema é um conjunto de variáveis CSS (`--color-surface-0…4`, `--color-fg`, `--color-accent`…). Os temas prontos ficam em [client/src/lib/theme.ts](client/src/lib/theme.ts). Para criar um novo, basta adicionar outro item ali.

## Arquitetura

| Parte | Tecnologia |
|---|---|
| `client/` | React 19 + Vite + Tailwind 4 + `livekit-client` |
| `server/` | Node 24 (TypeScript nativo) + Express 5 + Socket.io + SQLite (`node:sqlite`) |
| `shared/` | Permissões compartilhadas entre cliente e servidor |
| Mídia | LiveKit Server (SFU WebRTC) |
| Deploy | Docker Compose + Caddy (HTTPS automático) |

## Testar localmente

Pré-requisito: Docker Desktop.

```bash
docker compose -f docker-compose.dev.yml up -d --build
```

Abra http://localhost:3000, crie uma conta e um servidor. Para simular outra pessoa, use uma janela anônima e entre pelo convite.

Vai contribuir? Veja o [guia de contribuição](CONTRIBUTING.md): desenvolvimento com recarga automática, convenções, checklist antes de subir e como funcionam o CI e o deploy.

## Hospedar na VPS

1. Aponte um domínio (registro **A**) para o IP da VPS.
2. Envie o projeto para a VPS (git ou scp) e rode:
   ```bash
   sudo ./deploy/setup.sh
   ```
   O script instala o Docker, gera os segredos no `.env`, libera as portas no `ufw` e sobe tudo.
3. Se o provedor tiver firewall no painel, libere as portas **80/tcp, 443/tcp, 7881/tcp e 7882/udp**.
4. Depois de criar as contas, coloque `ALLOW_REGISTRATION=false` no `.env` e rode `docker compose up -d` para fechar o cadastro.

**Servidor oficial da comunidade (opcional):** crie um servidor com o modelo "Comunidade", gere um convite que **nunca expira** e coloque o código em `COMMUNITY_INVITE=` no `.env` (ou na variável `COMMUNITY_INVITE` do repositório, para o CI/CD). O app passa a mostrar "Entrar na comunidade" para todo mundo, e a landing page ganha o botão.

**Selo de verificado (opcional):** escolha um servidor para ser a autoridade da instalação e coloque o `id` dele em `AUTHORITY_SERVER_ID=` no `.env`. Quem tiver o cargo **Administrador** nesse servidor passa a poder marcar qualquer servidor ou pessoa (de qualquer servidor, não só o próprio) como verificado, em Configurações do servidor → Visão geral, ou no perfil de alguém. Sem essa variável, a função fica desligada.

**Portal da equipe (opcional):** coloque os nomes de usuário de quem cuida da instalação em `ADMIN_USERS=` no `.env`, separados por vírgula (ex.: `ADMIN_USERS=hiago,fulano`), e rode `docker compose up -d`. Pelo CI/CD: `gh variable set ADMIN_USERS -b hiago,fulano` (vale no próximo deploy). Essas contas ganham "Portal da equipe" no menu do próprio perfil, que abre `/admin`. Lá ficam os custos mensais da instalação (cada fatura com o dia do vencimento e uma barra de quanto os Pix de apoio do mês já cobriram), os diagnósticos que as pessoas mandam pela janela de diagnóstico (com gráficos e os momentos marcados) e uma visão geral só de leitura: números da instalação, contas, servidores, cargos e membros. Mensagens, e-mails e senhas não aparecem. Os diagnósticos ficam em `data/diagnostics/`, fora de `/uploads`, e são apagados 90 dias depois de chegar. Sem a variável, o portal não existe para ninguém.

**Contratos de Mecenato:** duas pessoas que já apoiaram fecham um contrato pelo app (Configurações → Mecenato), de 1 a 30 dias. Quem tem mais apoio confirmado no total é o Mecenas e pode silenciar, ensurdecer, tirar da sala, trocar o apelido e a foto, e soltar um efeito de voz surpresa na outra pessoa, que se protege com o Escudo (3 h de saldo). Rescindir antes do prazo gera multa (R$ 25 + 10% do apoiado durante o contrato), paga pelo mesmo Pix. Regras em `shared/contracts.ts`, servidor em `server/src/contracts.ts`; a equipe acompanha tudo no portal (`/admin#contratos`). A antiga variável `MECENAS=quem>sobre_quem` não dá mais poderes: no primeiro início depois da atualização, ela vira um convite de renovação para as duas pessoas.

**Página do perfil: biblioteca da Steam (opcional):** com a chave, a página do perfil mostra a biblioteca da Steam de quem conectar a conta. Gere a chave em [steamcommunity.com/dev/apikey](https://steamcommunity.com/dev/apikey) (com o domínio do Concord) e coloque em `STEAM_API_KEY=`; o login da Steam volta para `PUBLIC_URL/api/steam/callback`. Pelo CI/CD: `gh secret set STEAM_API_KEY`. Sem a chave, a vitrine da Steam some.

**Recuperar a senha por e-mail (opcional):** crie uma conta no [Brevo](https://www.brevo.com), autentique o domínio (registros DKIM, DMARC e de verificação no DNS, em *Senders, Domains & Dedicated IPs → Domains*) e gere uma chave em *SMTP & API → API Keys*. No `.env`, coloque `BREVO_API_KEY=` e `MAIL_FROM=` (remetente no domínio autenticado, por exemplo `nao-responda@seudominio.com`). Pelo CI/CD: `gh secret set BREVO_API_KEY` e `gh variable set MAIL_FROM -b nao-responda@seudominio.com`. A pessoa cadastra o e-mail em Configurações → Conta (só vale depois do clique no link de confirmação) e passa a receber um link em "Esqueci minha senha". Sem a chave, a função não aparece no app.

**E-mail obrigatório e anti-robô:** com o Brevo configurado, toda conta com senha precisa de um e-mail confirmado (Gmail, Outlook/Hotmail, Yahoo ou iCloud; lista em `shared/email.ts`). O cadastro manda um código de 6 dígitos e a conta só nasce com ele; contas antigas sem e-mail cadastram um ao entrar. Quem entra pelo Google não é afetado. `REQUIRE_EMAIL=false` no `.env` desliga a exigência. O cadastro também tem limite por rede (IPv6 contado por bloco /64). Para o captcha da Cloudflare (Turnstile), crie um widget em *Cloudflare → Turnstile* para o seu domínio (modo "Managed") e configure `TURNSTILE_SITE_KEY` e `TURNSTILE_SECRET` (pelo CI/CD: `gh variable set TURNSTILE_SITE_KEY -b 0x...` e `gh secret set TURNSTILE_SECRET`). Sem as duas chaves, não há captcha.

Atualizar: `git pull && ./deploy/setup.sh` (com o mesmo `MODE` e `DOMAIN` da instalação). Os dados ficam em `./data/concord.db`. Para reiniciar à mão, use os arquivos do compose que o setup gravou em `.compose-files` (`docker compose $(cat .compose-files) up -d`): no modo túnel, um `docker compose up -d` sem o arquivo do túnel recria o Caddy errado e o site cai com 502.

### Console da VPS (`concord`)

O setup instala o comando `concord` (`deploy/concord.py`, Python sem dependências). Rode como root na VPS:

- **Visão geral:** app e site no ar, pessoas online, carga, memória, disco, containers com problema, último backup.
- **Segurança:** os bloqueios que os limites do Concord fizeram (senha errada, cadastro em massa, flood de mensagens, token de webhook errado), com IP, conta e até quando, ativos e dos últimos 7 dias; os IPs banidos no SSH pelo fail2ban (também instalado pelo setup: 5 senhas erradas em 10 min = 1 h de ban); senhas erradas e entradas no SSH; o que o firewall barrou.
- **Logs** do app, do Caddy, do LiveKit, do túnel e do sistema, com os erros em vermelho e a opção de seguir ao vivo.
- **Armazenamento:** disco, tamanho do banco, dos anexos e dos backups.
- **Ações** (todas pedem confirmação): reiniciar o app, subir tudo com os arquivos certos, backup agora, liberar um bloqueio, banir e desbanir IP no SSH, senha temporária, desligar o 2FA de uma conta, limpar imagens Docker antigas.

`concord status` mostra só a visão geral; `concord bloqueios`, só os bloqueios ativos. O console lê o app pela porta das métricas (`127.0.0.1:9464`, que não sai da VPS) com a chave de `data/.console-token`, criada pelo app.

### Backup e restauração

O servidor faz sozinho um backup do banco por dia, depois das 6h UTC, em `data/backups/concord-AAAA-MM-DD.db.gz`, e guarda os 7 mais novos. A cópia é feita com o app no ar e conferida (`integrity_check`) antes de ser guardada. No Grafana, `concord_backup_last_timestamp_seconds` mostra quando foi o último.

- Fazer um agora: `docker compose exec app node src/cli.ts backup`
- O deploy pelo CI também faz um logo antes de trocar a versão
- Mudar no `.env` (e rodar `docker compose up -d`): `BACKUP_KEEP=14` (quantos guardar; `0` desliga), `BACKUP_HOUR_UTC=6`

Esses ficam no mesmo disco da VPS: protegem de um erro no app ou num deploy, não de perder a VPS. Para isso, o backup de cada dia também vai para um bucket fora dela (Cloudflare R2, ou qualquer um compatível com S3):

1. No painel da Cloudflare, em **R2 → Create bucket**, crie um bucket (ex.: `concord-backups`). Em **Settings → Object lifecycle rules**, adicione uma regra que apaga objetos depois de 30 dias **só com o prefixo `db/`**. Sem o prefixo, ela apagaria também a cópia dos arquivos enviados (`uploads/`).
2. Em **R2 → Manage API tokens → Create API token**, escolha **Object Read & Write**, só nesse bucket. Guarde o *Access Key ID* e o *Secret Access Key*.
3. No `.env`: `BACKUP_S3_ENDPOINT=https://<id-da-conta>.r2.cloudflarestorage.com`, `BACKUP_S3_BUCKET=concord-backups`, `BACKUP_S3_ACCESS_KEY=` e `BACKUP_S3_SECRET=`. Pelo CI/CD: `gh variable set BACKUP_S3_ENDPOINT -b https://<id-da-conta>.r2.cloudflarestorage.com`, `gh variable set BACKUP_S3_BUCKET -b concord-backups`, `gh secret set BACKUP_S3_ACCESS_KEY` e `gh secret set BACKUP_S3_SECRET`.

O backup do banco vai para `db/` no bucket. Se o envio falhar, o servidor tenta de novo a cada meia hora, e `concord_backup_offsite_timestamp_seconds` mostra quando foi o último que chegou.

Os arquivos enviados pelas pessoas (`data/uploads/`) ficam espelhados em `uploads/`: a cada meia hora o servidor manda os novos e apaga do bucket os que foram apagados no app (`docker compose exec app node src/cli.ts sync-uploads` faz na hora). Para restaurar: `aws s3 sync s3://concord-backups/uploads/ data/uploads/ --endpoint-url <BACKUP_S3_ENDPOINT>`.

Todo dia às 9h30 UTC, o workflow **Conferir backup** baixa o backup mais novo do bucket, restaura, abre com a versão atual do servidor e confere se os arquivos usados no banco estão no bucket. Se o backup estiver velho, não abrir ou faltar arquivo, ele falha e o GitHub avisa por e-mail.

Para restaurar o banco:

```bash
docker compose stop app
# guarde o atual (com o -wal e o -shm, onde estão as escritas mais recentes), por via das dúvidas
mkdir -p data/antes-da-restauracao && mv data/concord.db* data/antes-da-restauracao/
gunzip -c data/backups/concord-2026-10-24.db.gz > data/concord.db
docker compose start app
```

### Dimensionamento

Cada espectador de uma transmissão 1080p60 recebe cerca de 6 a 9 Mbps **saindo da VPS**. Por exemplo, 5 pessoas assistindo usam uns 45 Mbps de upload da VPS. A CPU quase não pesa, porque o LiveKit não recodifica o vídeo.

## Monitoramento (Grafana)

O deploy sobe junto um monitoramento ao vivo em `https://SEU_DOMINIO/grafana` (usuário `admin`; a senha é gerada na VPS e fica no `.env`: `grep GRAFANA_ADMIN_PASSWORD /opt/concord/.env`).

- **Visão geral**: site no ar visto de fora, latência, online, em voz, transmissões, requisições/s, erros, CPU/RAM/disco.
- **VPS**: CPU por núcleo e por tipo, carga, memória, swap, disco (uso, leitura/escrita), rede, conexões.
- **Containers**: CPU, memória, disco e reinícios de cada container da VPS.
- **App e rede**: rotas da API (req/s e p95), eventos (mensagens, logins, uploads...), Socket.io, salas de voz, Node.js (event loop, heap), Caddy, túnel da Cloudflare, ping e disponibilidade.
- **Gargalos (teste de carga)**: para cada recurso, quanto está em uso e quanto tem processo *esperando* por ele (pressão do kernel), mais os sinais que deveriam ficar em zero (swap, OOM, UDP descartado, retransmissão TCP, perda de mídia). Mostra carga aplicada x tempo de resposta, disco (IOPS, latência, fila), rede contra a banda da VPS (escolha a banda no topo do painel), pacotes por segundo, conntrack e o LiveKit por dentro (salas, faixas, perda, NACK, RTT, jitter).

Para marcar um teste de carga nos gráficos, na VPS:

```bash
./deploy/monitoring/marcar.sh inicio "50 pessoas em voz"   # abre uma faixa sombreada
./deploy/monitoring/marcar.sh "subi para 100"              # marca um instante
./deploy/monitoring/marcar.sh fim                          # fecha a faixa
```

Para saber **o que no código** não aguenta a carga, o painel Gargalos tem a seção "Onde o app gasta o tempo": quanto cada consulta ao banco, evento do Socket.io e rota segura o servidor (o SQLite é síncrono, então uma consulta lenta trava todo mundo). O que passar de `SLOW_MS` (padrão 100 ms) vai para o log com o nome exato: `docker compose logs app | grep lento`. E, com a carga rodando, um perfil de CPU mostra função por função onde o tempo vai e quanto a thread do app ficou livre (folga):

```bash
./deploy/monitoring/perfil.sh 30   # resumo na tela; o .cpuprofile completo fica em data/perfis/
```

Coleta: Prometheus (a cada 10 s, guarda 15 dias), node-exporter, um coletor próprio do `docker stats` (`deploy/monitoring/docker-exporter.mjs`), blackbox (latência), as métricas do LiveKit (`127.0.0.1:16789`) e as do próprio app (`127.0.0.1:9464`). Tudo escuta só em `127.0.0.1`; o único acesso de fora é o Grafana, com login. Para desligar: `MONITORING=off ./deploy/setup.sh`. Os painéis são gerados por `python deploy/monitoring/dashboards.py`.

## Roadmap

Projetos planejados (com o contexto e as medições que levaram a eles) ficam em [docs/ROADMAP.md](docs/ROADMAP.md). O próximo grande: captura de tela nativa com NVENC, para transmitir jogos pesados a 60 fps.

## Observações

- Use Chrome ou Edge no PC para transmitir. Áudio do sistema funciona no Windows ao compartilhar a **tela inteira** ou uma **aba**; ao compartilhar uma janela só, o navegador não captura o áudio dela.
- Fora de `localhost`, o navegador exige HTTPS para capturar a tela (o Caddy já cuida disso).
- O nome de usuário é único. Quem cria o servidor é o dono e tem todas as permissões.

## CI/CD (GitHub Actions)

Todo push na branch `main` roda o pipeline [.github/workflows/ci-cd.yml](.github/workflows/ci-cd.yml):

1. **Testes:** checagem de tipos do servidor, build do cliente, build da imagem Docker e um **teste E2E com dois navegadores Chrome**. O teste confere que um participante ouve o outro e que a transmissão de tela chega a quem clica em "Assistir".
2. **Deploy:** se os testes passarem, envia o projeto para a VPS por SSH, roda `deploy/setup.sh` e confere o `/health` no domínio.

Pull requests rodam só os testes.

**Segurança:** o workflow [security.yml](.github/workflows/security.yml) roda em todo PR, em todo push na `main` e toda segunda-feira (CVE nova aparece sem ninguém mexer no código). Os resultados ficam na aba **Security → Code scanning** do repositório.

- **Trivy** monta a imagem Docker e procura vulnerabilidades conhecidas nos pacotes do Alpine e nas dependências npm que vão para produção. Falha quando acha uma falha `CRITICAL` ou `HIGH` que já tem versão corrigida. Também procura segredos esquecidos no repositório (falha se achar) e configuração arriscada no `Dockerfile` e nos `docker-compose*.yml` (só relata).
- **CodeQL** lê o código do servidor, do cliente e do desktop atrás de falhas como injeção, XSS e path traversal, e confere os próprios workflows.
- O **Dependabot** ([dependabot.yml](.github/dependabot.yml)) abre os PRs que atualizam as dependências e a imagem base.

Para rodar o Trivy localmente: `docker build -t concord-app:scan . && docker run --rm -v /var/run/docker.sock:/var/run/docker.sock aquasec/trivy:0.76.1 image --severity CRITICAL,HIGH --ignore-unfixed concord-app:scan`.

**Configuração (uma vez):** `powershell -ExecutionPolicy Bypass -File .\deploy\setup-cicd.ps1`. O script cria uma chave SSH só para o deploy, instala essa chave na VPS e cadastra os secrets e as variáveis do repositório.

Para rodar o E2E localmente:

```bash
docker build -t concord-app:test . && docker compose -f tests/e2e/docker-compose.yml run --rm pw
```
