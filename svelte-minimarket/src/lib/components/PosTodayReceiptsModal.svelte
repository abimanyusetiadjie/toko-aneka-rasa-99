<script lang="ts">
	import { tick } from 'svelte';
	import { Receipt, RefreshCw, X, Search, Printer, AlertCircle, Loader2 } from 'lucide-svelte';
	import {
		filterTodayReceipts,
		formatReceiptNumber,
		formatReceiptTimeHHMM,
		summarizeReceiptItems,
		type ThermalReceiptData
	} from '$lib/services/receipt-print';

	let {
		open = false,
		loading = false,
		errorMessage = '',
		receipts = [],
		onClose,
		onRefresh,
		onPrintCopy
	}: {
		open: boolean;
		loading: boolean;
		errorMessage: string;
		receipts: ThermalReceiptData[];
		onClose: () => void;
		onRefresh: () => void;
		onPrintCopy: (receipt: ThermalReceiptData) => void;
	} = $props();

	let searchQuery = $state('');
	let searchInputEl = $state<HTMLInputElement | null>(null);

	let filteredReceipts = $derived(filterTodayReceipts(receipts, searchQuery));

	$effect(() => {
		if (open) {
			searchQuery = '';
			tick().then(() => {
				searchInputEl?.focus();
			});
		}
	});

	function getMethodPillClass(method: string): string {
		const m = String(method || '').toUpperCase();
		if (m === 'CASH') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
		if (m === 'QRIS') return 'bg-orange-50 text-orange-700 border-orange-200';
		if (m === 'DEBIT' || m === 'TRANSFER') return 'bg-blue-50 text-blue-700 border-blue-200';
		if (m === 'SPLIT') return 'bg-purple-50 text-purple-700 border-purple-200';
		return 'bg-slate-100 text-slate-700 border-slate-200';
	}

	function handleKeydown(e: KeyboardEvent) {
		if (open && e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			onClose();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div
		class="pos-modal-overlay fixed inset-0 bg-slate-950/65 backdrop-blur-xs z-50 flex items-center justify-center p-2.5 sm:p-5 print:hidden"
		role="dialog"
		aria-modal="true"
		aria-label="Riwayat Struk Hari Ini (Cetak Ulang)"
	>
		<div class="bg-white rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
			<!-- Header -->
			<div class="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
				<div class="flex items-center gap-3 min-w-0">
					<div class="w-10 h-10 rounded-xl bg-purple-100 border border-purple-200 text-purple-700 flex items-center justify-center shrink-0">
						<Receipt class="w-5 h-5" />
					</div>
					<div class="min-w-0">
						<h3 class="text-base font-black text-slate-900 tracking-tight truncate">
							Riwayat Struk Hari Ini (Cetak Ulang)
						</h3>
						<p class="text-xs text-slate-500 truncate">
							Cari berdasarkan jam (mis. 11:00), nominal, nama barang, atau no. struk
						</p>
					</div>
				</div>

				<div class="flex items-center gap-1.5 shrink-0">
					<button
						type="button"
						onclick={onRefresh}
						disabled={loading}
						class="w-9 h-9 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-60"
						title="Segarkan daftar struk hari ini"
					>
						<RefreshCw class="w-4 h-4 {loading ? 'animate-spin text-purple-600' : ''}" />
					</button>
					<button
						type="button"
						onclick={onClose}
						class="w-9 h-9 rounded-xl hover:bg-slate-100 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-colors cursor-pointer"
						aria-label="Tutup modal riwayat struk"
					>
						<X class="w-5 h-5" />
					</button>
				</div>
			</div>

			<!-- Search Box -->
			<div class="px-5 pt-4 pb-3 shrink-0">
				<div class="relative">
					<Search class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
					<input
						bind:this={searchInputEl}
						type="text"
						bind:value={searchQuery}
						placeholder="Ketik jam (11:05), total (75000), nama barang (getas), metode (transfer/qris), atau no. struk"
						class="w-full bg-white border-2 border-blue-500/80 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 placeholder:text-slate-400"
					/>
				</div>
			</div>

			<!-- Scrollable List -->
			<div class="px-5 pb-4 flex-1 overflow-y-auto custom-scrollbar space-y-2.5 min-h-[240px]">
				{#if errorMessage}
					<div class="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
						<AlertCircle class="w-4 h-4 text-rose-600 shrink-0" />
						<span>{errorMessage}</span>
					</div>
				{/if}

				{#if loading && receipts.length === 0}
					<div class="py-16 flex flex-col items-center justify-center gap-2.5 text-slate-500">
						<Loader2 class="w-7 h-7 animate-spin text-purple-600" />
						<p class="text-xs font-semibold">Memuat daftar transaksi hari ini...</p>
					</div>
				{:else if filteredReceipts.length === 0}
					<div class="py-14 text-center space-y-1.5 bg-slate-50 rounded-xl border border-dashed border-slate-200">
						<Receipt class="w-8 h-8 text-slate-300 mx-auto" />
						<p class="text-sm font-bold text-slate-600">
							{searchQuery ? 'Tidak ada struk yang cocok dengan pencarian' : 'Belum ada transaksi hari ini'}
						</p>
						<p class="text-xs text-slate-400">
							{searchQuery
								? `Coba kata kunci lain untuk "${searchQuery}"`
								: 'Daftar struk direset otomatis setiap pukul 00:00 WIB dan menampilkan transaksi hari ini.'}
						</p>
					</div>
				{:else}
					{#each filteredReceipts as rec (rec.id || rec.receipt_number)}
						<div class="rounded-xl border border-slate-200 hover:border-purple-300 hover:bg-purple-50/25 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all bg-white">
							<div class="min-w-0 flex-1 space-y-1">
								<div class="flex items-center gap-2 flex-wrap">
									<span class="px-2 py-0.5 rounded-md bg-slate-900 text-white font-mono text-[11px] font-bold">
										{formatReceiptTimeHHMM(rec.created_at)} WIB
									</span>
									<span class="font-mono text-xs font-bold text-slate-800 break-all">
										{rec.receipt_number}
									</span>
									<span class="px-2 py-0.5 rounded border text-[10px] font-black uppercase {getMethodPillClass(rec.payment_method)}">
										{rec.payment_method}
									</span>
								</div>

								<p
									class="text-xs font-medium text-slate-700 truncate"
									title={summarizeReceiptItems(rec.items)}
								>
									{summarizeReceiptItems(rec.items)}
								</p>

								<p class="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap">
									<span>Kasir: <strong class="text-slate-700">{rec.cashier_name}</strong></span>
									<span>•</span>
									<span>{rec.items.length} jenis barang</span>
									{#if rec.payment_reference}
										<span>•</span>
										<span class="font-mono text-slate-600">{rec.payment_reference}</span>
									{/if}
								</p>
							</div>

							<div class="flex items-center justify-between sm:justify-end gap-3 shrink-0 border-t sm:border-t-0 border-slate-100 pt-2.5 sm:pt-0">
								<div class="text-left sm:text-right font-mono">
									<div class="text-sm font-black text-slate-900">
										Rp {formatReceiptNumber(rec.total)}
									</div>
									{#if rec.discount > 0}
										<div class="text-[11px] font-bold text-amber-600">
											Disc -Rp {formatReceiptNumber(rec.discount)}
										</div>
									{/if}
								</div>

								<button
									type="button"
									onclick={() => onPrintCopy(rec)}
									class="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer shrink-0"
								>
									<Printer class="w-3.5 h-3.5" />
									<span>Cetak Struk</span>
								</button>
							</div>
						</div>
					{/each}
				{/if}
			</div>

			<!-- Footer -->
			<div class="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500 shrink-0">
				<div>
					Menampilkan khusus struk hari ini (<strong class="text-slate-700">{filteredReceipts.length} struk</strong>) •
					Hasil cetak otomatis bertanda <strong class="text-slate-800">CETAK ULANG / COPY</strong>.
				</div>
				<button
					type="button"
					onclick={onClose}
					class="px-4 py-1.5 rounded-lg bg-slate-200/80 hover:bg-slate-300 text-slate-800 font-bold transition-colors cursor-pointer self-end sm:self-auto"
				>
					Tutup (Esc)
				</button>
			</div>
		</div>
	</div>
{/if}
