#!/usr/bin/env bash
# Instalação do Concord numa VPS Linux (Ubuntu/Debian). Rode na raiz do projeto:
#   ./deploy/setup.sh                                   -> modo direto (Caddy + Let's Encrypt)
#   MODE=tunnel DOMAIN=concord.seudominio.com ./deploy/setup.sh  -> via Cloudflare Tunnel (cloudflared)
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${MODE:-direct}"
TUNNEL_NAME="${TUNNEL_NAME:-concord}"
PROXY_PORT="${PROXY_PORT:-8090}"

if ! command -v docker >/dev/null 2>&1; then
  echo ">> Instalando Docker..."
  curl -fsSL https://get.docker.com | sh
fi

if [ ! -f .env ]; then
  DOMAIN="${DOMAIN:-}"
  [ -z "$DOMAIN" ] && read -rp "Domínio (ex.: concord.seudominio.com): " DOMAIN
  cat > .env <<EOF
DOMAIN=${DOMAIN}
JWT_SECRET=$(openssl rand -hex 32)
LIVEKIT_API_KEY=concord
LIVEKIT_API_SECRET=$(openssl rand -hex 32)
ALLOW_REGISTRATION=true
EOF
  echo ">> .env criado."
elif [ -n "${DOMAIN:-}" ]; then
  sed -i "s|^DOMAIN=.*|DOMAIN=${DOMAIN}|" .env
fi
DOMAIN="$(grep ^DOMAIN= .env | cut -d= -f2)"

# Login com Google: o ID do cliente vem da variável do CI; o secret chega por um arquivo temporário
# (.google.env, escrito pelo CI via stdin) para não aparecer em linha de comando nem em log.
upsert_env() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }
# GOOGLE_CLIENT_ID=off desliga o login com Google (o Concord de testes, sem um cliente OAuth próprio)
if [ "${GOOGLE_CLIENT_ID:-}" = "off" ]; then
  sed -i '/^GOOGLE_CLIENT_ID=/d; /^GOOGLE_CLIENT_SECRET=/d' .env
  rm -f .google.env
  GOOGLE_CLIENT_ID=""
fi
if [ -n "${GOOGLE_CLIENT_ID:-}" ]; then
  if printf '%s' "$GOOGLE_CLIENT_ID" | grep -qE '^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$'; then
    upsert_env GOOGLE_CLIENT_ID "$GOOGLE_CLIENT_ID"
  else
    echo "!! GOOGLE_CLIENT_ID com formato inesperado; ignorado." >&2
  fi
fi
if [ -f .google.env ]; then
  GSECRET="$(grep '^GOOGLE_CLIENT_SECRET=' .google.env | cut -d= -f2-)"
  if printf '%s' "$GSECRET" | grep -qE '^[A-Za-z0-9_-]{10,100}$'; then upsert_env GOOGLE_CLIENT_SECRET "$GSECRET"; fi
  rm -f .google.env
  unset GSECRET
fi
# E-mail de recuperação (Brevo): o remetente vem da variável do CI; a chave chega por .brevo.env, como o secret do Google
if [ -n "${MAIL_FROM:-}" ]; then
  if printf '%s' "$MAIL_FROM" | grep -qE '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'; then
    upsert_env MAIL_FROM "$MAIL_FROM"
  else
    echo "!! MAIL_FROM com formato inesperado; ignorado." >&2
  fi
fi
if [ -f .brevo.env ]; then
  BKEY="$(grep '^BREVO_API_KEY=' .brevo.env | cut -d= -f2-)"
  if printf '%s' "$BKEY" | grep -qE '^xkeysib-[A-Za-z0-9-]{20,200}$'; then upsert_env BREVO_API_KEY "$BKEY"; else echo "!! BREVO_API_KEY com formato inesperado; ignorada." >&2; fi
  rm -f .brevo.env
  unset BKEY
