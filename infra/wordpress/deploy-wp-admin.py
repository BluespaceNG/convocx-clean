#!/usr/bin/env python3
"""
ConvoCX — WordPress Admin Theme Deploy

Uploads and activates the ConvoCX WordPress theme through the WordPress admin
interface. This works even when the public hostname is Cloudflare-proxied and
SFTP/SSH is only reachable on the origin IP.

Environment:
    CONVOCX_WP_SITE        WordPress site URL (default: https://convocx.com)
    CONVOCX_WP_LOGIN       WordPress admin username
    CONVOCX_WP_PASSWORD    WordPress admin password
"""

import html
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


SITE = os.environ.get("CONVOCX_WP_SITE", "https://convocx.com").rstrip("/")
LOGIN = os.environ.get("CONVOCX_WP_LOGIN", "")
PASSWORD = os.environ.get("CONVOCX_WP_PASSWORD", "")

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
ZIP_FILE = REPO_ROOT / "infra" / "wordpress" / "build" / "convocx-theme.zip"


def eprint(msg: str) -> None:
    print(msg, file=sys.stderr)


def log(msg: str) -> None:
    print(f"[INFO] {msg}")


def warn(msg: str) -> None:
    print(f"[WARN] {msg}", file=sys.stderr)


def fatal(msg: str) -> None:
    eprint(f"[FATAL] {msg}")
    sys.exit(1)


def build_opener() -> urllib.request.OpenerDirector:
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor())


def login_admin(opener: urllib.request.OpenerDirector) -> None:
    if not LOGIN or not PASSWORD:
        fatal("CONVOCX_WP_LOGIN and CONVOCX_WP_PASSWORD are required")

    login_page = opener.open(
        urllib.request.Request(
            f"{SITE}/wp-login.php",
            headers={"User-Agent": "Mozilla/5.0"},
        ),
        timeout=30,
    ).read().decode("utf-8", errors="ignore")

    redirect_to = ""
    m = re.search(r'name="redirect_to"[^>]*value="([^"]+)"', login_page)
    if m:
        redirect_to = html.unescape(m.group(1))
    if not redirect_to:
        redirect_to = f"{SITE}/wp-admin/"

    data = urllib.parse.urlencode(
        {
            "log": LOGIN,
            "pwd": PASSWORD,
            "wp-submit": "Log In",
            "redirect_to": redirect_to,
            "testcookie": "1",
        }
    ).encode()

    resp = opener.open(
        urllib.request.Request(
            f"{SITE}/wp-login.php",
            data=data,
            headers={"User-Agent": "Mozilla/5.0", "Referer": f"{SITE}/wp-login.php"},
            method="POST",
        ),
        timeout=30,
    )
    final_url = resp.geturl()
    if "/wp-admin" not in final_url:
        fatal(f"WordPress login failed; redirected to {final_url}")
    log("Logged in to WordPress admin")


def get_rest_nonce(opener: urllib.request.OpenerDirector) -> str:
    dashboard = (
        opener.open(
            urllib.request.Request(
                f"{SITE}/wp-admin/", headers={"User-Agent": "Mozilla/5.0"}
            ),
            timeout=30,
        )
        .read()
        .decode("utf-8", errors="ignore")
    )
    m = re.search(r'wpApiSettings\s*=\s*\{[^}]*"nonce"\s*:\s*"([^"]+)"', dashboard)
    if not m:
        fatal("Could not extract WordPress REST nonce from admin dashboard")
    return m.group(1)


def get_active_theme(opener: urllib.request.OpenerDirector, nonce: str) -> str:
    req = urllib.request.Request(
        f"{SITE}/wp-json/wp/v2/themes?status=active",
        headers={"User-Agent": "Mozilla/5.0", "X-WP-Nonce": nonce},
    )
    try:
        resp = opener.open(req, timeout=30)
        data = resp.read().decode("utf-8")
        match = re.search(r'"stylesheet":"([^"]+)"', data)
        return match.group(1) if match else "unknown"
    except urllib.error.HTTPError as e:
        warn(f"Could not determine active theme: {e.code} {e.reason}")
        return "unknown"


