<?php
/**
 * ConvoCX Footer Template
 *
 * @package ConvoCX
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}
?>
</main><!-- #primary -->

<footer class="cx-site-footer">
	<div class="cx-container">
		<div class="cx-footer-grid">
			<div class="cx-footer-brand">
				<?php convocx_logo(); ?>
				<p><?php esc_html_e( 'One inbox for every conversation. Social media, chat, web, and email — all in one place.', 'convocx' ); ?></p>
			</div>

			<div>
				<h4 class="cx-footer-heading"><?php esc_html_e( 'Product', 'convocx' ); ?></h4>
				<ul class="cx-footer-menu">
					<li><a href="<?php echo esc_url( home_url( '/features/' ) ); ?>"><?php esc_html_e( 'Features', 'convocx' ); ?></a></li>
					<li><a href="<?php echo esc_url( home_url( '/pricing/' ) ); ?>"><?php esc_html_e( 'Pricing', 'convocx' ); ?></a></li>
					<li><a href="<?php echo esc_url( home_url( '/blog/' ) ); ?>"><?php esc_html_e( 'Blog', 'convocx' ); ?></a></li>
				</ul>
			</div>

			<div>
				<h4 class="cx-footer-heading"><?php esc_html_e( 'Company', 'convocx' ); ?></h4>
				<ul class="cx-footer-menu">
					<li><a href="<?php echo esc_url( home_url( '/about/' ) ); ?>"><?php esc_html_e( 'About', 'convocx' ); ?></a></li>
					<li><a href="<?php echo esc_url( home_url( '/blog/' ) ); ?>"><?php esc_html_e( 'Blog', 'convocx' ); ?></a></li>
					<li><a href="<?php echo esc_url( home_url( '/contact/' ) ); ?>"><?php esc_html_e( 'Contact', 'convocx' ); ?></a></li>
				</ul>
			</div>

			<div>
				<h4 class="cx-footer-heading"><?php esc_html_e( 'Legal', 'convocx' ); ?></h4>
				<ul class="cx-footer-menu">
					<li><a href="<?php echo esc_url( home_url( '/privacy-policy/' ) ); ?>"><?php esc_html_e( 'Privacy Policy', 'convocx' ); ?></a></li>
					<li><a href="<?php echo esc_url( home_url( '/terms-of-service/' ) ); ?>"><?php esc_html_e( 'Terms of Service', 'convocx' ); ?></a></li>
				</ul>
			</div>
		</div>

		<div class="cx-footer-bottom">
			<p>&copy; <?php echo esc_html( gmdate( 'Y' ) ); ?> <?php esc_html_e( 'ConvoCX. All rights reserved.', 'convocx' ); ?></p>
		</div>
	</div>
</footer>

<?php wp_footer(); ?>
</body>
</html>
