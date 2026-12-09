<script lang="ts">
	import {
		DEFAULT_RECEIPT_STORE,
		formatReceiptDateLong,
		formatReceiptFooterStamp,
		formatReceiptNumber,
		formatReceiptTimeHHMM,
		type ReceiptStoreMeta,
		type ThermalReceiptData
	} from '$lib/services/receipt-print';

	let {
		receipt,
		store = DEFAULT_RECEIPT_STORE,
		isCopy = false,
		copyPrintedAt = ''
	}: {
		receipt: ThermalReceiptData;
		store?: ReceiptStoreMeta;
		isCopy?: boolean;
		copyPrintedAt?: string;
	} = $props();

	let cleanShopee = $derived(
		String(store.shopee_handle || DEFAULT_RECEIPT_STORE.shopee_handle).replace(/^@+/, '')
	);
	let cleanWebsite = $derived(
		String(store.website_url || DEFAULT_RECEIPT_STORE.website_url).replace(/^https?:\/\//i, '')
	);
	let itemLineCount = $derived((receipt.items || []).length);
	let totalQty = $derived(
		(receipt.items || []).reduce((sum, item) => sum + Number(item.qty || 0), 0)
	);
	let hasMultiplePayments = $derived((receipt.payments || []).length > 1);
	let payLabel = $derived.by(() => {
		const m = String(receipt.payment_method || 'CASH').toUpperCase();
		if (m === 'CASH') return 'BAYAR';
		return `BAYAR (${m})`;
	});
</script>

<div class="thermal-80mm-sheet">
	<!-- Header Nama Toko -->
	<div class="t80-header">
		<div class="t80-store-name">{store.store_name || DEFAULT_RECEIPT_STORE.store_name}</div>

		{#if isCopy}
			<div class="t80-copy-banner">*** CETAK ULANG / COPY ***</div>
		{/if}

		{#if receipt.status === 'VOID'}
			<div class="t80-void-banner">*** TRANSAKSI VOID / BATAL ***</div>
		{/if}
	</div>

	<div class="t80-solid-line"></div>

	<!-- Alamat, Telp, No Struk & Waktu Transaksi -->
	<div class="t80-meta">
		<div>{store.address || DEFAULT_RECEIPT_STORE.address}</div>
		<div>Hp : {store.phone || DEFAULT_RECEIPT_STORE.phone}</div>
		<div class="t80-receipt-no">{receipt.receipt_number}</div>
		<div class="t80-date-row">
			<span>{formatReceiptDateLong(receipt.created_at)}</span>
			<span>{formatReceiptTimeHHMM(receipt.created_at)}</span>
		</div>
	</div>

	<div class="t80-solid-line"></div>

	<!-- Daftar Barang -->
	<div class="t80-items">
		{#each receipt.items || [] as item}
			<div class="t80-item-row">
				<div class="t80-item-name">{item.name}</div>
				<div class="t80-item-calc">
					<span>{item.qty}</span>
					<span class="t80-x">X</span>
					<span>{formatReceiptNumber(item.price)}</span>
					<span class="t80-eq">=</span>
					<strong class="t80-item-sub">{formatReceiptNumber(item.subtotal)}</strong>
				</div>
			</div>
		{/each}
	</div>

	<div class="t80-solid-line"></div>

	<!-- Ringkasan Total, Diskon, Bayar & Kembalian -->
	<div class="t80-totals-wrap">
		<div class="t80-item-count">
			<div>{itemLineCount} Item</div>
			{#if totalQty !== itemLineCount}
				<div class="t80-qty-sub">({totalQty} pcs)</div>
			{/if}
		</div>

		<div class="t80-totals-rows">
			<div class="t80-trow">
				<span class="t80-tlabel">JUMLAH</span>
				<span class="t80-tval">: {formatReceiptNumber(receipt.subtotal)}</span>
			</div>
			<div class="t80-trow">
				<span class="t80-tlabel">DISC</span>
				<span class="t80-tval">
					: {receipt.discount > 0 ? `-${formatReceiptNumber(receipt.discount)}` : '-'}
				</span>
			</div>
			<div class="t80-trow t80-trow-total">
				<span class="t80-tlabel">TOTAL</span>
				<span class="t80-tval">: {formatReceiptNumber(receipt.total)}</span>
			</div>

			{#if hasMultiplePayments && receipt.payments}
				{#each receipt.payments as pay}
					<div class="t80-trow">
						<span class="t80-tlabel">{pay.payment_method}</span>
						<span class="t80-tval">: {formatReceiptNumber(pay.amount)}</span>
					</div>
				{/each}
			{:else}
				<div class="t80-trow">
					<span class="t80-tlabel">{payLabel}</span>
					<span class="t80-tval">: {formatReceiptNumber(receipt.paid_amount)}</span>
				</div>
			{/if}

			<div class="t80-trow">
				<span class="t80-tlabel">KEMBALI</span>
				<span class="t80-tval">: {formatReceiptNumber(receipt.change_amount)}</span>
			</div>
		</div>
	</div>

	{#if receipt.payment_reference}
		<div class="t80-ref-line">Ref: {receipt.payment_reference}</div>
	{/if}

	<!-- Info Toko & Sosmed -->
	<div class="t80-info-block">
		<div class="t80-info-prefix">INFO :</div>
		<div class="t80-info-lines">
			<div>Shopee : {cleanShopee}</div>
			<div>WA : {store.phone || DEFAULT_RECEIPT_STORE.phone}</div>
			<div>Web : {cleanWebsite}</div>
			{#if store.instagram_handle}
				<div>Instagram : {store.instagram_handle}</div>
			{/if}
		</div>
	</div>

	<div class="t80-thanks">TERIMA KASIH</div>

	<div class="t80-solid-line"></div>

	<!-- Timestamp Kasir & Cap Salinan -->
	<div class="t80-footer">
		<div>{receipt.cashier_name}, {formatReceiptFooterStamp(receipt.created_at)}</div>
		{#if isCopy}
			<div class="t80-copy-stamp">
				Salinan dicetak: {formatReceiptFooterStamp(copyPrintedAt || new Date().toISOString())}
			</div>
		{/if}
	</div>
</div>

<style>
	.thermal-80mm-sheet {
		width: 72mm;
		max-width: 72mm;
		margin: 0 auto;
		padding: 0;
		box-sizing: border-box;
		background: #ffffff;
		color: #000000;
		font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
		font-variant-numeric: tabular-nums;
		font-size: 10pt;
		line-height: 1.38;
		-webkit-print-color-adjust: exact;
		print-color-adjust: exact;
	}

	.t80-header {
		text-align: center;
		margin-bottom: 1.5mm;
	}

	.t80-store-name {
		font-size: 14.5pt;
		font-weight: 900;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		line-height: 1.15;
		color: #000000;
	}

	.t80-copy-banner {
		margin-top: 1.8mm;
		padding: 1.2mm 0;
		border-top: 1.4px dashed #000000;
		border-bottom: 1.4px dashed #000000;
		font-size: 9.8pt;
		font-weight: 900;
		letter-spacing: 0.03em;
		text-align: center;
	}

	.t80-void-banner {
		margin-top: 1.5mm;
		padding: 1mm 0;
		border: 1.5px solid #000000;
		font-size: 9.5pt;
		font-weight: 900;
		text-align: center;
	}

	.t80-solid-line {
		width: 100%;
		border-top: 1.6px solid #000000;
		margin: 1.8mm 0;
	}

	.t80-meta {
		font-size: 9.8pt;
		line-height: 1.45;
		font-weight: 500;
	}

	.t80-receipt-no {
		font-weight: 600;
		word-break: break-all;
	}

	.t80-date-row {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 2mm;
	}

	.t80-items {
		display: flex;
		flex-direction: column;
		gap: 1.6mm;
		padding: 0.5mm 0;
	}

	.t80-item-row {
		font-size: 9.8pt;
		line-height: 1.35;
	}

	.t80-item-name {
		font-weight: 600;
		word-break: break-word;
	}

	.t80-item-calc {
		display: flex;
		justify-content: flex-end;
		align-items: baseline;
		gap: 1.8mm;
		margin-top: 0.4mm;
		font-size: 9.6pt;
	}

	.t80-x,
	.t80-eq {
		font-weight: 500;
	}

	.t80-item-sub {
		font-weight: 800;
		min-width: 15mm;
		text-align: right;
	}

	.t80-totals-wrap {
		display: flex;
		align-items: flex-start;
		gap: 2mm;
		padding: 0.5mm 0;
		font-size: 9.8pt;
		line-height: 1.48;
	}

	.t80-item-count {
		width: 17mm;
		flex-shrink: 0;
		font-weight: 600;
	}

	.t80-qty-sub {
		font-size: 8.5pt;
		font-weight: 500;
	}

	.t80-totals-rows {
		flex: 1;
		min-width: 0;
	}

	.t80-trow {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 1.5mm;
	}

	.t80-tlabel {
		font-weight: 500;
		white-space: nowrap;
	}

	.t80-tval {
		text-align: right;
		font-weight: 600;
		white-space: nowrap;
	}

	.t80-trow-total .t80-tlabel,
	.t80-trow-total .t80-tval {
		font-weight: 900;
		font-size: 10.5pt;
	}

	.t80-ref-line {
		margin-top: 1mm;
		font-size: 8.8pt;
		text-align: right;
	}

	.t80-info-block {
		display: flex;
		align-items: flex-start;
		gap: 1.5mm;
		margin-top: 3mm;
		font-size: 9.2pt;
		line-height: 1.42;
	}

	.t80-info-prefix {
		font-weight: 600;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.t80-info-lines {
		flex: 1;
		min-width: 0;
	}

	.t80-thanks {
		text-align: center;
		font-style: italic;
		font-weight: 600;
		font-size: 10.5pt;
		letter-spacing: 0.03em;
		margin: 3.2mm 0 1.8mm;
	}

	.t80-footer {
		font-size: 8.8pt;
		line-height: 1.42;
		font-weight: 500;
	}

	.t80-copy-stamp {
		font-size: 8.4pt;
		margin-top: 0.4mm;
	}
</style>