fi
# chave da biblioteca da Steam (página do perfil): chega por .integrations.env, como o secret do Brevo
if [ -f .integrations.env ]; then
  for KEY in STEAM_API_KEY; do
    VAL="$(grep "^$KEY=" .integrations.env | cut -d= -f2-)"
    [ -z "$VAL" ] && continue
    if printf '%s' "$VAL" | grep -qE '^[A-Fa-f0-9]{32}$'; then upsert_env "$KEY" "$VAL"; else echo "!! $KEY com formato inesperado; ignorada." >&2; fi
  done
  rm -f .integrations.env
  unset VAL
fi
# captcha do cadastro (Cloudflare Turnstile): a chave pública vem da variável do CI; a secreta, por .turnstile.env
if [ -n "${TURNSTILE_SITE_KEY:-}" ]; then
  if printf '%s' "$TURNSTILE_SITE_KEY" | grep -qE '^0x[A-Za-z0-9_-]{10,100}$'; then upsert_env TURNSTILE_SITE_KEY "$TURNSTILE_SITE_KEY"; else echo "!! TURNSTILE_SITE_KEY com formato inesperado; ignorada." >&2; fi
fi
if [ -f .turnstile.env ]; then
  TKEY="$(grep '^TURNSTILE_SECRET=' .turnstile.env | cut -d= -f2-)"
  if printf '%s' "$TKEY" | grep -qE '^0x[A-Za-z0-9_-]{10,100}$'; then upsert_env TURNSTILE_SECRET "$TKEY"; else echo "!! TURNSTILE_SECRET com formato inesperado; ignorada." >&2; fi
  rm -f .turnstile.env
  unset TKEY
fi
# backups fora da VPS (bucket do Cloudflare R2): endereço e bucket vêm das variáveis do CI; a chave, por .backup.env
if [ -n "${BACKUP_S3_ENDPOINT:-}" ]; then
  if printf '%s' "$BACKUP_S3_ENDPOINT" | grep -qE '^https://[A-Za-z0-9.-]+(:[0-9]+)?$'; then upsert_env BACKUP_S3_ENDPOINT "$BACKUP_S3_ENDPOINT"; else echo "!! BACKUP_S3_ENDPOINT com formato inesperado (use https://<conta>.r2.cloudflarestorage.com); ignorado." >&2; fi
fi
if [ -n "${BACKUP_S3_BUCKET:-}" ]; then
  if printf '%s' "$BACKUP_S3_BUCKET" | grep -qE '^[a-z0-9][a-z0-9.-]{1,62}$'; then upsert_env BACKUP_S3_BUCKET "$BACKUP_S3_BUCKET"; else echo "!! BACKUP_S3_BUCKET com formato inesperado; ignorado." >&2; fi
fi
if [ -f .backup.env ]; then
  for KEY in BACKUP_S3_ACCESS_KEY BACKUP_S3_SECRET; do
    VAL="$(grep "^$KEY=" .backup.env | cut -d= -f2-)"
    [ -z "$VAL" ] && continue
    if printf '%s' "$VAL" | grep -qE '^[A-Za-z0-9/+=]{16,128}$'; then upsert_env "$KEY" "$VAL"; else echo "!! $KEY com formato inesperado; ignorada." >&2; fi
  done
  rm -f .backup.env
  unset VAL
fi
chmod 600 .env

# Convite do servidor oficial da comunidade (o app mostra "Entrar na comunidade"). Vem da variável do CI.
if [ -n "${COMMUNITY_INVITE:-}" ]; then
  if ! printf '%s' "$COMMUNITY_INVITE" | grep -qE '^[A-Za-z0-9_-]{4,64}$'; then
    echo ">> COMMUNITY_INVITE inválido (use só o código do convite)." >&2
  elif grep -q '^COMMUNITY_INVITE=' .env; then
    sed -i "s|^COMMUNITY_INVITE=.*|COMMUNITY_INVITE=${COMMUNITY_INVITE}|" .env
  else
    echo "COMMUNITY_INVITE=${COMMUNITY_INVITE}" >> .env
  fi
