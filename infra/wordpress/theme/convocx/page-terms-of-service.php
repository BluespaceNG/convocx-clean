<?php
/**
 * Template Name: Terms of Service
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
			<h1 class="cx-text-display cx-hero-title">
				<?php esc_html_e( 'Terms of ', 'convocx' ); ?><span class="accent"><?php esc_html_e( 'Service', 'convocx' ); ?></span>
			</h1>
			<p class="cx-hero-description">
				<?php esc_html_e( 'Last updated: July 2026. These terms govern your use of ConvoCX.', 'convocx' ); ?>
			</p>
		</div>
	</div>
</section>

<section class="cx-section">
	<div class="cx-container cx-container--narrow">
		<div class="cx-content">
			<h2><?php esc_html_e( '1. Acceptance of Terms', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'By accessing or using ConvoCX, you agree to be bound by these Terms of Service and all applicable laws and regulations. If you do not agree with any part of these terms, you may not use our service.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '2. Description of Service', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'ConvoCX provides a unified messaging inbox that allows businesses to manage customer conversations across multiple channels, including but not limited to WhatsApp, Telegram, Facebook, Instagram, email, SMS, web chat, and voice.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '3. Account Registration', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'You must provide accurate and complete information when creating an account. You are responsible for maintaining the confidentiality of your account credentials and for all activities that occur under your account.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '4. Acceptable Use', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'You agree not to use ConvoCX for any unlawful purpose, to send spam or unsolicited messages, to distribute harmful content, or to interfere with the security or availability of the service. We reserve the right to suspend accounts that violate these rules.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '5. Payment and Billing', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'Paid plans are billed according to the pricing published on our website. Payments are processed through secure third-party providers. You are responsible for all charges incurred under your account.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '6. Limitation of Liability', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'ConvoCX is provided "as is" without warranties of any kind. In no event shall ConvoCX be liable for any indirect, incidental, or consequential damages arising from your use of the service.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '7. Changes to These Terms', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'We may update these terms from time to time. Continued use of the service after changes constitutes acceptance of the revised terms.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '8. Contact', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'If you have any questions about these Terms of Service, please contact us at hello@convocx.com.', 'convocx' ); ?></p>
		</div>
	</div>
</section>

<?php
get_footer();
