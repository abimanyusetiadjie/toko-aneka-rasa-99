<script lang="ts">
	import type { PettyCashExpense } from '$lib/types';
	import {
		PETTY_CASH_CATEGORIES,
		PETTY_CASH_QUICK_AMOUNTS
	} from '$lib/services/drawer-cash';
	import { ArrowUpCircle, Trash2, Plus, X, Wallet } from 'lucide-svelte';

	interface Props {
		open: boolean;
		shiftLabel: string;
		entries: PettyCashExpense[];
		expectedDrawerCash: number;
		totalExpenses: number;
		isSubmitting?: boolean;
		onClose: () => void;
		onSubmit: (payload: { category: string; amount: number; notes: string; cashier?: string }) => Promise<void> | void;
		onDelete: (id: string) => Promise<void> | void;
	}

	let {
		open,
		shiftLabel,
		entries,
		expectedDrawerCash,
		totalExpenses,
		isSubmitting = false,
		onClose,
		onSubmit,
		onDelete
	}: Props = $props();

	let category = $state<string>(PETTY_CASH_CATEGORIES[0]);
	let amount = $state<number>(0);
	let notes = $state('');
	let takenBy = $state('');

	function formatCurrency(val: number): string {
		return new Intl.NumberFormat('id-ID', {
			style: 'currency',
			currency: 'IDR',
			maximumFractionDigits: 0
		}).format(val || 0);
	}

	function formatTime(iso: string): string {
		try {
			return new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
		} catch {
			return '';
		}
	}

	async function handleSubmit(e: SubmitEvent) {
		e.preventDefault();
		const cleanAmount = Math.round(Number(amount) || 0);
		if (cleanAmount <= 0) return;

		await onSubmit({
			category,
			amount: cleanAmount,
			notes: notes.trim() || category,
			cashier: takenBy.trim() || undefined
		});

		amount = 0;
		notes = '';
		takenBy = '';
	}
</script>

