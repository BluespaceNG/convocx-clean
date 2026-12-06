# S3 Storage and Currency Configuration Guide

## Overview

This document covers S3 storage backend configuration and Naira (NGN) currency settings
across all agency services.

## S3 Storage Configuration

### S3 Bucket Structure

```
s3://agency-storage/
├── wordpress/
│   ├── uploads/          # WordPress media files
│   └── backups/          # Site backups
├── mautic/
│   ├── assets/           # Email assets, images
│   └── backups/          # Mautic backups
├── tracardi/
│   ├── snapshots/        # Elasticsearch snapshots
│   └── exports/          # Data exports
├── directus/
│   ├── uploads/          # Directus file uploads
│   └── backups/          # Database backups
├── frappe/
│   ├── private/          # Private files
│   ├── public/           # Public files
│   └── backups/          # Site backups
└── n8n/
    └── exports/          # Workflow exports
```

### Service Configurations

#### 1. WordPress (WP Offload Media / S3 Uploads)

Already configured in `infra/wordpress/docker-compose.yml`:

```php
define('AS3CF_SETTINGS', serialize([
    'provider' => 'aws',
    'access-key-id' => '${S3_ACCESS_KEY}',
    'secret-access-key' => '${S3_SECRET_KEY}',
]));
define('WP_S3_BUCKET', '${S3_WORDPRESS_BUCKET}');
define('WP_S3_REGION', '${S3_REGION}');
define('WP_S3_ENDPOINT', '${S3_ENDPOINT}');
```

**Environment variables needed:**
```
S3_ACCESS_KEY=your_access_key
S3_SECRET_KEY=your_secret_key
S3_WORDPRESS_BUCKET=agency-storage
S3_REGION=us-east-1
S3_ENDPOINT=https://s3.amazonaws.com  # or custom S3-compatible endpoint
```

#### 2. Mautic

Mautic does not natively support S3 for assets. Use one of these approaches:

**Option A: S3FS mount (recommended)**
```bash
# Install s3fs
apt-get install s3fs

# Mount S3 bucket
s3fs agency-storage /var/www/html/media \
  -o allow_other,use_cache=/tmp,url=https://s3.amazonaws.com \
  -o passwd_file=/etc/passwd-s3fs
```

**Option B: Plugin**
Install a third-party S3 plugin for Mautic asset storage.

#### 3. Tracardi (Elasticsearch Snapshots)

Configure Elasticsearch snapshot repository to use S3:

```bash
# Install S3 repository plugin in Elasticsearch
docker exec marketing-tracardi-es \
  bin/elasticsearch-plugin install repository-s3

# Configure S3 credentials
docker exec marketing-tracardi-es \
  bin/elasticsearch-keystore add s3.client.default.access_key
docker exec marketing-tracardi-es \
  bin/elasticsearch-keystore add s3.client.default.secret_key

# Register snapshot repository
curl -X PUT "http://localhost:9200/_snapshot/tracardi_s3" \
  -u elastic:${ES_PASSWORD} \
  -H "Content-Type: application/json" \
  -d '{
    "type": "s3",
    "settings": {
      "bucket": "agency-storage",
      "base_path": "tracardi/snapshots",
      "region": "us-east-1"
    }
  }'
```

#### 4. Directus

Directus supports S3 natively via storage configuration:

```yaml
# docker-compose addition for Directus
environment:
  STORAGE_DRIVER: s3
  STORAGE_S3_KEY: ${S3_ACCESS_KEY}
  STORAGE_S3_SECRET: ${S3_SECRET_KEY}
  STORAGE_S3_BUCKET: agency-storage
  STORAGE_S3_REGION: us-east-1
  STORAGE_S3_ENDPOINT: https://s3.amazonaws.com
  STORAGE_S3_ROOT: directus/uploads
```

#### 5. Frappe/ERPNext

Frappe supports S3 via custom app or backup to S3:

```bash
# Set backup to S3 in site_config.json
bench --site yoursite set-config backup_path "/path/to/backups"

# Use rclone for S3 backup sync
rclone sync /home/frappe/frappe-bench/sites/yoursite/private/backups \
  s3:agency-storage/frappe/backups \
  --s3-access-key-id ${S3_ACCESS_KEY} \
  --s3-secret-access-key ${S3_SECRET_KEY}
```

#### 6. n8n

n8n does not natively use S3 for storage. Use the email verification workflow
to export workflow backups to S3 via n8n's HTTP node:

```json
// n8n HTTP node to upload to S3
{
  "method": "PUT",
  "url": "https://s3.amazonaws.com/agency-storage/n8n/exports/workflow-backup.json",
  "headers": {
    "Authorization": "AWS4-HMAC-SHA256 Credential=..."
  }
}
```

## Currency Configuration (NGN - Nigerian Naira)

### Service Configurations

#### 1. WordPress / WooCommerce

Already configured in `infra/wordpress/docker-compose.yml`:

```php
define('WOOCOMMERCE_CURRENCY', 'NGN');
define('DEFAULT_CURRENCY', 'NGN');
define('CURRENCY_SYMBOL', '₦');
```

#### 2. Frappe / ERPNext

```python
# In site_config.json or via bench
bench --site yoursite set-config default_currency "NGN"

# Or via ERPNext UI:
# Accounting Settings -> Default Currency -> NGN
```

#### 3. Mautic

Mautic does not have currency settings (email marketing platform).

#### 4. Directus

Directus does not have built-in currency settings. Configure in your data model:

```json
// In your schema for pricing fields
{
  "field": "price",
  "type": "decimal",
  "meta": {
    "display": "currency",
    "display_options": {
      "currency": "NGN",
      "symbol": "₦"
    }
  }
}
```

#### 5. n8n / Tracardi

No currency configuration needed (automation and CDP platforms).

## Environment Variables Template

Add these to your `.env` file:

```
# ============================================
# S3 Storage Configuration
# ============================================
S3_ACCESS_KEY=your_access_key_here
S3_SECRET_KEY=your_secret_key_here
S3_REGION=us-east-1
S3_ENDPOINT=https://s3.amazonaws.com
S3_WORDPRESS_BUCKET=agency-storage

# ============================================
# Currency Configuration
# ============================================
DEFAULT_CURRENCY=NGN
CURRENCY_SYMBOL=₦
```

## Verification Checklist

- [ ] WordPress uploads go to S3 (test by uploading media)
- [ ] Tracardi Elasticsearch snapshots stored in S3
- [ ] Directus files stored in S3
- [ ] Frappe backups synced to S3
- [ ] WooCommerce prices display in NGN
- [ ] ERPNext default currency is NGN
- [ ] S3 bucket policy restricts access to agency IPs only
- [ ] S3 lifecycle policy for old backups (delete after 90 days)
