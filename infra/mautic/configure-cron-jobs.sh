#!/bin/bash
set -euo pipefail

# ============================================================
# Mautic v5 Cron Jobs Configuration
# Run this script inside the Mautic container or on the host
# to configure all required cron jobs for production.
# ============================================================

MAUTIC_BIN="/var/www/html/bin/console"
MAUTIC_USER="www-data"
LOG_DIR="/var/log/mautic"

mkdir -p "$LOG_DIR"

# ============================================================
# Cron schedule definitions
# ============================================================

# skylos: ignore-start SKY-D339 installer writes Mautic cron.d schedule
cat > /etc/cron.d/mautic <<'CRONTAB'
# Mautic Production Cron Jobs
# Managed by CloudUp infrastructure automation

# Segment updates — every 15 minutes
*/15 * * * * www-data /var/www/html/bin/console mautic:segments:update --batch-limit=900 >> /var/log/mautic/segments.log 2>&1

# Campaign rebuild (add/remove contacts from campaigns) — every 15 minutes
*/15 * * * * www-data /var/www/html/bin/console mautic:campaigns:rebuild --batch-limit=900 >> /var/log/mautic/campaigns-rebuild.log 2>&1

# Campaign trigger (execute campaign actions) — every 5 minutes
*/5 * * * * www-data /var/www/html/bin/console mautic:campaigns:trigger >> /var/log/mautic/campaigns-trigger.log 2>&1

# Send scheduled emails — every 5 minutes
*/5 * * * * www-data /var/www/html/bin/console mautic:emails:send --message-limit=100 >> /var/log/mautic/emails-send.log 2>&1

# Process webhooks — every 10 minutes
*/10 * * * * www-data /var/www/html/bin/console mautic:webhooks:process >> /var/log/mautic/webhooks.log 2>&1

# Broadcast send (segment emails) — every 5 minutes
*/5 * * * * www-data /var/www/html/bin/console mautic:broadcasts:send --limit=100 >> /var/log/mautic/broadcasts.log 2>&1

# Import contacts — every 10 minutes
*/10 * * * * www-data /var/www/html/bin/console mautic:import --limit=500 >> /var/log/mautic/import.log 2>&1

# Fetch leads from integrations — every 30 minutes
*/30 * * * * www-data /var/www/html/bin/console mautic:integration:fetchleads >> /var/log/mautic/integration-fetch.log 2>&1

# Push lead activities to integrations — every 30 minutes
*/30 * * * * www-data /var/www/html/bin/console mautic:integration:pushactivity >> /var/log/mautic/integration-push.log 2>&1

# Sync contacts to integrations — every 30 minutes
*/30 * * * * www-data /var/www/html/bin/console mautic:integration:synccontacts >> /var/log/mautic/integration-sync.log 2>&1

# Cleanup old data — daily at 3:00 AM
0 3 * * * www-data /var/www/html/bin/console mautic:maintenance:cleanup --days-old=365 >> /var/log/mautic/maintenance.log 2>&1

# Update IP lookup database — weekly on Sunday at 4:00 AM
0 4 * * 0 www-data /var/www/html/bin/console mautic:iplookup:download >> /var/log/mautic/iplookup.log 2>&1

# Social monitoring — every 15 minutes
*/15 * * * * www-data /var/www/html/bin/console mautic:social:monitor >> /var/log/mautic/social-monitor.log 2>&1

# Knowledgebase refresh — daily at 2:00 AM
0 2 * * * www-data /var/www/html/bin/console mautic:knowledgebase:refresh >> /var/log/mautic/knowledgebase.log 2>&1
CRONTAB
# skylos: ignore-end

chmod 644 /etc/cron.d/mautic

echo "Mautic cron jobs configured successfully."
echo "Log directory: $LOG_DIR"
echo ""
echo "Active jobs:"
echo "  - Segments update:      every 15 min"
echo "  - Campaigns rebuild:    every 15 min"
echo "  - Campaigns trigger:    every 5 min"
echo "  - Emails send:          every 5 min"
echo "  - Webhooks process:     every 10 min"
echo "  - Broadcasts send:      every 5 min"
echo "  - Import contacts:      every 10 min"
echo "  - Integration fetch:    every 30 min"
echo "  - Integration push:     every 30 min"
echo "  - Integration sync:     every 30 min"
echo "  - Maintenance cleanup:  daily 3:00 AM"
echo "  - IP lookup download:   weekly Sun 4:00 AM"
echo "  - Social monitor:       every 15 min"
echo "  - Knowledgebase:        daily 2:00 AM"
