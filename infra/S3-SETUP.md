# S3 Storage Setup Guide

## Overview
This guide covers configuring S3-compatible storage for the agency's marketing stack.

## Prerequisites
- S3-compatible storage account (AWS S3, DigitalOcean Spaces, Wasabi, or MinIO)
- Access key and secret key with read/write permissions
- Bucket created with appropriate CORS policy

## Bucket Configuration

### CORS Policy
```json
[
  {
    "AllowedHeaders": ["*"],
    "AllowedMethods": ["GET", "PUT", "POST", "DELETE"],
    "AllowedOrigins": ["https://*.yourdomain.com"],
    "ExposeHeaders": ["ETag", "Content-Length", "x-amz-request-id"],
    "MaxAgeSeconds": 3600
  }
]
```

### Bucket Policy (Public Read for Media)
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PublicReadGetObject",
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::agency-storage/wordpress/*/uploads/*"
    }
  ]
}
```

## WordPress Setup (WP Offload Media)

### 1. Install Plugin
```bash
# Via WP-CLI
wp plugin install amazon-s3-and-cloudfront --activate

# Or upload via WordPress admin:
# Plugins > Add New > Upload Plugin > amazon-s3-and-cloudfront.zip
```

### 2. Configure via WP-CLI
```bash
wp option update as3cf_settings '{"provider":"aws","access-key-id":"YOUR_KEY","secret-access-key":"YOUR_SECRET","region":"us-east-1","bucket":"agency-storage","path-format":"wordpress/${WP_DOMAIN}/uploads/${year}/${month}"}'
```

### 3. Verify Configuration
```bash
# Check plugin is active
wp plugin is-active amazon-s3-and-cloudfront

# Test upload
wp media import /tmp/test-image.jpg --porcelain
```

## Mautic Setup

Mautic v5 supports S3 storage via configuration. Set the following in your `.env`:

```bash
MAUTIC_S3_ENDPOINT=https://s3.amazonaws.com
MAUTIC_S3_REGION=us-east-1
MAUTIC_S3_ACCESS_KEY=your_access_key
MAUTIC_S3_SECRET_KEY=your_secret_key
MAUTIC_S3_BUCKET=agency-storage
MAUTIC_S3_BUCKET_URL=https://agency-storage.s3.amazonaws.com
```

## n8n Setup

n8n uses S3 for binary data storage. Configure via environment variables:

```bash
N8N_DEFAULT_BINARY_DATA_MODE: filesystem
S3_ENDPOINT: https://s3.amazonaws.com
S3_REGION: us-east-1
S3_ACCESS_KEY: your_access_key
S3_SECRET_KEY: your_secret_key
S3_BUCKET: agency-storage
```

## Backup Configuration

Backups automatically upload to S3 when configured. Verify with:

```bash
# Run backup
./scripts/backup.sh

# Verify S3 upload
aws s3 ls s3://agency-storage/backups/$(date +%Y/%m)/ --endpoint-url $S3_ENDPOINT
```

## Troubleshooting

### Connection Errors
- Verify endpoint URL matches your provider
- Check access key has correct permissions
- Ensure bucket exists and is accessible

### Permission Denied
- Check IAM policy or bucket policy
- Verify CORS configuration for browser uploads
- Test with `aws s3 ls` command first

### Slow Uploads
- Consider using a closer S3 region
- Enable transfer acceleration for AWS S3
- Use multipart uploads for large files