def upload_theme(opener: urllib.request.OpenerDirector) -> None:
    if not ZIP_FILE.exists():
        fatal(f"Theme zip not found: {ZIP_FILE}")

    # Fetch the theme-install page to extract the upload nonce.
    install_page = (
        opener.open(
            urllib.request.Request(
                f"{SITE}/wp-admin/theme-install.php",
                headers={"User-Agent": "Mozilla/5.0"},
            ),
            timeout=30,
        )
        .read()
        .decode("utf-8", errors="ignore")
    )

    m = re.search(r'name="_wpnonce"[^>]*value="([^"]+)"', install_page)
    if not m:
        fatal("Could not extract upload nonce from theme-install.php")
    nonce = m.group(1)

    # Build multipart/form-data manually so we have no external dependencies.
    boundary = "----ConvoCXBoundary7d0c0a5e"
    zip_bytes = ZIP_FILE.read_bytes()
    body = (
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="_wpnonce"\r\n\r\n'
        f"{nonce}\r\n"
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="install-theme-submit"\r\n\r\n'
        "Install Now\r\n"
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="overwrite"\r\n\r\n'
        "1\r\n"
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="themezip"; '
        f'filename="{ZIP_FILE.name}"\r\n'
        "Content-Type: application/zip\r\n\r\n"
    ).encode()
    body += zip_bytes
    body += f"\r\n--{boundary}--\r\n".encode()

    req = urllib.request.Request(
        f"{SITE}/wp-admin/update.php?action=upload-theme",
        data=body,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Referer": f"{SITE}/wp-admin/theme-install.php",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
        method="POST",
    )

    result = opener.open(req, timeout=120).read().decode("utf-8", errors="ignore")
    result_text = re.sub(r"<[^>]+>", " ", result)
    result_text = re.sub(r"\s+", " ", result_text).strip()

    if "Theme installed successfully" in result_text:
        log("Theme uploaded successfully")
        return
    if "theme is already installed" in result_text.lower():
        log("Theme already installed")
        return

    # Surface the error message if WordPress returned one.
    for pattern in (
        r"Installing theme from uploaded file:.*?Theme installed successfully",
        r"Theme installation failed.*?(?=\s{2,}|$)",
        r"Unpacking the package.*? failed",
    ):
        match = re.search(pattern, result_text, re.IGNORECASE)
        if match:
            fatal(f"Theme upload failed: {match.group(0)}")
    fatal("Theme upload failed; check the HTML response for details")


def list_themes(opener: urllib.request.OpenerDirector, nonce: str) -> list[str]:
    req = urllib.request.Request(
        f"{SITE}/wp-json/wp/v2/themes",
        headers={"User-Agent": "Mozilla/5.0", "X-WP-Nonce": nonce},
    )
    try:
        resp = opener.open(req, timeout=30)
        data = resp.read().decode("utf-8")
        return re.findall(r'"stylesheet":"([^"]+)"', data)
    except urllib.error.HTTPError as e:
        warn(f"Could not list themes: {e.code} {e.reason}")
        return []


def activate_theme_admin(opener: urllib.request.OpenerDirector, stylesheet: str) -> None:
    themes_page = (
        opener.open(
            urllib.request.Request(
                f"{SITE}/wp-admin/themes.php",
                headers={"User-Agent": "Mozilla/5.0"},
            ),
            timeout=30,
        )
        .read()
        .decode("utf-8", errors="ignore")
    )
    themes_page = html.unescape(themes_page)

    escaped = re.escape(stylesheet)
    m = re.search(
        rf'href="([^"]*themes\.php\?action=activate[^"]*stylesheet={escaped}[^"]*)"',
        themes_page,
    )
    if not m:
        fatal(f"Could not find activation link for theme '{stylesheet}'")

    activate_url = m.group(1)
    opener.open(
        urllib.request.Request(
            activate_url,
            headers={"User-Agent": "Mozilla/5.0", "Referer": f"{SITE}/wp-admin/themes.php"},
        ),
        timeout=30,
    )
    log(f"Activated theme '{stylesheet}'")


