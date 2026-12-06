#!/usr/bin/env bash
# ============================================================
# ConvoCX — WordPress Theme Deploy to FASTPANEL
# ============================================================
# Builds the ConvoCX WordPress theme and deploys it to the
# FASTPANEL-hosted WordPress instance at host.gocloudup.com.
#
# Usage:
#   chmod +x infra/wordpress/deploy-fastpanel.sh
#   # Manual build only (creates uploadable zip):
#   ./infra/wordpress/deploy-fastpanel.sh build
#
#   # WordPress admin auto-deploy (recommended; uses WP credentials):
#   export CONVOCX_WP_LOGIN="admin"
#   export CONVOCX_WP_PASSWORD="secret"
#   export CONVOCX_WP_SITE="https://convocx.com"
#   ./infra/wordpress/deploy-fastpanel.sh deploy-wp-admin
#
#   # SFTP upload (requires origin IP; host.gocloudup.com is Cloudflare-proxied):
#   export FASTPANEL_HOST="65.109.86.226"
#   export FASTPANEL_PORT="2222"
#   export FASTPANEL_USER="convocxsftp"
#   export FASTPANEL_SSH_KEY="/path/to/key"
#   export FASTPANEL_WP_THEMES_PATH="/var/www/convocx.com/wp-content/themes"
#   ./infra/wordpress/deploy-fastpanel.sh deploy
#
# After upload, activate the theme in WordPress admin:
#   Appearance → Themes → ConvoCX → Activate
# Then set the homepage template to "Landing Page".
# ============================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
THEME_DIR="${REPO_ROOT}/infra/wordpress/theme/convocx"
BUILD_DIR="${REPO_ROOT}/infra/wordpress/build"
ZIP_FILE="${BUILD_DIR}/convocx-theme.zip"

FASTPANEL_HOST="${FASTPANEL_HOST:-host.gocloudup.com}"
FASTPANEL_PORT="${FASTPANEL_PORT:-22}"
FASTPANEL_USER="${FASTPANEL_USER:-}"
FASTPANEL_SSH_KEY="${FASTPANEL_SSH_KEY:-}"
FASTPANEL_WP_THEMES_PATH="${FASTPANEL_WP_THEMES_PATH:-/var/www/wordpress/wp-content/themes}"

CONVOCX_WP_SITE="${CONVOCX_WP_SITE:-https://convocx.com}"
CONVOCX_WP_LOGIN="${CONVOCX_WP_LOGIN:-}"
CONVOCX_WP_PASSWORD="${CONVOCX_WP_PASSWORD:-}"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BOLD='\033[1m'; NC='\033[0m'

die()  { echo -e "${RED}[FATAL]${NC} $1"; exit 1; }
info() { echo -e "${GREEN}[INFO]${NC} $1"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }

usage() {
  cat <<EOF
Usage: $0 <command>

Commands:
  build            Build convocx-theme.zip in infra/wordpress/build/
  upload           Upload the built theme via SFTP/SSH
  deploy           Build + upload via SFTP/SSH
  deploy-wp-admin  Build + upload + activate via WordPress admin (recommended)
  clean            Remove build artifacts

Environment (for WordPress admin deploy):
  CONVOCX_WP_SITE        WordPress site URL (default: https://convocx.com)
  CONVOCX_WP_LOGIN       WordPress admin username
  CONVOCX_WP_PASSWORD    WordPress admin password

Environment (for SFTP/SSH upload):
  FASTPANEL_HOST         SSH/SFTP host (default: host.gocloudup.com)
  FASTPANEL_PORT         SSH/SFTP port (default: 22)
  FASTPANEL_USER         SSH/SFTP username
  FASTPANEL_SSH_KEY      Path to SSH private key (optional; uses ssh-agent or password auth if omitted)
  FASTPANEL_WP_THEMES_PATH  Remote WordPress themes directory
                            (default: /var/www/wordpress/wp-content/themes)

Examples:
  $0 build
  CONVOCX_WP_LOGIN=admin CONVOCX_WP_PASSWORD=secret $0 deploy-wp-admin
  FASTPANEL_HOST=65.109.86.226 FASTPANEL_PORT=2222 FASTPANEL_USER=convocxsftp $0 deploy
EOF
}

# ── Build theme zip ─────────────────────────────────────────
cmd_build() {
  if [ ! -d "${THEME_DIR}" ]; then
    die "Theme directory not found: ${THEME_DIR}"
  fi

  info "Building ConvoCX WordPress theme..."
  mkdir -p "${BUILD_DIR}"
  rm -f "${ZIP_FILE}"

  # Create a temporary staging directory so the zip root is "convocx/"
  local tmpdir
  tmpdir=$(mktemp -d)
  cp -R "${THEME_DIR}" "${tmpdir}/convocx"

  # Sanity checks
  [ -f "${tmpdir}/convocx/style.css" ] || die "Missing style.css"
  [ -f "${tmpdir}/convocx/functions.php" ] || die "Missing functions.php"
  [ -f "${tmpdir}/convocx/theme.json" ] || die "Missing theme.json"

  # Remove any OS metadata before zipping
  find "${tmpdir}/convocx" -type f \( -name '.DS_Store' -o -name 'Thumbs.db' \) -delete

  # Use Python zipfile when system `zip` is unavailable.
  if command -v zip >/dev/null 2>&1; then
    (cd "${tmpdir}" && zip -r "${ZIP_FILE}" convocx >/dev/null)
  else
    python3 - <<PY
import os, zipfile
source = os.path.join("${tmpdir}", "convocx")
with zipfile.ZipFile("${ZIP_FILE}", "w", zipfile.ZIP_DEFLATED) as zf:
    for root, dirs, files in os.walk(source):
        for f in files:
            full = os.path.join(root, f)
            arc = os.path.relpath(full, "${tmpdir}")
            zf.write(full, arc)
PY
  fi
  rm -rf "${tmpdir}"

  info "Theme package created: ${ZIP_FILE}"
  ls -lh "${ZIP_FILE}"
}

# ── Upload via SFTP/SSH ─────────────────────────────────────
cmd_upload() {
  [ -f "${ZIP_FILE}" ] || die "No zip found. Run '$0 build' first."

  if [ -z "${FASTPANEL_USER}" ]; then
    warn "FASTPANEL_USER is not set. Falling back to manual upload instructions."
    print_manual_steps
    return 0
  fi

  info "Uploading theme to ${FASTPANEL_HOST}:${FASTPANEL_WP_THEMES_PATH} ..."

  local ssh_opts=(-o BatchMode=yes -o StrictHostKeyChecking=accept-new)
  if [ -n "${FASTPANEL_SSH_KEY}" ]; then
    ssh_opts+=("-i" "${FASTPANEL_SSH_KEY}")
  fi

  # Upload zip, extract, and clean up on the remote host
  scp "${ssh_opts[@]}" "${ZIP_FILE}" "${FASTPANEL_USER}@${FASTPANEL_HOST}:${FASTPANEL_WP_THEMES_PATH}/convocx-theme.zip" || die "SCP upload failed"

  ssh "${ssh_opts[@]}" "${FASTPANEL_USER}@${FASTPANEL_HOST}" bash -s <<EOF
set -euo pipefail
cd "${FASTPANEL_WP_THEMES_PATH}"
unzip -o convocx-theme.zip -d . >/dev/null
rm -f convocx-theme.zip
chown -R www-data:www-data "${FASTPANEL_WP_THEMES_PATH}/convocx" || true
find "${FASTPANEL_WP_THEMES_PATH}/convocx" -type d -exec chmod 755 {} +
find "${FASTPANEL_WP_THEMES_PATH}/convocx" -type f -exec chmod 644 {} +
echo "Theme extracted and permissions set."
EOF

  info "Upload complete. Activate the theme in WordPress admin."
}

# ── WordPress admin auto-deploy ─────────────────────────────
cmd_deploy_wp_admin() {
  if [ -z "${CONVOCX_WP_LOGIN}" ] || [ -z "${CONVOCX_WP_PASSWORD}" ]; then
    warn "CONVOCX_WP_LOGIN and/or CONVOCX_WP_PASSWORD are not set."
    warn "Falling back to manual FASTPANEL instructions."
    print_manual_steps
    return 0
  fi

  [ -f "${ZIP_FILE}" ] || die "No zip found. Run '$0 build' first."

  info "Deploying theme via WordPress admin (${CONVOCX_WP_SITE})..."
  python3 "${REPO_ROOT}/infra/wordpress/deploy-wp-admin.py"
}

# ── Manual upload steps (fallback) ──────────────────────────
print_manual_steps() {
  cat <<EOF

${BOLD}Manual FASTPANEL deployment steps:${NC}

1. Build the theme package:
     ${BOLD}$0 build${NC}

2. Log into FASTPANEL at ${BOLD}https://${FASTPANEL_HOST}${NC}

3. Open File Manager for the convocx.com site and navigate to:
     ${BOLD}${FASTPANEL_WP_THEMES_PATH}${NC}

4. Upload the file:
     ${BOLD}${ZIP_FILE}${NC}

5. Extract the zip inside the themes directory so the folder is:
     ${BOLD}${FASTPANEL_WP_THEMES_PATH}/convocx/${NC}

6. In WordPress admin, go to ${BOLD}Appearance → Themes${NC} and activate ${BOLD}ConvoCX${NC}.

7. Go to ${BOLD}Pages → Add New${NC}, set the title to "Home", and choose the
   ${BOLD}Landing Page${NC} template. Publish it.

8. Go to ${BOLD}Settings → Reading${NC}, select "A static page", and set
   "Homepage" to the "Home" page you just created.

9. Go to ${BOLD}Appearance → Menus${NC}, create Primary and Footer menus, and
   assign them to the ${BOLD}Primary${NC} and ${BOLD}Footer${NC} locations.

10. Clear any page cache and verify https://convocx.com loads the ConvoCX theme.

EOF
}

# ── Clean build artifacts ───────────────────────────────────
cmd_clean() {
  rm -rf "${BUILD_DIR}"
  info "Build artifacts removed."
}

# ── Main dispatcher ─────────────────────────────────────────
main() {
  case "${1:-}" in
    build)
      cmd_build
      ;;
    upload)
      cmd_upload
      ;;
    deploy)
      cmd_build
      cmd_upload
      ;;
    deploy-wp-admin)
      cmd_build
      cmd_deploy_wp_admin
      ;;
    clean)
      cmd_clean
      ;;
    -h|--help|help)
      usage
      ;;
    *)
      usage
      exit 1
      ;;
  esac
}

main "$@"
