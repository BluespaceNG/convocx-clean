<?php
/**
 * ConvoCX 404 Template
 *
 * @package ConvoCX
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

get_header();
?>

<section class="cx-section" style="text-align: center;">
	<div class="cx-container">
		<h1 class="cx-text-display"><?php esc_html_e( 'Page not found', 'convocx' ); ?></h1>
		<p class="cx-text-lg cx-text-secondary" style="margin: var(--cx-space-6) auto var(--cx-space-8); max-width: 480px;">
			<?php esc_html_e( 'We can’t find that page. It may have moved or no longer exists.', 'convocx' ); ?>
		</p>
		<a href="<?php echo esc_url( home_url( '/' ) ); ?>" class="cx-btn cx-btn-primary">
			<?php esc_html_e( 'Back to home', 'convocx' ); ?>
		</a>
	</div>
</section>

<?php
get_footer();
