#!/usr/bin/env bash
# =============================================================================
#  Instalador do Zeferius Hub — hub.zeferius.com.br
#
#  Uso (no servidor, dentro da pasta extraída):
#     sudo bash instalar.sh                 # instala ou atualiza
#     sudo bash instalar.sh --so-https      # só emite/renova o HTTPS (depois de ajustar o DNS)
#     sudo bash instalar.sh --verificar     # só mostra o que encontraria, sem mudar nada
#     sudo bash instalar.sh --desinstalar   # remove só o Zeferius Hub (serviço e config do site); os outros sistemas ficam intactos
#
#  Cuidados com os outros sites do servidor:
#   • tudo do sistema fica em  <websites>/zeferiushub/  (nada é apagado fora dessa pasta)
#   • o servidor web ganha UM arquivo novo, só para hub.zeferius.com.br; nenhum outro é editado
#   • a configuração é testada antes de recarregar; se o teste falhar, o arquivo novo é removido
#   • o backend roda numa porta livre, ouvindo só em 127.0.0.1
#   • o certificado HTTPS é emitido só para hub.zeferius.com.br
# =============================================================================
set -Eeuo pipefail

DOMAIN="${DOMAIN:-hub.zeferius.com.br}"
APP_NAME="${APP_NAME:-Zeferius Hub}"
SUPABASE_URL="${SUPABASE_URL:-https://lqtskqsydhgcpquhspfo.supabase.co}"
SUPABASE_PUBLISHABLE_KEY="${SUPABASE_PUBLISHABLE_KEY:-sb_publishable_tzI2z7kZZ-7ImqH6vkMy4A_WEzK1dNz}"
SERVICE="zeferiushub-api"
SERVICE_USER="zeferiushub"
SITE_ID="zeferiushub"

MODE="instalar"
case "${1:-}" in
  --so-https) MODE="https" ;;
  --verificar) MODE="verificar" ;;
  --desinstalar) MODE="desinstalar" ;;
  ""|--instalar) ;;
  *) echo "Opção desconhecida: $1"; exit 2 ;;
esac

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG="/tmp/zeferiushub-instalacao-$(date +%Y%m%d-%H%M%S).log"
exec > >(tee -a "$LOG") 2>&1

azul()  { printf '\n\033[1;34m▶ %s\033[0m\n' "$*"; }
ok()    { printf '  \033[32m✔\033[0m %s\n' "$*"; }
aviso() { printf '  \033[33m!\033[0m %s\n' "$*"; }
erro()  { printf '\n\033[31m✖ %s\033[0m\n' "$*" >&2; }
perguntar() { local p="$1" d="${2:-}" r; read -r -p "  $p${d:+ [$d]}: " r </dev/tty || true; echo "${r:-$d}"; }
confirmar() { local r; read -r -p "  $1 [s/N]: " r </dev/tty || true; [[ "$r" =~ ^[sSyY] ]]; }

trap 'erro "Parou na linha $LINENO. Nada fora de <websites>/zeferiushub foi alterado sem teste. Log: $LOG"' ERR

[[ $EUID -eq 0 ]] || { erro "Rode com sudo:  sudo bash instalar.sh"; exit 1; }
[[ -d "$HERE/app/frontend" && -d "$HERE/app/backend" ]] || { erro "Rode de dentro da pasta extraída (precisa de app/frontend e app/backend)."; exit 1; }

# ----------------------------------------------------------------- descobertas
azul "Analisando o servidor"