fi

# Quem entra no portal da equipe (/admin): nomes de usuário separados por vírgula. Vem da variável do CI.
if [ -n "${ADMIN_USERS:-}" ]; then
  if printf '%s' "$ADMIN_USERS" | grep -qE '^[A-Za-z0-9_.,@ ]{1,500}$'; then
    upsert_env ADMIN_USERS "$ADMIN_USERS"
  else
    echo "!! ADMIN_USERS com formato inesperado (use: usuario1,usuario2); ignorado." >&2
  fi
fi

# Chave de serviço da equipe (o agente de IA, ver tools/concord-mcp): só o SHA-256 dela, de um secret.
# Vazio desliga a API (a chave antiga para de valer).
if [ -n "${SERVICE_API_TOKEN_SHA256+x}" ]; then
  if printf '%s' "$SERVICE_API_TOKEN_SHA256" | grep -qE '^([0-9a-fA-F]{64})?$'; then
    upsert_env SERVICE_API_TOKEN_SHA256 "$SERVICE_API_TOKEN_SHA256"
  else
    echo "!! SERVICE_API_TOKEN_SHA256 com formato inesperado (64 caracteres hex, de nova-chave.mjs); ignorado." >&2
  fi
fi

# Mecenato de cortesia (testers, gravação dos vídeos): nomes de usuário separados por vírgula, sem apoio por Pix.
# Vazio apaga a lista. O portal /admin também libera conta por conta.
if [ -n "${MECENATO_COURTESY+x}" ]; then
  if printf '%s' "$MECENATO_COURTESY" | grep -qE '^[A-Za-z0-9_.,@ ]{0,1000}$'; then
    upsert_env MECENATO_COURTESY "$MECENATO_COURTESY"
  else
    echo "!! MECENATO_COURTESY com formato inesperado (use: usuario1,usuario2); ignorado." >&2
  fi
fi

# Concord de testes (homologação, ver deploy/STAGING.md): STAGING=true troca a logo, põe a faixa no app, tira dos
# buscadores e só deixa entrar quem está em STAGING_USERS (nomes de usuário separados por vírgula) ou em ADMIN_USERS.
if [ -n "${STAGING:-}" ]; then
  if [ "$STAGING" = "true" ] || [ "$STAGING" = "false" ]; then
    upsert_env STAGING "$STAGING"
    # no teste, o cadastro dispensa o e-mail: a lista de acesso já barra quem não foi liberado, e assim dá para
    # criar contas de teste sem uma caixa de e-mail para cada uma
    [ "$STAGING" = "true" ] && upsert_env MAIL_FROM_NAME "Concord Teste" && upsert_env REQUIRE_EMAIL false
  else
    echo "!! STAGING deve ser true ou false; ignorado." >&2
  fi
fi
if [ -n "${STAGING_USERS:-}" ]; then
  if printf '%s' "$STAGING_USERS" | grep -qE '^[A-Za-z0-9_.,@ ]{1,2000}$'; then
    upsert_env STAGING_USERS "$STAGING_USERS"
  else
    echo "!! STAGING_USERS com formato inesperado (use: usuario1,usuario2); ignorado." >&2
  fi
fi

# Dupla antiga de Mecenas: "quem>sobre-quem". Vem da variável do CI. Só serve para criar, uma vez, o convite
# de renovação de contrato dessa dupla (ver server/src/contracts.ts#migrateLegacyPair).
if [ -n "${MECENAS:-}" ]; then
  if printf '%s' "$MECENAS" | grep -qE '^@?[A-Za-z0-9_.]{3,32}>@?[A-Za-z0-9_.]{3,32}$'; then
    upsert_env MECENAS "$MECENAS"
  else
    echo "!! MECENAS com formato inesperado (use: usuario>outro_usuario); ignorado." >&2
  fi
fi

