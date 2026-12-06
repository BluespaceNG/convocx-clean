<?php
/**
 * ConvoCX Theme Functions
 *
 * @package ConvoCX
 * @version 1.0.0
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Theme version for cache busting.
 */
define( 'CONVOCX_THEME_VERSION', wp_get_theme()->get( 'Version' ) ?: '1.0.0' );

/**
 * Load helper files.
 */
require_once get_template_directory() . '/inc/icons.php';
require_once get_template_directory() . '/inc/helpers.php';

/**
 * Setup theme defaults and registers support for various WordPress features.
 */
function convocx_setup(): void {
	load_theme_textdomain( 'convocx', get_template_directory() . '/languages' );

	add_theme_support( 'automatic-feed-links' );
	add_theme_support( 'title-tag' );
	add_theme_support( 'post-thumbnails' );
	add_theme_support( 'editor-styles' );
	add_theme_support( 'wp-block-styles' );
	add_theme_support( 'responsive-embeds' );
	add_theme_support( 'align-wide' );
	add_theme_support( 'custom-logo', [
		'width'       => 240,
		'height'      => 64,
		'flex-width'  => true,
		'flex-height' => true,
	] );
	add_theme_support( 'html5', [
		'comment-list',
		'comment-form',
		'search-form',
		'gallery',
		'caption',
		'script',
		'style',
	] );

	register_nav_menus( [
		'primary' => __( 'Primary Menu', 'convocx' ),
		'footer'  => __( 'Footer Menu', 'convocx' ),
	] );
}
add_action( 'after_setup_theme', 'convocx_setup' );

/**
 * Enqueue scripts and styles.
 */
function convocx_scripts(): void {
	// Google Fonts — Inter (self-hosting recommended in production; CDN used here for portability).
	wp_enqueue_style(
		'convocx-fonts',
		'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap',
		[],
		null
	);

	// Theme stylesheet.
	wp_enqueue_style(
		'convocx-main',
		get_template_directory_uri() . '/assets/css/main.css',
		[],
		CONVOCX_THEME_VERSION
	);

	// Theme JavaScript.
	wp_enqueue_script(
		'convocx-main',
		get_template_directory_uri() . '/assets/js/main.js',
		[],
		CONVOCX_THEME_VERSION,
		true
	);
}
add_action( 'wp_enqueue_scripts', 'convocx_scripts' );

/**
 * Enqueue block editor assets.
 */
function convocx_editor_assets(): void {
	wp_enqueue_style(
		'convocx-editor',
		get_template_directory_uri() . '/assets/css/editor.css',
		[],
		CONVOCX_THEME_VERSION
	);
}
add_action( 'enqueue_block_editor_assets', 'convocx_editor_assets' );

/**
 * Add custom block category for ConvoCX patterns.
 */
function convocx_block_category( array $categories ): array {
	return array_merge(
		$categories,
		[
			[
				'slug'  => 'convocx',
				'title' => __( 'ConvoCX', 'convocx' ),
			],
		]
	);
}
add_filter( 'block_categories_all', 'convocx_block_category' );

/**
 * Register block patterns.
 */
function convocx_register_patterns(): void {
	register_block_pattern_category(
		'convocx',
		[ 'label' => __( 'ConvoCX', 'convocx' ) ]
	);
}
add_action( 'init', 'convocx_register_patterns' );

/**
 * Disable WordPress default gallery styles to keep brand styles clean.
 */
add_filter( 'use_default_gallery_style', '__return_false' );

/**
 * Add custom image sizes.
 */
function convocx_image_sizes(): void {
	add_image_size( 'convocx-card', 640, 360, true );
	add_image_size( 'convocx-hero', 1440, 720, true );
}
add_action( 'after_setup_theme', 'convocx_image_sizes' );

/**
 * Plausible analytics (CON-846) — same site as the app SPA so the landing
 * page and signup clicks are measured under one property (convocx.com).
 */
function convocx_plausible(): void {
	?>
	<script defer data-domain="convocx.com" src="https://plausible.io/js/script.js" data-cfasync="false"></script>
	<?php
}
add_action( 'wp_head', 'convocx_plausible', 2 );

/**
 * Override WordPress site icon with the app-style ConvoCX favicon.
 */
function convocx_favicon(): void {
	$favicon = get_template_directory_uri() . '/assets/favicon.svg';
	echo '<link rel="icon" type="image/svg+xml" href="' . esc_url( $favicon ) . '?v=' . esc_attr( CONVOCX_THEME_VERSION ) . '">' . "\n";
	echo '<link rel="apple-touch-icon" href="' . esc_url( $favicon ) . '?v=' . esc_attr( CONVOCX_THEME_VERSION ) . '">' . "\n";
}
remove_action( 'wp_head', 'wp_site_icon', 99 );
add_action( 'wp_head', 'convocx_favicon', 1 );
