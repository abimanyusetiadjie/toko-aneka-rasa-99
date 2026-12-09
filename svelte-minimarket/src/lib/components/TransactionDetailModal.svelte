<script lang="ts">
	import { tick } from 'svelte';
	import logoWebp from '$lib/assets/logo.webp';
	import {
		X,
		Printer,
		FileText,
		RotateCcw,
		User,
		Package,
		CreditCard,
		AlertCircle,
		Loader2
	} from 'lucide-svelte';
	import type { TransactionDetailResponse } from '$lib/services/dashboard-bi';

	let {
		open = false,
		loading = false,
		errorMessage = '',
		detail = null,
		onClose,
		onVoided,
		onPrintModeChange
	}: {
		open: boolean;
		loading: boolean;
		errorMessage: string;
		detail: TransactionDetailResponse | null;
		onClose: () => void;
		onVoided: (txId: string) => Promise<void> | void;
		onPrintModeChange: (mode: 'receipt' | 'a4' | null) => void;
	} = $props();

	let isVoiding = $state(false);
	let voidError = $state('');
	let localPrintMode = $state<'receipt' | 'a4' | null>(null);

	function formatCurrency(val: number): string {
		return new Intl.NumberFormat('id-ID', {
			style: 'currency',
			currency: 'IDR',
			maximumFractionDigits: 0
		}).format(val || 0);
	}

	function formatFullWib(iso: string): string {
		try {
			const d = new Date(iso);
			const datePart = d.toLocaleDateString('id-ID', {
				weekday: 'short',
				day: '2-digit',
				month: 'short',
				year: 'numeric',
				timeZone: 'Asia/Jakarta'
			});
			const timePart = d
				.toLocaleTimeString('id-ID', {
					hour: '2-digit',
					minute: '2-digit',
					second: '2-digit',
					hour12: false,
					timeZone: 'Asia/Jakarta'
				})
				.replace(/:/g, '.');
			return `${datePart} • ${timePart} WIB`;
		} catch {
			return iso;
		}
	}

	function getPaymentBadgeClass(method: string): string {
		const m = String(method || '').toUpperCase();
		if (m === 'CASH') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
		if (m === 'QRIS' || m === 'SHOPEEPAY') return 'bg-orange-50 text-orange-700 border-orange-200';
		if (m === 'DEBIT' || m === 'TRANSFER') return 'bg-blue-50 text-blue-700 border-blue-200';
		return 'bg-slate-100 text-slate-700 border-slate-200';
	}

	async function handlePrint(mode: 'receipt' | 'a4') {
		if (!detail) return;
		localPrintMode = mode;
		onPrintModeChange(mode);
		await tick();
		setTimeout(() => {
			window.print();
			setTimeout(() => {
				localPrintMode = null;
				onPrintModeChange(null);
			}, 400);
		}, 120);
	}

	async function handleVoid() {
		if (!detail || detail.channel === 'SHOPEE' || detail.status === 'VOID' || isVoiding) return;
		const ok = confirm(
			`Yakin ingin membatalkan (VOID) struk ${detail.receipt_number}?\n\nStok seluruh barang dalam transaksi ini akan dikembalikan otomatis ke gudang & omzet akan dikurangi.`
		);
		if (!ok) return;

		isVoiding = true;
		voidError = '';
		try {
			const res = await fetch(`/api/pos/transactions/${encodeURIComponent(detail.id)}/void`, {
				method: 'POST'
			});
			const payload = await res.json().catch(() => ({}));
			if (!res.ok) {
				voidError = payload?.message || 'Gagal melakukan VOID transaksi.';
				return;
			}
			await onVoided(detail.id);
		} catch (err: any) {
			voidError = err?.message || 'Koneksi gagal saat melakukan VOID.';
		} finally {
			isVoiding = false;
		}
	}

	function handleKeydown(e: KeyboardEvent) {
		if (open && e.key === 'Escape') {
			onClose();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div
		class="fixed inset-0 bg-slate-950/70 backdrop-blur-xs z-50 overflow-y-auto flex items-start sm:items-center justify-center p-2 sm:p-5 print:hidden"
		role="dialog"
		aria-modal="true"
		aria-label="Detail Struk Transaksi"
	>
		<div class="bg-white rounded-2xl max-w-4xl w-full shadow-2xl overflow-hidden border border-slate-300 my-4 sm:my-0">
			<!-- Dark Header Toolbar -->
			<div class="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3">
				<div class="flex items-center gap-3 min-w-0">
					<div class="w-9 h-9 rounded-xl bg-slate-800 border border-slate-700 text-sky-300 flex items-center justify-center shrink-0">
						<FileText class="w-4 h-4" />
					</div>
					<div class="min-w-0">
						<h3 class="font-black text-sm sm:text-base tracking-tight truncate">
							Detail Struk • {detail?.receipt_number || 'Memuat...'}
						</h3>
						<p class="text-[11px] text-slate-400 truncate">
							Verifikasi item, harga satuan, diskon, pembayaran, kembalian & margin keuntungan
						</p>
					</div>
				</div>

				<div class="flex items-center gap-2 flex-wrap">
					{#if detail && detail.channel === 'POS' && detail.status !== 'VOID'}
						<button
							type="button"
							onclick={handleVoid}
							disabled={isVoiding}
							class="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 disabled:bg-rose-400 text-white rounded-lg text-xs font-black flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
							title="Batalkan transaksi & kembalikan stok"
						>
							<RotateCcw class="w-3.5 h-3.5 {isVoiding ? 'animate-spin' : ''}" />
							<span>{isVoiding ? 'Memproses...' : 'VOID'}</span>
						</button>
					{:else if detail && detail.status === 'VOID'}
						<span class="px-2.5 py-1 rounded-lg bg-rose-950 border border-rose-700 text-rose-200 text-[11px] font-bold">
							SUDAH VOID
						</span>
					{/if}

					{#if detail}
						<button
							type="button"
							onclick={() => handlePrint('receipt')}
							class="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
							title="Cetak struk thermal 80mm"
						>
							<FileText class="w-3.5 h-3.5" />
							<span>Cetak Struk</span>
						</button>

						<button
							type="button"
							onclick={() => handlePrint('a4')}
							class="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
							title="Cetak dokumen faktur ukuran A4"
						>
							<Printer class="w-3.5 h-3.5" />
							<span>Cetak A4</span>
						</button>
					{/if}

					<button
						type="button"
						onclick={onClose}
						class="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
						aria-label="Tutup modal detail struk"
					>
						<X class="w-5 h-5" />
					</button>
				</div>
			</div>

			<!-- Body -->
			<div class="p-4 sm:p-6 space-y-5 max-h-[82vh] overflow-y-auto custom-scrollbar">
				{#if voidError}
					<div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
						<AlertCircle class="w-4 h-4 text-rose-600 shrink-0" />
						<span>{voidError}</span>
					</div>
				{/if}

				{#if loading}
					<div class="py-16 flex flex-col items-center justify-center gap-3 text-slate-500">
						<Loader2 class="w-7 h-7 animate-spin text-blue-600" />
						<p class="text-xs font-semibold">Memuat rincian barang dan pembayaran struk...</p>
					</div>
				{:else if errorMessage}
					<div class="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2.5">
						<AlertCircle class="w-5 h-5 text-rose-600 shrink-0" />
						<span>{errorMessage}</span>
					</div>
				{:else if detail}
					<!-- 1. Ringkasan 4 Kolom Metadata Struk -->
					<div class="rounded-xl border border-slate-200 bg-slate-50/70 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
						<div>
							<span class="block text-[10px] font-bold uppercase tracking-wider text-slate-400">NO. STRUK</span>
							<p class="text-xs font-mono font-black text-slate-900 mt-1 break-all">{detail.receipt_number}</p>
							<span
								class="inline-block mt-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wide {detail.status === 'VOID'
									? 'bg-rose-100 text-rose-700'
									: 'bg-emerald-100 text-emerald-700'}"
							>
								{detail.status === 'VOID' ? 'VOID / BATAL' : 'SELESAI'}
							</span>
						</div>

						<div>
							<span class="block text-[10px] font-bold uppercase tracking-wider text-slate-400">WAKTU TRANSAKSI</span>
							<p class="text-xs font-bold text-slate-900 mt-1">{formatFullWib(detail.created_at)}</p>
							<p class="text-[11px] text-slate-500 mt-0.5">Saluran: {detail.channel}</p>
						</div>

						<div>
							<span class="block text-[10px] font-bold uppercase tracking-wider text-slate-400">KASIR BERTUGAS</span>
							<p class="text-xs font-bold text-slate-900 mt-1 flex items-center gap-1.5">
								<User class="w-3.5 h-3.5 text-slate-400 shrink-0" />
								<span class="truncate">{detail.cashier_name}</span>
							</p>
							<p class="text-[11px] text-slate-500 mt-0.5">{detail.item_types_count} jenis • {detail.total_qty} item</p>
						</div>

						<div>
							<span class="block text-[10px] font-bold uppercase tracking-wider text-slate-400">PELANGGAN</span>
							<p class="text-xs font-bold text-slate-900 mt-1 truncate">{detail.customer_name}</p>
							{#if detail.customer_phone}
								<p class="text-[11px] font-mono text-slate-500 mt-0.5">{detail.customer_phone}</p>
							{/if}
						</div>
					</div>

					<!-- 2. Daftar Barang & Rincian Harga -->
					<div class="space-y-2.5">
						<h4 class="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
							<Package class="w-4 h-4 text-blue-600" />
							<span>DAFTAR BARANG & RINCIAN HARGA</span>
						</h4>

						<div class="overflow-x-auto rounded-xl border border-slate-200">
							<table class="w-full text-left text-xs border-collapse">
								<thead>
									<tr class="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500">
										<th class="py-2.5 px-3 w-10 text-center">No</th>
										<th class="py-2.5 px-3">Nama Produk</th>
										<th class="py-2.5 px-3 text-center">Qty & Satuan</th>
										<th class="py-2.5 px-3 text-right">Harga Satuan</th>
										<th class="py-2.5 px-3 text-right">Subtotal Jual</th>
										<th class="py-2.5 px-3 text-right">Modal HPP</th>
										<th class="py-2.5 px-3 text-right text-emerald-700">Laba Item</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-slate-100">
									{#each detail.items as item, idx (item.id)}
										<tr class="hover:bg-slate-50/70">
											<td class="py-3 px-3 text-center font-mono text-slate-400">{idx + 1}</td>
											<td class="py-3 px-3">
												<div class="font-bold text-slate-900">{item.product_name}</div>
												<div class="text-[10px] font-mono text-slate-400 mt-0.5">
													SKU: {item.sku} • Barcode: {item.barcode}
												</div>
											</td>
											<td class="py-3 px-3 text-center whitespace-nowrap">
												<span class="font-bold text-slate-800 font-mono">{item.qty}</span>
												<span class="text-slate-600 ml-0.5">{item.unit_name}</span>
												{#if item.conversion_factor > 1}
													<span class="block text-[10px] text-slate-400">({item.base_qty} pcs)</span>
												{/if}
											</td>
											<td class="py-3 px-3 text-right font-mono text-slate-700 whitespace-nowrap">
												{formatCurrency(item.price_per_unit)}
											</td>
											<td class="py-3 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
												{formatCurrency(item.subtotal)}
											</td>
											<td class="py-3 px-3 text-right font-mono text-slate-500 whitespace-nowrap">
												{formatCurrency(item.cogs)}
											</td>
											<td class="py-3 px-3 text-right font-mono font-bold whitespace-nowrap {item.profit >= 0 ? 'text-emerald-600' : 'text-rose-600'}">
												{formatCurrency(item.profit)}
											</td>
										</tr>
									{:else}
										<tr>
											<td colspan="7" class="py-6 text-center text-slate-400">
												Tidak ada detail barang tercatat untuk transaksi ini.
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>

					<!-- 3. Bottom 2 Cards: Perhitungan Tagihan & Rincian Pembayaran -->
					<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
						<!-- Kiri: Perhitungan Tagihan & Margin -->
						<div class="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-2.5 text-xs">
							<h4 class="text-[11px] font-black uppercase tracking-wider text-slate-700">
								PERHITUNGAN TAGIHAN & MARGIN
							</h4>

							<div class="space-y-1.5 pt-1">
								<div class="flex items-center justify-between text-slate-600">
									<span>Subtotal Harga Barang ({detail.total_qty} qty)</span>
									<span class="font-mono font-bold text-slate-900">{formatCurrency(detail.subtotal_amount)}</span>
								</div>
								<div class="flex items-center justify-between text-slate-500">
									<span>Potongan / Diskon</span>
									<span class="font-mono {detail.discount_amount > 0 ? 'text-rose-600 font-bold' : 'text-slate-400'}">
										{detail.discount_amount > 0 ? '-' : ''}{formatCurrency(detail.discount_amount)}
									</span>
								</div>
							</div>

							<div class="border-t border-slate-200 pt-2.5 flex items-center justify-between">
								<span class="font-black text-slate-900 uppercase">TOTAL AKHIR DIBAYAR</span>
								<span class="text-lg font-mono font-black text-blue-700">{formatCurrency(detail.total_amount)}</span>
							</div>

							<div class="border-t border-slate-200 pt-2.5 space-y-1.5">
								<div class="flex items-center justify-between text-slate-500">
									<span>Total Modal Pokok (HPP)</span>
									<span class="font-mono text-slate-700">{formatCurrency(detail.total_cogs)}</span>
								</div>
								<div class="flex items-center justify-between">
									<span class="font-bold text-slate-800">Keuntungan Bersih Toko</span>
									<span class="font-mono font-black {detail.gross_profit >= 0 ? 'text-emerald-600' : 'text-rose-600'}">
										{formatCurrency(detail.gross_profit)} ({detail.margin_percent}%)
									</span>
								</div>
							</div>
						</div>

						<!-- Kanan: Rincian Pembayaran & Kembalian -->
						<div class="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3 text-xs flex flex-col justify-between">
							<div class="space-y-2.5">
								<h4 class="text-[11px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
									<CreditCard class="w-3.5 h-3.5 text-purple-600" />
									<span>RINCIAN PEMBAYARAN & KEMBALIAN</span>
								</h4>

								<div class="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
									{#each detail.payments as pay (pay.id)}
										<div class="flex items-center justify-between gap-2">
											<div class="flex items-center gap-2 min-w-0">
												<span class="px-2 py-0.5 rounded border text-[10px] font-black uppercase {getPaymentBadgeClass(pay.payment_method)}">
													{pay.payment_method}
												</span>
												{#if pay.payment_reference}
													<span class="text-[11px] text-slate-500 truncate font-mono">{pay.payment_reference}</span>
												{/if}
											</div>
											<span class="font-mono font-black text-slate-900">{formatCurrency(pay.amount)}</span>
										</div>
									{/each}

									<div class="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 flex items-center justify-between">
										<span class="font-bold text-emerald-800">Uang Kembalian:</span>
										<span class="font-mono font-black text-emerald-700">{formatCurrency(detail.total_change)}</span>
									</div>
								</div>
							</div>

							{#if detail.points_earned > 0 || detail.points_redeemed > 0}
								<div class="text-[11px] text-slate-500 flex items-center justify-between pt-2 border-t border-slate-200">
									<span>Poin Member:</span>
									<span class="font-mono font-bold text-slate-700">
										+{detail.points_earned} poin {detail.points_redeemed > 0 ? `• Tukar -${detail.points_redeemed}` : ''}
									</span>
								</div>
							{/if}
						</div>
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

<!-- PRINT TARGET 1: STRUK THERMAL 80MM -->
{#if detail && localPrintMode === 'receipt'}
	<div id="dashboard-thermal-receipt" class="hidden print:block bg-white text-black font-mono text-[11px] leading-snug">
		<div class="text-center border-b border-dashed border-black pb-2 mb-2">
			<div class="font-black text-sm uppercase">TOKO ANEKA RASA 99</div>
			<div class="text-[10px]">Oleh-Oleh Khas Bangka</div>
			<div class="text-[9px]">Perum. Poris Indah Blok B 11 No. 1, Tangerang</div>
			<div class="text-[9px]">Telp/WA: 0813-8710-9586</div>
		</div>

		<div class="border-b border-dashed border-black pb-1.5 mb-2 text-[10px] space-y-0.5">
			<div class="flex justify-between"><span>No:</span><span class="font-bold">{detail.receipt_number}</span></div>
			<div class="flex justify-between"><span>Tgl:</span><span>{formatFullWib(detail.created_at)}</span></div>
			<div class="flex justify-between"><span>Kasir:</span><span>{detail.cashier_name}</span></div>
			{#if detail.status === 'VOID'}
				<div class="text-center font-black border border-black py-0.5 mt-1">*** TRANSAKSI VOID ***</div>
			{/if}
		</div>

		<div class="border-b border-dashed border-black pb-2 mb-2 space-y-1">
			{#each detail.items as item}
				<div>
					<div class="font-bold">{item.product_name}</div>
					<div class="flex justify-between text-[10px]">
						<span>{item.qty} {item.unit_name} x {formatCurrency(item.price_per_unit)}</span>
						<span class="font-bold">{formatCurrency(item.subtotal)}</span>
					</div>
				</div>
			{/each}
		</div>

		<div class="space-y-0.5 text-[10px] border-b border-dashed border-black pb-2 mb-2">
			<div class="flex justify-between"><span>Subtotal:</span><span>{formatCurrency(detail.subtotal_amount)}</span></div>
			{#if detail.discount_amount > 0}
				<div class="flex justify-between"><span>Diskon:</span><span>-{formatCurrency(detail.discount_amount)}</span></div>
			{/if}
			<div class="flex justify-between font-black text-xs pt-1">
				<span>TOTAL:</span>
				<span>{formatCurrency(detail.total_amount)}</span>
			</div>
			{#each detail.payments as pay}
				<div class="flex justify-between">
					<span>Bayar ({pay.payment_method}):</span>
					<span>{formatCurrency(pay.amount)}</span>
				</div>
			{/each}
			<div class="flex justify-between font-bold">
				<span>Kembalian:</span>
				<span>{formatCurrency(detail.total_change)}</span>
			</div>
		</div>

		<div class="text-center text-[9px] pt-1">
			<div>Terima kasih sudah berbelanja!</div>
			<div>tokoanekarasa99.my.id</div>
		</div>
	</div>
{/if}

<!-- PRINT TARGET 2: FAKTUR / DETAIL STRUK A4 -->
{#if detail && localPrintMode === 'a4'}
	<div id="dashboard-a4-invoice" class="hidden print:block bg-white text-slate-900 text-xs space-y-4">
		<div class="border-b-2 border-slate-900 pb-3 flex items-center justify-between gap-4">
			<div class="flex items-center gap-3">
				<img src={logoWebp} alt="Logo" class="w-12 h-12 rounded-full object-cover border border-slate-300" />
				<div>
					<h1 class="text-lg font-black uppercase">TOKO ANEKA RASA 99</h1>
					<p class="text-[11px] font-semibold text-slate-700">Oleh-Oleh Khas Bangka • Perum. Poris Indah Blok B 11 No. 1, Tangerang</p>
					<p class="text-[10px] text-slate-500">Telp/WA: 0813-8710-9586 • Website: tokoanekarasa99.my.id</p>
				</div>
			</div>
			<div class="text-right font-mono">
				<div class="font-black text-sm">BUKTI TRANSAKSI</div>
				<div class="text-[11px] font-bold">{detail.receipt_number}</div>
				<div class="text-[10px] text-slate-600">{detail.status === 'VOID' ? 'STATUS: VOID' : 'STATUS: SELESAI'}</div>
			</div>
		</div>

		<div class="grid grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-3 text-[11px]">
			<div class="space-y-0.5">
				<div><strong>Waktu:</strong> {formatFullWib(detail.created_at)}</div>
				<div><strong>Kasir:</strong> {detail.cashier_name}</div>
			</div>
			<div class="space-y-0.5">
				<div><strong>Pelanggan:</strong> {detail.customer_name}</div>
				<div><strong>Saluran:</strong> {detail.channel}</div>
			</div>
		</div>

		<table class="w-full border-collapse border border-slate-300 text-[11px]">
			<thead>
				<tr class="bg-slate-100 border-b border-slate-300">
					<th class="p-2 text-center border-r border-slate-300 w-8">No</th>
					<th class="p-2 text-left border-r border-slate-300">Nama Produk</th>
					<th class="p-2 text-center border-r border-slate-300">Qty</th>
					<th class="p-2 text-right border-r border-slate-300">Harga Satuan</th>
					<th class="p-2 text-right">Subtotal</th>
				</tr>
			</thead>
			<tbody class="divide-y divide-slate-200">
				{#each detail.items as item, idx}
					<tr>
						<td class="p-2 text-center border-r border-slate-200">{idx + 1}</td>
						<td class="p-2 border-r border-slate-200">
							<div class="font-bold">{item.product_name}</div>
							<div class="text-[10px] text-slate-500 font-mono">SKU: {item.sku}</div>
						</td>
						<td class="p-2 text-center font-mono border-r border-slate-200">{item.qty} {item.unit_name}</td>
						<td class="p-2 text-right font-mono border-r border-slate-200">{formatCurrency(item.price_per_unit)}</td>
						<td class="p-2 text-right font-mono font-bold">{formatCurrency(item.subtotal)}</td>
					</tr>
				{/each}
			</tbody>
		</table>

		<div class="flex justify-end">
			<div class="w-72 border border-slate-300 rounded-lg p-3 space-y-1 text-[11px]">
				<div class="flex justify-between"><span>Subtotal ({detail.total_qty} item):</span><span class="font-mono font-bold">{formatCurrency(detail.subtotal_amount)}</span></div>
				<div class="flex justify-between"><span>Diskon:</span><span class="font-mono">{formatCurrency(detail.discount_amount)}</span></div>
				<div class="flex justify-between border-t border-slate-300 pt-1.5 text-sm font-black">
					<span>TOTAL BAYAR:</span>
					<span class="font-mono">{formatCurrency(detail.total_amount)}</span>
				</div>
				{#each detail.payments as pay}
					<div class="flex justify-between text-slate-600">
						<span>{pay.payment_method}{pay.payment_reference ? ` (${pay.payment_reference})` : ''}:</span>
						<span class="font-mono">{formatCurrency(pay.amount)}</span>
					</div>
				{/each}
				<div class="flex justify-between text-emerald-700 font-bold">
					<span>Kembalian:</span>
					<span class="font-mono">{formatCurrency(detail.total_change)}</span>
				</div>
			</div>
		</div>
	</div>
{/if}

<style>
	@media print {
		#dashboard-thermal-receipt {
			display: block !important;
			width: 76mm !important;
			margin: 0 auto !important;
			padding: 3mm !important;
			color: #000000 !important;
			background: #ffffff !important;
		}

		#dashboard-a4-invoice {
			display: block !important;
			width: 100% !important;
			padding: 0 !important;
			margin: 0 !important;
			background: #ffffff !important;
		}
	}
</style>