# Gravar a sala: ids dos servidores onde a gravação está liberada (separados por vírgula). Vem da variável do CI.
# Vazio no CI não mexe no que já está no .env; "*" libera em todos.
if [ -n "${RECORDING_SERVERS:-}" ]; then
  if printf '%s' "$RECORDING_SERVERS" | grep -qE '^[A-Za-z0-9,* -]{1,2000}$'; then
    upsert_env RECORDING_SERVERS "$RECORDING_SERVERS"
  else
    echo "!! RECORDING_SERVERS com formato inesperado (use: id1,id2); ignorado." >&2
  fi
fi

# Praça do servidor: ids dos servidores onde ela abre (separados por vírgula). Vem da variável do CI.
# Vazio no CI não mexe no que já está no .env; "*" abre em todos.
if [ -n "${PLAZA_SERVERS:-}" ]; then
  if printf '%s' "$PLAZA_SERVERS" | grep -qE '^[A-Za-z0-9,* -]{1,2000}$'; then
    upsert_env PLAZA_SERVERS "$PLAZA_SERVERS"
  else
    echo "!! PLAZA_SERVERS com formato inesperado (use: id1,id2); ignorado." >&2
  fi
fi

# Sala de estudo (canal 'study'): ids dos servidores onde ela abre, como a Praça. Vem da variável do CI.
if [ -n "${STUDY_SERVERS:-}" ]; then
  if printf '%s' "$STUDY_SERVERS" | grep -qE '^[A-Za-z0-9,* -]{1,2000}$'; then
    upsert_env STUDY_SERVERS "$STUDY_SERVERS"
  else
    echo "!! STUDY_SERVERS com formato inesperado (use: id1,id2); ignorado." >&2
  fi
fi

# Limite de e-mails por dia do plano do Brevo (o painel /admin avisa quando estiver perto). Vazio = 300 (o grátis).
if [ -n "${MAIL_DAILY_LIMIT:-}" ]; then
  if printf '%s' "$MAIL_DAILY_LIMIT" | grep -qE '^[0-9]{1,9}$'; then
    upsert_env MAIL_DAILY_LIMIT "$MAIL_DAILY_LIMIT"
  else
    echo "!! MAIL_DAILY_LIMIT tem que ser um número; ignorado." >&2
  fi
fi

# senha do Grafana: gerada aqui na VPS e nunca impressa (os logs do CI são públicos)
if ! grep -q '^GRAFANA_ADMIN_PASSWORD=' .env; then
  echo "GRAFANA_ADMIN_PASSWORD=$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-24)" >> .env
  echo ">> Senha do Grafana criada no .env (veja com: grep GRAFANA_ADMIN_PASSWORD $(pwd)/.env)"
fi