def delete_convocx_theme(opener: urllib.request.OpenerDirector) -> None:
    themes_page = (
        opener.open(
            urllib.request.Request(
                f"{SITE}/wp-admin/themes.php",
                headers={"User-Agent": "Mozilla/5.0"},
            ),
            timeout=30,
        )
        .read()
        .decode("utf-8", errors="ignore")
    )
    themes_page = html.unescape(themes_page)

    m = re.search(
        r'themes\.php\?action=delete(?:&|&amp;)stylesheet=convocx(?:&|&amp;)_wpnonce=[a-f0-9]+',
        themes_page,
    )
    if not m:
        log("ConvoCX theme delete link missing; it may not be installed")
        return

    delete_url = f"{SITE}/wp-admin/{html.unescape(m.group(0))}"
    opener.open(
        urllib.request.Request(
            delete_url,
            headers={"User-Agent": "Mozilla/5.0", "Referer": f"{SITE}/wp-admin/themes.php"},
        ),
        timeout=30,
    )
    log("Deleted old ConvoCX theme")


def get_page_by_slug(
    opener: urllib.request.OpenerDirector, nonce: str, slug: str
) -> int | None:
    """Return the first page ID matching the slug, or None.

    Use a sparse _fields parameter to avoid broken REST fields added by
    third-party plugins that can cause 500 errors on the pages collection.
    """
    req = urllib.request.Request(
        f"{SITE}/wp-json/wp/v2/pages?slug={slug}&_fields=id,slug,status",
        headers={"User-Agent": "Mozilla/5.0", "X-WP-Nonce": nonce},
    )
    try:
        resp = opener.open(req, timeout=30)
        pages = resp.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        warn(f"Could not list page '{slug}': {e.code} {e.reason}")
        return None

    match = re.search(r'"id":(\d+)', pages)
    if match:
        return int(match.group(1))
    return None


def update_page(
    opener: urllib.request.OpenerDirector,
    nonce: str,
    page_id: int,
    data: dict[str, str],
) -> bool:
    """Update an existing page via the REST API."""
    body = urllib.parse.urlencode(data).encode()
    req = urllib.request.Request(
        f"{SITE}/wp-json/wp/v2/pages/{page_id}",
        data=body,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Content-Type": "application/x-www-form-urlencoded",
            "X-WP-Nonce": nonce,
        },
        method="POST",
    )
    try:
        opener.open(req, timeout=30)
        log(f"Updated page ID {page_id}")
        return True
    except urllib.error.HTTPError as e:
        warn(f"Could not update page ID {page_id}: {e.code} {e.reason}")
        return False


