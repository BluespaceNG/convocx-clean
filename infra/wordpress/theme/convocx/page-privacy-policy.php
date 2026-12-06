<?php
/**
 * Template Name: Privacy Policy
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
				<?php esc_html_e( 'Privacy ', 'convocx' ); ?><span class="accent"><?php esc_html_e( 'Policy', 'convocx' ); ?></span>
			</h1>
			<p class="cx-hero-description">
				<?php esc_html_e( 'Last updated: July 2026. We respect your privacy and are committed to protecting your data.', 'convocx' ); ?>
			</p>
		</div>
	</div>
</section>

<section class="cx-section">
	<div class="cx-container cx-container--narrow">
		<div class="cx-content">
			<h2><?php esc_html_e( '1. Information We Collect', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'We collect information you provide directly, such as your name, email address, and business details when you register for an account. We also collect information generated through your use of the service, including message metadata and channel connections.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '2. How We Use Information', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'We use the information we collect to provide, maintain, and improve ConvoCX, to process payments, to communicate with you, and to ensure the security and reliability of the service.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '3. Data Sharing', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'We do not sell your personal information. We may share data with trusted service providers who help us operate the platform, such as hosting providers and payment processors, and only when required by law.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '4. Data Security', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'We implement reasonable technical and organizational measures to protect your data. However, no method of transmission over the internet is completely secure, and we cannot guarantee absolute security.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '5. Your Rights', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'Depending on your location, you may have the right to access, correct, delete, or restrict the processing of your personal data. Contact us at hello@convocx.com to exercise these rights.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '6. Cookies and Tracking', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'ConvoCX may use cookies and similar technologies to operate the service, remember preferences, and analyze usage. You can manage cookie preferences through your browser settings.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '7. Changes to This Policy', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'We may update this Privacy Policy from time to time. We will notify you of significant changes by posting the new policy on this page.', 'convocx' ); ?></p>

			<h2><?php esc_html_e( '8. Contact Us', 'convocx' ); ?></h2>
			<p><?php esc_html_e( 'If you have questions about this Privacy Policy or our data practices, please contact us at hello@convocx.com.', 'convocx' ); ?></p>
		</div>
	</div>
</section>

<?php
get_footer();