COMPOSE=(docker compose)
if [ "$MODE" = "tunnel" ]; then
  COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.tunnel.yml)

  if ! command -v cloudflared >/dev/null 2>&1; then
    echo ">> Instalando cloudflared..."
    ARCH="$(dpkg --print-architecture)"
    curl -fsSL -o /tmp/cloudflared.deb "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${ARCH}.deb"
    dpkg -i /tmp/cloudflared.deb
  fi

  if ss -ltnH "sport = :${PROXY_PORT}" | grep -q . && ! docker ps --format '{{.Names}}' | grep -q caddy; then
    echo "!! A porta ${PROXY_PORT} já está em uso. Rode de novo com PROXY_PORT=<outra porta> e ajuste deploy/Caddyfile.tunnel."
    exit 1
  fi

  if [ ! -f "$HOME/.cloudflared/cert.pem" ]; then
    # no CI não tem ninguém para abrir o link (e o log é público): o login na Cloudflare é feito uma vez, à mão
    if [ ! -t 0 ]; then
      echo "!! Esta VPS ainda não entrou na Cloudflare. Rode uma vez, por SSH: cloudflared tunnel login" >&2
      exit 1
    fi
    echo
    echo ">> Abra o link abaixo no seu navegador, entre na Cloudflare e escolha o domínio:"
    cloudflared tunnel login
  fi

  CONFIG=/etc/cloudflared/config.yml
  RULE="  - hostname: ${DOMAIN}
    service: http://127.0.0.1:${PROXY_PORT}"

  if [ -f "$CONFIG" ] && grep -q '^tunnel:' "$CONFIG"; then
    # Já existe um túnel rodando nesta VPS: reaproveita e só acrescenta a regra do Concord.
    TUNNEL_ID="$(grep '^tunnel:' "$CONFIG" | awk '{print $2}')"
    echo ">> Reaproveitando o túnel existente ($TUNNEL_ID)"
    if grep -qE "hostname:[[:space:]]*${DOMAIN}[[:space:]]*$" "$CONFIG"; then
      echo ">> A regra para ${DOMAIN} já existe no $CONFIG"
      TUNNEL_UNCHANGED=1
    else
      BACKUP="${CONFIG}.bak-$(date +%Y%m%d%H%M%S)"
      cp "$CONFIG" "$BACKUP"
      echo ">> Backup do config: $BACKUP"
      # insere a regra antes da regra final (http_status:404)
      awk -v rule="$RULE" '/^[[:space:]]*- service: http_status:404/ && !done { print rule; done=1 } { print }' "$BACKUP" > "$CONFIG"
      if ! cloudflared tunnel --config "$CONFIG" ingress validate; then
        echo "!! Config inválido, restaurando o backup."
        cp "$BACKUP" "$CONFIG"
        exit 1
      fi
    fi
  else
    if ! cloudflared tunnel info "$TUNNEL_NAME" >/dev/null 2>&1; then
      cloudflared tunnel create "$TUNNEL_NAME"
    fi
    TUNNEL_ID="$(cloudflared tunnel list --name "$TUNNEL_NAME" --output json | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)"
    mkdir -p /etc/cloudflared
    cat > "$CONFIG" <<EOF
tunnel: ${TUNNEL_ID}
credentials-file: ${HOME}/.cloudflared/${TUNNEL_ID}.json
ingress:
${RULE}
  - service: http_status:404
EOF
  fi

  echo ">> Criando o subdomínio $DOMAIN na Cloudflare..."
  # O login da VPS na Cloudflare vale para um domínio só. Com um subdomínio de outro domínio da conta, o
  # cloudflared não falha: cria "DOMINIO.dominio-do-login", que não serve. Aí o CNAME é criado à mão.
  ROUTE_OUT="$(cloudflared tunnel route dns --overwrite-dns "$TUNNEL_ID" "$DOMAIN" 2>&1)" || true
  echo "$ROUTE_OUT"
  if ! printf '%s' "$ROUTE_OUT" | grep -qF -e "CNAME $DOMAIN which" -e "INF $DOMAIN is already"; then
    echo "!! O DNS de $DOMAIN não foi criado (o login desta VPS na Cloudflare é de outro domínio)." >&2
    echo "!! No painel da Cloudflare, crie um CNAME com proxy: $DOMAIN -> ${TUNNEL_ID}.cfargotunnel.com" >&2
    echo "!! E apague o registro errado que aparecer acima, se houver." >&2
  fi

  if [ "${TUNNEL_UNCHANGED:-0}" = 1 ]; then
    echo ">> Túnel sem alterações, não precisa reiniciar."
  elif systemctl list-unit-files | grep -q '^cloudflared.service'; then
    systemctl restart cloudflared
  else
    cloudflared service install
  fi
fi

