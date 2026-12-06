<?php
/**
 * ConvoCX Page Template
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
			<article id="post-<?php the_ID(); ?>" <?php post_class( 'cx-content' ); ?>>
				<header class="cx-text-center" style="margin-bottom: var(--cx-space-12);">
					<h1 class="cx-text-display"><?php the_title(); ?></h1>
					<?php if ( has_excerpt() ) : ?>
						<p class="cx-text-md cx-text-secondary" style="max-width: 600px; margin: var(--cx-space-4) auto 0;"><?php the_excerpt(); ?></p>
					<?php endif; ?>
				</header>
				<?php the_content(); ?>
			</article>
		<?php endwhile; ?>
	</div>
</section>

<?php
get_footer();
