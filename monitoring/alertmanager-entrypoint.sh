#!/bin/sh
set -e

SRC="${ALERTMANAGER_CONFIG_SRC:-/etc/alertmanager/alertmanager.yml}"
DST="${ALERTMANAGER_CONFIG_DST:-/tmp/alertmanager.yml}"

mkdir -p "$(dirname "$DST")"

cp "$SRC" "$DST"

# Read notification settings from the container environment.
EMAIL_TO="${ALERT_EMAIL_TO:-}"
SMTP_HOST="${SMTP_HOST:-}"
SMTP_PORT="${SMTP_PORT:-}"
SMTP_USER="${SMTP_USER:-}"
SMTP_PASSWORD="${SMTP_PASSWORD:-}"
SLACK_URL="${SLACK_WEBHOOK_URL:-}"
WEBHOOK_URL="${WEBHOOK_URL:-}"

DEFAULT_CONFIG=""
HAS_REAL_CHANNEL=0

if [ -n "$EMAIL_TO" ] && [ -n "$SMTP_HOST" ] && [ -n "$SMTP_PORT" ] && [ -n "$SMTP_USER" ] && [ -n "$SMTP_PASSWORD" ]; then
  DEFAULT_CONFIG="${DEFAULT_CONFIG}    email_configs:
      - to: \"$EMAIL_TO\"
        from: \"$SMTP_USER\"
        smarthost: \"$SMTP_HOST:$SMTP_PORT\"
        auth_username: \"$SMTP_USER\"
        auth_password: \"$SMTP_PASSWORD\"
        require_tls: true
"
  HAS_REAL_CHANNEL=1
fi

if [ -n "$SLACK_URL" ]; then
  DEFAULT_CONFIG="${DEFAULT_CONFIG}    slack_configs:
      - api_url: \"$SLACK_URL\"
        channel: \"#alerts\"
        title: \"[{{ .Status | toUpper }}] {{ .GroupLabels.alertname }}\"
        text: |-
          {{ range .Alerts }}
          *Alert:* {{ .Annotations.summary }}
          *Severity:* {{ .Labels.severity }}
          *Description:* {{ .Annotations.description }}
          {{ end }}
"
  HAS_REAL_CHANNEL=1
fi

TELEGRAM_BOT_TOKEN="${TELEGRAM_BOT_TOKEN:-}"
TELEGRAM_CHAT_ID="${TELEGRAM_CHAT_ID:-}"
if [ -n "$TELEGRAM_BOT_TOKEN" ] && [ -n "$TELEGRAM_CHAT_ID" ]; then
  DEFAULT_CONFIG="${DEFAULT_CONFIG}    telegram_configs:
      - bot_token: \"$TELEGRAM_BOT_TOKEN\"
        chat_id: $TELEGRAM_CHAT_ID
"
  HAS_REAL_CHANNEL=1
fi

if [ -n "$WEBHOOK_URL" ]; then
  DEFAULT_CONFIG="${DEFAULT_CONFIG}    webhook_configs:
      - url: \"$WEBHOOK_URL\"
        send_resolved: true
"
  HAS_REAL_CHANNEL=1
elif [ "$HAS_REAL_CHANNEL" -eq 0 ]; then
  # No real notification channel configured. Route default receiver to a local
  # blackhole so Alertmanager stays up and the config validates, even though
  # no alerts are delivered. This is the safe fallback when notification
  # secrets are not set.
  DEFAULT_CONFIG="${DEFAULT_CONFIG}    webhook_configs:
      - url: \"http://127.0.0.1:1\"
        send_resolved: false
"
fi

# Trim a leading blank line so the replacement sits cleanly under the receiver.
DEFAULT_CONFIG=$(printf '%s' "$DEFAULT_CONFIG" | sed -e '/./,$!d')

# Replace the placeholder with the generated receiver configuration.
# Using awk avoids sed escaping issues (e.g. "&" in secrets/URLs).
awk -v p="#DEFAULT_RECEIVER_CONFIG#" -v v="$DEFAULT_CONFIG" '
  {
    line = $0
    result = ""
    while ((idx = index(line, p)) > 0) {
      result = result substr(line, 1, idx-1) v
      line = substr(line, idx + length(p))
    }
    result = result line
    print result
  }
' "$DST" > "${DST}.tmp" && mv "${DST}.tmp" "$DST"

# Remove blank lines that the placeholder replacement may leave behind.
sed -i '/^\s*$/d' "$DST"

echo "[alertmanager-entrypoint] Generated config at $DST"

exec /bin/alertmanager --config.file="$DST" --storage.path=/alertmanager
