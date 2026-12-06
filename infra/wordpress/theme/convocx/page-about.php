<?php
/**
 * Template Name: About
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
				<?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
				<?php esc_html_e( 'Built for modern teams', 'convocx' ); ?>
			</span>
			<h1 class="cx-text-display cx-hero-title">
				<?php esc_html_e( 'About ', 'convocx' ); ?><span class="accent"><?php esc_html_e( 'ConvoCX', 'convocx' ); ?></span>
			</h1>
			<p class="cx-hero-description">
				<?php esc_html_e( 'We are building the unified inbox every African business deserves — one place to manage WhatsApp, Telegram, email, social media, web chat, and SMS.', 'convocx' ); ?>
			</p>
		</div>
	</div>
</section>

<section class="cx-section">
	<div class="cx-container">
		<div class="cx-grid cx-grid-3">
			<article class="cx-feature-card">
				<div class="cx-feature-icon"><?php echo convocx_icon( 'inbox' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Our Mission', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Simplify customer communication so teams can respond faster, collaborate better, and build stronger relationships across every channel.', 'convocx' ); ?></p>
			</article>

			<article class="cx-feature-card">
				<div class="cx-feature-icon"><?php echo convocx_icon( 'users' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Who We Serve', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Startups, agencies, e-commerce brands, and support teams across Africa and beyond who need one inbox for every conversation.', 'convocx' ); ?></p>
			</article>

			<article class="cx-feature-card">
				<div class="cx-feature-icon"><?php echo convocx_icon( 'map-pin' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Where We Are', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'ConvoCX is proudly built and operated from Lagos, Nigeria, serving customers locally and globally.', 'convocx' ); ?></p>
			</article>
		</div>
	</div>
</section>

<section class="cx-section cx-bg-surface">
	<div class="cx-container cx-container--narrow">
		<h2 class="cx-text-2xl cx-text-center" style="margin-bottom: var(--cx-space-8);"><?php esc_html_e( 'Why ConvoCX?', 'convocx' ); ?></h2>
		<div class="cx-content">
			<p><?php esc_html_e( 'Customer conversations are scattered across WhatsApp, Instagram, email, and more. Most tools are either too expensive, too complex, or built for markets that do not match how African businesses talk to customers.', 'convocx' ); ?></p>
			<p><?php esc_html_e( 'ConvoCX brings every channel into a single, affordable workspace. We support local payment in Naira, flexible automation, and a team inbox designed for the way you actually work.', 'convocx' ); ?></p>
			<p><?php esc_html_e( 'Whether you are a solo founder or a growing support team, ConvoCX helps you stay organized, respond faster, and never miss a message.', 'convocx' ); ?></p>
		</div>
	</div>
</section>

<?php
get_footer();
