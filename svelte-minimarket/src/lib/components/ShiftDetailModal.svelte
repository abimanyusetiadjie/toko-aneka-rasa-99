<script lang="ts">
	import { tick } from 'svelte';
	import type { ShiftDetailResponse, ShiftDetailTransaction } from '$lib/services/drawer-cash';
	import {
		X,
		Printer,
		Store,
		User,
		Clock,
		Wallet,
		CheckCircle2,
		AlertTriangle,
		AlertCircle,
		Receipt,
		Search,
		Eye,
		FileText
	} from 'lucide-svelte';

	interface Props {
		open: boolean;
		loading?: boolean;
		errorMessage?: string;
		detail: ShiftDetailResponse | null;
		onClose: () => void;
		onRetry?: () => void;
		onInspectTransaction?: (tx: ShiftDetailTransaction) => void;
	}

	let {
		open,
		loading = false,
		errorMessage = '',
		detail,
		onClose,
		onRetry,
		onInspectTransaction
	}: Props = $props();

	let txQuery = $state('');
	let isPrintingShiftA4 = $state(false);

	let filteredShiftTxs = $derived.by(() => {
		const list = detail?.transactions || [];
		const q = txQuery.trim().toLowerCase();
		if (!q) return list;
		return list.filter(
			(t) =>
				t.receipt_number.toLowerCase().includes(q) ||
				t.payment_method.toLowerCase().includes(q) ||
				t.payment_reference.toLowerCase().includes(q) ||
				t.cashier_name.toLowerCase().includes(q)
		);
	});

	$effect(() => {
		if (!open) {
			txQuery = '';
		}
	});

	function formatCurrency(val: number): string {
		return new Intl.NumberFormat('id-ID', {
			style: 'currency',
			currency: 'IDR',
			maximumFractionDigits: 0
		}).format(val || 0);
	}

	function formatWibClock(iso: string | null | undefined): string {
		if (!iso) return '--.--';
		try {
			return new Date(iso)
				.toLocaleTimeString('id-ID', {
					hour: '2-digit',
					minute: '2-digit',
					hour12: false,
					timeZone: 'Asia/Jakarta'
				})
				.replace(/:/g, '.');
		} catch {
			return '--.--';
		}
	}

	function formatWibDate(iso: string | null | undefined): string {
		if (!iso) return '-';
		try {
			return new Date(iso).toLocaleDateString('id-ID', {
				weekday: 'short',
				day: '2-digit',
				month: 'short',
				year: 'numeric',
				timeZone: 'Asia/Jakarta'
			});
		} catch {
			return '-';
		}
	}

	function formatShiftDuration(openedIso: string, closedIso: string): string {
		try {
			const diffMs = Math.max(0, new Date(closedIso).getTime() - new Date(openedIso).getTime());
			const totalMins = Math.floor(diffMs / 60000);
			const hrs = Math.floor(totalMins / 60);
			const mins = totalMins % 60;
			if (hrs === 0) return `${mins} menit`;
			return `${hrs} jam ${mins} mnt`;
		} catch {
			return '-';
		}
	}

	function getMethodBadgeClass(method: string): string {
		const m = String(method || '').toUpperCase();
		if (m === 'CASH') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
		if (m === 'DEBIT' || m === 'TRANSFER') return 'bg-blue-50 text-blue-700 border-blue-200';
		if (m === 'QRIS' || m === 'SHOPEEPAY') return 'bg-orange-50 text-orange-700 border-orange-200';
		if (m === 'SPLIT') return 'bg-purple-50 text-purple-700 border-purple-200';
		return 'bg-slate-100 text-slate-700 border-slate-200';
	}

	async function handlePrintA4() {
		if (!detail) return;
		isPrintingShiftA4 = true;
		await tick();
		setTimeout(() => {
			window.print();
			setTimeout(() => {
				isPrintingShiftA4 = false;
			}, 800);
		}, 120);
	}

	function handleKeydown(e: KeyboardEvent) {
		if (open && e.key === 'Escape') {
			e.preventDefault();
			onClose();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div
		class="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:static print:bg-white print:p-0"
		role="dialog"
		aria-modal="true"
		aria-labelledby="shift-detail-modal-title"
	>
		<div
			class="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl print:max-w-none print:max-h-none print:border-none print:shadow-none print:rounded-none {isPrintingShiftA4 ? 'shift-a4-print-root' : ''}"
		>
			<!-- Header Modal (Terang & Tegas) -->
			<div class="px-5 py-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0 print:hidden">
				<div class="flex items-center gap-3 min-w-0">
					<div class="w-10 h-10 rounded-xl bg-blue-500/20 border border-blue-400/30 text-blue-300 flex items-center justify-center shrink-0">
						<Store class="w-5 h-5" />
					</div>
					<div class="min-w-0">
						<h3 id="shift-detail-modal-title" class="font-black text-sm sm:text-base flex flex-wrap items-center gap-2">
							<span>Detail Tutup Shift</span>
							{#if detail}
								<span class="px-2 py-0.5 rounded-md bg-blue-600 text-white text-xs font-mono">
									{detail.shift_label}
								</span>
								<span class="px-2 py-0.5 rounded-full text-[10px] font-bold {detail.close_type === 'HANDOVER' ? 'bg-sky-500/25 text-sky-200 border border-sky-400/40' : 'bg-slate-700 text-slate-200 border border-slate-600'}">
									{detail.close_type === 'HANDOVER' ? 'Ganti Shift • Reset Rp 250rb' : 'Tutup Toko'}
								</span>
							{/if}
						</h3>
						<p class="text-[11px] text-slate-300 mt-0.5 truncate">
							Audit lengkap rekonsiliasi laci, rincian pengeluaran kasir, metode pembayaran & daftar transaksi shift
						</p>
					</div>
				</div>

				<div class="flex items-center gap-2 shrink-0">
					{#if detail}
						<button
							type="button"
							onclick={handlePrintA4}
							class="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
						>
							<Printer class="w-3.5 h-3.5" />
							<span>Cetak A4</span>
						</button>
					{/if}
					<button
						type="button"
						onclick={onClose}
						class="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
						aria-label="Tutup Detail Shift"
					>
						<X class="w-5 h-5" />
					</button>
				</div>
			</div>

			<!-- Body -->
			<div class="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-slate-50/50 print:bg-white print:p-2 print:overflow-visible">
				{#if loading}
					<div class="py-16 text-center space-y-2">
						<div class="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto"></div>
						<p class="text-xs font-semibold text-slate-500">Memuat detail tutup shift...</p>
					</div>
				{:else if errorMessage}
					<div class="p-6 rounded-xl bg-rose-50 border border-rose-200 text-center space-y-3">
						<AlertTriangle class="w-8 h-8 text-rose-500 mx-auto" />
						<p class="text-sm font-bold text-rose-900">{errorMessage}</p>
						{#if onRetry}
							<button
								type="button"
								onclick={onRetry}
								class="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
							>
								Coba Muat Ulang
							</button>
						{/if}
					</div>
				{:else if detail}
					<!-- Print-only Header -->
					<div class="hidden print:block border-b-2 border-slate-900 pb-3 mb-4">
						<h1 class="text-lg font-black uppercase text-slate-950">Toko Aneka Rasa 99 — Detail Laporan {detail.shift_label}</h1>
						<p class="text-xs text-slate-600">
							{detail.close_type === 'HANDOVER' ? 'Ganti Shift (Reset Modal Rp 250.000)' : 'Tutup Toko Harian'} •
							Petugas: <strong>{detail.cashier_name}</strong> •
							{formatWibDate(detail.closed_at)} ({formatWibClock(detail.opened_at)} → {formatWibClock(detail.closed_at)} WIB)
						</p>
					</div>

					<!-- 1. Ringkasan Identitas & Status Shift -->
					<div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
						<div class="p-3.5 rounded-xl bg-white border border-slate-200 shadow-2xs">
							<span class="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
								<User class="w-3.5 h-3.5 text-blue-600" /> Petugas Tutup Kasir
							</span>
							<p class="text-sm font-black text-slate-900 mt-1 truncate" title={detail.cashier_name}>
								{detail.cashier_name}
							</p>
							<span class="text-[10px] text-slate-500 block mt-0.5">
								{detail.shift_label} • {detail.close_type === 'HANDOVER' ? 'Ganti Shift' : 'Tutup Toko'}
							</span>
						</div>

						<div class="p-3.5 rounded-xl bg-white border border-slate-200 shadow-2xs">
							<span class="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
								<Clock class="w-3.5 h-3.5 text-slate-500" /> Waktu Shift (WIB)
							</span>
							<p class="text-sm font-black font-mono text-slate-900 mt-1">
								{formatWibClock(detail.opened_at)} → {formatWibClock(detail.closed_at)}
							</p>
							<span class="text-[10px] text-slate-500 block mt-0.5">
								{formatWibDate(detail.closed_at)} • {formatShiftDuration(detail.opened_at, detail.closed_at)}
							</span>
						</div>

						<div class="p-3.5 rounded-xl bg-white border border-slate-200 shadow-2xs">
							<span class="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
								Status Selisih Laci
							</span>
							{#if detail.cash_difference === null}
								<p class="text-sm font-black text-slate-500 mt-1">Belum dihitung</p>
							{:else if detail.cash_difference === 0}
								<p class="text-sm font-black text-emerald-700 mt-1 flex items-center gap-1">
									<CheckCircle2 class="w-4 h-4 text-emerald-600" /> PAS (Rp 0)
								</p>
							{:else if detail.cash_difference > 0}
								<p class="text-sm font-black font-mono text-blue-700 mt-1 flex items-center gap-1">
									<AlertCircle class="w-4 h-4 text-blue-600" /> +{formatCurrency(detail.cash_difference)}
								</p>
							{:else}
								<p class="text-sm font-black font-mono text-rose-700 mt-1 flex items-center gap-1">
									<AlertTriangle class="w-4 h-4 text-rose-600" /> -{formatCurrency(Math.abs(detail.cash_difference))}
								</p>
							{/if}
							<span class="text-[10px] text-slate-500 block mt-0.5">
								Fisik: {detail.actual_physical_cash !== null ? formatCurrency(detail.actual_physical_cash) : 'N/A'}
							</span>
						</div>

						<div class="p-3.5 rounded-xl bg-emerald-50/80 border border-emerald-200 shadow-2xs">
							<span class="text-[10px] font-bold uppercase tracking-wider text-emerald-800 block">
								Setoran ke Owner
							</span>
							<p class="text-base font-black font-mono text-emerald-900 mt-1">
								{formatCurrency(detail.owner_deposit_amount)}
							</p>
							<span class="text-[10px] font-semibold text-emerald-700 block mt-0.5">
								{detail.close_type === 'HANDOVER'
									? `Laci di-reset ke ${formatCurrency(detail.next_starting_cash)}`
									: 'Seluruh uang fisik laci disetor'}
							</span>
						</div>
					</div>

					<!-- 2. Ringkasan Pemasukan per Metode Pembayaran (Tunai Hijau | Debit Biru | QRIS Orange) -->
					<div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
						<div class="p-3 rounded-xl bg-white border border-slate-200">
							<span class="text-[10px] font-bold uppercase text-slate-500 block">Total Omzet Shift</span>
							<span class="text-base font-black font-mono text-slate-900 block mt-0.5">
								{formatCurrency(detail.total_gross_sales)}
							</span>
							<span class="text-[10px] text-slate-500">{detail.transactions_count} struk tercatat</span>
						</div>
						<div class="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
							<span class="text-[10px] font-bold uppercase text-emerald-800 block">Tunai Laci</span>
							<span class="text-base font-black font-mono text-emerald-900 block mt-0.5">
								{formatCurrency(detail.total_cash_sales)}
							</span>
							<span class="text-[10px] text-emerald-700">Masuk laci fisik kasir</span>
						</div>
						<div class="p-3 rounded-xl bg-blue-50/80 border border-blue-200">
							<span class="text-[10px] font-bold uppercase text-blue-800 block">Debit (EDC)</span>
							<span class="text-base font-black font-mono text-blue-900 block mt-0.5">
								{formatCurrency(detail.total_debit_sales)}
							</span>
							<span class="text-[10px] text-blue-700">Masuk rekening bank toko</span>
						</div>
						<div class="p-3 rounded-xl bg-orange-50/80 border border-orange-200">
							<span class="text-[10px] font-bold uppercase text-orange-800 block">QRIS</span>
							<span class="text-base font-black font-mono text-orange-900 block mt-0.5">
								{formatCurrency(detail.total_qris_sales)}
							</span>
							<span class="text-[10px] text-orange-700">Masuk rekening QRIS toko</span>
						</div>
					</div>

					<!-- 3. Rekonsiliasi Kas Laci & Catatan Shift -->
					<div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
						<div class="p-4 rounded-xl bg-white border border-slate-200 space-y-2 text-xs">
							<h4 class="font-black text-slate-800 uppercase tracking-wider text-[11px] flex items-center gap-1.5 pb-1.5 border-b border-slate-100">
								<Wallet class="w-4 h-4 text-emerald-600" />
								Rekonsiliasi Uang Laci Kasir
							</h4>
							<div class="flex justify-between py-0.5">
								<span class="text-slate-600">Modal Awal {detail.shift_label}</span>
								<span class="font-mono font-bold text-slate-900">{formatCurrency(detail.starting_cash)}</span>
							</div>
							<div class="flex justify-between py-0.5">
								<span class="text-emerald-700 font-medium">(+) Penjualan Tunai Masuk</span>
								<span class="font-mono font-bold text-emerald-700">+{formatCurrency(detail.total_cash_sales)}</span>
							</div>
							<div class="flex justify-between py-0.5">
								<span class="text-rose-600 font-medium">(-) Pengeluaran Kasir (Kas Keluar)</span>
								<span class="font-mono font-bold text-rose-600">-{formatCurrency(detail.total_expenses)}</span>
							</div>
							<div class="flex justify-between pt-2 border-t border-slate-200 font-black text-slate-900">
								<span>Wajib Ada di Laci</span>
								<span class="font-mono text-sm">{formatCurrency(detail.expected_drawer_cash)}</span>
							</div>
							<div class="flex justify-between py-0.5 font-bold text-slate-800">
								<span>Uang Fisik Dihitung Petugas</span>
								<span class="font-mono text-sm">
									{detail.actual_physical_cash !== null ? formatCurrency(detail.actual_physical_cash) : 'Belum dihitung'}
								</span>
							</div>
						</div>

						<!-- Catatan Shift & Rincian Pengeluaran Kasir -->
						<div class="p-4 rounded-xl bg-white border border-slate-200 space-y-3 text-xs">
							<div class="flex items-center justify-between pb-1.5 border-b border-slate-100">
								<h4 class="font-black text-slate-800 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
									<FileText class="w-4 h-4 text-amber-600" />
									Rincian Pengeluaran Kasir ({detail.expenses.length})
								</h4>
								<span class="font-mono font-black text-rose-600">
									-{formatCurrency(detail.total_expenses)}
								</span>
							</div>

							{#if detail.expenses.length > 0}
								<div class="divide-y divide-slate-100 max-h-44 overflow-y-auto pr-1">
									{#each detail.expenses as exp (exp.id)}
										<div class="py-2 flex items-start justify-between gap-2">
											<div class="min-w-0">
												<p class="font-bold text-slate-900 truncate">{exp.category}</p>
												{#if exp.notes && exp.notes !== exp.category}
													<p class="text-[11px] text-slate-600 leading-snug">{exp.notes}</p>
												{/if}
												<p class="text-[10px] text-slate-400 font-mono mt-0.5">
													{formatWibClock(exp.created_at)} WIB • Petugas: {exp.cashier}
												</p>
											</div>
											<span class="font-mono font-bold text-rose-600 shrink-0">
												-{formatCurrency(exp.amount)}
											</span>
										</div>
									{/each}
								</div>
							{:else if detail.total_expenses > 0}
								<div class="p-3 rounded-lg bg-amber-50/70 border border-amber-200 text-amber-900 text-[11px] leading-relaxed">
									Total pengeluaran kasir tercatat sebesar <strong class="font-mono">-{formatCurrency(detail.total_expenses)}</strong>.
									Rincian pengeluaran per item otomatis tersimpan mulai shift terbaru.
								</div>
							{:else}
								<div class="py-5 text-center text-slate-400 bg-slate-50 rounded-lg border border-dashed border-slate-200 text-[11px]">
									Tidak ada pengeluaran kasir (Kas Keluar) pada shift ini.
								</div>
							{/if}

							{#if detail.notes}
								<div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
									<span class="font-bold text-slate-900">Catatan Petugas:</span> {detail.notes}
								</div>
							{/if}
						</div>
					</div>

					<!-- 4. Daftar Transaksi Struk Selama Shift Ini -->
					<div class="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
						<div class="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
							<div>
								<h4 class="text-xs font-black text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
									<Receipt class="w-4 h-4 text-blue-600" />
									Daftar Transaksi Selama {detail.shift_label} ({detail.transactions.length} Struk)
								</h4>
								<p class="text-[11px] text-slate-500">
									Klik nomor struk untuk melihat detail barang di dalam transaksi tersebut
								</p>
							</div>
							{#if detail.transactions.length > 5}
								<div class="relative w-full sm:w-56 print:hidden">
									<Search class="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
									<input
										type="text"
										bind:value={txQuery}
										placeholder="Cari struk / metode..."
										class="w-full pl-8 pr-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:bg-white focus:border-blue-500"
									/>
								</div>
							{/if}
						</div>

						{#if filteredShiftTxs.length > 0}
							<div class="overflow-x-auto max-h-72 overflow-y-auto print:max-h-none">
								<table class="w-full text-left text-xs border-collapse">
									<thead class="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
										<tr>
											<th class="py-2 px-3">Jam</th>
											<th class="py-2 px-3">No. Struk & Item</th>
											<th class="py-2 px-3 text-center">Metode</th>
											<th class="py-2 px-3">Kasir</th>
											<th class="py-2 px-3 text-center">Status</th>
											<th class="py-2 px-3 text-right">Total</th>
											{#if onInspectTransaction}
												<th class="py-2 px-3 text-right print:hidden">Audit</th>
											{/if}
										</tr>
									</thead>
									<tbody class="divide-y divide-slate-100">
										{#each filteredShiftTxs as tx (tx.id)}
											<tr class="hover:bg-blue-50/40 transition-colors {tx.status === 'VOID' ? 'opacity-60' : ''}">
												<td class="py-2 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
													{formatWibClock(tx.created_at)}
												</td>
												<td class="py-2 px-3 whitespace-nowrap">
													{#if onInspectTransaction}
														<button
															type="button"
															onclick={() => onInspectTransaction(tx)}
															class="font-mono font-bold text-[11px] text-blue-700 hover:underline cursor-pointer block text-left"
														>
															{tx.receipt_number}
														</button>
													{:else}
														<span class="font-mono font-bold text-[11px] text-slate-900 block">
															{tx.receipt_number}
														</span>
													{/if}
													<span class="text-[10px] text-slate-500">
														{tx.item_types_count} jenis • {tx.total_qty} qty
													</span>
												</td>
												<td class="py-2 px-3 text-center whitespace-nowrap">
													<span class="inline-block px-2 py-0.5 rounded border text-[10px] font-black uppercase {getMethodBadgeClass(tx.payment_method)}">
														{tx.payment_method}
													</span>
													{#if tx.payment_reference}
														<span class="block text-[9px] text-slate-400 truncate max-w-[90px] mx-auto mt-0.5" title={tx.payment_reference}>
															{tx.payment_reference}
														</span>
													{/if}
												</td>
												<td class="py-2 px-3 text-slate-700 truncate max-w-[100px]">{tx.cashier_name}</td>
												<td class="py-2 px-3 text-center whitespace-nowrap">
													<span class="px-1.5 py-0.5 rounded-full text-[9px] font-black {tx.status === 'VOID' ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}">
														{tx.status === 'VOID' ? 'VOID' : 'SELESAI'}
													</span>
												</td>
												<td class="py-2 px-3 text-right font-mono font-bold whitespace-nowrap {tx.status === 'VOID' ? 'line-through text-slate-400' : 'text-slate-900'}">
													{formatCurrency(tx.total_amount)}
												</td>
												{#if onInspectTransaction}
													<td class="py-2 px-3 text-right whitespace-nowrap print:hidden">
														<button
															type="button"
															onclick={() => onInspectTransaction(tx)}
															class="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[10px] font-bold cursor-pointer"
														>
															<Eye class="w-3 h-3" /> Detail
														</button>
													</td>
												{/if}
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						{:else}
							<div class="py-8 text-center text-xs text-slate-400">
								{detail.transactions.length === 0
									? 'Belum ada struk transaksi POS yang terdeteksi dalam rentang jam shift ini.'
									: 'Tidak ada struk yang cocok dengan kata kunci pencarian.'}
							</div>
						{/if}
					</div>
				{/if}
			</div>

			<!-- Footer -->
			<div class="px-5 py-3 bg-white border-t border-slate-200 flex items-center justify-between gap-2 shrink-0 print:hidden">
				<span class="text-[11px] text-slate-500">
					Data dimuat langsung dari arsip shift & buku transaksi kasir.
				</span>
				<button
					type="button"
					onclick={onClose}
					class="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold cursor-pointer"
				>
					Tutup
				</button>
			</div>
		</div>
	</div>
{/if}
