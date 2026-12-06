# WordPress Hosting Infrastructure

Containerized WordPress hosting with security hardening, automated backups, and monitoring.

## Quick Start

### 1. Provision VPS

```bash
# On a fresh Ubuntu 22.04/24.04 VPS
sudo bash scripts/provision.sh
```

### 2. Configure Environment

```bash
cp .env.example .env
# Edit .env with your domain, passwords, and credentials
```

### 3. Deploy

```bash
# Production only
bash scripts/deploy.sh production

# Production + Staging
bash scripts/deploy.sh production
bash scripts/deploy.sh staging
```

### 4. Complete Setup

```bash
# Set up automated backups
sudo bash scripts/setup-backup-cron.sh

# Set up monitoring
bash scripts/setup-monitoring.sh
```

## Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md) for full system design.

## Services

| Service | Container | Port | Description |
|---|---|---|---|
| WordPress PHP | wp-prod-php | 9000 | PHP-FPM for WordPress |
| WordPress Nginx | wp-prod-nginx | 80 | Static file serving, proxy to PHP |
| MySQL | wp-prod-db | 3306 | WordPress database |
| Redis | wp-prod-redis | 6379 | Object caching |
| WP-Cron | wp-prod-cron | - | External cron runner |

## Staging Environment

Staging mirrors production and is protected by basic auth.

```bash
# Start staging
docker compose --env-file .env --profile staging up -d

# Push production to staging
bash scripts/push-to-staging.sh
```

## Backup & Restore

```bash
# Manual backup
bash scripts/backup.sh daily    # Database + incremental uploads
bash scripts/backup.sh weekly   # Full site backup

# Restore from backup
bash scripts/rollback.sh 20260518_020000
```

## Monitoring

```bash
# Check health
bash monitoring/health-check.sh

# Resource report
bash monitoring/resource-monitor.sh

# Enable Uptime Kuma dashboard
docker compose --env-file .env -f docker-compose.yml -f monitoring/docker-compose.monitoring.yml --profile monitoring up -d
```

## File Structure

```
wordpress/
├── ARCHITECTURE.md          # System architecture document
├── docker-compose.yml       # WordPress services definition
├── .env.example             # Environment template
├── .gitignore
├── nginx/
│   ├── prod.conf            # Production Nginx config
│   ├── staging.conf         # Staging Nginx config
│   └── wordpress.conf       # Shared FastCGI params
├── php/
│   └── custom.ini           # PHP optimization settings
├── scripts/
│   ├── provision.sh         # VPS setup script
│   ├── deploy.sh            # Deployment script
│   ├── backup.sh            # Backup script
│   ├── rollback.sh          # Restore from backup
│   ├── push-to-staging.sh   # Sync prod → staging
│   ├── setup-backup-cron.sh # Install backup cron
│   └── setup-monitoring.sh  # Install monitoring
├── backup/                  # Backup storage (gitignored)
│   ├── database/
│   ├── uploads/
│   ├── full/
│   └── logs/
└── monitoring/
    ├── health-check.sh
    ├── resource-monitor.sh
    └── docker-compose.monitoring.yml
```

## Security Checklist

- [x] SSH key-only authentication
- [x] UFW firewall (22, 80, 443 only)
- [x] fail2ban for SSH protection
- [x] SSL via Let's Encrypt (auto-renewal)
- [x] PHP dangerous functions disabled
- [x] WordPress file permissions hardened
- [x] Security headers (X-Frame-Options, X-Content-Type-Options, etc.)
- [x] XML-RPC rate limiting
- [x] Staging protected by basic auth
- [x] Automatic security updates enabled
- [x] Database credentials via environment variables
- [x] No secrets in version control

## Rollback Plan

If a deployment causes issues:

1. Identify the backup to restore: `ls backup/database/`
2. Run rollback: `bash scripts/rollback.sh <backup-date>`
3. Verify site is working
4. If needed, rollback again using the pre-rollback backup
