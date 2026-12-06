<?php
/**
 * ConvoCX template helper functions.
 *
 * @package ConvoCX
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Check whether the current post has meaningful content (non-empty after stripping tags).
 *
 * @return bool
 */
function convocx_has_content(): bool {
	ob_start();
	the_content();
	$content = ob_get_clean();
	return ! empty( trim( wp_strip_all_tags( $content ) ) );
}

/**
 * Output the ConvoCX brand logo (icon mark + wordmark).
 *
 * @param string $class Additional classes for the wrapper link.
 * @return void
 */
function convocx_logo( string $class = '' ): void {
	$classes = [ 'cx-logo' ];
	if ( $class ) {
		$classes[] = $class;
	}
	$mark = file_get_contents( get_template_directory() . '/assets/logo.svg' );
	if ( false === $mark ) {
		$mark = '';
	}
	$mark = preg_replace( '/class="[^"]*"/', 'class="cx-logo-mark"', $mark, 1 );
	printf(
		'<a href="%s" class="%s" rel="home" aria-label="%s">',
		esc_url( home_url( '/' ) ),
		esc_attr( implode( ' ', $classes ) ),
		esc_attr__( 'ConvoCX home', 'convocx' )
	);
	echo '<span class="cx-logo-mark-wrap">' . $mark . '</span>'; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
	echo '<span class="cx-logo-word">Convo</span><strong class="cx-logo-accent">CX</strong>';
	echo '</a>';
}