# Firewall: tudo fechado na entrada, menos SSH e a mídia do LiveKit (WebRTC vai direto do navegador
# para a VPS, não passa pelo proxy da Cloudflare). No modo túnel o site não precisa de porta nenhuma:
# o cloudflared é quem abre a conexão para fora. No modo direto, 80/443 só aceitam os IPs da Cloudflare.
# FIREWALL=off pula esta parte (quem já cuida do firewall de outro jeito).
if [ "${FIREWALL:-on}" != "off" ]; then
  command -v ufw >/dev/null 2>&1 || { apt-get update -qq && apt-get install -y -qq ufw >/dev/null; }
  echo ">> Configurando o firewall (ufw)..."
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  # SSH primeiro: sem isso, ligar o ufw trancaria o próprio deploy do lado de fora
  SSH_PORT="$(ss -ltnpH 2>/dev/null | awk '/sshd/ {split($4, a, ":"); print a[length(a)]; exit}')"
  ufw allow "${SSH_PORT:-22}/tcp" >/dev/null
  ufw allow 7881/tcp >/dev/null
  ufw allow 7882/udp >/dev/null
  # 7880 (sinalização/API do LiveKit) e 3000 (app): só pelo proxy local, nunca de fora; 16789 (métricas do LiveKit): só local
  for p in 80 443 3000 7880 16789; do
    ufw delete allow "$p/tcp" >/dev/null 2>&1 || true
  done
  ufw deny 7880/tcp >/dev/null
  ufw deny 16789/tcp >/dev/null
  if [ "$MODE" != "tunnel" ]; then
    # lista oficial da Cloudflare; regras antigas com o comentário "cloudflare" são trocadas pelas atuais
    CF_IPS="$(curl -fsS --max-time 15 https://www.cloudflare.com/ips-v4; echo; curl -fsS --max-time 15 https://www.cloudflare.com/ips-v6)"
    if [ -n "$(printf '%s' "$CF_IPS" | tr -d '[:space:]')" ]; then
      while ufw status numbered | grep -q 'cloudflare'; do
        n="$(ufw status numbered | grep 'cloudflare' | head -1 | sed -E 's/^\[ *([0-9]+)\].*/\1/')"
        yes | ufw delete "$n" >/dev/null
      done
      for ip in $CF_IPS; do
        ufw allow proto tcp from "$ip" to any port 80,443 comment cloudflare >/dev/null
      done
    else
      echo "!! Não consegui baixar a lista de IPs da Cloudflare; mantendo 80/443 fechadas por enquanto." >&2
    fi
  fi
  ufw --force enable >/dev/null
  echo ">> Firewall ativo: liberadas ${SSH_PORT:-22}/tcp (SSH), 7881/tcp e 7882/udp (mídia)$([ "$MODE" != "tunnel" ] && echo ' e 80/443 só para a Cloudflare')."
fi

if [ -z "$("${COMPOSE[@]}" ps -q 2>/dev/null)" ]; then
  BUSY=""
  for p in 3000 7880 7881 16789; do ss -ltnH "sport = :$p" | grep -q . && BUSY="$BUSY $p/tcp"; done
  ss -lunH "sport = :7882" | grep -q . && BUSY="$BUSY 7882/udp"
  if [ -n "$BUSY" ]; then
    echo "!! Portas já em uso por outro serviço:$BUSY"
    echo "!! Veja quem está usando com: ss -ltnup | grep -E ':(3000|7880|7881|7882|16789)'"
    exit 1
  fi
fi

# ---- monitoramento (Prometheus + Grafana em https://DOMINIO/grafana). MONITORING=off desliga.
if [ "${MONITORING:-on}" != "off" ]; then
  MON_PORTS="19090 19100 19323 19115 13001"
  if ! docker ps --format '{{.Names}}' | grep -q -- '-prometheus-'; then
    BUSY=""
    for p in $MON_PORTS; do ss -ltnH "sport = :$p" | grep -q . && BUSY="$BUSY $p"; done
    if [ -n "$BUSY" ]; then
      echo "!! Monitoramento não instalado: portas já em uso por outro serviço:$BUSY"
      MONITORING=off
    fi
  fi
fi
if [ "${MONITORING:-on}" != "off" ]; then
  sed "s|__DOMAIN__|${DOMAIN}|g" deploy/monitoring/prometheus.yml.tmpl > deploy/monitoring/prometheus.yml
  COMPOSE+=(-f docker-compose.monitoring.yml)
