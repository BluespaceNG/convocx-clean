#!/bin/sh
set -e

SRC="${ALERTMANAGER_CONFIG_SRC:-/etc/alertmanager/alertmanager.yml}"
DST="${ALERTMANAGER_CONFIG_DST:-/tmp/alertmanager.yml}"

mkdir -p "$(dirname "$DST")"
cp "$SRC" "$DST"

for envvar in ALERT_EMAIL_TO SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASSWORD SLACK_WEBHOOK_URL WEBHOOK_URL; do
  val="$(printenv "$envvar" 2>/dev/null || true)"
  if [ -n "$val" ]; then
    sed -i "s|\${${envvar}}|${val}|g" "$DST"
  fi
done

has_email=1
for v in ALERT_EMAIL_TO SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASSWORD; do
  val="$(printenv "$v" 2>/dev/null || true)"
  [ -z "$val" ] && has_email=0
done

has_slack=1
SLACK_URL="$(printenv "SLACK_WEBHOOK_URL" 2>/dev/null || true)"
[ -z "$SLACK_URL" ] && has_slack=0

cleanup_section() {
  _marker="$1"
  _file="$2"
  awk -v marker="$_marker" '
    BEGIN { skip=0; depth=0 }
    $0 ~ marker { skip=1; next }
    skip {
      line = $0
      sub("^ +", "", line)
      indent = length($0) - length(line)
      if (depth == 0) depth = indent
      if (line ~ /^[a-zA-Z_-]+:/ && indent <= depth) { skip=0 }
      else { next }
    }
    !skip { print }
  ' "$_file" > "${_file}.tmp" && mv "${_file}.tmp" "$_file"
}

if [ "$has_email" = "0" ]; then
  cleanup_section "email_configs:" "$DST" || true
  echo "[alertmanager-entrypoint] email_configs stripped (missing SMTP vars)"
fi

if [ "$has_slack" = "0" ]; then
  cleanup_section "slack_configs:" "$DST" || true
  echo "[alertmanager-entrypoint] slack_configs stripped (missing SLACK_WEBHOOK_URL)"
fi

has_webhook=1
WEBHOOK_URL_VAL="$(printenv "WEBHOOK_URL" 2>/dev/null || true)"
[ -z "$WEBHOOK_URL_VAL" ] && has_webhook=0

if [ "$has_webhook" = "0" ]; then
  cleanup_section "webhook_configs:" "$DST" || true
  echo "[alertmanager-entrypoint] webhook_configs stripped (missing WEBHOOK_URL)"
fi

sed -i '/^\s*$/d' "$DST"
echo "[alertmanager-entrypoint] Generated config at $DST"

exec /bin/alertmanager --config.file="$DST" --storage.path=/alertmanager
