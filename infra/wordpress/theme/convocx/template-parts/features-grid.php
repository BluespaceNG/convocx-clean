<?php
/**
 * Template part: Features grid
 *
 * @package ConvoCX
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}
?>

<section class="cx-section cx-section--app cx-section--surface">
	<div class="cx-container">
		<div class="cx-section-head cx-text-center">
			<span class="cx-section-eyebrow"><?php esc_html_e( 'Features', 'convocx' ); ?></span>
			<h2 class="cx-section-title"><?php esc_html_e( 'Everything you need to manage conversations', 'convocx' ); ?></h2>
			<p class="cx-section-lead"><?php esc_html_e( 'From solo founders to growing teams — ConvoCX scales with you.', 'convocx' ); ?></p>
		</div>

		<div class="cx-grid cx-features-grid">
			<article class="cx-feature-card cx-feature-card--app">
				<div class="cx-feature-icon cx-feature-icon--app"><?php echo convocx_icon( 'inbox' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Unified Inbox', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Twitter, Facebook, Instagram, WhatsApp, Telegram, and email — all channels in a single view. No more tab switching.', 'convocx' ); ?></p>
			</article>

			<article class="cx-feature-card cx-feature-card--app">
				<div class="cx-feature-icon cx-feature-icon--app"><?php echo convocx_icon( 'users' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Team Collaboration', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Assign conversations, leave internal notes, and resolve tickets together. Keep everyone on the same page.', 'convocx' ); ?></p>
			</article>

			<article class="cx-feature-card cx-feature-card--app">
				<div class="cx-feature-icon cx-feature-icon--app"><?php echo convocx_icon( 'contact' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Contact CRM', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Build rich customer profiles automatically. Track conversation history, notes, and preferences across channels.', 'convocx' ); ?></p>
			</article>

			<article class="cx-feature-card cx-feature-card--app">
				<div class="cx-feature-icon cx-feature-icon--app"><?php echo convocx_icon( 'zap' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Smart Automation', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Auto-route conversations, apply tags, and use canned responses to handle common queries instantly.', 'convocx' ); ?></p>
			</article>

			<article class="cx-feature-card cx-feature-card--app">
				<div class="cx-feature-icon cx-feature-icon--app"><?php echo convocx_icon( 'bar-chart-2' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Real-time Reports', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Track response times, conversation volumes, and team performance with beautiful dashboards.', 'convocx' ); ?></p>
			</article>

			<article class="cx-feature-card cx-feature-card--app">
				<div class="cx-feature-icon cx-feature-icon--app"><?php echo convocx_icon( 'book-open' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Knowledge Base', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Create and organize help articles. Link them in replies to resolve issues faster without repeating yourself.', 'convocx' ); ?></p>
			</article>

			<article class="cx-feature-card cx-feature-card--app">
				<div class="cx-feature-icon cx-feature-icon--app"><?php echo convocx_icon( 'credit-card' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'Multi-currency Billing', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Pay in Naira via Paystack or Dollars via Paddle. Flexible payment options for African and global teams.', 'convocx' ); ?></p>
			</article>

			<article class="cx-feature-card cx-feature-card--app">
				<div class="cx-feature-icon cx-feature-icon--app"><?php echo convocx_icon( 'clock' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></div>
				<h3><?php esc_html_e( 'SLA Management', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Set response-time targets per channel. Never miss a customer commitment with automated SLA tracking.', 'convocx' ); ?></p>
			</article>
		</div>
	</div>
</section>
