<?php
/**
 * ConvoCX Header Template
 *
 * @package ConvoCX
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}
?><!DOCTYPE html>
<html <?php language_attributes(); ?>>
<head>
	<meta charset="<?php bloginfo( 'charset' ); ?>">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<link rel="profile" href="https://gmpg.org/xfn/11">
	<?php wp_head(); ?>
</head>
<body <?php body_class( 'convocx-theme' ); ?>>
<?php wp_body_open(); ?>

<header class="cx-site-header">
	<div class="cx-container">
		<?php convocx_logo(); ?>

		<nav class="cx-nav" id="primary-nav" aria-label="<?php esc_attr_e( 'Primary navigation', 'convocx' ); ?>">
			<?php
			wp_nav_menu(
				[
					'theme_location' => 'primary',
					'menu_class'     => 'cx-nav-menu',
					'container'      => false,
					'fallback_cb'    => false,
					'depth'          => 1,
				]
			);
			?>

			<div class="cx-header-cta">
				<a href="https://app.convocx.com" class="cx-btn cx-btn-secondary"><?php esc_html_e( 'Log in', 'convocx' ); ?></a>
				<a href="https://app.convocx.com" class="cx-btn cx-btn-primary"><?php esc_html_e( 'Get Started Free', 'convocx' ); ?></a>
			</div>
		</nav>

		<button type="button" class="cx-mobile-menu-toggle" aria-controls="primary-nav" aria-expanded="false" aria-label="<?php esc_attr_e( 'Toggle menu', 'convocx' ); ?>">
			<?php echo convocx_icon( 'menu' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
		</button>
	</div>
</header>

<main id="primary" class="cx-main">
