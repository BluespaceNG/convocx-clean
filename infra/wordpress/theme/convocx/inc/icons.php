<?php
/**
 * ConvoCX icon helper — Lucide-style line icons.
 *
 * @package ConvoCX
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Return a Lucide-style SVG icon by name.
 *
 * @param string $name  Icon name.
 * @param string $class Optional CSS class.
 * @return string SVG markup.
 */
function convocx_icon( string $name, string $class = '' ): string {
	$icons = [
		'logo' => '',

		'menu' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',

		'close' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>',

		'inbox' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 12h-6l-2 3H10L8 12H2"/><path d="M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z"/></svg>',

		'users' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/></svg>',

		'zap' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',

		'arrow-right' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>',

		'check-circle' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',

		'layout-grid' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>',

		'message-square' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',

		'contact' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',

		'bar-chart-2' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>',

		'book-open' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>',

		'credit-card' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>',

		'clock' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',

		'help-circle' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',

		'mail' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>',

		'map-pin' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>',

		'play' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"/></svg>',

		'chevron-down' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>',

		'search' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',

		// Channel brand-style icons (one-colour line versions for the ConvoCX palette).
		'whatsapp' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.62 15.05L2 22l5.2-1.36A10 10 0 1 0 12 2z"/><path d="M16.4 13.1c-.24-.12-1.42-.7-1.64-.78s-.38-.12-.54.12-.62.78-.76.94-.28.18-.52.06a6.6 6.6 0 0 1-1.92-1.19 7.3 7.3 0 0 1-1.34-1.66c-.14-.24 0-.37.1-.49.1-.1.24-.28.36-.42a1.6 1.6 0 0 0 .24-.4.44.44 0 0 0 0-.42c-.06-.12-.54-1.31-.74-1.79-.2-.46-.4-.4-.54-.41l-.46-.01a.88.88 0 0 0-.64.3c-.22.24-.84.82-.84 2s.86 2.32.98 2.48c.12.16 1.7 2.6 4.12 3.64.58.25 1.03.4 1.38.51.58.18 1.1.16 1.52.1.46-.07 1.42-.58 1.62-1.08.2-.49.2-.92.14-1.01-.06-.1-.22-.16-.46-.28z"/></svg>',

		'telegram' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 3 2 11.5l7 2.5L11.5 21 22 3z"/></svg>',

		'facebook' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm3 6h-1.5c-.83 0-1 .35-1 1v2h2.5l-.25 2H12.5v7h-3v-7H7v-2h2.5V8.5c0-2.21 1.29-3.5 3.5-3.5H15v3z"/></svg>',

		'instagram' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>',

		'line' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2z"/><path d="M7 7.5h3m-3 3.5h3m-3 3.5h3M14 7.5h4v7h-4v-7z"/></svg>',

		'x' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18.36 3H21l-7.8 8.9L22 21h-6.2l-4.9-6.4L4.8 21H2l8.3-9.5L2 3h6.3l4.4 5.8L18.36 3z"/></svg>',

		'sms' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',

		'web-chat' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 9h20"/><path d="M7 14h6"/></svg>',

		'voice' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>',

		'tiktok' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19.59 6.61c-2.84-.53-4.61-2.18-5.09-5.11h-3.73v13.66a3.5 3.5 0 1 1-2.42-3.32v-3.8a7.5 7.5 0 1 0 5.92 7.36V8.73a9.6 9.6 0 0 0 5.32 1.63V6.61z"/></svg>',

		'api' => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="' . esc_attr( $class ) . '" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
	];

	return $icons[ $name ] ?? '';
}

/**
 * Print the ConvoCX logo mark SVG.
 */
function convocx_the_logo_mark(): void {
	echo convocx_icon( 'logo', 'cx-logo-mark' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
}
