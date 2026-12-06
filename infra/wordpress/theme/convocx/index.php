<?php
/**
 * ConvoCX Main Index Template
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
				<?php esc_html_e( 'Unified messaging for modern teams', 'convocx' ); ?>
			</span>
			<h1 class="cx-text-display cx-hero-title">
				<?php esc_html_e( 'One inbox for every ', 'convocx' ); ?><span class="accent"><?php esc_html_e( 'conversation', 'convocx' ); ?></span>
			</h1>
			<p class="cx-hero-description">
				<?php esc_html_e( 'Unify WhatsApp, Telegram, email, and social media into a single inbox. ConvoCX helps teams manage customer conversations across every channel — faster replies, better collaboration.', 'convocx' ); ?>
			</p>
			<div class="cx-hero-actions">
				<a href="https://app.convocx.com" class="cx-btn cx-btn-primary">
					<?php esc_html_e( 'Get Started Free', 'convocx' ); ?>
					<?php echo convocx_icon( 'arrow-right' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
				</a>
				<a href="<?php echo esc_url( home_url( '/pricing/' ) ); ?>" class="cx-btn cx-btn-secondary"><?php esc_html_e( 'See Pricing', 'convocx' ); ?></a>
			</div>
		</div>
	</div>
</section>

<section class="cx-section">
	<div class="cx-container">
		<div class="cx-grid cx-grid-3">
			<article class="cx-feature-card">
				<div class="cx-feature-icon">
					<?php echo convocx_icon( 'inbox' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
				</div>
				<h3><?php esc_html_e( 'Unified Inbox', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Twitter, Facebook, Instagram, WhatsApp, Telegram, email — all together.', 'convocx' ); ?></p>
			</article>

			<article class="cx-feature-card">
				<div class="cx-feature-icon">
					<?php echo convocx_icon( 'users' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
				</div>
				<h3><?php esc_html_e( 'Team Collaboration', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Assign conversations, leave internal notes, and resolve together.', 'convocx' ); ?></p>
			</article>

			<article class="cx-feature-card">
				<div class="cx-feature-icon">
					<?php echo convocx_icon( 'zap' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
				</div>
				<h3><?php esc_html_e( 'Automation', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Route, tag, and respond faster with smart workflows.', 'convocx' ); ?></p>
			</article>
		</div>
	</div>
</section>

<section class="cx-section cx-bg-surface">
	<div class="cx-container">
		<div class="cx-content">
			<?php
			if ( have_posts() ) :
				while ( have_posts() ) :
					the_post();
					?>
					<article <?php post_class(); ?>>
						<h2 class="cx-text-2xl"><a href="<?php the_permalink(); ?>"><?php the_title(); ?></a></h2>
						<div class="cx-text-muted cx-text-sm"><?php echo esc_html( get_the_date() ); ?></div>
						<?php the_excerpt(); ?>
					</article>
					<?php
				endwhile;
				the_posts_pagination();
			else :
				?>
				<p><?php esc_html_e( 'No posts found.', 'convocx' ); ?></p>
			<?php endif; ?>
		</div>
	</div>
</section>

<?php
get_footer();
