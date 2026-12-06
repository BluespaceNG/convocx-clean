<?php
/**
 * Template Name: Contact
 *
 * @package ConvoCX
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

get_header();
?>

<section class="cx-hero">
	<div class="cx-container">
		<div class="cx-hero-content">
			<span class="cx-hero-badge">
				<?php echo convocx_icon( 'contact' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
				<?php esc_html_e( 'We\'re here to help', 'convocx' ); ?>
			</span>
			<h1 class="cx-text-display cx-hero-title">
				<?php esc_html_e( 'Get in ', 'convocx' ); ?><span class="accent"><?php esc_html_e( 'touch', 'convocx' ); ?></span>
			</h1>
			<p class="cx-hero-description">
				<?php esc_html_e( 'Have a question, feedback, or need help getting started? Reach out and we will get back to you as soon as possible.', 'convocx' ); ?>
			</p>
		</div>
	</div>
</section>

<section class="cx-section">
	<div class="cx-container">
		<div class="cx-grid cx-grid-3">
			<article class="cx-feature-card cx-text-center">
				<div class="cx-feature-icon"><?php echo convocx_icon( 'mail' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Email Us', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'For general questions and support.', 'convocx' ); ?></p>
				<a href="mailto:hello@convocx.com" class="cx-btn cx-btn-secondary">hello@convocx.com</a>
			</article>

			<article class="cx-feature-card cx-text-center">
				<div class="cx-feature-icon"><?php echo convocx_icon( 'map-pin' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Visit Us', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Lagos, Nigeria', 'convocx' ); ?></p>
				<span class="cx-text-muted cx-text-sm"><?php esc_html_e( 'Remote-first team', 'convocx' ); ?></span>
			</article>

			<article class="cx-feature-card cx-text-center">
				<div class="cx-feature-icon"><?php echo convocx_icon( 'clock' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Response Time', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'We typically reply within a few hours on business days.', 'convocx' ); ?></p>
				<span class="cx-text-muted cx-text-sm"><?php esc_html_e( 'Mon–Fri, 9am–6pm WAT', 'convocx' ); ?></span>
			</article>
		</div>

		<div class="cx-text-center" style="margin-top: var(--cx-space-12);">
			<p class="cx-text-lg cx-text-secondary" style="max-width: 560px; margin: 0 auto var(--cx-space-8);">
				<?php esc_html_e( 'Want to see ConvoCX in action? Start a free trial and our team will help you connect your first channel.', 'convocx' ); ?>
			</p>
			<a href="https://app.convocx.com/register" class="cx-btn cx-btn-primary cx-btn--lg">
				<?php esc_html_e( 'Get Started Free', 'convocx' ); ?>
			</a>
		</div>
	</div>
</section>

<?php
get_footer();