fi
# os arquivos do compose desta instalação, para o comando concord (e quem reiniciar à mão) usar os mesmos:
# um "docker compose up -d" sem o arquivo do túnel recria o Caddy errado e o site cai com 502
printf '%s\n' "${COMPOSE[@]:2}" > .compose-files

# ---- console da VPS (comando concord, deploy/concord.py) e fail2ban no SSH. No Concord de testes (VPS
# compartilhada com outras coisas) não: lá a máquina não é só nossa.
if [ "${STAGING:-false}" != "true" ]; then
  if ! command -v fail2ban-client >/dev/null 2>&1; then
    echo ">> Instalando o fail2ban (bane por 1 h quem erra a senha do SSH 5 vezes)..."
    { apt-get update -qq && apt-get install -y -qq fail2ban >/dev/null; } || echo "!! O fail2ban não instalou; seguindo sem ele." >&2
  fi
  if command -v fail2ban-client >/dev/null 2>&1; then
    mkdir -p /etc/fail2ban/jail.d
    cat > /etc/fail2ban/jail.d/concord.local <<'JAIL'
[sshd]
enabled = true
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
ignoreip = 127.0.0.1/8 ::1
JAIL
    systemctl enable fail2ban >/dev/null 2>&1 || true
    systemctl restart fail2ban >/dev/null 2>&1 || echo "!! O fail2ban não subiu: veja journalctl -u fail2ban" >&2
  fi
  command -v python3 >/dev/null 2>&1 || apt-get install -y -qq python3-minimal >/dev/null || true
  chmod +x deploy/concord.py
  ln -sf "$(pwd)/deploy/concord.py" /usr/local/bin/concord
fi

mkdir -p data
# O app roda como o usuário "node" (uid 1000, ver Dockerfile): os dados precisam ser dele. Para o app antes de
# trocar o dono, senão a versão antiga (root) ainda cria arquivos do banco (-wal, -shm) que a nova não abre.
"${COMPOSE[@]}" build
"${COMPOSE[@]}" stop app >/dev/null 2>&1 || true
find data ! -user 1000 -exec chown -h 1000:1000 {} +
"${COMPOSE[@]}" up -d --remove-orphans
# recarrega o Caddyfile caso ele tenha mudado (o compose não detecta mudança no arquivo montado)
"${COMPOSE[@]}" restart caddy
# o LiveKit só lê a configuração ao iniciar: reinicia só se ela mudou (derruba as chamadas por alguns segundos)
LK_SUM="$(sha256sum deploy/livekit.yaml | cut -d' ' -f1)"
if [ "$(cat data/.livekit.sha 2>/dev/null)" != "$LK_SUM" ]; then
  echo ">> Configuração do LiveKit mudou: reiniciando o LiveKit"
  "${COMPOSE[@]}" restart livekit
  echo "$LK_SUM" > data/.livekit.sha
fi
echo
if [ "${MONITORING:-on}" != "off" ]; then
  # recarrega a configuração do Prometheus (alvos novos) sem perder o histórico
  "${COMPOSE[@]}" kill -s SIGHUP prometheus >/dev/null 2>&1 || true
fi
echo ">> Pronto! Acesse https://${DOMAIN}"
if [ "${MONITORING:-on}" != "off" ]; then
  echo ">> Monitoramento: https://${DOMAIN}/grafana  (usuário: admin; senha: grep GRAFANA_ADMIN_PASSWORD $(pwd)/.env)"
fi
if [ "$MODE" = "tunnel" ]; then
  echo ">> Se o provedor tiver firewall no painel, libere: 7881/tcp e 7882/udp (mídia da transmissão)."
else
  echo ">> Se o provedor tiver firewall no painel, libere: 80/tcp, 443/tcp, 7881/tcp, 7882/udp."
fi
