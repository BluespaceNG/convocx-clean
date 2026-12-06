<?php
/**
 * ConvoCX Single Post Template
 *
 * @package ConvoCX
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

get_header();
?>

<section class="cx-section">
	<div class="cx-container">
		<?php
		while ( have_posts() ) :
			the_post();
			?>
			<article id="post-<?php the_ID(); ?>" <?php post_class( 'cx-content' ); ?> style="max-width: 760px; margin: 0 auto;">
				<header style="margin-bottom: var(--cx-space-10);">
					<h1 class="cx-text-4xl"><?php the_title(); ?></h1>
					<div class="cx-text-muted cx-text-sm" style="margin-top: var(--cx-space-4);">
						<?php echo esc_html( get_the_date() ); ?> &bull; <?php the_author(); ?>
					</div>
				</header>
				<?php if ( has_post_thumbnail() ) : ?>
					<div style="margin-bottom: var(--cx-space-10);">
						<?php the_post_thumbnail( 'convocx-hero', [ 'class' => 'alignwide' ] ); ?>
					</div>
				<?php endif; ?>
				<?php the_content(); ?>
			</article>
		<?php endwhile; ?>
	</div>
</section>

<?php
get_footer();
