#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[[ ${EUID} -eq 0 ]] || fail 'Run with sudo: sudo bash tts/install-linux-services.sh [deployment-user]'
[[ $# -le 1 ]] || fail 'Usage: sudo bash tts/install-linux-services.sh [deployment-user]'
[[ -d /run/systemd/system ]] || fail 'This installer requires a Linux server running systemd.'

deploy_user=${1:-${SUDO_USER:-}}
[[ -n "$deploy_user" ]] || fail 'Specify the non-root Linux user that owns the deployed project.'
deploy_uid=$(id -u -- "$deploy_user") || fail "Deployment user does not exist: $deploy_user"
[[ "$deploy_uid" -ne 0 ]] || fail 'Choose a non-root deployment user.'

project_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
node_bin=$(command -v node) || fail 'Install Node.js system-wide first.'
npm_bin=$(command -v npm) || fail 'Install npm system-wide first.'
python_bin=$(command -v python3.12) || fail 'Install Python 3.12 and its venv support first.'
runuser -u "$deploy_user" -- test -r "$project_dir/backend/.env" || fail 'Set up backend/.env and make it readable by the deployment user.'
runuser -u "$deploy_user" -- test -w "$project_dir/backend" || fail 'The deployment user needs write access to the backend directory to build the API.'
runuser -u "$deploy_user" -- test -w "$project_dir/tts" || fail 'The deployment user needs write access to tts/ to create the Python environment.'

api_unit=/etc/systemd/system/business-messaging-api.service
tts_unit=/etc/systemd/system/kittentts.service
managed_marker='# Managed by tts/install-linux-services.sh'
for unit in "$api_unit" "$tts_unit"; do
  existing_unit=$(systemctl show --property=FragmentPath --value "${unit##*/}" 2>/dev/null || true)
  if [[ -n "$existing_unit" && "$existing_unit" != "$unit" ]]; then
    fail "Existing service file requires review before installation: $existing_unit"
  fi
  [[ ! -L "$unit" ]] || fail "Existing service link requires review before installation: $unit"
  if [[ -e "$unit" ]]; then
    grep -Fxq "$managed_marker" "$unit" || fail "Existing service file requires review before installation: $unit"
  fi
done

runuser -u "$deploy_user" -- "$npm_bin" --prefix "$project_dir/backend" ci --include=dev
runuser -u "$deploy_user" -- "$npm_bin" --prefix "$project_dir/backend" run build
runuser -u "$deploy_user" -- "$python_bin" -m venv "$project_dir/tts/.venv"
runuser -u "$deploy_user" -- "$project_dir/tts/.venv/bin/python" -m pip install -r "$project_dir/tts/requirements.txt"

# Quote paths for systemd, including paths with spaces and literal specifier characters.
unit_path() {
  local path=$1
  [[ "$path" != *$'\n'* && "$path" != *$'\r'* ]] || fail 'Service paths must fit on one line.'
  path=${path//\\/\\\\}
  path=${path//\"/\\\"}
  path=${path//%/%%}
  printf '"%s"' "$path"
}

unit_dir=$(mktemp -d)
trap 'rm -f -- "$unit_dir/business-messaging-api.service" "$unit_dir/kittentts.service"; rmdir -- "$unit_dir"' EXIT

cat > "$unit_dir/kittentts.service" <<EOF
$managed_marker
[Unit]
Description=KittenTTS for Business Messaging
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=$deploy_user
WorkingDirectory=$(unit_path "$project_dir/tts")
StateDirectory=kittentts
Environment=HF_HOME=/var/lib/kittentts/huggingface
Environment=TTS_MODEL=nano
Environment=TTS_HOST=127.0.0.1
Environment=TTS_PORT=4100
EnvironmentFile=-/etc/kittentts.env
ExecStart=$(unit_path ":$project_dir/tts/.venv/bin/python") $(unit_path "$project_dir/tts/server.py")
Restart=on-failure
RestartSec=5s

[Install]
WantedBy=multi-user.target
EOF

cat > "$unit_dir/business-messaging-api.service" <<EOF
$managed_marker
[Unit]
Description=Business Messaging API
Wants=network-online.target kittentts.service
After=network-online.target kittentts.service

[Service]
Type=simple
User=$deploy_user
WorkingDirectory=$(unit_path "$project_dir/backend")
Environment=NODE_ENV=production
Environment=TTS_URL=http://127.0.0.1:4100
ExecStart=$(unit_path ":$node_bin") $(unit_path "$project_dir/backend/dist/main.js")
Restart=on-failure
RestartSec=5s

[Install]
WantedBy=multi-user.target
EOF

install -m 0644 "$unit_dir/kittentts.service" "$tts_unit"
install -m 0644 "$unit_dir/business-messaging-api.service" "$api_unit"
systemctl daemon-reload
systemctl enable kittentts.service business-messaging-api.service
systemctl restart kittentts.service business-messaging-api.service

printf '%s\n' 'Enabled both services at boot. KittenTTS can take a few minutes to warm up on its first start.'
printf '%s\n' 'Check readiness with: curl -fsS http://127.0.0.1:4100/health'
