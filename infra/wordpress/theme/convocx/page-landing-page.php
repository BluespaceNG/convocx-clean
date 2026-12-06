<?php
/**
 * Template Name: Landing Page
 *
 * Mirrors the app.convocx.com marketing page.
 *
 * @package ConvoCX
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

get_header();
?>

<section class="cx-hero cx-hero--app">
	<div class="cx-container">
		<div class="cx-hero-content">
			<h1 class="cx-text-display cx-hero-title">
				<?php esc_html_e( 'Every conversation, one inbox', 'convocx' ); ?>
			</h1>
			<p class="cx-hero-description">
				<?php esc_html_e( 'WhatsApp, Telegram, email, and social messages — all in one place. No training required.', 'convocx' ); ?>
			</p>
			<div class="cx-hero-actions">
				<a href="https://app.convocx.com/register" class="cx-btn cx-btn-primary">
					<?php esc_html_e( 'Get Started Free', 'convocx' ); ?>
				</a>
				<a href="#demo" class="cx-btn cx-btn-secondary cx-btn--ghost">
					<?php echo convocx_icon( 'play' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
					<?php esc_html_e( 'Watch Demo', 'convocx' ); ?>
				</a>
			</div>
		</div>

		<div class="cx-hero-mockup" id="demo" aria-label="<?php esc_attr_e( 'ConvoCX inbox preview', 'convocx' ); ?>">
			<div class="cx-mockup-sidebar">
				<div class="cx-mockup-search">
					<?php echo convocx_icon( 'search' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
					<span><?php esc_html_e( 'Search conversations...', 'convocx' ); ?></span>
				</div>
				<div class="cx-mockup-tabs">
					<span class="cx-mockup-tab is-active"><?php esc_html_e( 'All Messages', 'convocx' ); ?> <em>24</em></span>
					<span class="cx-mockup-tab"><?php esc_html_e( 'Unassigned', 'convocx' ); ?> <em>3</em></span>
					<span class="cx-mockup-tab"><?php esc_html_e( 'Mine', 'convocx' ); ?> <em>8</em></span>
				</div>
				<div class="cx-mockup-list">
				<div class="cx-mockup-row">
					<div class="cx-mockup-avatar-wrap">
						<div class="cx-mockup-avatar" style="background:#7c5cfc;">SJ</div>
						<span class="cx-mockup-channel-badge" aria-label="<?php esc_attr_e( 'WhatsApp', 'convocx' ); ?>"><?php echo convocx_icon( 'whatsapp' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></span>
					</div>
					<div class="cx-mockup-line">
						<strong>Sarah Johnson</strong>
						<span><?php esc_html_e( 'Hi, I need help with...', 'convocx' ); ?></span>
					</div>
				</div>
				<div class="cx-mockup-row">
					<div class="cx-mockup-avatar-wrap">
						<div class="cx-mockup-avatar" style="background:#06b6d4;">MC</div>
						<span class="cx-mockup-channel-badge" aria-label="<?php esc_attr_e( 'Instagram', 'convocx' ); ?>"><?php echo convocx_icon( 'instagram' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></span>
					</div>
					<div class="cx-mockup-line">
						<strong>Mike Chen</strong>
						<span><?php esc_html_e( 'Thanks for the quick...', 'convocx' ); ?></span>
					</div>
				</div>
				<div class="cx-mockup-row">
					<div class="cx-mockup-avatar-wrap">
						<div class="cx-mockup-avatar" style="background:#f59e0b;">AO</div>
						<span class="cx-mockup-channel-badge" aria-label="<?php esc_attr_e( 'TikTok', 'convocx' ); ?>"><?php echo convocx_icon( 'tiktok' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></span>
					</div>
					<div class="cx-mockup-line">
						<strong>Amina Okafor</strong>
						<span><?php esc_html_e( 'Can you send the invoice?', 'convocx' ); ?></span>
					</div>
				</div>
				<div class="cx-mockup-row">
					<div class="cx-mockup-avatar-wrap">
						<div class="cx-mockup-avatar" style="background:#22c55e;">DK</div>
						<span class="cx-mockup-channel-badge" aria-label="<?php esc_attr_e( 'Email', 'convocx' ); ?>"><?php echo convocx_icon( 'mail' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?></span>
					</div>
					<div class="cx-mockup-line">
						<strong>David Kim</strong>
						<span><?php esc_html_e( 'Re: Meeting tomorrow...', 'convocx' ); ?></span>
					</div>
				</div>
				</div>
			</div>
			<div class="cx-mockup-chat">
				<div class="cx-mockup-chat-header">
					<div class="cx-mockup-avatar" style="background:#7c5cfc;">SJ</div>
					<strong>Sarah Johnson</strong>
				</div>
				<div class="cx-mockup-messages">
					<div class="cx-mockup-bubble cx-mockup-bubble--in">
						<?php esc_html_e( 'Hi there! How can I help you today?', 'convocx' ); ?>
					</div>
					<div class="cx-mockup-bubble cx-mockup-bubble--out">
						<?php esc_html_e( 'I have a question about my order #1234', 'convocx' ); ?>
					</div>
				</div>
				<div class="cx-mockup-composer">
					<span><?php esc_html_e( 'Type a message...', 'convocx' ); ?></span>
					<button class="cx-mockup-send"><?php esc_html_e( 'Send', 'convocx' ); ?></button>
				</div>
			</div>
		</div>
	</div>
</section>

<section class="cx-section cx-section--app">
	<div class="cx-container cx-text-center">
		<span class="cx-section-eyebrow"><?php esc_html_e( 'Channels', 'convocx' ); ?></span>
		<h2 class="cx-section-title"><?php esc_html_e( 'All your channels. One inbox.', 'convocx' ); ?></h2>
		<p class="cx-section-lead"><?php esc_html_e( 'Connect 12+ messaging channels and manage every conversation from a single dashboard.', 'convocx' ); ?></p>

		<div class="cx-channels">
			<?php
			$channels = [
				[ 'icon' => 'whatsapp', 'label' => __( 'WhatsApp', 'convocx' ) ],
				[ 'icon' => 'telegram', 'label' => __( 'Telegram', 'convocx' ) ],
				[ 'icon' => 'facebook', 'label' => __( 'Facebook', 'convocx' ) ],
				[ 'icon' => 'instagram', 'label' => __( 'Instagram', 'convocx' ) ],
				[ 'icon' => 'mail', 'label' => __( 'Email', 'convocx' ) ],
				[ 'icon' => 'line', 'label' => __( 'LINE', 'convocx' ) ],
				[ 'icon' => 'x', 'label' => __( 'X (Twitter)', 'convocx' ) ],
				[ 'icon' => 'sms', 'label' => __( 'SMS', 'convocx' ) ],
				[ 'icon' => 'web-chat', 'label' => __( 'Web Chat', 'convocx' ) ],
				[ 'icon' => 'voice', 'label' => __( 'Voice', 'convocx' ) ],
				[ 'icon' => 'tiktok', 'label' => __( 'TikTok', 'convocx' ) ],
				[ 'icon' => 'api', 'label' => __( 'API', 'convocx' ) ],
			];
			foreach ( $channels as $channel ) :
				?>
				<div class="cx-channel">
					<?php echo convocx_icon( $channel['icon'], 'cx-channel__icon' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
					<span><?php echo esc_html( $channel['label'] ); ?></span>
				</div>
			<?php endforeach; ?>
		</div>
	</div>
</section>

<?php get_template_part( 'template-parts/features-grid' ); ?>

<section class="cx-section cx-section--app">
	<div class="cx-container">
		<div class="cx-section-head cx-text-center">
			<span class="cx-section-eyebrow"><?php esc_html_e( 'Pricing', 'convocx' ); ?></span>
			<h2 class="cx-section-title"><?php esc_html_e( 'Simple, transparent pricing', 'convocx' ); ?></h2>
			<p class="cx-section-lead"><?php esc_html_e( 'Start free, upgrade when you need more. No hidden fees.', 'convocx' ); ?></p>
		</div>

		<?php get_template_part( 'template-parts/pricing-cards' ); ?>
	</div>
</section>

<section class="cx-section cx-section--app cx-section--surface">
	<div class="cx-container">
		<div class="cx-section-head cx-text-center">
			<span class="cx-section-eyebrow"><?php esc_html_e( 'Blog', 'convocx' ); ?></span>
			<h2 class="cx-section-title"><?php esc_html_e( 'Latest from ConvoCX', 'convocx' ); ?></h2>
			<p class="cx-section-lead"><?php esc_html_e( 'Tips, product updates, and insights from the ConvoCX team.', 'convocx' ); ?></p>
		</div>

		<div class="cx-blog-grid">
			<?php
			$posts = get_posts( [ 'numberposts' => 3 ] );
			if ( $posts ) :
				foreach ( $posts as $post ) :
					setup_postdata( $post );
					$category = get_the_category();
					$label    = ! empty( $category ) ? esc_html( $category[0]->name ) : esc_html__( 'Article', 'convocx' );
					?>
					<article class="cx-blog-card">
						<span class="cx-blog-label"><?php echo esc_html( $label ); ?></span>
						<h3><a href="<?php the_permalink(); ?>"><?php the_title(); ?></a></h3>
						<p><?php echo esc_html( wp_trim_words( get_the_excerpt(), 20 ) ); ?></p>
						<div class="cx-blog-meta">
							<div class="cx-mockup-avatar" style="background:#7c5cfc;"><?php echo esc_html( substr( get_the_author(), 0, 2 ) ); ?></div>
							<span><?php the_author(); ?> · <?php echo esc_html( human_time_diff( get_the_time( 'U' ), current_time( 'timestamp' ) ) . ' ' . __( 'ago', 'convocx' ) ); ?></span>
						</div>
					</article>
				<?php
				endforeach;
				wp_reset_postdata();
			else :
				?>
				<article class="cx-blog-card">
					<span class="cx-blog-label"><?php esc_html_e( 'Product', 'convocx' ); ?></span>
					<h3><a href="<?php echo esc_url( home_url( '/blog/' ) ); ?>"><?php esc_html_e( 'How to Reduce Customer Response Time by 60%', 'convocx' ); ?></a></h3>
					<p><?php esc_html_e( 'Learn the strategies top support teams use to cut response times while maintaining quality.', 'convocx' ); ?></p>
					<div class="cx-blog-meta">
						<div class="cx-mockup-avatar" style="background:#7c5cfc;">AP</div>
						<span><?php esc_html_e( 'Adebayo Peters · 5 min read', 'convocx' ); ?></span>
					</div>
				</article>
				<article class="cx-blog-card">
					<span class="cx-blog-label"><?php esc_html_e( 'Announcement', 'convocx' ); ?></span>
					<h3><a href="<?php echo esc_url( home_url( '/blog/' ) ); ?>"><?php esc_html_e( 'Introducing WhatsApp Business API Integration', 'convocx' ); ?></a></h3>
					<p><?php esc_html_e( 'Connect your WhatsApp Business account directly to ConvoCX and manage conversations at scale.', 'convocx' ); ?></p>
					<div class="cx-blog-meta">
						<div class="cx-mockup-avatar" style="background:#06b6d4;">TA</div>
						<span><?php esc_html_e( 'Temi Adebayo · 3 min read', 'convocx' ); ?></span>
					</div>
				</article>
				<article class="cx-blog-card">
					<span class="cx-blog-label"><?php esc_html_e( 'Insights', 'convocx' ); ?></span>
					<h3><a href="<?php echo esc_url( home_url( '/blog/' ) ); ?>"><?php esc_html_e( 'Why African Businesses Need Unified Inboxes', 'convocx' ); ?></a></h3>
					<p><?php esc_html_e( 'Customer communication in Africa spans multiple channels. Here\'s how unified inboxes create competitive advantage.', 'convocx' ); ?></p>
					<div class="cx-blog-meta">
						<div class="cx-mockup-avatar" style="background:#f59e0b;">CO</div>
						<span><?php esc_html_e( 'Chidi Okonkwo · 7 min read', 'convocx' ); ?></span>
					</div>
				</article>
			<?php endif; ?>
		</div>
	</div>
</section>

<section class="cx-section cx-section--app">
	<div class="cx-container cx-container--narrow">
		<div class="cx-section-head cx-text-center">
			<span class="cx-section-eyebrow"><?php esc_html_e( 'FAQ', 'convocx' ); ?></span>
			<h2 class="cx-section-title"><?php esc_html_e( 'Frequently asked questions', 'convocx' ); ?></h2>
			<p class="cx-section-lead"><?php esc_html_e( 'Everything you need to know before getting started.', 'convocx' ); ?></p>
		</div>

		<div class="cx-faq">
			<?php
			$faqs = [
				[
					__( 'What channels does ConvoCX support?', 'convocx' ),
					__( 'ConvoCX supports WhatsApp, Telegram, Facebook, Instagram, X (Twitter), Email, SMS, Web Chat, Voice, TikTok, LINE, and API integrations.', 'convocx' ),
				],
				[
					__( 'Is there a free plan?', 'convocx' ),
					__( 'Yes. The Starter plan is free for one user and one channel, with full access to the unified inbox and mobile apps.', 'convocx' ),
				],
				[
					__( 'Can I pay in Naira?', 'convocx' ),
					__( 'Absolutely. Growth and Business plans are billed in Nigerian Naira via Paystack.', 'convocx' ),
				],
				[
					__( 'Do you offer a free trial?', 'convocx' ),
					__( 'All paid plans include a 14-day free trial. No credit card required to start.', 'convocx' ),
				],
			];
			foreach ( $faqs as $i => $faq ) :
				?>
				<details class="cx-faq-item">
					<summary>
						<?php echo esc_html( $faq[0] ); ?>
						<?php echo convocx_icon( 'chevron-down' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
					</summary>
					<p><?php echo esc_html( $faq[1] ); ?></p>
				</details>
			<?php endforeach; ?>
		</div>
	</div>
</section>

<section class="cx-section cx-section--app cx-section--surface">
	<div class="cx-container cx-container--narrow">
		<div class="cx-section-head cx-text-center">
			<span class="cx-section-eyebrow"><?php esc_html_e( 'Contact', 'convocx' ); ?></span>
			<h2 class="cx-section-title"><?php esc_html_e( 'Get in Touch', 'convocx' ); ?></h2>
			<p class="cx-section-lead"><?php esc_html_e( 'Have a question or need help? We\'d love to hear from you.', 'convocx' ); ?></p>
		</div>

		<div class="cx-contact">
			<div class="cx-contact-card">
				<?php echo convocx_icon( 'mail' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
				<h3><?php esc_html_e( 'Email', 'convocx' ); ?></h3>
				<a href="mailto:hello@convocx.com">hello@convocx.com</a>
			</div>
			<div class="cx-contact-card">
				<?php echo convocx_icon( 'map-pin' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
				<h3><?php esc_html_e( 'Location', 'convocx' ); ?></h3>
				<p><?php esc_html_e( 'Lagos, Nigeria', 'convocx' ); ?></p>
			</div>
		</div>
		<p class="cx-contact-note"><?php esc_html_e( 'Response time — We typically respond within a few hours during business days.', 'convocx' ); ?></p>
	</div>
</section>

<section class="cx-cta-final">
	<div class="cx-container cx-text-center">
		<h2><?php esc_html_e( 'Ready to unify your inbox?', 'convocx' ); ?></h2>
		<p><?php esc_html_e( 'Join teams who use ConvoCX to manage customer conversations across every channel.', 'convocx' ); ?></p>
		<a href="https://app.convocx.com/register" class="cx-btn cx-btn-primary cx-btn--lg"><?php esc_html_e( 'Get Started Free', 'convocx' ); ?></a>
	</div>
</section>

<?php
get_footer();
