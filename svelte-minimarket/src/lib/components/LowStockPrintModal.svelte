<script lang="ts">
	import { tick } from 'svelte';
	import logoWebp from '$lib/assets/logo.webp';
	import type { Category, Product } from '$lib/types';
	import {
		LOW_STOCK_DEFAULT_MAX,
		LOW_STOCK_THRESHOLD_PRESETS,
		buildLowStockReport,
		formatLowStockThresholdLabel,
		formatLowStockWhatsAppText
	} from '$lib/services/low-stock-report';
	import {
		Printer,
		X,
		Copy,
		Check,
		AlertTriangle,
		PackageCheck,
		Layers,
		FileText
	} from 'lucide-svelte';

	interface Props {
		open: boolean;
		products: Product[];
		categories: Category[];
		isOwner: boolean;
		userName?: string;
		initialCategoryId?: string;
		onClose: () => void;
	}

	let {
		open,
		products,
		categories,
		isOwner,
		userName = '',
		initialCategoryId = 'ALL',
		onClose
	}: Props = $props();

	let maxStock = $state<number>(LOW_STOCK_DEFAULT_MAX);
	let selectedCategoryKeys = $state<string[]>([]);
	let pageBreakPerCategory = $state<boolean>(false);
	let includeHpp = $state<boolean>(true);
	let copiedWa = $state<boolean>(false);
	let copyError = $state<string>('');
	let printedAtText = $state<string>('');
	let wasOpen = false;
	let copiedTimer: ReturnType<typeof setTimeout> | null = null;

	const effectiveIncludeHpp = $derived(Boolean(isOwner) && includeHpp);

	// Semua kategori yang memiliki produk dengan stok <= maxStock
	const allGroupsReport = $derived(
		buildLowStockReport(products, categories, {
			maxStock,
			includeHpp: effectiveIncludeHpp
		})
	);

	// Filter otomatis hanya mempertahankan kategori terpilih yang masih ada di threshold saat ini
	const validSelectedCategoryKeys = $derived.by(() => {
		if (selectedCategoryKeys.length === 0) return [];
		const available = new Set(allGroupsReport.groups.map((g) => g.categoryKey));
		return selectedCategoryKeys.filter((k) => available.has(k));
	});

	// Laporan final yang tampil di preview & dicetak / disalin ke WA
	const report = $derived(
		buildLowStockReport(products, categories, {
			maxStock,
			selectedCategoryKeys: validSelectedCategoryKeys,
			includeHpp: effectiveIncludeHpp
		})
	);

	const isAllCategoriesSelected = $derived(validSelectedCategoryKeys.length === 0);

	const selectedScopeLabel = $derived.by(() => {
		if (report.groups.length === 0) return 'Tidak ada kategori';
		if (isAllCategoriesSelected) {
			return `Semua Kategori Bermasalah (${report.groups.length} kategori)`;
		}
		if (report.groups.length <= 3) {
			return report.groups.map((g) => g.categoryName).join(', ');
		}
		return `${report.groups.length} Kategori Terpilih`;
	});

	function formatWibNow(): string {
		try {
			return (
				new Date().toLocaleString('id-ID', {
					day: '2-digit',
					month: 'short',
					year: 'numeric',
					hour: '2-digit',
					minute: '2-digit',
					hour12: false,
					timeZone: 'Asia/Jakarta'
				}) + ' WIB'
			);
		} catch {
			return new Date().toLocaleString('id-ID') + ' WIB';
		}
	}

	function formatCurrency(val: number): string {
		return new Intl.NumberFormat('id-ID', {
			style: 'currency',
			currency: 'IDR',
			maximumFractionDigits: 0
		}).format(val || 0);
	}

	$effect(() => {
		if (open && !wasOpen) {
			wasOpen = true;
			maxStock = LOW_STOCK_DEFAULT_MAX;
			includeHpp = Boolean(isOwner);
			copiedWa = false;
			copyError = '';
			printedAtText = formatWibNow();

			// Jika kasir/owner sedang memfilter 1 kategori tertentu di tabel inventori
			// dan kategori tersebut punya barang <= 5, otomatis sorot kategori itu (bisa klik "Semua Kategori" kapan saja)
			const initialCat = String(initialCategoryId || 'ALL');
			if (initialCat !== 'ALL') {
				const initialCheck = buildLowStockReport(products, categories, {
					maxStock: LOW_STOCK_DEFAULT_MAX
				});
				const exists = initialCheck.groups.some((g) => g.categoryKey === initialCat);
				selectedCategoryKeys = exists ? [initialCat] : [];
			} else {
				selectedCategoryKeys = [];
			}
		} else if (!open && wasOpen) {
			wasOpen = false;
			if (copiedTimer) {
				clearTimeout(copiedTimer);
				copiedTimer = null;
			}
		}
	});

	function selectAllCategories() {
		selectedCategoryKeys = [];
	}

	function toggleCategoryKey(key: string) {
		const current = validSelectedCategoryKeys;
		if (current.length === 0) {
			// Dari mode "Semua", klik 1 kategori langsung fokus ke kategori itu saja (1 klik langsung cetak)
			selectedCategoryKeys = [key];
			return;
		}
		if (current.includes(key)) {
			const next = current.filter((k) => k !== key);
			selectedCategoryKeys = next;
		} else {
			const next = [...current, key];
			// Jika semua kategori akhirnya tercentang manual, rapikan kembali menjadi mode "Semua Kategori"
			if (next.length >= allGroupsReport.groups.length) {
				selectedCategoryKeys = [];
			} else {
				selectedCategoryKeys = next;
			}
		}
	}

	function handleThresholdChange(nextMax: number) {
		maxStock = nextMax;
		printedAtText = formatWibNow();
	}

	async function handlePrintA4() {
		if (report.summary.totalItems === 0) return;
		printedAtText = formatWibNow();
		await tick();
		setTimeout(() => {
			window.print();
		}, 100);
	}

	async function handleCopyWhatsApp() {
		if (report.summary.totalItems === 0) return;
		copyError = '';
		const nowText = formatWibNow();
		printedAtText = nowText;

		const waText = formatLowStockWhatsAppText(report, {
			printedBy: userName || (isOwner ? 'Owner' : 'Kasir / Gudang'),
			printedAtText: nowText
		});

		try {
			if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
				await navigator.clipboard.writeText(waText);
			} else {
				const textarea = document.createElement('textarea');
				textarea.value = waText;
				textarea.setAttribute('readonly', '');
				textarea.style.position = 'fixed';
				textarea.style.top = '-9999px';
				textarea.style.left = '-9999px';
				document.body.appendChild(textarea);
				textarea.select();
				const ok = document.execCommand('copy');
				document.body.removeChild(textarea);
				if (!ok) {
					throw new Error('Browser menolak salin otomatis');
				}
			}

			copiedWa = true;
			if (copiedTimer) clearTimeout(copiedTimer);
			copiedTimer = setTimeout(() => {
				copiedWa = false;
			}, 3000);
		} catch (err: any) {
			copyError = err?.message || 'Gagal menyalin teks ke clipboard.';
		}
	}

	function handleKeydown(e: KeyboardEvent) {
		if (open && e.key === 'Escape') {
			onClose();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<svelte:head>
	{#if open}
		<style>
			@page {
				size: A4 portrait;
				margin: 10mm;
			}
		</style>
	{/if}
</svelte:head>

{#if open}
	<div
		id="low-stock-print-overlay"
		class="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 overflow-y-auto flex items-start justify-center p-2 sm:p-5 print:static print:inset-auto print:bg-white print:p-0 print:block print:overflow-visible"
		role="dialog"
		aria-modal="true"
		aria-labelledby="low-stock-modal-title"
	>
		<div
			class="bg-white rounded-2xl max-w-5xl w-full shadow-2xl border border-slate-300 overflow-hidden my-2 sm:my-4 print:my-0 print:border-none print:shadow-none print:rounded-none print:max-w-none print:w-full print:overflow-visible"
		>
			<!-- Sticky Top Control Bar (Tersembunyi Saat Print) -->
			<div
				class="px-4 sm:px-5 py-3.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-20 shadow-xs print:hidden"
			>
				<div class="flex items-center gap-3 min-w-0">
					<div
						class="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0"
					>
						<Printer class="w-4.5 h-4.5" />
					</div>
					<div class="min-w-0">
						<h3 id="low-stock-modal-title" class="font-extrabold text-sm sm:text-base text-slate-900 truncate">
							Cetak Daftar Stok Menipis Per Kategori (A4)
						</h3>
						<p class="text-[11px] text-slate-500">
							{#if report.summary.totalItems > 0}
								Siap cetak <strong class="text-slate-800">{report.summary.totalItems} barang</strong>
								({report.summary.outOfStockCount} habis) di
								<strong class="text-slate-800">{report.summary.categoryCount} kategori</strong>
							{:else}
								Tidak ada barang yang cocok dengan batas stok ini
							{/if}
						</p>
					</div>
				</div>

				<div class="flex items-center gap-2 flex-wrap">
					<button
						type="button"
						onclick={handleCopyWhatsApp}
						disabled={report.summary.totalItems === 0}
						class="px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed {copiedWa
							? 'bg-emerald-700 text-white shadow-sm'
							: 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm active:scale-95'}"
						title="Salin daftar barang per kategori agar siap ditempel ke WhatsApp"
					>
						{#if copiedWa}
							<Check class="w-3.5 h-3.5" />
							<span>Tersalin ke WA!</span>
						{:else}
							<Copy class="w-3.5 h-3.5" />
							<span>Salin ke WA</span>
						{/if}
					</button>

					<button
						type="button"
						onclick={handlePrintA4}
						disabled={report.summary.totalItems === 0}
						class="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
					>
						<Printer class="w-3.5 h-3.5" />
						<span>Cetak / Simpan PDF (A4)</span>
					</button>

					<button
						type="button"
						onclick={onClose}
						class="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
						aria-label="Tutup"
					>
						<X class="w-5 h-5" />
					</button>
				</div>
			</div>

			{#if copyError}
				<div class="px-5 py-2 bg-red-50 border-b border-red-200 text-xs text-red-700 font-semibold print:hidden">
					{copyError}
				</div>
			{/if}

			<!-- Panel Filter Kategori, Batas Stok & Opsi Tata Letak (Tersembunyi Saat Print) -->
			<div class="p-4 sm:p-5 bg-slate-50 border-b border-slate-200 space-y-3.5 print:hidden">
				<!-- Baris 1: Batas Stok + Opsi Cetak -->
				<div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
					<div class="flex items-center gap-1.5 flex-wrap">
						<span class="text-[11px] font-bold text-slate-600 uppercase tracking-wide mr-1">
							Batas Stok:
						</span>
						{#each LOW_STOCK_THRESHOLD_PRESETS as preset (preset.id)}
							{@const active = maxStock === preset.maxStock}
							<button
								type="button"
								onclick={() => handleThresholdChange(preset.maxStock)}
								class="px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer {active
									? 'bg-blue-600 text-white border-blue-600 shadow-xs'
									: 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'}"
							>
								{preset.label}
							</button>
						{/each}
					</div>

					<div class="flex items-center gap-4 flex-wrap text-xs">
						<label class="inline-flex items-center gap-2 cursor-pointer select-none text-slate-700 font-semibold">
							<input
								type="checkbox"
								bind:checked={pageBreakPerCategory}
								class="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
							/>
							<span>1 Kategori = Halaman Baru</span>
						</label>

						{#if isOwner}
							<label
								class="inline-flex items-center gap-2 cursor-pointer select-none text-slate-800 font-semibold bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg"
							>
								<input
									type="checkbox"
									bind:checked={includeHpp}
									class="w-4 h-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500 cursor-pointer"
								/>
								<span>Sertakan HPP / Modal (Owner)</span>
							</label>
						{/if}
					</div>
				</div>

				<!-- Baris 2: Pemilih Kategori -->
				<div class="space-y-2">
					<div class="flex items-center justify-between gap-2 flex-wrap">
						<span class="text-[11px] font-bold text-slate-600 uppercase tracking-wide flex items-center gap-1.5">
							<Layers class="w-3.5 h-3.5 text-blue-600" />
							<span>Pilih Kategori Yang Mau Di-Print:</span>
						</span>
						<span class="text-[11px] text-slate-500">
							Klik kategori untuk cetak per kategori saja (bisa pilih lebih dari 1)
						</span>
					</div>

					{#if allGroupsReport.groups.length > 0}
						<div class="flex items-center gap-1.5 flex-wrap">
							<button
								type="button"
								onclick={selectAllCategories}
								class="px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 {isAllCategoriesSelected
									? 'bg-slate-900 text-white border-slate-900 shadow-xs'
									: 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'}"
							>
								<span>Semua Kategori</span>
								<span
									class="px-1.5 py-0.2 rounded-full text-[10px] font-mono {isAllCategoriesSelected
										? 'bg-white/20 text-white'
										: 'bg-slate-100 text-slate-700'}"
								>
									{allGroupsReport.summary.totalItems}
								</span>
							</button>

							{#each allGroupsReport.groups as grp (grp.categoryKey)}
								{@const isPicked = !isAllCategoriesSelected && validSelectedCategoryKeys.includes(grp.categoryKey)}
								<button
									type="button"
									onclick={() => toggleCategoryKey(grp.categoryKey)}
									class="px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all cursor-pointer flex items-center gap-1.5 {isPicked
										? 'bg-blue-600 text-white border-blue-600 shadow-xs'
										: 'bg-white text-slate-700 border-slate-300 hover:border-blue-400 hover:bg-blue-50/40'}"
								>
									<span>{grp.categoryName}</span>
									<span
										class="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold {isPicked
											? 'bg-white/20 text-white'
											: grp.outOfStockCount > 0
												? 'bg-red-100 text-red-700'
												: 'bg-amber-100 text-amber-800'}"
									>
										{grp.totalItems}
									</span>
								</button>
							{/each}
						</div>

						{#if allGroupsReport.summary.safeCategoryCount > 0}
							<p class="text-[11px] text-slate-500">
								Info: {allGroupsReport.summary.safeCategoryCount} kategori lainnya stoknya aman (&gt;{maxStock}) sehingga otomatis tidak dicetak untuk menghemat kertas.
							</p>
						{/if}
					{:else}
						<div class="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
							<PackageCheck class="w-4 h-4 text-emerald-600 shrink-0" />
							<span>Mantap! Tidak ada barang dengan {formatLowStockThresholdLabel(maxStock)} saat ini.</span>
						</div>
					{/if}
				</div>
			</div>

			<!-- Area Pratinjau Kertas A4 (Saat Print Hanya Area Ini Yang Keluar) -->
			<div class="bg-slate-200/75 p-3 sm:p-6 print:bg-white print:p-0">
				{#if report.groups.length === 0}
					<div class="bg-white max-w-[210mm] mx-auto rounded-xl border border-slate-300 p-10 text-center space-y-2">
						<PackageCheck class="w-10 h-10 text-emerald-500 mx-auto" />
						<h4 class="font-extrabold text-slate-800 text-sm">Semua Stok Dalam Kondisi Aman</h4>
						<p class="text-xs text-slate-500">
							Tidak ada produk dengan {formatLowStockThresholdLabel(maxStock)} untuk kategori yang dipilih.
						</p>
					</div>
				{:else}
					<div
						id="low-stock-printable-sheet"
						class="bg-white max-w-[210mm] mx-auto rounded-xl shadow-md border border-slate-300 p-5 sm:p-8 text-slate-900 space-y-5 print:shadow-none print:border-none print:rounded-none print:max-w-none print:w-full print:p-0"
					>
						<!-- Kop Surat Toko Resmi -->
						<div class="border-b-2 border-slate-900 pb-3.5 flex items-start justify-between gap-4">
							<div class="flex items-center gap-3.5">
								<img
									src={logoWebp}
									alt="Logo Toko Aneka Rasa 99"
									width="52"
									height="52"
									decoding="async"
									class="w-13 h-13 rounded-full object-cover border border-slate-300 shrink-0"
								/>
								<div>
									<h1 class="text-lg sm:text-xl font-black tracking-tight text-slate-950 uppercase leading-tight">
										Toko Aneka Rasa 99
									</h1>
									<p class="text-[11px] font-bold text-slate-700">
										Agen Kerupuk Mentah &amp; Pusat Oleh-Oleh Khas Bangka
									</p>
									<p class="text-[10px] text-slate-500 mt-0.5">
										Perumahan Poris Indah Blok B 11 No. 1, Kota Tangerang &bull; Telp: 0813-8710-9586
									</p>
								</div>
							</div>

							<div class="text-right shrink-0">
								<span
									class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-extrabold tracking-wider uppercase"
								>
									<FileText class="w-3 h-3" />
									<span>Checklist Restock A4</span>
								</span>
								<div class="mt-1.5 text-[10px] font-mono text-slate-600 space-y-0.5">
									<div>Cetak: <strong class="text-slate-900">{printedAtText}</strong></div>
									<div>Petugas: <strong class="text-slate-900">{userName || (isOwner ? 'Owner' : 'Kasir')}</strong></div>
								</div>
							</div>
						</div>

						<!-- Ringkasan Judul & Filter Aktif -->
						<div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
							<div class="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
								<span class="text-[10px] font-bold uppercase text-slate-500 block">Filter &amp; Cakupan</span>
								<span class="font-extrabold text-slate-900 block mt-0.5">
									{formatLowStockThresholdLabel(report.maxStock)}
								</span>
								<span class="text-[10px] text-slate-600 block truncate" title={selectedScopeLabel}>
									{selectedScopeLabel}
								</span>
							</div>

							<div class="p-2.5 rounded-lg bg-red-50/70 border border-red-200">
								<span class="text-[10px] font-bold uppercase text-red-700 block">Stok Habis (0)</span>
								<span class="font-black font-mono text-base text-red-700 block leading-tight mt-0.5">
									{report.summary.outOfStockCount} <span class="text-[11px] font-sans font-bold">SKU</span>
								</span>
								<span class="text-[10px] text-red-700/80 block">Prioritas order paling atas</span>
							</div>

							<div class="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200">
								<span class="text-[10px] font-bold uppercase text-amber-800 block">Total Perlu Dicek</span>
								<span class="font-black font-mono text-base text-slate-900 block leading-tight mt-0.5">
									{report.summary.totalItems} <span class="text-[11px] font-sans font-bold">SKU</span>
								</span>
								<span class="text-[10px] text-amber-900/80 block">
									{report.summary.lowOnlyCount} menipis &bull; {report.summary.categoryCount} kategori
								</span>
							</div>
						</div>

						<!-- Daftar Tabel Dikelompokkan Per Kategori -->
						<div class="space-y-5">
							{#each report.groups as group, groupIdx (group.categoryKey)}
								<section
									class="low-stock-category-section {pageBreakPerCategory && groupIdx > 0 ? 'force-page-break' : ''}"
								>
									<!-- Header Blok Kategori -->
									<div
										class="low-stock-category-header flex items-center justify-between gap-2 px-3 py-2 bg-slate-100 border border-slate-300 border-b-0 rounded-t-lg"
									>
										<div class="flex items-center gap-2 min-w-0">
											<span
												class="w-5 h-5 rounded bg-slate-800 text-white text-[10px] font-mono font-bold flex items-center justify-center shrink-0"
											>
												{groupIdx + 1}
											</span>
											<h2 class="font-black text-xs sm:text-[13px] text-slate-900 uppercase tracking-wide truncate">
												{group.categoryName}
											</h2>
										</div>
										<div class="flex items-center gap-1.5 shrink-0 text-[10px] font-bold">
											<span class="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-800 font-mono">
												{group.totalItems} item
											</span>
											{#if group.outOfStockCount > 0}
												<span class="px-2 py-0.5 rounded bg-red-100 border border-red-300 text-red-800 font-mono">
													{group.outOfStockCount} HABIS
												</span>
											{/if}
										</div>
									</div>

									<!-- Tabel Item Kategori -->
									<table class="low-stock-table w-full border-collapse border border-slate-300 text-[11px]">
										<thead>
											<tr class="bg-slate-50 text-slate-600 text-[10px] font-mono uppercase">
												<th class="border border-slate-300 py-1.5 px-2 text-center w-9">No</th>
												<th class="border border-slate-300 py-1.5 px-2 text-left w-24">Barcode</th>
												<th class="border border-slate-300 py-1.5 px-2.5 text-left">Nama Produk</th>
												<th class="border border-slate-300 py-1.5 px-2 text-center w-24">Sisa Stok</th>
												{#if effectiveIncludeHpp}
													<th class="border border-slate-300 py-1.5 px-2 text-right w-24">HPP Modal</th>
												{/if}
												<th class="border border-slate-300 py-1.5 px-2 text-center w-16">Cek</th>
												<th class="border border-slate-300 py-1.5 px-2 text-center w-24">Qty Order</th>
											</tr>
										</thead>
										<tbody>
											{#each group.items as item, idx (item.id)}
												<tr class={item.isOutOfStock ? 'bg-red-50/40' : 'bg-white'}>
													<td class="border border-slate-300 py-1.5 px-2 text-center font-mono text-slate-500">
														{idx + 1}
													</td>
													<td class="border border-slate-300 py-1.5 px-2 font-mono text-[10px] text-slate-700">
														{item.barcode}
													</td>
													<td class="border border-slate-300 py-1.5 px-2.5 font-bold text-slate-900 leading-snug">
														{item.name}
													</td>
													<td class="border border-slate-300 py-1.5 px-2 text-center font-mono">
														{#if item.isOutOfStock}
															<span
																class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-red-100 border border-red-300 text-red-800 font-black text-[10px]"
															>
																<AlertTriangle class="w-2.5 h-2.5" />
																<span>HABIS ({item.stock})</span>
															</span>
														{:else}
															<span
																class="inline-block px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-900 font-extrabold text-[10.5px]"
															>
																{item.stock} {item.unit}
															</span>
														{/if}
													</td>
													{#if effectiveIncludeHpp}
														<td class="border border-slate-300 py-1.5 px-2 text-right font-mono text-[10.5px] text-slate-700">
															{formatCurrency(item.baseHpp)}
														</td>
													{/if}
													<td class="border border-slate-300 py-1.5 px-2 text-center">
														<span
															class="inline-block w-3.5 h-3.5 border-[1.5px] border-slate-700 rounded-[2px] align-middle bg-white"
															aria-hidden="true"
														></span>
													</td>
													<td class="border border-slate-300 py-1.5 px-2 text-center">
														<span
															class="inline-block w-16 border-b border-dashed border-slate-400 h-3.5 align-bottom"
															aria-hidden="true"
														></span>
													</td>
												</tr>
											{/each}
										</tbody>
									</table>
								</section>
							{/each}
						</div>

						<!-- Footer Catatan & Tanda Tangan Ringkas -->
						<div class="low-stock-footer pt-4 border-t border-slate-300 grid grid-cols-1 sm:grid-cols-2 gap-4 text-[10.5px]">
							<div class="space-y-2">
								<p class="font-bold text-slate-700 uppercase tracking-wide text-[10px]">
									Catatan Tambahan / Supplier:
								</p>
								<div class="border-b border-dashed border-slate-400 h-5"></div>
								<div class="border-b border-dashed border-slate-400 h-5"></div>
							</div>
							<div class="grid grid-cols-2 gap-4 text-center pt-1">
								<div>
									<p class="font-semibold text-slate-600">Dicek Fisik Oleh,</p>
									<div class="h-11"></div>
									<p class="border-t border-slate-600 pt-1 font-bold text-slate-800">
										({userName || 'Gudang / Kasir'})
									</p>
								</div>
								<div>
									<p class="font-semibold text-slate-600">Mengetahui (Owner),</p>
									<div class="h-11"></div>
									<p class="border-t border-slate-600 pt-1 font-bold text-slate-800">
										(Owner Toko)
									</p>
								</div>
							</div>
						</div>
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

<style>
	@media print {
		:global(html),
		:global(body),
		:global(main),
		:global(.min-h-screen),
		:global(.lg\:h-screen) {
			height: auto !important;
			min-height: 0 !important;
			max-height: none !important;
			overflow: visible !important;
			background: #ffffff !important;
			color: #0f172a !important;
		}

		:global(header),
		:global(aside),
		:global(nav) {
			display: none !important;
		}

		#low-stock-printable-sheet {
			width: 100% !important;
			max-width: 100% !important;
			margin: 0 !important;
			padding: 0 !important;
			-webkit-print-color-adjust: exact !important;
			print-color-adjust: exact !important;
		}

		.low-stock-category-section.force-page-break {
			page-break-before: always;
			break-before: page;
		}

		.low-stock-category-header {
			page-break-after: avoid;
			break-after: avoid;
		}

		.low-stock-table thead {
			display: table-header-group;
		}

		.low-stock-table tr {
			page-break-inside: avoid;
			break-inside: avoid;
		}

		.low-stock-footer {
			page-break-inside: avoid;
			break-inside: avoid;
		}
	}
</style>