{#if open}
	<div
		class="pos-modal-overlay fixed inset-0 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center z-50 p-3 sm:p-4 print:hidden"
		role="dialog"
		aria-modal="true"
		aria-labelledby="petty-cash-modal-title"
	>
		<div class="bg-white border border-slate-200 rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
			<!-- Header Terang -->
			<div class="px-5 py-4 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
				<div class="flex items-center gap-3 min-w-0">
					<div class="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
						<ArrowUpCircle class="w-5 h-5" />
					</div>
					<div class="min-w-0">
						<h3 id="petty-cash-modal-title" class="font-black text-slate-900 text-base leading-tight flex items-center gap-2">
							<span>Kas Keluar Laci</span>
							<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
								{shiftLabel}
							</span>
						</h3>
						<p class="text-xs text-slate-500 mt-0.5">
							Catat uang laci untuk kresek, parkir, galon, ongkir, atau keperluan toko
						</p>
					</div>
				</div>
				<button
					type="button"
					onclick={onClose}
					class="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
					aria-label="Tutup modal Kas Keluar"
				>
					<X class="w-5 h-5" />
				</button>
			</div>

			<!-- Ringkasan Saldo Laci Saat Ini -->
			<div class="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
				<div class="flex items-center gap-2">
					<Wallet class="w-4 h-4 text-slate-500 shrink-0" />
					<div>
						<span class="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
							Estimasi Wajib di Laci ({shiftLabel})
						</span>
						<span class="text-lg font-black font-mono text-slate-900">
							{formatCurrency(expectedDrawerCash)}
						</span>
					</div>
				</div>
				<div class="text-right">
					<span class="text-[10px] font-bold uppercase tracking-wider text-amber-700 block">
						Total Kas Keluar
					</span>
					<span class="text-sm font-black font-mono text-rose-600">
						-{formatCurrency(totalExpenses)}
					</span>
				</div>
			</div>

			<!-- Body -->
			<div class="p-5 overflow-y-auto space-y-5 flex-1">
				<form onsubmit={handleSubmit} class="p-4 rounded-xl bg-amber-50/40 border border-amber-200/80 space-y-3.5">
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<div>
							<label for="petty-category" class="block text-[11px] font-bold text-slate-700 mb-1">
								Keperluan / Kategori
							</label>
							<select
								id="petty-category"
								bind:value={category}
								class="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-900 outline-none focus:border-amber-500"
							>
								{#each PETTY_CASH_CATEGORIES as cat}
									<option value={cat}>{cat}</option>
								{/each}
							</select>
						</div>
						<div>
							<label for="petty-amount" class="block text-[11px] font-bold text-slate-700 mb-1">
								Nominal (Rp)
							</label>
							<div class="relative">
								<span class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-mono font-bold text-sm">Rp</span>
								<input
									id="petty-amount"
									type="number"
									min="1"
									step="1"
									bind:value={amount}
									placeholder="0"
									class="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-lg font-mono font-black text-base text-slate-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100"
								/>
							</div>
						</div>
					</div>

					<!-- Nominal Cepat -->
					<div class="flex flex-wrap gap-1.5">
						{#each PETTY_CASH_QUICK_AMOUNTS as quick}
							<button
								type="button"
								onclick={() => (amount = quick)}
								class="px-2.5 py-1 rounded-md border text-[11px] font-mono font-bold transition-colors cursor-pointer {amount === quick
									? 'bg-amber-600 text-white border-amber-600'
									: 'bg-white border-slate-200 text-slate-700 hover:bg-amber-50 hover:border-amber-300'}"
							>
								{formatCurrency(quick)}
							</button>
						{/each}
					</div>

					<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<div>
							<label for="petty-notes" class="block text-[11px] font-bold text-slate-700 mb-1">
								Catatan Singkat (Opsional)
							</label>
							<input
								id="petty-notes"
								type="text"
								bind:value={notes}
								placeholder="Contoh: Beli 2 pak kresek besar"
								class="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 outline-none focus:border-amber-500"
							/>
						</div>
						<div>
							<label for="petty-taken-by" class="block text-[11px] font-bold text-slate-700 mb-1">
								Nama Petugas (Opsional)
							</label>
							<input
								id="petty-taken-by"
								type="text"
								bind:value={takenBy}
								autocomplete="off"
								placeholder="Mis. Tetik, Nur, Revaldo..."
								class="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-900 outline-none focus:border-amber-500 placeholder:font-normal"
							/>
						</div>
					</div>

					<button
						type="submit"
						disabled={isSubmitting || !amount || amount <= 0}
						class="w-full py-2.5 px-4 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl font-black text-xs flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
					>
						<Plus class="w-4 h-4" />
						<span>{isSubmitting ? 'Menyimpan...' : `Simpan Kas Keluar (-${formatCurrency(amount || 0)})`}</span>
					</button>
				</form>

				<!-- Daftar Kas Keluar Shift Ini -->
				<div class="space-y-2.5">
					<div class="flex items-center justify-between">
						<h4 class="text-xs font-black text-slate-800">
							Riwayat Kas Keluar {shiftLabel}
						</h4>
						<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">
							{entries.length} catatan
						</span>
					</div>

					{#if entries.length === 0}
						<div class="py-7 px-4 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70">
							<p class="text-xs font-semibold text-slate-500">Belum ada kas keluar di {shiftLabel}.</p>
							<p class="text-[11px] text-slate-400 mt-0.5">
								Butuh isi ulang uang kembalian? Gunakan tombol <strong>Ganti / Tutup Shift</strong> untuk reset laci ke Rp 250.000.
							</p>
						</div>
					{:else}
						<div class="space-y-2">
							{#each entries as entry (entry.id)}
								<div class="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-3">
									<div class="min-w-0">
										<div class="flex items-center gap-1.5">
											<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
												KELUAR
											</span>
											<span class="text-xs font-bold text-slate-900 truncate">{entry.category}</span>
											{#if entry.created_at}
												<span class="text-[10px] font-mono text-slate-400">{formatTime(entry.created_at)}</span>
											{/if}
										</div>
										{#if (entry.notes && entry.notes !== entry.category) || entry.cashier}
											<p class="text-[11px] text-slate-500 mt-0.5 truncate">
												{entry.notes && entry.notes !== entry.category ? entry.notes : ''}{entry.notes && entry.notes !== entry.category && entry.cashier ? ' • ' : ''}{entry.cashier ? `Oleh: ${entry.cashier}` : ''}
											</p>
										{/if}
									</div>
									<div class="flex items-center gap-2 shrink-0">
										<span class="font-mono font-black text-sm text-rose-600">
											-{formatCurrency(entry.amount)}
										</span>
										<button
											type="button"
											onclick={() => onDelete(entry.id)}
											class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
											title="Hapus catatan kas keluar"
										>
											<Trash2 class="w-4 h-4" />
										</button>
									</div>
								</div>
							{/each}
						</div>
					{/if}
				</div>
			</div>

			<!-- Footer -->
			<div class="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
				<span class="text-[11px] text-slate-500">
					Otomatis memotong target <strong>Wajib di Laci</strong> saat Ganti / Tutup Shift.
				</span>
				<button
					type="button"
					onclick={onClose}
					class="px-4 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold text-xs cursor-pointer shrink-0"
				>
					Tutup (Esc)
				</button>
			</div>
		</div>
	</div>
{/if}