def ensure_homepage_landing(opener: urllib.request.OpenerDirector, nonce: str) -> None:
    """Create or update the homepage with the Landing Page template and slug 'home'."""
    # Prefer a page whose slug is already "home".
    page_id = get_page_by_slug(opener, nonce, "home")

    if page_id is None:
        # Fall back to the previous homepage slug and rename it.
        page_id = get_page_by_slug(opener, nonce, "home-convocx")
        if page_id:
            log("Renaming existing homepage slug from 'home-convocx' to 'home'")

    if page_id:
        update_page(
            opener,
            nonce,
            page_id,
            {
                "title": "Home",
                "slug": "home",
                "template": "page-landing-page.php",
                "content": "",
                "status": "publish",
            },
        )
    else:
        # Create a new page with the Landing Page template.
        body = urllib.parse.urlencode(
            {
                "title": "Home",
                "slug": "home",
                "status": "publish",
                "template": "page-landing-page.php",
                "content": "",
            }
        ).encode()
        req = urllib.request.Request(
            f"{SITE}/wp-json/wp/v2/pages",
            data=body,
            headers={
                "User-Agent": "Mozilla/5.0",
                "Content-Type": "application/x-www-form-urlencoded",
                "X-WP-Nonce": nonce,
            },
            method="POST",
        )
        try:
            resp = opener.open(req, timeout=30)
            created = resp.read().decode("utf-8")
            match = re.search(r'"id":(\d+)', created)
            if not match:
                fatal("Could not create homepage")
            page_id = int(match.group(1))
            log(f"Created homepage (ID {page_id}) with Landing Page template")
        except urllib.error.HTTPError as e:
            warn(f"Could not create homepage: {e.code} {e.reason}")
            return

    if not page_id:
        warn("No homepage page ID available; cannot set static front page")
        return

    # Ensure it is set as the static front page.
    body = urllib.parse.urlencode(
        {"show_on_front": "page", "page_on_front": page_id}
    ).encode()
    req = urllib.request.Request(
        f"{SITE}/wp-json/wp/v2/settings",
        data=body,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Content-Type": "application/x-www-form-urlencoded",
            "X-WP-Nonce": nonce,
        },
        method="POST",
    )
    try:
        opener.open(req, timeout=30)
        log("Homepage set to Landing Page")
    except urllib.error.HTTPError as e:
        warn(f"Could not set homepage: {e.code} {e.reason}")


def get_or_create_page(
    opener: urllib.request.OpenerDirector,
    nonce: str,
    slug: str,
    title: str,
    template: str = "",
    content: str = "",
) -> int | None:
    """Return a page ID, creating the page if it does not exist."""
    req = urllib.request.Request(
        f"{SITE}/wp-json/wp/v2/pages?slug={slug}",
        headers={"User-Agent": "Mozilla/5.0", "X-WP-Nonce": nonce},
    )
    try:
        resp = opener.open(req, timeout=30)
        pages = resp.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        warn(f"Could not list page '{slug}': {e.code} {e.reason}")
        return None

    match = re.search(r'"id":(\d+)', pages)
    if match:
        page_id = int(match.group(1))
        log(f"Found existing page '{slug}' (ID {page_id})")
        update_data = {
            "title": title,
            "slug": slug,
            "status": "publish",
            "content": content,
        }
        if template:
            update_data["template"] = template
        update_page(opener, nonce, page_id, update_data)
        return page_id

    body_data = {
        "title": title,
        "slug": slug,
        "status": "publish",
        "content": content,
    }
    if template:
        body_data["template"] = template

    body = urllib.parse.urlencode(body_data).encode()
    req = urllib.request.Request(
        f"{SITE}/wp-json/wp/v2/pages",
        data=body,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Content-Type": "application/x-www-form-urlencoded",
            "X-WP-Nonce": nonce,
        },
        method="POST",
    )
    try:
        resp = opener.open(req, timeout=30)
        created = resp.read().decode("utf-8")
        match = re.search(r'"id":(\d+)', created)
        if not match:
            warn(f"Could not create page '{slug}': no id in response")
            return None
        page_id = int(match.group(1))
        log(f"Created page '{slug}' (ID {page_id})")
        return page_id
    except urllib.error.HTTPError as e:
        warn(f"Could not create page '{slug}': {e.code} {e.reason}")
        return None


