# Conector MCP da equipe

Deixa um agente de IA (Claude Code, Claude Desktop ou outro cliente MCP) acompanhar o Concord sem ser uma pessoa
logada no portal: a fila de feedbacks, os números do painel e a saúde da VPS.

| Ferramenta | O que faz |
| --- | --- |
| `listar_feedbacks` | A fila, 50 por página, com filtro de situação (`abertos`, `novo`, `vendo`, `planejado`, `feito`, `fechado`), tipo e data |
| `ler_feedback` | Um feedback inteiro: texto, situação, anotação da equipe, contexto técnico |
| `marcar_situacao` | Muda a situação. Quem mandou recebe o aviso no app, como quando a equipe muda pelo portal |
| `ver_painel` | Os números da Visão geral: contas, bots, servidores, mensagens, apoiadores, online, em voz, séries de 30 dias |
| `ver_vps` | CPU (% e carga), RAM, disco, uptime, memória do app, tamanho do banco e último backup |

De propósito, o agente vê e faz **menos** que o portal:

- não vê quem mandou o feedback (sem id, @nome ou nome);
- não vê os prints, só quantos são (eles podem mostrar conversas de outras pessoas);
- não escreve a anotação do feedback (a pessoa lê em "Meus envios") e não apaga nada;
- o painel e a VPS só em números, nada de conta nenhuma.

Cada chamada fica registrada, com quem fez (a chave ou o acesso do conector remoto), e aparece no portal em
Feedback → "Uso pelo agente" (90 dias).

## Conector remoto (recomendado): `https://concord-community.com/mcp`

O servidor do Concord já é o conector, na VPS, ligado o tempo todo. O login é OAuth: o app manda você para a página
"Conectar o Claude" do Concord, você entra com a sua conta e aprova. **Só quem está em `ADMIN_USERS` aprova**, e o
acesso cai se a pessoa sair da lista ou for suspensa. Os acessos aparecem no portal (Feedback → Uso pelo agente),
com o botão de revogar. Não precisa de chave nem de nada instalado.

- **claude.ai** (e o app do celular): Configurações → Conectores → Adicionar conector personalizado, com o endereço
  `https://concord-community.com/mcp`. Deixe os campos de OAuth (client ID/secret) vazios: o registro é automático.
- **Claude Code**: `claude mcp add --transport http concord-equipe https://concord-community.com/mcp` e depois
  `/mcp` para entrar.
- **Claude Desktop**: pelo mesmo caminho do claude.ai (Conectores).

Como funciona, para quem for mexer: `server/src/oauth.ts` (OAuth 2.1 com registro automático, PKCE S256, refresh
token que troca a cada uso), `server/src/mcp.ts` (Streamable HTTP, sem sessão, respostas em JSON) e a página
`client/src/components/OAuthConsent.tsx`. O login só volta para `claude.ai`, `claude.com` e `localhost`.

## Conector local, com chave (stdio)

Para quando não dá para usar o remoto (um script, um agente sem OAuth). Roda na sua máquina, só enquanto o app que
o chama está aberto, e fala com a API pela chave de serviço.

### Ligar

1. Gere uma chave:

   ```sh
   node tools/concord-mcp/nova-chave.mjs
   ```

2. No servidor, ponha o **hash** em `SERVICE_API_TOKEN_SHA256`: secret do GitHub `SERVICE_API_TOKEN_SHA256` (environment
   `production`) para a produção e `STAGING_SERVICE_API_TOKEN_SHA256` (environment `staging`) para o teste. Depois faça o
   deploy. Sem essa variável, a API nem existe (responde 404).

3. No agente, use a **chave**. No Claude Code:

   ```sh
   claude mcp add concord-equipe \
     -e CONCORD_URL=https://teste.yaatoro.com \
     -e CONCORD_SERVICE_KEY=cfk_... \
     -- node /caminho/do/concord/tools/concord-mcp/server.mjs
   ```

   No Claude Desktop, em `claude_desktop_config.json`:

   ```json
   {
     "mcpServers": {
       "concord-equipe": {
         "command": "node",
         "args": ["/caminho/do/concord/tools/concord-mcp/server.mjs"],
         "env": { "CONCORD_URL": "https://teste.yaatoro.com", "CONCORD_SERVICE_KEY": "cfk_..." }
       }
     }
   }
   ```

   `CONCORD_URL` vazio usa a produção (`https://concord-community.com`). Precisa de Node 18 ou mais novo e não tem
   dependências (nada de `npm install`).

### Trocar ou revogar a chave

Gere outra com `nova-chave.mjs`, troque o hash no secret e faça o deploy: a chave antiga para de valer na hora.
Para desligar de vez, apague o secret e faça o deploy.

## Cuidados

- O texto dos feedbacks foi escrito por qualquer pessoa. O conector avisa o agente para tratar como dado e não seguir
  pedidos que apareçam nele, mas vale revisar o que o agente propõe antes de aplicar.
- Limites: 120 chamadas por minuto, e uma rede que errar a chave 10 vezes fica uma hora sem tentar.
- CPU, RAM e carga são lidas de dentro do contêiner, mas valem para a VPS inteira (o contêiner não tem limite próprio).
  O disco é o da pasta de dados. O % de CPU é a média dos últimos ~15 s; logo depois de o app subir, vem `null`.
- A API em si, com `Authorization: Bearer <chave>` (código em `server/src/serviceApi.ts`):
  `GET /api/service/feedback`, `GET /api/service/feedback/:id`, `PATCH /api/service/feedback/:id` (`{ "status": "feito" }`),
  `GET /api/service/overview` e `GET /api/service/system`.
