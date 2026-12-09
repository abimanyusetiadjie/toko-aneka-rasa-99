<script lang="ts">
	import logoWebp from '$lib/assets/logo.webp';
	import type {
		ShipmentLabelItem,
		ShippingPaperFormat,
		ShippingProfile
	} from '$lib/services/shipping-label';

	interface LabelDisplayData {
		label_code?: string;
		recipient_name: string;
		recipient_phone: string;
		recipient_address: string;
		courier?: string;
		items: ShipmentLabelItem[];
		notes?: string;
	}

	let {
		profile,
		label,
		paperFormat = '100x70',
		showItems = false,
		isPrintTarget = false
	}: {
		profile: ShippingProfile;
		label: LabelDisplayData;
		paperFormat?: ShippingPaperFormat;
		showItems?: boolean;
		isPrintTarget?: boolean;
	} = $props();

	let totalItemQty = $derived(
		(label.items || []).reduce((sum, item) => sum + Number(item.qty || 0), 0)
	);
	let itemsSummaryText = $derived(
		(label.items || []).map((i) => `${i.product_name} (${i.qty} ${i.unit})`).join(', ')
	);
</script>

<div
	class="shipping-label-card format-{paperFormat} {isPrintTarget ? 'is-print-sheet' : 'is-preview-sheet'}"