def ensure_site_pages(opener: urllib.request.OpenerDirector, nonce: str) -> None:
    """Create the standard marketing pages so header/footer links resolve."""
    get_or_create_page(
        opener,
        nonce,
        "features",
        "Features",
        template="page-features.php",
        content="<p>ConvoCX unifies every customer conversation channel in one place.</p>",
    )
    get_or_create_page(
        opener,
        nonce,
        "pricing",
        "Pricing",
        template="page-pricing.php",
        content="<p>Simple, transparent pricing billed in Nigerian Naira.</p>",
    )
    get_or_create_page(
        opener,
        nonce,
        "about",
        "About",
        template="page-about.php",
        content="<p>ConvoCX is a unified messaging inbox for social media, chat, web, and email.</p>",
    )
    get_or_create_page(
        opener,
        nonce,
        "contact",
        "Contact",
        template="page-contact.php",
        content="<p>Have a question? Email us at hello@convocx.com or use the form below.</p>",
    )
    blog_id = get_or_create_page(
        opener,
        nonce,
        "blog",
        "Blog",
        content="<p>Tips, product updates, and insights from the ConvoCX team.</p>",
    )
    get_or_create_page(
        opener,
        nonce,
        "privacy-policy",
        "Privacy Policy",
        template="page-privacy-policy.php",
        content="<p>We respect your privacy and protect your data.</p>",
    )
    get_or_create_page(
        opener,
        nonce,
        "terms-of-service",
        "Terms of Service",
        template="page-terms-of-service.php",
        content="<p>By using ConvoCX, you agree to these terms.</p>",
    )

    if blog_id:
        body = urllib.parse.urlencode(
            {"page_for_posts": blog_id}
        ).encode()
        req = urllib.request.Request(
            f"{SITE}/wp-json/wp/v2/settings",
            data=body,
            headers={
                "User-Agent": "Mozilla/5.0",
                "Content-Type": "application/x-www-form-urlencoded",
                "X-WP-Nonce": nonce,
            },
            method="POST",
        )
        try:
            opener.open(req, timeout=30)
            log("Blog page set as posts page")
        except urllib.error.HTTPError as e:
            warn(f"Could not set posts page: {e.code} {e.reason}")


def verify(opener: urllib.request.OpenerDirector, nonce: str) -> None:
    active = get_active_theme(opener, nonce)
    if active != "convocx":
        fatal(f"Verification failed: active theme is '{active}', expected 'convocx'")

    try:
        homepage = (
            opener.open(
                urllib.request.Request(SITE, headers={"User-Agent": "Mozilla/5.0"}),
                timeout=30,
            )
            .read()
            .decode("utf-8", errors="ignore")
        )
    except urllib.error.HTTPError as e:
        fatal(f"Verification failed: homepage returned {e.code}")

    if "WordPress &rsaquo; Error" in homepage:
        fatal("Verification failed: homepage shows a WordPress error")
    if "cx-hero" not in homepage:
        fatal("Verification failed: Landing Page hero not found on homepage")
    if "thecx" in homepage:
        fatal("Verification failed: old thecx theme still present on homepage")

    log("Verification passed: ConvoCX theme is live on the homepage")


def main() -> int:
    if not ZIP_FILE.exists():
        fatal(f"No theme zip found at {ZIP_FILE}; run the build step first")

    opener = build_opener()
    login_admin(opener)
    nonce = get_rest_nonce(opener)

    active = get_active_theme(opener, nonce)
    if active == "convocx":
        themes = list_themes(opener, nonce)
        fallback = next((t for t in themes if t != "convocx"), None)
        if not fallback:
            fatal("No fallback theme available; cannot safely replace ConvoCX theme")
        activate_theme_admin(opener, fallback)

    delete_convocx_theme(opener)
    upload_theme(opener)
    activate_theme_admin(opener, "convocx")
    ensure_homepage_landing(opener, nonce)
    ensure_site_pages(opener, nonce)
    verify(opener, nonce)

    print(f"\nDeployed ConvoCX theme to {SITE}")
    print("Next manual steps (if menus are empty):")
    print("  1. Appearance → Menus → create Primary and Footer menus")
    print("  2. Clear any page cache / CDN cache")
    return 0


if __name__ == "__main__":
    sys.exit(main())
