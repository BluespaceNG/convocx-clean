<?php
/**
 * Template part: Pricing cards (Naira)
 *
 * @package ConvoCX
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}
?>

<div class="cx-pricing">
	<div class="cx-pricing-card">
		<h3><?php esc_html_e( 'Starter', 'convocx' ); ?></h3>
		<div class="cx-pricing-price"><?php esc_html_e( '₦0', 'convocx' ); ?><span><?php esc_html_e( ' /mo', 'convocx' ); ?></span></div>
		<p class="cx-pricing-desc"><?php esc_html_e( 'One channel, one user. Perfect for getting started.', 'convocx' ); ?></p>
		<a href="https://app.convocx.com/register" class="cx-btn cx-btn-secondary cx-btn--block"><?php esc_html_e( 'Start Free', 'convocx' ); ?></a>
		<ul>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( 'Unified inbox', 'convocx' ); ?></li>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( 'Web & mobile access', 'convocx' ); ?></li>
		</ul>
	</div>

	<div class="cx-pricing-card cx-pricing-card--popular">
		<span class="cx-pricing-badge"><?php esc_html_e( 'Most Popular', 'convocx' ); ?></span>
		<h3><?php esc_html_e( 'Growth', 'convocx' ); ?></h3>
		<div class="cx-pricing-price"><?php esc_html_e( '₦45,000', 'convocx' ); ?><span>/mo</span></div>
		<p class="cx-pricing-desc"><?php esc_html_e( 'For growing teams. More channels, analytics, and canned responses.', 'convocx' ); ?></p>
		<a href="https://app.convocx.com/register" class="cx-btn cx-btn-primary cx-btn--block"><?php esc_html_e( 'Start Free Trial', 'convocx' ); ?></a>
		<ul>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( 'Everything in Starter', 'convocx' ); ?></li>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( '5 channels', 'convocx' ); ?></li>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( 'Analytics dashboard', 'convocx' ); ?></li>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( 'Canned responses', 'convocx' ); ?></li>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( 'Up to 5 users', 'convocx' ); ?></li>
		</ul>
	</div>

	<div class="cx-pricing-card">
		<h3><?php esc_html_e( 'Business', 'convocx' ); ?></h3>
		<div class="cx-pricing-price"><?php esc_html_e( '₦150,000', 'convocx' ); ?><span>/mo</span></div>
		<p class="cx-pricing-desc"><?php esc_html_e( 'For teams that need unlimited scale and white-label branding.', 'convocx' ); ?></p>
		<a href="https://app.convocx.com/register" class="cx-btn cx-btn-secondary cx-btn--block"><?php esc_html_e( 'Start Free Trial', 'convocx' ); ?></a>
		<ul>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( 'Everything in Growth', 'convocx' ); ?></li>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( 'Unlimited channels', 'convocx' ); ?></li>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( 'Custom branding', 'convocx' ); ?></li>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( 'API access', 'convocx' ); ?></li>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( 'Priority support', 'convocx' ); ?></li>
			<li><?php echo convocx_icon( 'check-circle' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> <?php esc_html_e( 'Unlimited users', 'convocx' ); ?></li>
		</ul>
	</div>
</div>

<p class="cx-pricing-footnote"><?php esc_html_e( 'All plans include a 14-day free trial.', 'convocx' ); ?> <a href="https://app.convocx.com/pricing"><?php esc_html_e( 'View full pricing details →', 'convocx' ); ?></a></p>
