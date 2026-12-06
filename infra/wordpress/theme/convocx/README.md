# ConvoCX WordPress Theme

Brand-compliant WordPress theme for [convocx.com](https://convocx.com).

## Brand System

- **Primary color:** violet `#7c5cfc`
- **Typography:** Inter (Google Fonts)
- **Icons:** Lucide-style line icons (inlined SVG)
- **Mode:** Light default
- **Dark surface:** `#0a0a14`

## Theme Structure

```
convocx/
├── style.css              # Theme header
├── theme.json             # Block editor colors, typography, spacing
├── functions.php          # Theme setup, asset enqueue, menus
├── index.php              # Fallback blog/home template
├── page.php               # Default page template
├── page-landing-page.php  # Landing page template
├── single.php             # Blog post template
├── 404.php                # 404 page
├── header.php             # Site header / navigation
├── footer.php             # Site footer
├── templates/             # Block-based FSE templates
├── parts/                 # Block template parts
├── inc/                   # PHP helpers
├── assets/                # CSS, JS, icons
└── screenshot.png         # Theme preview
```

## Installation

1. Zip the `convocx` folder.
2. In WordPress admin, go to **Appearance → Themes → Add New → Upload Theme**.
3. Activate the theme.
4. Assign menus to **Primary** and **Footer** locations.
5. Set the homepage to use the **Landing Page** template.

## Development

- Update colors in `theme.json` and `assets/css/main.css`.
- SVG icons are in `inc/icons.php`.
- CSS utilities mirror the ConvoCX design token scale.

## Deployment

Use the deploy script at `infra/wordpress/deploy-fastpanel.sh`:

```bash
# Build the theme zip
./infra/wordpress/deploy-fastpanel.sh build

# Automated deploy via WordPress admin (recommended)
export CONVOCX_WP_LOGIN="admin"
export CONVOCX_WP_PASSWORD="secret"
./infra/wordpress/deploy-fastpanel.sh deploy-wp-admin

# Or upload via SFTP/SSH (requires origin IP/key)
export FASTPANEL_HOST="65.109.86.226"
export FASTPANEL_PORT="2222"
export FASTPANEL_USER="your-user"
export FASTPANEL_SSH_KEY="/path/to/key"
./infra/wordpress/deploy-fastpanel.sh deploy
```

The WordPress admin deploy is recommended because `host.gocloudup.com` is
Cloudflare-proxied and SFTP/SSH is only available on the origin IP. The script
uploads the theme, activates it, and sets the homepage to the Landing Page
template automatically.

For manual upload, the script prints step-by-step FASTPANEL instructions when
credentials are not configured.

This theme is intended to be deployed to the FASTPANEL-hosted WordPress instance
at `host.gocloudup.com` for `convocx.com`.
