# WordPress Hosting Infrastructure Architecture

## Overview

Hosting infrastructure for the agency WordPress website using a containerized LEMP stack with security hardening, automated backups, and monitoring.

## System Diagram

```
┌─────────────────────────────────────────────────────────────┐
│                        VPS (Hetzner/DigitalOcean)            │
│                                                             │
│  ┌──────────────────────────────────────────────────────┐   │
│  │                    Traefik Proxy                      │   │
│  │              (SSL termination, routing)               │   │
│  └──────┬───────────────────────────────┬───────────────┘   │
│         │                               │                   │
│  ┌──────▼──────────┐          ┌─────────▼──────────────┐   │
│  │   WordPress     │          │   WordPress Staging    │   │
│  │   (Production)  │          │   (Staging)            │   │
│  │   :9000         │          │   :9001                │   │
│  └──────┬──────────┘          └─────────┬──────────────┘   │
│         │                               │                   │
│  ┌──────▼──────────┐          ┌─────────▼──────────────┐   │
│  │   MySQL 8.0     │          │   MySQL 8.0 (Staging)  │   │
│  │   :3306         │          │   :3307                │   │
│  └─────────────────┘          └────────────────────────┘   │
│                                                             │
│  ┌─────────────────┐          ┌──────────────────────────┐ │
│  │   Redis         │          │   fail2ban (host-level)  │ │
│  │   (Object Cache)│          │   SSH + Login protection │ │
│  └─────────────────┘          └──────────────────────────┘ │
│                                                             │
│  ┌──────────────────────────────────────────────────────┐   │
│  │   Backup System (cron + scripts)                     │   │
│  │   - Daily incremental (DB + uploads)                 │   │
│  │   - Weekly full (complete site)                      │   │
│  │   - 30-day retention, offsite copy                   │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                             │
│  ┌──────────────────────────────────────────────────────┐   │
│  │   Monitoring (Uptime Kuma / docker stats)            │   │
│  │   - Container health checks                          │   │
│  │   - Resource usage alerts                            │   │
│  │   - Uptime monitoring                                │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

## Component Responsibilities

### Traefik Reverse Proxy
- SSL termination via Let's Encrypt (ACME HTTP challenge)
- HTTP → HTTPS redirect
- Routing to production and staging based on hostname
- Rate limiting on login endpoints

### WordPress (PHP-FPM + Nginx)
- Nginx serves static files, proxies PHP to PHP-FPM
- PHP 8.2 with OPcache enabled
- Redis object caching via Redis Object Cache plugin
- Hardened file permissions (www-data ownership, 755/644)

### MySQL 8.0
- Dedicated database per environment (prod + staging)
- Binary logging enabled for point-in-time recovery
- Optimized for WordPress workload

### Redis
- Object caching for WordPress queries
- Transient storage
- Isolated from other services (dedicated instance)

### Security Layer
- fail2ban on host for SSH brute-force protection
- WordPress login rate limiting via Traefik middleware
- UFW firewall on host (only 22, 80, 443)
- SSH key-only authentication (no passwords)

### Backup System
- Daily: incremental database dump + new/modified uploads
- Weekly: full site archive (code + uploads + database)
- Retention: 30 days local, 7 days offsite
- Backup verification via restore test (monthly)
- **S3 Storage**: Uploads stored in S3 via WP Offload Media plugin
- **Offsite Backups**: Automated upload to S3 bucket

### Monitoring
- Docker health checks on all containers
- Uptime Kuma for external monitoring
- Resource usage tracking (CPU, memory, disk)
- Alert thresholds: 80% disk, 90% CPU for 5min, 95% memory

## Data Flow

```
User → HTTPS (443) → Traefik → Nginx → PHP-FPM → WordPress
                                          ↓
                                    MySQL (queries)
                                    Redis (cache)
```

## Failure Modes and Mitigations

| Failure Mode | Impact | Mitigation |
|---|---|---|
| VPS goes down | Site offline | Automated backups for quick restore on new VPS |
| MySQL crash | Site errors | Health check auto-restarts; daily backups |
| Disk full | Write failures | Monitoring alert at 80%; log rotation |
| SSL cert expiry | HTTPS errors | Auto-renewal via ACME; expiry monitoring |
| DDoS / brute force | Performance degradation | fail2ban, rate limiting, UFW |
| Bad deploy breaks site | Site broken | Staging validation; quick rollback via backup |

## Tradeoff Analysis

### Docker vs Bare Metal LEMP
- **Chosen: Docker** — reproducible environments, easy staging/prod parity, simple rollback
- **Tradeoff:** slight overhead (~5% CPU, ~200MB RAM) vs easier management

### Hetzner vs DigitalOcean
- **Recommended: Hetzner** — better price/performance for EU-hosted sites
- **Tradeoff:** fewer global regions vs DO; sufficient for agency target market

### Redis vs File-based Cache
- **Chosen: Redis** — significantly faster for concurrent traffic, scales better
- **Tradeoff:** additional service to manage; acceptable given Docker orchestration

### Self-hosted vs Managed WordPress
- **Chosen: Self-hosted** — full control, lower cost, aligns with agency's technical capabilities
- **Tradeoff:** more operational responsibility; mitigated by automation scripts

## VPS Sizing Recommendation

| Tier | CPU | RAM | Storage | Monthly Cost | Use Case |
|---|---|---|---|---|---|
| Minimum | 2 vCPU | 4 GB | 40 GB NVMe | ~$5 | Low traffic (<10k visits/mo) |
| Recommended | 4 vCPU | 8 GB | 80 GB NVMe | ~$10 | Medium traffic (10-50k visits/mo) |
| Growth | 4 vCPU | 16 GB | 160 GB NVMe | ~$20 | High traffic (50k+ visits/mo) |

**Start with Recommended tier.** Scale up when monitoring shows sustained resource pressure.
