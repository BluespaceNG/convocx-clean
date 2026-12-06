#!/bin/sh
set -e

SRC="${ALERTMANAGER_CONFIG_SRC:-/etc/alertmanager/alertmanager.yml}"
DST="${ALERTMANAGER_CONFIG_DST:-/tmp/alertmanager.yml}"

cp "$SRC" "$DST"

for envvar in ALERT_EMAIL_TO SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASSWORD SLACK_WEBHOOK_URL; do
  val="$(printenv "$envvar")"
  if [ -n "$val" ]; then
    sed -i "s|\${${envvar}}|${val}|g" "$DST"
  fi
done

exec /bin/alertmanager --config.file="$DST" --storage.path=/alertmanager