>
	<!-- 1. ATAS - HEADER TOKO -->
	<header class="lbl-header">
		<div class="lbl-logo-ring">
			<img src={logoWebp} alt={profile.store_name} class="lbl-logo-img" />
		</div>
		<div class="lbl-brand-block">
			<div class="lbl-title-row">
				<h2 class="lbl-store-name">{profile.store_name}</h2>
				{#if label.courier?.trim()}
					<span class="lbl-courier-pill">{label.courier.trim()}</span>
				{/if}
			</div>
			<p class="lbl-tagline">{profile.tagline}</p>
		</div>
	</header>

	<div class="lbl-divider"></div>

	<!-- 2. TENGAH - ISI UTAMA 2 KOLOM -->
	<section class="lbl-columns">
		<!-- KIRI: KEPADA / PENERIMA -->
		<div class="lbl-col lbl-col-left">
			<h3 class="lbl-col-title">KEPADA / PENERIMA</h3>
			<div class="lbl-fields">
				<div class="lbl-field-row">
					<span class="lbl-field-label">Nama:</span>
					<span class="lbl-field-val lbl-val-strong">
						{label.recipient_name?.trim() || '________________________'}
					</span>
				</div>
				<div class="lbl-field-row">
					<span class="lbl-field-label">No HP:</span>
					<span class="lbl-field-val">
						{label.recipient_phone?.trim() || '________________________'}
					</span>
				</div>
				<div class="lbl-field-row lbl-field-address">
					<span class="lbl-field-label">Alamat Lengkap:</span>
					<span class="lbl-field-val lbl-address-text">
						{label.recipient_address?.trim() || '________________________________________'}
					</span>
				</div>
			</div>
		</div>

		<!-- GARIS VERTIKAL PEMISAH -->
		<div class="lbl-v-divider"></div>

		<!-- KANAN: DARI / PENGIRIM -->
		<div class="lbl-col lbl-col-right">
			<h3 class="lbl-col-title">DARI / PENGIRIM</h3>
			<div class="lbl-fields">
				<div class="lbl-field-row">
					<span class="lbl-field-label">Nama Toko:</span>
					<span class="lbl-field-val lbl-val-strong">{profile.store_name}</span>
				</div>
				<div class="lbl-field-row lbl-field-address">
					<span class="lbl-field-label">Alamat Toko:</span>
					<span class="lbl-field-val">{profile.sender_address}</span>
				</div>
				<div class="lbl-field-row">
					<span class="lbl-field-label">No HP:</span>
					<span class="lbl-field-val">{profile.sender_phone}</span>
				</div>
			</div>
		</div>
	</section>

	<!-- OPSIONAL: RINGKASAN ISI PAKET -->
	{#if showItems && label.items && label.items.length > 0}
		<div class="lbl-items-strip">
			<span class="lbl-items-title">Isi Paket ({totalItemQty} item):</span>
			<span class="lbl-items-list">{itemsSummaryText}</span>
		</div>
	{/if}

	<div class="lbl-divider"></div>

	<!-- 3. BAWAH - TULISAN KECIL TERIMA KASIH -->
	<p class="lbl-thank-you">{profile.thank_you_note}</p>

	<!-- 4. PALING BAWAH - BADGE SOSMED / WEBSITE -->
	<footer class="lbl-footer-badges">
		<!-- Shopee -->
		<div class="lbl-badge">
			<svg viewBox="0 0 24 24" class="lbl-badge-icon" aria-hidden="true">
				<path
					d="M4.5 7.5h15l-1.1 13.1a1.5 1.5 0 0 1-1.5 1.4H7.1a1.5 1.5 0 0 1-1.5-1.4L4.5 7.5z"
					fill="#EE4D2D"
				/>
				<path
					d="M8.5 7.5a3.5 3.5 0 0 1 7 0"
					fill="none"
					stroke="#EE4D2D"
					stroke-width="1.8"
					stroke-linecap="round"
				/>
				<text
					x="12"
					y="17.5"
					text-anchor="middle"
					fill="#FFFFFF"
					font-size="9.5"
					font-weight="800"
					font-family="Arial, sans-serif">S</text
				>
			</svg>
			<div class="lbl-badge-text">
				<span class="lbl-badge-platform">Shopee</span>
				<span class="lbl-badge-handle">{profile.shopee_handle}</span>
			</div>
		</div>

		<!-- TikTok -->
		<div class="lbl-badge">
			<svg viewBox="0 0 24 24" class="lbl-badge-icon" aria-hidden="true">
				<rect x="2" y="2" width="20" height="20" rx="5" fill="#111827" />
				<path
					d="M14.3 6.2c.4 1.5 1.5 2.5 3 2.7v2.1a5.1 5.1 0 0 1-3-.9v4.1a4 4 0 1 1-4-4c.3 0 .6 0 .9.1v2.2a1.9 1.9 0 1 0 1.3 1.8V6.2h1.8z"
					fill="#FFFFFF"
				/>
			</svg>
			<div class="lbl-badge-text">
				<span class="lbl-badge-platform">TikTok</span>
				<span class="lbl-badge-handle">{profile.tiktok_handle}</span>
			</div>
		</div>

		<!-- Instagram -->
		<div class="lbl-badge">
			<svg viewBox="0 0 24 24" class="lbl-badge-icon" aria-hidden="true">
				<rect
					x="2.5"
					y="2.5"
					width="19"
					height="19"
					rx="5"
					fill="#FFFFFF"
					stroke="#111827"
					stroke-width="2"
				/>
				<circle cx="12" cy="12" r="4.2" fill="none" stroke="#111827" stroke-width="1.9" />
				<circle cx="17.3" cy="6.7" r="1.2" fill="#111827" />
			</svg>
			<div class="lbl-badge-text">
				<span class="lbl-badge-platform">Instagram</span>
				<span class="lbl-badge-handle">{profile.instagram_handle}</span>
			</div>
		</div>

		<!-- Website -->
		<div class="lbl-badge">
			<svg viewBox="0 0 24 24" class="lbl-badge-icon" aria-hidden="true">
				<circle cx="12" cy="12" r="9" fill="none" stroke="#111827" stroke-width="1.8" />
				<ellipse cx="12" cy="12" rx="4.2" ry="9" fill="none" stroke="#111827" stroke-width="1.5" />
				<line x1="3.3" y1="9" x2="20.7" y2="9" stroke="#111827" stroke-width="1.4" />
				<line x1="3.3" y1="15" x2="20.7" y2="15" stroke="#111827" stroke-width="1.4" />
			</svg>
			<div class="lbl-badge-text">
				<span class="lbl-badge-platform">Website</span>
				<span class="lbl-badge-handle">{profile.website_url}</span>
			</div>
		</div>
	</footer>
</div>

<style>
	.shipping-label-card {
		background: #ffffff;
		color: #0f172a;
		border: 1.5px solid #1e293b;
		border-radius: 4px;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		font-family: Arial, 'Helvetica Neue', Helvetica, sans-serif;
		-webkit-print-color-adjust: exact;
		print-color-adjust: exact;
	}

	.shipping-label-card.is-preview-sheet {
		width: 100%;
		box-shadow: 0 4px 16px -2px rgba(15, 23, 42, 0.08);
	}

	/* === PER-PAPER DIMENSIONS & TYPOGRAPHY === */

	/* 1. Format 100x70mm (Landscape Box Sticker) */
	.format-100x70 {
		padding: 2.2mm 2.8mm;
		gap: 1.2mm;
	}
	.format-100x70.is-preview-sheet {
		min-height: 250px;
		height: auto;
	}
	.format-100x70.is-print-sheet {
		width: 96mm;
		height: 67mm;
		max-height: 67mm;
		padding: 2mm 2.6mm;
		gap: 1mm;
		overflow: hidden;
	}
	.format-100x70 .lbl-logo-ring {
		width: 9.5mm;
		height: 9.5mm;
	}
	.format-100x70 .lbl-store-name {
		font-size: 12.5pt;
		line-height: 1;
	}
	.format-100x70 .lbl-tagline {
		font-size: 7pt;
	}
	.format-100x70 .lbl-col-title {
		font-size: 7.6pt;
		margin-bottom: 0.7mm;
	}
	.format-100x70 .lbl-fields {
		gap: 0.45mm;
	}
	.format-100x70 .lbl-field-row {
		font-size: 6.6pt;
		line-height: 1.2;
	}
	.format-100x70 .lbl-address-text {
		-webkit-line-clamp: 3;
		line-clamp: 3;
	}
	.format-100x70 .lbl-items-strip {
		padding: 0.7mm 1.5mm;
		font-size: 5.8pt;
		line-height: 1.15;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.format-100x70 .lbl-thank-you {
		font-size: 5.6pt;
		line-height: 1.18;
	}
	.format-100x70 .lbl-footer-badges {
		display: flex;
		flex-wrap: nowrap;
		justify-content: space-between;
		align-items: center;
		gap: 1.2mm;
	}
	.format-100x70 .lbl-badge-icon {
		width: 12px;
		height: 12px;
	}
	.format-100x70 .lbl-badge-platform {
		font-size: 5.2pt;
	}
	.format-100x70 .lbl-badge-handle {
		font-size: 4.7pt;
		white-space: nowrap;
	}

	/* 2. Format 100x150mm (A6 Thermal Resi Portrait) */
	.format-100x150 {
		padding: 4mm;
		gap: 2.8mm;
	}
	.format-100x150.is-preview-sheet {
		max-width: 390px;
		margin: 0 auto;
		min-height: 490px;
	}
	.format-100x150.is-print-sheet {
		width: 95mm;
		height: 143mm;
		max-height: 143mm;
		padding: 3.5mm;
		overflow: hidden;
	}
	.format-100x150 .lbl-logo-ring {
		width: 13mm;
		height: 13mm;
	}
	.format-100x150 .lbl-store-name {
		font-size: 15pt;
		line-height: 1.05;
	}
	.format-100x150 .lbl-tagline {
		font-size: 8.5pt;
	}
	.format-100x150 .lbl-columns {
		flex-direction: column;
		gap: 2.5mm;
	}
	.format-100x150 .lbl-v-divider {
		width: 100%;
		height: 1px;
		border-left: none;
		border-top: 1px solid #94a3b8;
	}
	.format-100x150 .lbl-col-title {
		font-size: 9.5pt;
		margin-bottom: 1.5mm;
	}
	.format-100x150 .lbl-field-row {
		font-size: 8.8pt;
		line-height: 1.35;
	}
	.format-100x150 .lbl-thank-you {
		font-size: 7.6pt;
		line-height: 1.35;
		padding: 0 2mm;
	}
	.format-100x150 .lbl-footer-badges {
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 2mm 3mm;
	}
	.format-100x150 .lbl-badge-icon {
		width: 18px;
		height: 18px;
	}
	.format-100x150 .lbl-badge-platform {
		font-size: 7pt;
	}
	.format-100x150 .lbl-badge-handle {
		font-size: 6.5pt;
	}

	/* 3. Format A4 Landscape Label */
	.format-a4 {
		padding: 4mm 5mm;
		gap: 2.5mm;
	}
	.format-a4.is-preview-sheet {
		min-height: 280px;
		height: auto;
	}
	.format-a4.is-preview-sheet .lbl-logo-ring {
		width: 36px;
		height: 36px;
	}
	.format-a4.is-preview-sheet .lbl-store-name {
		font-size: 13pt;
		line-height: 1.05;
	}
	.format-a4.is-preview-sheet .lbl-tagline {
		font-size: 8pt;
	}
	.format-a4.is-preview-sheet .lbl-col-title {
		font-size: 8.5pt;
		margin-bottom: 4px;
	}
	.format-a4.is-preview-sheet .lbl-field-row {
		font-size: 7.5pt;
		line-height: 1.35;
	}
	.format-a4.is-preview-sheet .lbl-thank-you {
		font-size: 6.8pt;
		line-height: 1.3;
	}
	.format-a4.is-preview-sheet .lbl-footer-badges {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 6px 10px;
	}
	.format-a4.is-preview-sheet .lbl-badge-icon {
		width: 15px;
		height: 15px;
	}
	.format-a4.is-preview-sheet .lbl-badge-platform {
		font-size: 6.2pt;
	}
	.format-a4.is-preview-sheet .lbl-badge-handle {
		font-size: 5.8pt;
		white-space: nowrap;
	}
	.format-a4.is-print-sheet {
		width: 186mm;
		min-height: 118mm;
		padding: 6mm 7mm;
		gap: 3mm;
		border: 1.8px solid #0f172a;
	}
	.format-a4.is-print-sheet .lbl-logo-ring {
		width: 15mm;
		height: 15mm;
	}
	.format-a4.is-print-sheet .lbl-store-name {
		font-size: 20pt;
		line-height: 1.05;
	}
	.format-a4.is-print-sheet .lbl-tagline {
		font-size: 10pt;
	}
	.format-a4.is-print-sheet .lbl-col-title {
		font-size: 11pt;
		margin-bottom: 2mm;
	}
	.format-a4.is-print-sheet .lbl-field-row {
		font-size: 9.5pt;
		line-height: 1.4;
	}
	.format-a4.is-print-sheet .lbl-thank-you {
		font-size: 8.5pt;
		line-height: 1.35;
	}
	.format-a4.is-print-sheet .lbl-footer-badges {
		display: flex;
		flex-wrap: nowrap;
		justify-content: space-between;
		align-items: center;
		gap: 3mm;
	}
	.format-a4.is-print-sheet .lbl-badge-icon {
		width: 20px;
		height: 20px;
	}
	.format-a4.is-print-sheet .lbl-badge-platform {
		font-size: 7.8pt;
	}
	.format-a4.is-print-sheet .lbl-badge-handle {
		font-size: 7.2pt;
		white-space: nowrap;
	}

	/* === SHARED STRUCTURAL CLASSES === */
	.lbl-header {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 3mm;
	}
	.lbl-logo-ring {
		border-radius: 9999px;
		border: 1.4px solid #1e293b;
		overflow: hidden;
		background: #ffffff;
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1px;
	}
	.lbl-logo-img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		border-radius: 9999px;
	}
	.lbl-brand-block {
		text-align: left;
	}
	.lbl-title-row {
		display: flex;
		align-items: center;
		gap: 2mm;
		flex-wrap: wrap;
	}
	.lbl-store-name {
		margin: 0;
		font-weight: 900;
		letter-spacing: 0.02em;
		color: #0f172a;
		text-transform: uppercase;
	}
	.lbl-courier-pill {
		font-size: 6.5pt;
		font-weight: 800;
		text-transform: uppercase;
		padding: 0.5mm 1.8mm;
		border: 1px solid #0f172a;
		border-radius: 3px;
		background: #f8fafc;
		color: #0f172a;
	}
	.lbl-tagline {
		margin: 0.4mm 0 0;
		font-weight: 600;
		color: #334155;
	}

	.lbl-divider {
		width: 100%;
		border-top: 1px solid #64748b;
	}

	.lbl-columns {
		display: flex;
		align-items: stretch;
		gap: 3mm;
		flex: 1 0 auto;
	}
	.lbl-col {
		flex: 1 1 0%;
		min-width: 0;
	}
	.lbl-v-divider {
		width: 1px;
		border-left: 1px solid #64748b;
		flex-shrink: 0;
	}
	.lbl-col-title {
		margin: 0;
		font-weight: 900;
		letter-spacing: 0.02em;
		color: #0f172a;
		text-transform: uppercase;
	}
	.lbl-fields {
		display: flex;
		flex-direction: column;
		gap: 0.8mm;
	}
	.lbl-field-row {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 1mm;
		color: #1e293b;
		word-break: break-word;
	}
	.lbl-field-address {
		align-items: flex-start;
	}
	.lbl-field-label {
		font-weight: 600;
		color: #334155;
		flex-shrink: 0;
	}
	.lbl-field-val {
		color: #0f172a;
	}
	.lbl-val-strong {
		font-weight: 800;
	}
	.lbl-address-text {
		display: -webkit-box;
		-webkit-line-clamp: 4;
		line-clamp: 4;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.lbl-items-strip {
		background: #f8fafc;
		border: 1px dashed #94a3b8;
		border-radius: 3px;
		padding: 1mm 2mm;
		font-size: 6.5pt;
		line-height: 1.25;
		color: #0f172a;
	}
	.lbl-items-title {
		font-weight: 800;
		margin-right: 1mm;
	}
	.lbl-items-list {
		word-break: break-word;
	}

	.lbl-thank-you {
		margin: 0;
		text-align: center;
		font-style: italic;
		color: #1e293b;
	}

	.lbl-footer-badges {
		display: grid;
		align-items: center;
		padding-top: 0.4mm;
	}
	.lbl-badge {
		display: flex;
		align-items: center;
		gap: 1.2mm;
		min-width: 0;
	}
	.lbl-badge-icon {
		flex-shrink: 0;
	}
	.lbl-badge-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
		line-height: 1.1;
	}
	.lbl-badge-platform {
		font-weight: 800;
		color: #0f172a;
	}
	.lbl-badge-handle {
		color: #334155;
		font-weight: 600;
		word-break: normal;
		overflow-wrap: break-word;
	}
</style>
