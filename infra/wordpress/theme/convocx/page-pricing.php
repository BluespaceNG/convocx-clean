<?php
/**
 * Template Name: Pricing
 *
 * @package ConvoCX
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

get_header();
?>

<section class="cx-section cx-section--app">
	<div class="cx-container">
		<div class="cx-section-head cx-text-center">
			<span class="cx-section-eyebrow"><?php esc_html_e( 'Pricing', 'convocx' ); ?></span>
			<h1 class="cx-text-display"><?php esc_html_e( 'Simple, transparent pricing', 'convocx' ); ?></h1>
			<p class="cx-section-lead"><?php esc_html_e( 'Start free, upgrade when you need more. All paid plans are billed in Nigerian Naira.', 'convocx' ); ?></p>
		</div>

		<?php get_template_part( 'template-parts/pricing-cards' ); ?>
	</div>
</section>

<?php
get_footer();
