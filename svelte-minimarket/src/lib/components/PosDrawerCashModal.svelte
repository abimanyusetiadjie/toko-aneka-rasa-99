<script lang="ts">
	import {
		Wallet,
		ArrowDownCircle,
		ArrowLeftRight,
		ArrowUpCircle,
		Plus,
		Trash2,
		RefreshCw,
		X,
		CheckCircle2,
		Info
	} from 'lucide-svelte';
	import type { DrawerCashMovementType, PettyCashExpense } from '$lib/types';
	import {
		REFILL_PRESETS,
		SWAP_PRESETS,
		SMALL_DENOM_OPTIONS,
		buildSwapAuditNote,
		normalizeDrawerMovementType,
		summarizeDrawerMovements
	} from '$lib/services/drawer-cash';

	const EXPENSE_CATEGORIES = [
		{ label: 'Kantong / Plastik', desc: 'Beli plastik kresek / lakban' },
		{ label: 'Ongkir / Ekspedisi', desc: 'Bensin kurir / ongkir lokal' },
		{ label: 'Kebutuhan Toko', desc: 'Galon, tisu, alat tulis, dll' }
	];

	const REFILL_SOURCES = ['Brankas Toko', 'Dari Owner', 'Amplop Cadangan Siang'];

	let {
		open = false,
		entries = [],
		expectedDrawerCash = 0,
		isSubmitting = false,
		initialTab = 'CASH_IN',
		onClose,
		onSubmit,
		onDelete
	}: {
		open: boolean;
		entries: PettyCashExpense[];
		expectedDrawerCash: number;
		isSubmitting: boolean;
		initialTab?: DrawerCashMovementType;
		onClose: () => void;
		onSubmit: (payload: {
			movement_type: DrawerCashMovementType;
			category: string;
			amount: number;
			notes: string;
		}) => Promise<void> | void;
		onDelete: (id: string) => Promise<void> | void;
	} = $props();

	let activeTab = $state<DrawerCashMovementType>('CASH_IN');
	let amount = $state<number | null>(null);
	let notes = $state('');

	// Tab 1: Refill Kembalian (CASH_IN)
	let refillSource = $state('Brankas Toko');

	// Tab 2: Tukar Pecahan (CASH_SWAP)
	let swapSourceDesc = $state('2 lbr 100rb');
	let selectedTargetDenoms = $state<string[]>(['10rb', '5rb', '2rb']);

	// Tab 3: Kas Keluar (CASH_OUT)
	let expenseCategory = $state('Kantong / Plastik');

	// Feedback toast ringan saat berhasil simpan
	let lastSavedMessage = $state('');

	// Filter riwayat di bagian bawah modal
	let historyFilter = $state<'ALL' | DrawerCashMovementType>('ALL');

	let summary = $derived(summarizeDrawerMovements(entries));

	let filteredEntries = $derived.by(() => {
		if (historyFilter === 'ALL') return entries;
		return entries.filter((e) => normalizeDrawerMovementType(e.movement_type) === historyFilter);
	});

	$effect(() => {
		if (open) {
			activeTab = initialTab;
			lastSavedMessage = '';
		}
	});

	function formatCurrency(val: number): string {
		return new Intl.NumberFormat('id-ID', {
			style: 'currency',
			currency: 'IDR',
			maximumFractionDigits: 0
		}).format(val || 0);
	}

	function switchTab(next: DrawerCashMovementType) {
		activeTab = next;
		amount = null;
		notes = '';
		lastSavedMessage = '';
	}

	function toggleTargetDenom(denom: string) {
		if (selectedTargetDenoms.includes(denom)) {
			selectedTargetDenoms = selectedTargetDenoms.filter((d) => d !== denom);
		} else {
			selectedTargetDenoms = [...selectedTargetDenoms, denom];
		}
	}

	async function handleSave() {
		if (!amount || amount <= 0 || isSubmitting) return;

		let category = '';
		let finalNotes = '';

		if (activeTab === 'CASH_IN') {
			category = 'Refill Kembalian';
			const cleanNote = notes.trim();
			finalNotes = cleanNote
				? `${refillSource} • ${cleanNote}`
				: `Sumber: ${refillSource} (pecahan kecil)`;
		} else if (activeTab === 'CASH_SWAP') {
			category = 'Tukar Pecahan';
			finalNotes = buildSwapAuditNote(swapSourceDesc, selectedTargetDenoms, notes);
		} else {
			category = expenseCategory;
			finalNotes = notes.trim() || expenseCategory;
		}

		const savedLabel =
			activeTab === 'CASH_IN'
				? `Refill kembalian +${formatCurrency(amount)} tercatat. Saldo Wajib di Laci otomatis bertambah.`
				: activeTab === 'CASH_SWAP'
					? `Tukar pecahan ${formatCurrency(amount)} tercatat. Saldo Wajib di Laci tetap (Rp 0 selisih).`
					: `Kas keluar -${formatCurrency(amount)} tercatat. Saldo Wajib di Laci otomatis berkurang.`;

		await onSubmit({
			movement_type: activeTab,
			category,
			amount: Math.round(amount),
			notes: finalNotes
		});

		amount = null;
		notes = '';
		lastSavedMessage = savedLabel;
	}

	function getEntryMeta(entry: PettyCashExpense) {
		const type = normalizeDrawerMovementType(entry.movement_type);
		if (type === 'CASH_IN') {
			return {
				badge: 'REFILL',
				badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
				amountPrefix: '+',
				amountClass: 'text-emerald-700'
			};
		}
		if (type === 'CASH_SWAP') {
			return {
				badge: 'TUKAR',
				badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
				amountPrefix: '⇄ ',
				amountClass: 'text-sky-700'
			};
		}
		return {
			badge: 'KELUAR',
			badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
			amountPrefix: '-',
			amountClass: 'text-rose-600'
		};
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
		class="pos-modal-overlay fixed inset-0 bg-slate-900/45 backdrop-blur-xs z-50 flex items-center justify-center p-2.5 sm:p-4 print:hidden"
		role="dialog"
		aria-modal="true"
		aria-label="Kelola Kas Laci dan Uang Kembalian"
	>
		<div class="bg-white border border-slate-200 rounded-2xl w-full max-w-xl max-h-[92vh] flex flex-col shadow-xl overflow-hidden">
			<!-- Header Terang & Bersih -->
			<div class="px-5 py-4 bg-white border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
				<div class="flex items-center gap-3 min-w-0">
					<div class="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
						<Wallet class="w-5 h-5" />
					</div>
					<div class="min-w-0">
						<h3 class="font-black text-slate-900 text-sm sm:text-base tracking-tight">
							Kas Laci & Uang Kembalian
						</h3>
						<p class="text-xs text-slate-500 mt-0.5">
							Refill receh, tukar pecahan, atau catat kas keluar tanpa tutup shift
						</p>
					</div>
				</div>

				<button
					type="button"
					onclick={onClose}
					class="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
					aria-label="Tutup modal kas laci"
				>
					<X class="w-5 h-5" />
				</button>
			</div>

			<!-- Body Scrollable -->
			<div class="p-4 sm:p-5 overflow-y-auto custom-scrollbar space-y-4 flex-1">
				<!-- Ringkasan Cepat Saldo Laci Saat Ini -->
				<div class="px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
					<div>
						<span class="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
							Estimasi Wajib Ada di Laci Sekarang
						</span>
						<span class="font-mono font-black text-lg text-slate-900">
							{formatCurrency(expectedDrawerCash)}
						</span>
					</div>
					<div class="flex items-center gap-1.5 flex-wrap text-[11px] font-mono font-bold">
						<span class="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700">
							Refill +{formatCurrency(summary.totalCashIn)}
						</span>
						<span class="px-2 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-sky-700">
							Tukar {summary.swapCount}×
						</span>
						<span class="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800">
							Keluar -{formatCurrency(summary.totalCashOut)}
						</span>
					</div>
				</div>

				<!-- 3 Tab Aksi Kas Laci (Bersih, Terang, Tanpa Warna Gelap/Ungu) -->
				<div class="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-xl text-xs font-bold">
					<button
						type="button"
						onclick={() => switchTab('CASH_IN')}
						class="py-2 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer {activeTab === 'CASH_IN'
							? 'bg-white text-emerald-700 border border-emerald-200 shadow-2xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						<ArrowDownCircle class="w-4 h-4 shrink-0" />
						<span class="truncate">Refill Receh</span>
					</button>

					<button
						type="button"
						onclick={() => switchTab('CASH_SWAP')}
						class="py-2 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer {activeTab === 'CASH_SWAP'
							? 'bg-white text-sky-700 border border-sky-200 shadow-2xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						<ArrowLeftRight class="w-4 h-4 shrink-0" />
						<span class="truncate">Tukar Pecahan</span>
					</button>

					<button
						type="button"
						onclick={() => switchTab('CASH_OUT')}
						class="py-2 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer {activeTab === 'CASH_OUT'
							? 'bg-white text-amber-800 border border-amber-200 shadow-2xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						<ArrowUpCircle class="w-4 h-4 shrink-0" />
						<span class="truncate">Kas Keluar</span>
					</button>
				</div>

				<!-- Notifikasi Sukses -->
				{#if lastSavedMessage}
					<div class="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
						<CheckCircle2 class="w-4 h-4 text-emerald-600 shrink-0" />
						<span>{lastSavedMessage}</span>
					</div>
				{/if}

				<!-- Form Input Kontekstual sesuai Tab -->
				<div class="p-4 rounded-xl bg-slate-50/80 border border-slate-200 space-y-3.5">
					{#if activeTab === 'CASH_IN'}
						<!-- Info Dampak Saldo -->
						<div class="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] flex items-start gap-2">
							<Info class="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
							<span>
								<strong>Tambah Uang Kembalian (Cash In):</strong> Uang receh baru dimasukkan dari brankas/owner ke laci. Target <strong>Wajib di Laci</strong> otomatis bertambah.
							</span>
						</div>

						<!-- Paket Amplop Cepat -->
						<div class="space-y-1.5">
							<span class="block text-[11px] font-bold text-slate-700 uppercase tracking-wide">
								Pilih Paket Amplop Receh Cepat:
							</span>
							<div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
								{#each REFILL_PRESETS as preset}
									<button
										type="button"
										onclick={() => {
											amount = preset.amount;
											notes = preset.note;
										}}
										class="p-2.5 rounded-lg border text-left transition-all cursor-pointer {amount === preset.amount
											? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
											: 'bg-white text-slate-800 border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/50'}"
									>
										<span class="block text-[11px] font-bold">{preset.label}</span>
										<span class="block text-xs font-mono font-black mt-0.5 {amount === preset.amount ? 'text-emerald-50' : 'text-emerald-700'}">
											+{new Intl.NumberFormat('id-ID').format(preset.amount)}
										</span>
									</button>
								{/each}
							</div>
						</div>

						<!-- Sumber Uang -->
						<div class="space-y-1.5">
							<span class="block text-[11px] font-bold text-slate-700 uppercase tracking-wide">
								Sumber Uang Receh:
							</span>
							<div class="flex flex-wrap gap-1.5">
								{#each REFILL_SOURCES as src}
									<button
										type="button"
										onclick={() => (refillSource = src)}
										class="px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer {refillSource === src
											? 'bg-emerald-50 border-emerald-400 text-emerald-800'
											: 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}"
									>
										{src}
									</button>
								{/each}
							</div>
						</div>
					{:else if activeTab === 'CASH_SWAP'}
						<!-- Info Dampak Saldo -->
						<div class="px-3 py-2 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-[11px] flex items-start gap-2">
							<Info class="w-3.5 h-3.5 text-sky-600 shrink-0 mt-0.5" />
							<span>
								<strong>Tukar Pecahan (Saldo Tetap / Rp 0 Selisih):</strong> Mengeluarkan uang besar (50rb/100rb) dari laci lalu menukarnya dengan pecahan kecil senilai sama. Tercatat rapi untuk audit laci & CCTV.
							</span>
						</div>

						<!-- Uang Besar Keluar dari Laci -->
						<div class="space-y-1.5">
							<span class="block text-[11px] font-bold text-slate-700 uppercase tracking-wide">
								Uang Besar yang Ditukar dari Laci:
							</span>
							<div class="grid grid-cols-3 gap-1.5">
								{#each SWAP_PRESETS as preset}
									<button
										type="button"
										onclick={() => {
											amount = preset.amount;
											swapSourceDesc = preset.sourceDesc;
										}}
										class="p-2 rounded-lg border text-center transition-all cursor-pointer {swapSourceDesc === preset.sourceDesc && amount === preset.amount
											? 'bg-sky-600 text-white border-sky-700 shadow-2xs'
											: 'bg-white text-slate-800 border-slate-200 hover:border-sky-300 hover:bg-sky-50/60'}"
									>
										<span class="block text-xs font-black">{preset.label}</span>
										<span class="block text-[10px] font-mono {swapSourceDesc === preset.sourceDesc && amount === preset.amount ? 'text-sky-100' : 'text-slate-500'}">
											Rp {new Intl.NumberFormat('id-ID').format(preset.amount)}
										</span>
									</button>
								{/each}
							</div>
						</div>

						<!-- Pecahan Kecil yang Masuk -->
						<div class="space-y-1.5">
							<span class="block text-[11px] font-bold text-slate-700 uppercase tracking-wide">
								Ditukar Menjadi Pecahan Kecil:
							</span>
							<div class="flex flex-wrap gap-1.5">
								{#each SMALL_DENOM_OPTIONS as denom}
									<button
										type="button"
										onclick={() => toggleTargetDenom(denom)}
										class="px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer {selectedTargetDenoms.includes(denom)
											? 'bg-sky-50 border-sky-400 text-sky-800'
											: 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}"
									>
										{denom}
									</button>
								{/each}
							</div>
						</div>
					{:else}
						<!-- Info Dampak Saldo -->
						<div class="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-[11px] flex items-start gap-2">
							<Info class="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
							<span>
								<strong>Kas Keluar / Pengeluaran:</strong> Uang keluar dari laci untuk keperluan belanja operasional toko. Target <strong>Wajib di Laci</strong> otomatis berkurang.
							</span>
						</div>

						<!-- Kategori Pengeluaran -->
						<div class="space-y-1.5">
							<span class="block text-[11px] font-bold text-slate-700 uppercase tracking-wide">
								Keperluan Pengeluaran:
							</span>
							<div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
								{#each EXPENSE_CATEGORIES as cat}
									<button
										type="button"
										onclick={() => (expenseCategory = cat.label)}
										class="p-2.5 rounded-lg border text-left transition-all cursor-pointer {expenseCategory === cat.label
											? 'bg-amber-600 text-white border-amber-700 shadow-2xs'
											: 'bg-white text-slate-800 border-slate-200 hover:border-amber-300 hover:bg-amber-50/50'}"
									>
										<span class="block text-xs font-bold">{cat.label}</span>
										<span class="block text-[10px] mt-0.5 {expenseCategory === cat.label ? 'text-amber-100' : 'text-slate-500'}">
											{cat.desc}
										</span>
									</button>
								{/each}
							</div>
						</div>
					{/if}

					<!-- Input Nominal Utama -->
					<div class="bg-white p-3 rounded-xl border border-slate-200 space-y-2">
						<div class="flex items-center justify-between">
							<label for="drawer-cash-amount" class="text-xs font-bold text-slate-800">
								{activeTab === 'CASH_IN'
									? 'NOMINAL REFILL KEMBALIAN (RP):'
									: activeTab === 'CASH_SWAP'
										? 'TOTAL NOMINAL YANG DITUKAR (RP):'
										: 'JUMLAH UANG KELUAR (RP):'}
							</label>
							{#if amount && amount > 0}
								<span
									class="text-xs font-mono font-black px-2 py-0.5 rounded border {activeTab === 'CASH_IN'
										? 'bg-emerald-50 border-emerald-200 text-emerald-700'
										: activeTab === 'CASH_SWAP'
											? 'bg-sky-50 border-sky-200 text-sky-700'
											: 'bg-amber-50 border-amber-200 text-amber-800'}"
								>
									{activeTab === 'CASH_IN' ? '+' : activeTab === 'CASH_SWAP' ? '⇄ ' : '-'}{formatCurrency(amount)}
								</span>
							{/if}
						</div>

						<div class="relative">
							<span class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-mono font-bold text-base">Rp</span>
							<input
								id="drawer-cash-amount"
								type="number"
								min="500"
								step="500"
								bind:value={amount}
								placeholder={activeTab === 'CASH_OUT' ? 'Misal: 25000' : 'Misal: 200000'}
								class="w-full pl-10 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-lg outline-none focus:bg-white focus:border-slate-500 text-slate-900 font-mono text-base sm:text-lg font-black"
							/>
						</div>

						<div class="flex flex-wrap items-center gap-1.5 pt-0.5">
							<span class="text-[10px] text-slate-500 font-semibold mr-0.5">Tambah:</span>
							{#each activeTab === 'CASH_OUT' ? [5000, 10000, 20000, 50000, 100000] : [20000, 50000, 100000, 200000] as chip}
								<button
									type="button"
									onclick={() => (amount = (amount || 0) + chip)}
									class="px-2 py-1 text-[11px] bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 rounded-md font-mono font-bold transition-colors cursor-pointer"
								>
									+{new Intl.NumberFormat('id-ID').format(chip)}
								</button>
							{/each}
							<button
								type="button"
								onclick={() => (amount = null)}
								class="px-2 py-1 text-[11px] bg-white hover:bg-slate-100 border border-slate-300 text-slate-600 rounded-md font-semibold transition-colors cursor-pointer ml-auto"
							>
								Reset
							</button>
						</div>
					</div>

					<!-- Catatan Opsional -->
					<div>
						<label for="drawer-cash-notes" class="block text-xs font-bold text-slate-700 mb-1">
							CATATAN (OPSIONAL):
						</label>
						<input
							id="drawer-cash-notes"
							type="text"
							bind:value={notes}
							placeholder={activeTab === 'CASH_IN'
								? 'Misal: Pecahan 5rb (20 lbr) & 2rb (50 lbr) dari Ko Revaldo'
								: activeTab === 'CASH_SWAP'
									? buildSwapAuditNote(swapSourceDesc, selectedTargetDenoms)
									: 'Misal: Beli 2 pack kresek tebal di warung sebelah'}
							class="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 outline-none focus:border-slate-500 text-slate-900 text-xs"
						/>
					</div>

					<!-- Tombol Simpan -->
					<button
						type="button"
						onclick={handleSave}
						disabled={isSubmitting || !amount || amount <= 0}
						class="w-full py-2.5 sm:py-3 disabled:opacity-50 text-white rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-xs transition-all cursor-pointer active:scale-[0.99] {activeTab === 'CASH_IN'
							? 'bg-emerald-600 hover:bg-emerald-700'
							: activeTab === 'CASH_SWAP'
								? 'bg-sky-600 hover:bg-sky-700'
								: 'bg-amber-600 hover:bg-amber-700'}"
					>
						{#if isSubmitting}
							<RefreshCw class="w-4 h-4 animate-spin" />
							<span>Menyimpan...</span>
						{:else if activeTab === 'CASH_IN'}
							<Plus class="w-4 h-4" />
							<span>Simpan Refill Kembalian (+{formatCurrency(amount || 0)})</span>
						{:else if activeTab === 'CASH_SWAP'}
							<ArrowLeftRight class="w-4 h-4" />
							<span>Catat Tukar Pecahan ({formatCurrency(amount || 0)} • Rp 0 Selisih)</span>
						{:else}
							<Plus class="w-4 h-4" />
							<span>Simpan Kas Keluar (-{formatCurrency(amount || 0)})</span>
						{/if}
					</button>
				</div>

				<!-- Riwayat Mutasi Kas Shift Ini -->
				<div class="space-y-2.5">
					<div class="flex flex-wrap items-center justify-between gap-2">
						<h4 class="font-bold text-xs text-slate-800 flex items-center gap-1.5">
							<span>Riwayat Kas Laci Shift Ini</span>
							<span class="px-2 py-0.5 text-[10px] bg-slate-100 text-slate-700 border border-slate-200 rounded-full font-bold">
								{entries.length} catatan
							</span>
						</h4>

						<!-- Filter Pill Mini -->
						<div class="inline-flex items-center gap-1 text-[10px] font-bold">
							{#each [
								{ id: 'ALL', label: 'Semua' },
								{ id: 'CASH_IN', label: 'Refill' },
								{ id: 'CASH_SWAP', label: 'Tukar' },
								{ id: 'CASH_OUT', label: 'Keluar' }
							] as f}
								<button
									type="button"
									onclick={() => (historyFilter = f.id as any)}
									class="px-2 py-0.5 rounded-md border transition-colors cursor-pointer {historyFilter === f.id
										? 'bg-slate-800 text-white border-slate-800'
										: 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}"
								>
									{f.label}
								</button>
							{/each}
						</div>
					</div>

					{#if filteredEntries.length === 0}
						<div class="p-5 bg-slate-50 border border-dashed border-slate-200 rounded-xl text-center space-y-1">
							<p class="text-xs font-bold text-slate-700">Belum ada catatan mutasi kas laci</p>
							<p class="text-[11px] text-slate-400">
								Refill kembalian, tukar pecahan, dan pengeluaran kas akan tercatat otomatis di sini & Z-Report.
							</p>
						</div>
					{:else}
						<div class="max-h-52 overflow-y-auto space-y-1.5 custom-scrollbar pr-1">
							{#each filteredEntries as entry (entry.id)}
								{@const meta = getEntryMeta(entry)}
								<div class="p-2.5 sm:p-3 bg-white border border-slate-200 rounded-xl flex items-center justify-between text-xs hover:border-slate-300 transition-colors">
									<div class="min-w-0 flex-1 pr-3">
										<div class="flex items-center gap-1.5 flex-wrap">
											<span class="px-1.5 py-0.5 rounded border text-[9px] font-black tracking-wide {meta.badgeClass}">
												{meta.badge}
											</span>
											<span class="font-bold text-slate-900 truncate">{entry.category}</span>
											<span class="text-[10px] text-slate-400 font-mono shrink-0 bg-slate-100 px-1.5 py-0.2 rounded">
												{new Date(entry.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
											</span>
										</div>
										<p class="text-[11px] text-slate-500 truncate mt-0.5" title={entry.notes}>{entry.notes || '-'}</p>
									</div>
									<div class="flex items-center gap-2 shrink-0">
										<span class="font-mono font-bold text-xs sm:text-sm {meta.amountClass}">
											{meta.amountPrefix}{formatCurrency(entry.amount)}
										</span>
										<button
											type="button"
											onclick={() => onDelete(entry.id)}
											class="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors rounded-lg cursor-pointer"
											title="Hapus catatan ini"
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
			<div class="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end shrink-0">
				<button
					type="button"
					onclick={onClose}
					class="px-5 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold text-xs rounded-xl transition-colors cursor-pointer"
				>
					Tutup (Esc)
				</button>
			</div>
		</div>
	</div>
{/if}