# 1) pasta websites
find_websites() {
  local c
  for c in "${WEBSITES_DIR:-}" /var/www/websites /srv/websites /opt/websites /root/websites /home/*/websites /var/www/*/websites; do
    if [[ -n "$c" && -d "$c" ]]; then echo "$c"; fi
  done | awk '!seen[$0]++'
  return 0
}
mapfile -t CANDS < <(find_websites)
if [[ ${#CANDS[@]} -eq 1 ]]; then
  WEBSITES="${CANDS[0]}"
elif [[ ${#CANDS[@]} -gt 1 ]]; then
  echo "  Encontrei mais de uma pasta 'websites':"; printf '    - %s\n' "${CANDS[@]}"
  WEBSITES="$(perguntar "Qual usar?" "${CANDS[0]}")"
else
  WEBSITES="$(perguntar "Caminho completo da pasta 'websites'" "/var/www/websites")"
fi
[[ -d "$WEBSITES" ]] || { erro "A pasta $WEBSITES não existe."; exit 1; }
BASE="$WEBSITES/zeferiushub"
PUBLIC="$BASE/public"
APPDIR="$BASE/app"
ok "Pasta de sites: $WEBSITES  →  sistema em $BASE"
# o pacote/clone não pode estar dentro da pasta que o instalador vai preencher (ele seria apagado no meio)
case "$(realpath "$HERE")/" in
  "$(realpath -m "$BASE")"/*)
    erro "O instalador está dentro de $BASE ($HERE)."
    erro "Baixe o repositório fora da pasta websites, por exemplo:"
    erro "  git clone https://github.com/rithielezeft/zeferiushub.git ~/zeferiushub && cd ~/zeferiushub && sudo bash instalar.sh"
    exit 1 ;;
esac

# 2) servidor web
WEB=""
if command -v nginx >/dev/null 2>&1 && (systemctl is-active --quiet nginx 2>/dev/null || pgrep -x nginx >/dev/null); then WEB="nginx"
elif command -v apache2ctl >/dev/null 2>&1 && (systemctl is-active --quiet apache2 2>/dev/null || pgrep -x apache2 >/dev/null); then WEB="apache"
elif command -v httpd >/dev/null 2>&1 && (systemctl is-active --quiet httpd 2>/dev/null || pgrep -x httpd >/dev/null); then WEB="httpd"
fi
PANEL=""
[[ -d /usr/local/cpanel ]] && PANEL="cPanel"
[[ -d /usr/local/psa ]] && PANEL="Plesk"
[[ -d /www/server/panel ]] && PANEL="aaPanel"
[[ -d /usr/local/CyberCP ]] && PANEL="CyberPanel"
[[ -d /usr/local/hestia ]] && PANEL="HestiaCP"
ok "Servidor web: ${WEB:-nenhum encontrado}${PANEL:+ (painel: $PANEL)}"

if [[ -n "$PANEL" ]]; then
  aviso "Este servidor usa o painel $PANEL. Painéis reescrevem as configurações do servidor web."
  aviso "O instalador vai preparar os arquivos e o backend, mas o domínio e o HTTPS devem ser criados pelo painel."
fi
if [[ -d /etc/nginx ]]; then
  EXIST="$(grep -RIlE "server_name[^;]*[[:space:]]${DOMAIN//./\\.}([[:space:];]|$)" /etc/nginx 2>/dev/null | grep -v "/${SITE_ID}\.conf$" || true)"
  if [[ -n "$EXIST" ]]; then erro "O domínio $DOMAIN já aparece em outra configuração do nginx: $EXIST"; erro "Remova ou renomeie antes, para não conflitar."; exit 1; fi
fi

# 3) porta do backend: 7575 (definida por você); pode trocar com PORT=xxxx sudo -E bash instalar.sh
PORT="${PORT:-7575}"
port_used() {
  if command -v ss >/dev/null 2>&1; then ss -ltnH 2>/dev/null | awk '{print $4}' | grep -qE "[:.]$1\$"; return; fi
  # sem o ss: lê direto do kernel (portas em escuta = estado 0A)
  local hex f files=(); hex="$(printf '%04X' "$1")"
  for f in /proc/net/tcp /proc/net/tcp6; do [[ -r "$f" ]] && files+=("$f"); done
  [[ ${#files[@]} -gt 0 ]] || return 1
  awk -v h=":$hex" '$4 == "0A" && substr($2, length($2)-4) == h {f=1} END {exit !f}' "${files[@]}"
}
port_owner() { ss -ltnpH "sport = :$1" 2>/dev/null | grep -oP 'users:\(\("\K[^"]+' | sort -u | tr '\n' ' ' || true; }
if port_used "$PORT"; then
  OWNER="$(port_owner "$PORT")"
  # se já é o próprio Zeferius Hub (reinstalação/atualização), tudo bem
  if ! systemctl is-active --quiet "$SERVICE" 2>/dev/null || ! grep -q -- "--port $PORT" "/etc/systemd/system/$SERVICE.service" 2>/dev/null; then
    erro "A porta $PORT já está em uso por: ${OWNER:-outro programa}. Para não derrubar esse sistema, nada foi alterado."
    erro "Libere a porta ou escolha outra:  PORT=7576 sudo -E bash instalar.sh"
    exit 1
  fi
fi
if grep -RIlsE "(127\.0\.0\.1|localhost|0\.0\.0\.0)?:$PORT([^0-9]|$)" /etc/nginx /etc/apache2 /etc/caddy 2>/dev/null | grep -v "/$SITE_ID\.conf" | head -1 | grep -q .; then
  aviso "A porta $PORT aparece na configuração de outro site do servidor web. Confira se não é de outro sistema antes de continuar."
  [[ "$MODE" == "verificar" ]] || confirmar "Continuar mesmo assim com a porta $PORT?" || exit 1
fi
ok "Porta do backend: 127.0.0.1:$PORT"

# 4) o que já está rodando aqui (para não atrapalhar)
LISTEN80="$(ss -ltnpH 'sport = :80' 2>/dev/null | grep -oP 'users:\(\("\K[^"]+' | sort -u | tr '\n' ' ' || true)"
LISTEN443="$(ss -ltnpH 'sport = :443' 2>/dev/null | grep -oP 'users:\(\("\K[^"]+' | sort -u | tr '\n' ' ' || true)"
[[ -z "$LISTEN80" ]] && port_used 80 && LISTEN80="em uso"
[[ -z "$LISTEN443" ]] && port_used 443 && LISTEN443="em uso"
ok "Porta 80: ${LISTEN80:-livre} · porta 443: ${LISTEN443:-livre}"
OTHER_PROXY=""
for prog in caddy traefik docker-proxy lighttpd haproxy node python3 java; do
  if [[ " $LISTEN80 $LISTEN443 " == *" $prog "* ]]; then OTHER_PROXY="$prog"; fi
done
if [[ -n "$OTHER_PROXY" && -z "$WEB" ]]; then
  aviso "As portas 80/443 estão com '$OTHER_PROXY' (outro sistema). O instalador NÃO vai mexer nelas:"
  aviso "ele prepara o site e o backend, e mostra a regra para você adicionar no '$OTHER_PROXY'."
  WEB="outro"
fi
MEM_FREE="$(awk '/MemAvailable/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"
DISK_FREE="$(df -Pm "$WEBSITES" 2>/dev/null | awk 'NR==2{print $4}' || echo 99999)"
ok "Memória disponível: ${MEM_FREE} MB · disco livre: ${DISK_FREE} MB"
[[ "$DISK_FREE" -lt 600 ]] && { erro "Pouco espaço em disco (precisa de ~600 MB)."; exit 1; }
[[ "$MEM_FREE" -lt 250 ]] && aviso "Pouca memória livre: o backend usa ~100 MB e fica limitado a 300 MB para não apertar o outro sistema."
SYS_RUNNING="$(systemctl list-units --type=service --state=running --no-legend 2>/dev/null | awk '{print $1}' | grep -vE '^(systemd|dbus|ssh|cron|getty|user@|rsyslog|polkit|udisks|avahi|bluetooth|wpa_|dhcpcd|NetworkManager|ModemManager|triggerhappy|rng-tools|hciuart|alsa|serial-getty)' | head -15 | tr '\n' ' ' || true)"
[[ -n "$SYS_RUNNING" ]] && ok "Serviços já rodando (não serão tocados): $SYS_RUNNING"

# 5) DNS
PUBLIC_IP="$(curl -4fsS --max-time 6 https://api.ipify.org 2>/dev/null || curl -4fsS --max-time 6 https://ifconfig.me 2>/dev/null || true)"
DNS_IP="$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1{print $1}' || true)"
DNS_OK=0
if [[ -n "$DNS_IP" && -n "$PUBLIC_IP" && "$DNS_IP" == "$PUBLIC_IP" ]]; then DNS_OK=1; ok "DNS: $DOMAIN aponta para este servidor ($PUBLIC_IP)"
else aviso "DNS: $DOMAIN → ${DNS_IP:-não encontrado}; IP deste servidor: ${PUBLIC_IP:-desconhecido}. Crie um registro A 'hub' para ${PUBLIC_IP:-o IP do servidor}."; fi

if [[ "$MODE" == "verificar" ]]; then
  azul "Só verificação: nada foi alterado."; exit 0
fi

if [[ "$MODE" == "desinstalar" ]]; then
  azul "Removendo só o Zeferius Hub"
  confirmar "Parar o serviço $SERVICE e remover a configuração do site $DOMAIN?" || exit 0
  systemctl disable --now "$SERVICE" 2>/dev/null || true
  rm -f "/etc/systemd/system/$SERVICE.service"; systemctl daemon-reload
  for c in "/etc/nginx/sites-enabled/$SITE_ID.conf" "/etc/nginx/sites-available/$SITE_ID.conf" "/etc/nginx/conf.d/$SITE_ID.conf"; do [[ -e "$c" ]] && rm -f "$c"; done
  if command -v nginx >/dev/null 2>&1 && nginx -t >/dev/null 2>&1; then systemctl reload nginx 2>/dev/null || true; fi
  if command -v a2dissite >/dev/null 2>&1; then a2dissite -q "$SITE_ID" >/dev/null 2>&1 || true; rm -f "/etc/apache2/sites-available/$SITE_ID.conf"; apache2ctl configtest >/dev/null 2>&1 && systemctl reload apache2 || true; fi
  ok "Serviço e configuração removidos. Os arquivos continuam em $BASE (apague à mão se quiser)."
  exit 0
fi

# antes de qualquer mudança: o servidor web atual precisa estar saudável, senão não mexemos em nada
if [[ "$WEB" == "nginx" ]] && ! nginx -t >/dev/null 2>&1; then
  erro "A configuração atual do nginx JÁ tem erro (antes do Zeferius Hub). Para não arriscar os outros sites, nada foi alterado:"
  nginx -t || true; exit 1
fi
if [[ "$WEB" == "apache" || "$WEB" == "httpd" ]]; then
  CTL0="apache2ctl"; command -v apache2ctl >/dev/null 2>&1 || CTL0="apachectl"
  if ! $CTL0 configtest >/dev/null 2>&1; then erro "A configuração atual do Apache JÁ tem erro. Nada foi alterado:"; $CTL0 configtest || true; exit 1; fi
fi

# ------------------------------------------------------------------ HTTPS
emitir_https() {
  azul "HTTPS para $DOMAIN"
  if [[ -n "$PANEL" ]]; then aviso "Use o painel $PANEL para emitir o certificado (Let's Encrypt) de $DOMAIN."; return 0; fi
  if [[ $DNS_OK -ne 1 ]]; then aviso "O DNS ainda não aponta para cá. Depois de criar o registro A, rode:  sudo bash instalar.sh --so-https"; return 0; fi
  local plugin=""
  case "$WEB" in nginx) plugin="nginx" ;; apache|httpd) plugin="apache" ;; outro) aviso "O HTTPS fica com o $OTHER_PROXY (ex.: o Caddy emite sozinho)."; return 0 ;; *) aviso "Sem servidor web, pulei o HTTPS."; return 0 ;; esac
  if ! command -v certbot >/dev/null 2>&1 || ! certbot plugins 2>/dev/null | grep -q "$plugin"; then
    if command -v apt-get >/dev/null 2>&1; then apt-get install -y -q certbot "python3-certbot-$plugin" >/dev/null
    elif command -v dnf >/dev/null 2>&1; then dnf install -y -q certbot "python3-certbot-$plugin" >/dev/null
    else aviso "Instale o certbot e rode de novo com --so-https."; return 0; fi
  fi
  local email="${CERT_EMAIL:-}"
  [[ -n "$email" ]] || email="$(perguntar "E-mail para avisos do certificado (Let's Encrypt)" "")"
  local args=(--"$plugin" -d "$DOMAIN" --non-interactive --agree-tos --redirect --keep-until-expiring)
  if [[ -n "$email" ]]; then args+=(-m "$email"); else args+=(--register-unsafely-without-email); fi
  certbot "${args[@]}"
  ok "HTTPS ativo: https://$DOMAIN (renovação automática pelo certbot)"
}

if [[ "$MODE" == "https" ]]; then emitir_https; exit 0; fi

# ------------------------------------------------------------- dependências
azul "Verificando programas necessários"
need_apt=()
node_ok=0
[[ -f "$HERE/dist/index.html" ]] && node_ok=1   # site já montado: Node.js não é necessário
if [[ $node_ok -eq 0 ]] && command -v node >/dev/null 2>&1; then
  v="$(node -p 'process.versions.node.split(".")[0]')"; [[ "$v" -ge 20 ]] && node_ok=1
fi
if [[ $node_ok -eq 0 ]]; then
  aviso "Node.js 20 ou mais novo não encontrado (usado só para montar o site)."
  if command -v apt-get >/dev/null 2>&1 && confirmar "Instalar o Node.js 22 (NodeSource)?"; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null && apt-get install -y -q nodejs >/dev/null
  else erro "Instale o Node.js 20+ e rode de novo."; exit 1; fi
fi
command -v node >/dev/null 2>&1 && ok "Node.js $(node -v)" || ok "Node.js não necessário (site já montado)"
py_ok=0
if command -v python3 >/dev/null 2>&1; then python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)' && py_ok=1; fi
[[ $py_ok -eq 1 ]] || { erro "Python 3.10+ é necessário para o backend (sudo apt install python3)."; exit 1; }
python3 -c 'import venv, ensurepip' 2>/dev/null || need_apt+=("python3-venv")
command -v rsync >/dev/null 2>&1 || need_apt+=("rsync")
if [[ ${#need_apt[@]} -gt 0 ]]; then
  command -v apt-get >/dev/null 2>&1 || { erro "Instale: ${need_apt[*]}"; exit 1; }
  apt-get install -y -q "${need_apt[@]}" >/dev/null
fi
ok "Python $(python3 -V | cut -d' ' -f2)"

# ---------------------------------------------------------------- arquivos
azul "Copiando o sistema para $BASE"
id "$SERVICE_USER" >/dev/null 2>&1 || useradd --system --home-dir "$BASE" --shell /usr/sbin/nologin "$SERVICE_USER"
mkdir -p "$PUBLIC" "$APPDIR" "$BASE/backups"
if [[ -n "$(ls -A "$PUBLIC" 2>/dev/null)" ]]; then
  tar -czf "$BASE/backups/public-$(date +%Y%m%d-%H%M%S).tgz" -C "$PUBLIC" . && ok "Backup do site anterior em $BASE/backups"
fi
# código-fonte (o .env do backend, se já existir, é preservado)
rsync -a --delete --exclude 'backend/.env' --exclude 'backend/.venv' --exclude 'frontend/node_modules' "$HERE/app/" "$APPDIR/"
ok "Código copiado"

if [[ -f "$HERE/dist/index.html" ]]; then
  azul "Usando o site já montado (pasta dist do pacote)"
  rsync -a --delete --exclude 'config.json' "$HERE/dist/" "$PUBLIC/"
else
  azul "Montando o site (pode levar alguns minutos)"
  cd "$APPDIR/frontend"
  export npm_config_loglevel=error npm_config_fund=false npm_config_audit=false
  npm install --no-audit --no-fund >/dev/null
  npm run build >/dev/null
  [[ -f dist/index.html ]] || { erro "A montagem do site não gerou dist/index.html."; exit 1; }
  rsync -a --delete --exclude 'config.json' dist/ "$PUBLIC/"
fi
# endereço do site nas páginas para o Google (link canônico, sitemap, imagem de compartilhamento)
for f in index.html robots.txt sitemap.xml; do
  [[ -f "$PUBLIC/$f" ]] && sed -i "s#__SITE_URL__#https://$DOMAIN#g" "$PUBLIC/$f"
done
cat > "$PUBLIC/config.json" <<JSON
{
  "appName": "$APP_NAME",
  "supabaseUrl": "$SUPABASE_URL",
  "supabaseKey": "$SUPABASE_PUBLISHABLE_KEY",
  "apiUrl": "",
  "publicUrl": "https://$DOMAIN"
}
JSON
ok "Site pronto em $PUBLIC"

# ----------------------------------------------------------------- backend
azul "Preparando o servidor do sistema (backend)"
cd "$APPDIR/backend"
ENVF="$APPDIR/backend/.env"
if [[ ! -f "$ENVF" ]]; then
  echo "  A chave SECRETA do Supabase fica só neste servidor (Project Settings → API Keys → Secret keys)."
  SECRET=""
  while [[ -z "$SECRET" ]]; do read -r -s -p "  Cole a chave secreta (sb_secret_...): " SECRET </dev/tty; echo; done
  cat > "$ENVF" <<ENV
SUPABASE_URL=$SUPABASE_URL
SUPABASE_SECRET_KEY=$SECRET
SUPABASE_PUBLISHABLE_KEY=$SUPABASE_PUBLISHABLE_KEY
FRONTEND_URL=https://$DOMAIN
CORS_ORIGINS=https://$DOMAIN
API_PUBLIC_URL=https://$DOMAIN
APP_NAME=$APP_NAME
# Opcionais (também podem ser cadastrados em Admin → Ambiente):
COSMOS_TOKEN=
ANTHROPIC_API_KEY=
ENV
  unset SECRET
  ok ".env criado (só o usuário do sistema lê)"
else
  ok ".env existente preservado"
fi
python3 -m venv .venv
.venv/bin/pip install -q --upgrade pip
.venv/bin/pip install -q -r requirements.txt
chown -R "$SERVICE_USER:$SERVICE_USER" "$APPDIR/backend"
chmod 600 "$ENVF"
# o site é só leitura para o servidor web
chown -R root:root "$PUBLIC"; find "$PUBLIC" -type d -exec chmod 755 {} +; find "$PUBLIC" -type f -exec chmod 644 {} +
chmod 755 "$BASE" "$APPDIR"

# a pasta websites pode estar dentro de uma home fechada: confere se os usuários do sistema enxergam os arquivos
can_read() { su -s /bin/sh "$1" -c "test -r '$2'" 2>/dev/null; }
WEBUSER="$(ps -eo user,comm 2>/dev/null | awk '$2 ~ /^(nginx|apache2|httpd)$/ && $1 != "root" {print $1; exit}')"
WEBUSER="${WEBUSER:-www-data}"
for pair in "$SERVICE_USER:$APPDIR/backend/requirements.txt" "$WEBUSER:$PUBLIC/index.html"; do
  u="${pair%%:*}"; fpath="${pair#*:}"
  if id "$u" >/dev/null 2>&1 && ! can_read "$u" "$fpath"; then
    aviso "O usuário '$u' não consegue chegar em $fpath (alguma pasta acima está fechada)."
    if confirmar "Liberar só a passagem (+x) nas pastas acima de $BASE?"; then
      d="$BASE"; while [[ "$d" != "/" ]]; do d="$(dirname "$d")"; chmod o+x "$d"; done; ok "Passagem liberada (sem permissão de listar ou ler outros arquivos)."
    else erro "Sem isso o site não abre. Mova a pasta websites ou libere o acesso e rode de novo."; exit 1; fi
  fi
done

cat > "/etc/systemd/system/$SERVICE.service" <<UNIT
[Unit]
Description=Zeferius Hub - backend (hub.zeferius.com.br)
After=network-online.target
Wants=network-online.target

[Service]
User=$SERVICE_USER
Group=$SERVICE_USER
WorkingDirectory=$APPDIR/backend
ExecStart=$APPDIR/backend/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port $PORT --proxy-headers --forwarded-allow-ips 127.0.0.1
Restart=always
RestartSec=3
# limites para dividir o aparelho com outros sistemas sem atrapalhar
Nice=5
MemoryMax=300M
CPUQuota=60%
TasksMax=64
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=read-only

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now "$SERVICE" >/dev/null 2>&1
systemctl restart "$SERVICE"
sleep 3
if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null; then ok "Backend no ar (serviço $SERVICE)"
else aviso "O backend não respondeu. Veja:  journalctl -u $SERVICE -n 50"; fi

# ------------------------------------------------------------ servidor web
NGINX_BLOCK() { cat <<NGX
# Zeferius Hub — gerado pelo instalador. Só este domínio.
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

    root $PUBLIC;
    index index.html;
    client_max_body_size 20m;

    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
    add_header X-Frame-Options SAMEORIGIN always;

    location = /config.json { add_header Cache-Control "no-store"; try_files \$uri =404; }
    location = /sw.js       { add_header Cache-Control "no-cache"; try_files \$uri =404; }
    location = /manifest.webmanifest { types { } default_type application/manifest+json; add_header Cache-Control "no-cache"; try_files \$uri =404; }
    location /assets/       { expires 1y; add_header Cache-Control "public, immutable"; try_files \$uri =404; }

    location ~ ^/(api|v1)/ {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_read_timeout 90s;
    }
    location ~ ^/(docs|redoc|openapi\.json)\$ { proxy_pass http://127.0.0.1:$PORT; proxy_set_header Host \$host; proxy_set_header X-Forwarded-Proto \$scheme; }

    location / { try_files \$uri \$uri/ /index.html; }
}
NGX
}

APLOG="\${APACHE_LOG_DIR}"; [[ -d /etc/apache2 ]] || APLOG="logs"
APACHE_BLOCK() { cat <<APC
# Zeferius Hub — gerado pelo instalador. Só este domínio.
<VirtualHost *:80>
    ServerName $DOMAIN
    DocumentRoot $PUBLIC
    <Directory $PUBLIC>
        Options -Indexes +FollowSymLinks
        AddType application/manifest+json .webmanifest
        AllowOverride None
        Require all granted
        RewriteEngine On
        RewriteCond %{REQUEST_URI} !^/(api|v1)/
        RewriteCond %{REQUEST_FILENAME} !-f
        RewriteCond %{REQUEST_FILENAME} !-d
        RewriteRule ^ /index.html [L]
    </Directory>
    ProxyPreserveHost On
    RequestHeader set X-Forwarded-Proto expr=%{REQUEST_SCHEME}
    ProxyPassMatch ^/((api|v1)/.*|docs|redoc|openapi\.json)\$ http://127.0.0.1:$PORT/\$1
    ProxyPassReverse / http://127.0.0.1:$PORT/
    <Files "config.json">
        Header set Cache-Control "no-store"
    </Files>
    Header always set X-Content-Type-Options nosniff
    ErrorLog $APLOG/zeferiushub-error.log
    CustomLog $APLOG/zeferiushub-access.log combined
</VirtualHost>
APC
}

if [[ -n "$PANEL" ]]; then
  azul "Domínio no painel $PANEL"
  echo "  No $PANEL, crie o site/subdomínio $DOMAIN com:"
  echo "    • pasta (document root): $PUBLIC"
  echo "    • proxy reverso de /api/ e /v1/ para http://127.0.0.1:$PORT"
  echo "    • regra de SPA: arquivos inexistentes → /index.html"
  echo "  Exemplo de configuração nginx salvo em: $BASE/nginx-exemplo.conf"
  NGINX_BLOCK > "$BASE/nginx-exemplo.conf"
elif [[ "$WEB" == "outro" ]]; then
  azul "Servidor web de outro sistema ($OTHER_PROXY): nada foi alterado nele"
  NGINX_BLOCK > "$BASE/nginx-exemplo.conf"
  cat > "$BASE/caddy-exemplo.txt" <<CADDY
$DOMAIN {
    encode gzip
    handle /api/* { reverse_proxy 127.0.0.1:$PORT }
    handle /v1/* { reverse_proxy 127.0.0.1:$PORT }
    handle {
        root * $PUBLIC
        try_files {path} /index.html
        file_server
    }
}
CADDY
  aviso "Adicione no $OTHER_PROXY um site para $DOMAIN servindo $PUBLIC e encaminhando /api/ e /v1/ para 127.0.0.1:$PORT."
  aviso "Exemplos prontos: $BASE/caddy-exemplo.txt e $BASE/nginx-exemplo.conf. Me mande a config dele que eu preparo a regra exata."
elif [[ "$WEB" == "nginx" ]]; then
  azul "Configurando o nginx (arquivo novo, só para $DOMAIN)"
  if [[ -d /etc/nginx/sites-available ]]; then CONF="/etc/nginx/sites-available/$SITE_ID.conf"; LINK="/etc/nginx/sites-enabled/$SITE_ID.conf"
  else CONF="/etc/nginx/conf.d/$SITE_ID.conf"; LINK=""; fi
  OLD=""; [[ -f "$CONF" ]] && OLD="$(mktemp)" && cp "$CONF" "$OLD"
  if [[ -n "$OLD" ]] && grep -q "ssl_certificate" "$CONF"; then
    # já tem HTTPS: atualiza só a porta do backend e a pasta, mantendo o que o certbot acrescentou
    sed -i -E "s#proxy_pass http://127\.0\.0\.1:[0-9]+#proxy_pass http://127.0.0.1:$PORT#g; s#^(\s*root ).*;#\1$PUBLIC;#" "$CONF"
  else
    NGINX_BLOCK > "$CONF"
  fi
  [[ -n "$LINK" ]] && ln -sf "$CONF" "$LINK"
  if nginx -t >/dev/null 2>&1; then
    systemctl reload nginx; ok "nginx recarregado ($CONF)"
  else
    erro "O teste do nginx falhou. Desfazendo só o arquivo do Zeferius Hub:"; nginx -t || true
    if [[ -n "$OLD" ]]; then cp "$OLD" "$CONF"; else rm -f "$CONF" "$LINK"; fi
    nginx -t >/dev/null 2>&1 && ok "Configuração anterior mantida; os outros sites não foram afetados."
    exit 1
  fi
  [[ -n "$OLD" ]] && rm -f "$OLD"
elif [[ "$WEB" == "apache" || "$WEB" == "httpd" ]]; then
  azul "Configurando o Apache (arquivo novo, só para $DOMAIN)"
  CTL="apache2ctl"; command -v apache2ctl >/dev/null 2>&1 || CTL="apachectl"
  if [[ -d /etc/apache2/sites-available ]]; then
    for m in proxy proxy_http rewrite headers; do a2enmod -q "$m" >/dev/null 2>&1 || true; done
    CONF="/etc/apache2/sites-available/$SITE_ID.conf"
  else CONF="/etc/httpd/conf.d/$SITE_ID.conf"; fi
  if [[ -f "$CONF" ]] && grep -q "SSLCertificateFile\|Include.*letsencrypt" "$CONF" 2>/dev/null; then
    aviso "Configuração com HTTPS já existe; mantida."
  else
    APACHE_BLOCK > "$CONF"
  fi
  command -v a2ensite >/dev/null 2>&1 && a2ensite -q "$SITE_ID" >/dev/null 2>&1 || true
  if $CTL configtest >/dev/null 2>&1; then
    systemctl reload apache2 2>/dev/null || systemctl reload httpd; ok "Apache recarregado ($CONF)"
  else
    erro "O teste do Apache falhou. Desfazendo só o arquivo do Zeferius Hub:"; $CTL configtest || true
    command -v a2dissite >/dev/null 2>&1 && a2dissite -q "$SITE_ID" >/dev/null 2>&1 || true
    rm -f "$CONF"; exit 1
  fi
else
  azul "Nenhum servidor web ativo"
  if ! port_used 80 && ! port_used 443 && command -v apt-get >/dev/null 2>&1 && confirmar "Instalar o nginx para servir $DOMAIN?"; then
    apt-get install -y -q nginx >/dev/null; WEB="nginx"
    NGINX_BLOCK > "/etc/nginx/sites-available/$SITE_ID.conf"; ln -sf "/etc/nginx/sites-available/$SITE_ID.conf" "/etc/nginx/sites-enabled/$SITE_ID.conf"
    nginx -t && systemctl reload nginx && ok "nginx instalado e configurado"
  else
    aviso "Configure o servidor web para servir $PUBLIC e encaminhar /api/ e /v1/ para 127.0.0.1:$PORT."
    NGINX_BLOCK > "$BASE/nginx-exemplo.conf"; aviso "Exemplo salvo em $BASE/nginx-exemplo.conf"
  fi
fi

emitir_https

# ----------------------------------------------------------------- resumo
azul "Pronto"
echo "  Site:      https://$DOMAIN   (arquivos em $PUBLIC)"
echo "  Backend:   serviço $SERVICE em 127.0.0.1:$PORT   (logs: journalctl -u $SERVICE -f)"
echo "  Config:    $PUBLIC/config.json   e   $ENVF"
echo "  Log desta instalação: $LOG"
echo
echo "  Próximos passos:"
echo "   1. No Supabase → Authentication → URL Configuration: Site URL = https://$DOMAIN e Redirect URLs = https://$DOMAIN/**"
echo "   2. Entre no sistema como admin da plataforma → Admin → Ambiente: endereço do site https://$DOMAIN"
echo "   3. Para atualizar no futuro: envie a nova pasta e rode de novo  sudo bash instalar.sh"
