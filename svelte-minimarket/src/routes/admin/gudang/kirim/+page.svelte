<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { tick } from 'svelte';
	import {
		PackageCheck,
		Printer,
		Plus,
		Search,
		Trash2,
		Copy,
		Settings,
		MapPin,
		Phone,
		User,
		Truck,
		ShieldCheck,
		CheckCircle2,
		AlertCircle,
		Eye,
		RotateCcw,
		Clock,
		X,
		Minus
	} from 'lucide-svelte';
	import ShippingLabelCard from '$lib/components/ShippingLabelCard.svelte';
	import {
		SHIPPING_PAPER_FORMATS,
		type ShipmentLabel,
		type ShipmentLabelItem,
		type ShippingPaperFormat,
		type ShippingProfile
	} from '$lib/services/shipping-label';

	let { data, form } = $props();

	let products = $derived(data.products || []);
	let profile = $derived<ShippingProfile>(data.profile);
	let labels = $derived<ShipmentLabel[]>(data.labels || []);

	// === DRAFT FORM STATE (Mode Buat Label Baru) ===
	let recipientName = $state('');
	let recipientPhone = $state('');
	let recipientAddress = $state('');
	let courier = $state('');
	let notes = $state('');
	let selectedItems = $state<ShipmentLabelItem[]>([]);
	let pendingSubmitIntent = $state<'print' | 'save'>('print');
	let isSubmitting = $state(false);

	// Pencarian produk di form Pilih Barang
	let productQuery = $state('');
	let isProductDropdownOpen = $state(false);
	let recipientNameInput = $state<HTMLInputElement | null>(null);
	let productSearchInput = $state<HTMLInputElement | null>(null);

	// === PREVIEW & PRINT STATE ===
	let paperFormat = $state<ShippingPaperFormat>('100x70');
	let showItemsOnLabel = $state(false);
	let selectedHistoryLabel = $state<ShipmentLabel | null>(null);
	let isPrinting = $state(false);

	// === MODAL PENGATURAN PROFIL PENGIRIM & SOSMED ===
	let showProfileModal = $state(false);
	let isSavingProfile = $state(false);
	let editStoreName = $state('');
	let editTagline = $state('');
	let editSenderAddress = $state('');
	let editSenderPhone = $state('');
	let editThankYouNote = $state('');
	let editShopeeHandle = $state('');
	let editTiktokHandle = $state('');
	let editInstagramHandle = $state('');
	let editWebsiteUrl = $state('');

	// === PENCARIAN RIWAYAT ===
	let historySearch = $state('');

	// Quick kurir presets
	const courierPresets = ['JNE', 'J&T', 'Lion Parcel', 'SPX', 'SiCepat', 'GoSend'];

	// Produk terfilter untuk dropdown
	let filteredProducts = $derived(
		products
			.filter(
				(p: any) =>
					p.name.toLowerCase().includes(productQuery.toLowerCase()) ||
					(p.sku && p.sku.toLowerCase().includes(productQuery.toLowerCase()))
			)
			.slice(0, 60)
	);

	// Riwayat terfilter cepat di UI
	let filteredLabels = $derived.by(() => {
		const q = historySearch.trim().toLowerCase();
		if (!q) return labels;
		return labels.filter(
			(lbl) =>
				lbl.label_code.toLowerCase().includes(q) ||
				lbl.recipient_name.toLowerCase().includes(q) ||
				lbl.recipient_phone.toLowerCase().includes(q) ||
				lbl.recipient_address.toLowerCase().includes(q) ||
				lbl.courier.toLowerCase().includes(q) ||
				lbl.items.some((i) => i.product_name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q))
		);
	});

	// Stats ringkas
	let todayCount = $derived.by(() => {
		const todayKey = new Date().toLocaleDateString('id-ID');
		return labels.filter((l) => new Date(l.created_at).toLocaleDateString('id-ID') === todayKey).length;
	});

	let totalDraftQty = $derived(selectedItems.reduce((sum, i) => sum + i.qty, 0));

	// Data aktif untuk Live Preview & Print
	let activeLabelData = $derived(
		selectedHistoryLabel || {
			label_code: 'DRAFT',
			recipient_name: recipientName,
			recipient_phone: recipientPhone,
			recipient_address: recipientAddress,
			courier,
			items: selectedItems,
			notes
		}
	);

	let activePaperConfig = $derived(SHIPPING_PAPER_FORMATS[paperFormat]);

	function addProductToShipment(prod: any) {
		const idx = selectedItems.findIndex((i) => i.product_id === prod.id);
		if (idx >= 0) {
			selectedItems[idx] = { ...selectedItems[idx], qty: selectedItems[idx].qty + 1 };
		} else {
			selectedItems = [
				...selectedItems,
				{
					product_id: prod.id,
					product_name: prod.name,
					sku: prod.sku || '',
					unit: prod.unit || 'Pcs',
					qty: 1
				}
			];
		}
		// Kembali ke live preview draft saat kasir mengedit isi paket baru
		selectedHistoryLabel = null;
		productQuery = '';
		isProductDropdownOpen = false;
	}

	function updateItemQty(productId: string, nextQty: number) {
		if (!Number.isFinite(nextQty) || nextQty <= 0) {
			selectedItems = selectedItems.filter((i) => i.product_id !== productId);
			return;
		}
		selectedItems = selectedItems.map((i) =>
			i.product_id === productId ? { ...i, qty: Math.floor(nextQty) } : i
		);
	}

	function removeItem(productId: string) {
		selectedItems = selectedItems.filter((i) => i.product_id !== productId);
	}

	function resetDraftForm() {
		recipientName = '';
		recipientPhone = '';
		recipientAddress = '';
		courier = '';
		notes = '';
		selectedItems = [];
		productQuery = '';
		isProductDropdownOpen = false;
	}

	async function startNewLabel() {
		selectedHistoryLabel = null;
		resetDraftForm();
		await tick();
		recipientNameInput?.focus();
		recipientNameInput?.scrollIntoView({ behavior: 'smooth', block: 'center' });
	}

	function openProfileSettings() {
		editStoreName = profile.store_name;
		editTagline = profile.tagline;
		editSenderAddress = profile.sender_address;
		editSenderPhone = profile.sender_phone;
		editThankYouNote = profile.thank_you_note;
		editShopeeHandle = profile.shopee_handle;
		editTiktokHandle = profile.tiktok_handle;
		editInstagramHandle = profile.instagram_handle;
		editWebsiteUrl = profile.website_url;
		showProfileModal = true;
	}

	async function copyHistoryToDraft(lbl: ShipmentLabel) {
		selectedHistoryLabel = null;
		recipientName = lbl.recipient_name;
		recipientPhone = lbl.recipient_phone;
		recipientAddress = lbl.recipient_address;
		courier = lbl.courier;
		notes = lbl.notes;
		selectedItems = lbl.items.map((i) => ({ ...i }));
		await tick();
		recipientNameInput?.focus();
		recipientNameInput?.scrollIntoView({ behavior: 'smooth', block: 'center' });
	}

	async function triggerBrowserPrint(historyId?: string) {
		isPrinting = true;
		await tick();
		if (historyId) {
			const fd = new FormData();
			fd.set('id', historyId);
			fetch('?/trackPrint', { method: 'POST', body: fd })
				.then(() => invalidateAll())
				.catch(() => {});
		}
		setTimeout(() => {
			window.print();
			setTimeout(() => {
				isPrinting = false;
			}, 350);
		}, 120);
	}

	async function printHistoryLabel(lbl: ShipmentLabel) {
		selectedHistoryLabel = lbl;
		await triggerBrowserPrint(lbl.id);
	}

	function formatDateTime(iso: string) {
		try {
			return new Date(iso).toLocaleString('id-ID', {
				day: '2-digit',
				month: 'short',
				year: 'numeric',
				hour: '2-digit',
				minute: '2-digit'
			});
		} catch {
			return iso;
		}
	}
</script>

<svelte:head>
	<title>Kirim Barang & Label Kirim - Toko Aneka Rasa 99</title>
	{#if paperFormat === '100x70'}
		<style>
			@page {
				size: 100mm 70mm;
				margin: 0;
			}
		</style>
	{:else if paperFormat === '100x150'}
		<style>
			@page {
				size: 100mm 150mm;
				margin: 0;
			}
		</style>
	{:else}
		<style>
			@page {
				size: A4 portrait;
				margin: 10mm;
			}
		</style>
	{/if}
</svelte:head>

<div class="p-4 sm:p-6 space-y-5 max-w-7xl mx-auto w-full print:hidden">
	<!-- Header -->
	<header class="flex flex-col md:flex-row md:justify-between md:items-center gap-3 pb-4 border-b border-slate-200">
		<div>
			<div class="flex items-center gap-2 mb-1 flex-wrap">
				<span class="text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-full">
					Gudang & Pengiriman
				</span>
				<span class="text-xs text-slate-500 font-mono">Label Kirim Box Paket</span>
			</div>
			<h2 class="text-xl sm:text-2xl font-black text-slate-900 flex items-center gap-2">
				<PackageCheck class="w-6 h-6 text-blue-600 shrink-0" />
				<span>Kirim Barang & Label Kirim</span>
			</h2>
			<p class="text-xs text-slate-600 mt-0.5">
				Buat dan cetak Label Kirim resmi Toko Aneka Rasa 99 untuk ditempel di box paket pengiriman.
			</p>
		</div>

		<div class="flex items-center gap-2 flex-wrap">
			<button
				type="button"
				onclick={openProfileSettings}
				class="flex-1 sm:flex-initial bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 px-3.5 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-2xs"
			>
				<Settings class="w-4 h-4 text-slate-600" />
				<span>Profil Pengirim & Sosmed</span>
			</button>

			<button
				type="button"
				onclick={startNewLabel}
				class="flex-1 sm:flex-initial bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-sm active:scale-95"
			>
				<Plus class="w-4 h-4" />
				<span>Buat Label Baru</span>
			</button>
		</div>
	</header>

	<!-- Guardrail Info: Tidak Memotong Stok -->
	<div class="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-950 flex items-start sm:items-center gap-2.5 text-xs">
		<ShieldCheck class="w-4 h-4 text-sky-600 shrink-0 mt-0.5 sm:mt-0" />
		<p class="leading-relaxed">
			<strong class="font-bold">Mode Aman Operasional Stok:</strong> Membuat atau mencetak Label Kirim di menu ini
			<strong class="underline decoration-sky-400">tidak memotong stok gudang</strong>. Pemotongan stok tetap otomatis melalui Kasir POS & Shopee agar stok tidak terpotong ganda.
		</p>
	</div>

	<!-- KPI Cards Ringkas -->
	<div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
		<div class="pos-panel p-3.5 bg-white flex items-center justify-between">
			<div>
				<p class="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Label Hari Ini</p>
				<p class="text-xl font-black text-slate-900 font-mono mt-0.5">{todayCount}</p>
			</div>
			<div class="w-9 h-9 rounded-lg bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center">
				<Truck class="w-4 h-4" />
			</div>
		</div>

		<div class="pos-panel p-3.5 bg-white flex items-center justify-between">
			<div>
				<p class="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Riwayat Label</p>
				<p class="text-xl font-black text-slate-900 font-mono mt-0.5">{labels.length}</p>
			</div>
			<div class="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center">
				<PackageCheck class="w-4 h-4" />
			</div>
		</div>

		<div class="pos-panel p-3.5 bg-white flex items-center justify-between gap-2">
			<div class="min-w-0">
				<p class="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Pengirim Aktif</p>
				<p class="text-xs sm:text-sm font-black text-slate-900 leading-tight mt-0.5">{profile.store_name}</p>
				<p class="text-[11px] text-slate-500 truncate">{profile.tagline} • {profile.sender_phone}</p>
			</div>
			<button
				type="button"
				onclick={openProfileSettings}
				class="text-[11px] font-bold text-blue-600 hover:text-blue-800 shrink-0 px-2 py-1 rounded bg-blue-50 hover:bg-blue-100 cursor-pointer"
			>
				Ubah
			</button>
		</div>
	</div>

	<!-- Flash Feedback -->
	{#if data?.error}
		<div class="p-3.5 rounded-lg text-xs font-semibold flex items-center gap-2 bg-amber-50 border border-amber-200 text-amber-900">
			<AlertCircle class="w-4 h-4 text-amber-600 shrink-0" />
			<span>Kendala Database: {data.error}</span>
		</div>
	{/if}

	{#if form?.message}
		<div
			class="p-3.5 rounded-lg text-xs font-semibold flex flex-col sm:flex-row sm:items-center justify-between gap-2 {form.success === false
				? 'bg-red-50 border border-red-200 text-red-900'
				: 'bg-emerald-50 border border-emerald-200 text-emerald-900'}"
		>
			<div class="flex items-center gap-2">
				{#if form.success === false}
					<AlertCircle class="w-4 h-4 text-red-600 shrink-0" />
				{:else}
					<CheckCircle2 class="w-4 h-4 text-emerald-600 shrink-0" />
				{/if}
				<span>{form.message}</span>
			</div>
			{#if form.success && form.action === 'createLabel' && form.label}
				<div class="flex items-center gap-2">
					<button
						type="button"
						onclick={() => triggerBrowserPrint()}
						class="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
					>
						<Printer class="w-3 h-3" />
						<span>Print Lagi</span>
					</button>
					<button
						type="button"
						onclick={startNewLabel}
						class="px-2.5 py-1 rounded bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100 text-[11px] font-bold cursor-pointer"
					>
						+ Label Baru
					</button>
				</div>
			{/if}
		</div>
	{/if}

	<!-- MAIN 2-COLUMN WORKSPACE: FORM (7 KOLOM) & LIVE PREVIEW LABEL KIRIM (5 KOLOM) -->
	<div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
		<!-- LEFT: FORM BUAT LABEL BARU -->
		<div class="lg:col-span-7 pos-panel bg-white p-4 sm:p-5 space-y-4 border-t-4 border-t-blue-600">
			<div class="flex items-center justify-between border-b border-slate-100 pb-3">
				<div>
					<h3 class="text-sm font-black text-slate-900 flex items-center gap-2">
						<span>Form Buat Label Kirim Baru</span>
					</h3>
					<p class="text-[11px] text-slate-500 mt-0.5">
						Isi Nama Penerima + Alamat + Pilih Barang, lalu klik Print Label Kirim.
					</p>
				</div>
				<button
					type="button"
					onclick={resetDraftForm}
					class="text-[11px] font-semibold text-slate-500 hover:text-slate-800 flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-100 cursor-pointer"
					title="Kosongkan isian form"
				>
					<RotateCcw class="w-3 h-3" />
					<span>Reset</span>
				</button>
			</div>

			<form
				method="POST"
				action="?/createLabel"
				use:enhance={() => {
					isSubmitting = true;
					return async ({ update, result }) => {
						await update({ reset: false });
						isSubmitting = false;

						if (result.type === 'success' && (result.data as any)?.success && (result.data as any)?.label) {
							const created = (result.data as any).label as ShipmentLabel;
							selectedHistoryLabel = created;
							resetDraftForm();
							if (pendingSubmitIntent === 'print') {
								await triggerBrowserPrint();
							}
						}
					};
				}}
				class="space-y-4 text-xs"
			>
				<input type="hidden" name="items_json" value={JSON.stringify(selectedItems)} />
				<input type="hidden" name="print_intent" value={pendingSubmitIntent} />

				<!-- Data Penerima -->
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<div>
						<label for="recipient-name" class="block font-bold text-slate-700 mb-1">
							Nama Penerima <span class="text-rose-500">*</span>
						</label>
						<div class="relative">
							<User class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
							<input
								id="recipient-name"
								bind:this={recipientNameInput}
								type="text"
								name="recipient_name"
								bind:value={recipientName}
								oninput={() => (selectedHistoryLabel = null)}
								required
								placeholder="Contoh: Ibu Ani Wijaya"
								class="w-full bg-slate-50 border border-slate-300 rounded-lg pl-8 pr-3 py-2.5 outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15 text-slate-900 font-semibold"
							/>
						</div>
					</div>

					<div>
						<label for="recipient-phone" class="block font-bold text-slate-700 mb-1">
							No HP Penerima
						</label>
						<div class="relative">
							<Phone class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
							<input
								id="recipient-phone"
								type="tel"
								name="recipient_phone"
								bind:value={recipientPhone}
								oninput={() => (selectedHistoryLabel = null)}
								placeholder="Contoh: 0812-3456-7890"
								class="w-full bg-slate-50 border border-slate-300 rounded-lg pl-8 pr-3 py-2.5 outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15 text-slate-900 font-mono"
							/>
						</div>
					</div>
				</div>

				<div>
					<label for="recipient-address" class="block font-bold text-slate-700 mb-1">
						Alamat Lengkap Penerima <span class="text-rose-500">*</span>
					</label>
					<div class="relative">
						<MapPin class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" />
						<textarea
							id="recipient-address"
							name="recipient_address"
							bind:value={recipientAddress}
							oninput={() => (selectedHistoryLabel = null)}
							required
							rows="2"
							placeholder="Contoh: Jl. Sudirman No. 45, RT 02/RW 04, Kel. Menteng, Jakarta Pusat 10310"
							class="w-full bg-slate-50 border border-slate-300 rounded-lg pl-8 pr-3 py-2 outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15 text-slate-900 resize-y"
						></textarea>
					</div>
				</div>

				<!-- Kurir / Ekspedisi (Opsional) -->
				<div class="space-y-1.5">
					<label for="courier-input" class="block font-bold text-slate-700">
						Kurir / Ekspedisi <span class="font-normal text-slate-400">(Opsional)</span>
					</label>
					<div class="flex flex-wrap items-center gap-1.5 mb-1.5">
						{#each courierPresets as preset}
							<button
								type="button"
								onclick={() => {
									courier = courier === preset ? '' : preset;
									selectedHistoryLabel = null;
								}}
								class="px-2.5 py-1 rounded-md text-[11px] font-bold border transition-colors cursor-pointer {courier === preset
									? 'bg-blue-600 text-white border-blue-600'
									: 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}"
							>
								{preset}
							</button>
						{/each}
					</div>
					<input
						id="courier-input"
						type="text"
						name="courier"
						bind:value={courier}
						oninput={() => (selectedHistoryLabel = null)}
						placeholder="Atau ketik nama ekspedisi / cargo..."
						class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:bg-white focus:border-blue-600 text-slate-900"
					/>
				</div>

				<!-- Pilih Barang (Searchable Picker + Multi-Item List) -->
				<div class="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
					<div class="flex items-center justify-between gap-2">
						<span class="font-bold text-slate-800">
							Pilih Barang yang Dikirim <span class="text-rose-500">*</span>
						</span>
						<span class="text-[11px] font-mono font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full">
							{selectedItems.length} Macam ({totalDraftQty} Pcs)
						</span>
					</div>

					<div class="relative">
						<Search class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
						<input
							bind:this={productSearchInput}
							type="text"
							bind:value={productQuery}
							onfocus={() => (isProductDropdownOpen = true)}
							oninput={() => (isProductDropdownOpen = true)}
							placeholder="Ketik nama produk atau SKU untuk ditambahkan ke paket..."
							class="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-16 py-2.5 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15 text-slate-900 font-medium"
						/>
						{#if isProductDropdownOpen}
							<button
								type="button"
								onclick={() => (isProductDropdownOpen = false)}
								class="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-500 hover:text-slate-800 bg-slate-100 px-2 py-1 rounded cursor-pointer"
							>
								Tutup
							</button>
						{/if}

						{#if isProductDropdownOpen}
							<div
								class="absolute z-40 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white border border-slate-300 rounded-xl shadow-xl divide-y divide-slate-100"
							>
								{#each filteredProducts as p (p.id)}
									<button
										type="button"
										onclick={() => addProductToShipment(p)}
										class="w-full text-left px-3 py-2 hover:bg-blue-50 flex items-center justify-between gap-2 transition-colors cursor-pointer"
									>
										<div class="min-w-0">
											<div class="font-bold text-slate-900 text-xs truncate">{p.name}</div>
											<div class="text-[10px] text-slate-500 font-mono">
												{p.sku || '-'} • Satuan: {p.unit || 'Pcs'}
											</div>
										</div>
										<div class="shrink-0 flex items-center gap-2">
											<span class="text-[10px] font-mono bg-slate-100 text-slate-700 px-2 py-0.5 rounded font-semibold">
												Stok Ref: {p.stock}
											</span>
											<span class="text-[11px] font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded">
												+ Pilih
											</span>
										</div>
									</button>
								{:else}
									<div class="p-4 text-center text-xs text-slate-500">
										Produk "{productQuery}" tidak ditemukan.
									</div>
								{/each}
							</div>
						{/if}
					</div>

					<!-- Daftar Barang Terpilih -->
					{#if selectedItems.length > 0}
						<div class="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-52 overflow-y-auto">
							{#each selectedItems as item (item.product_id)}
								<div class="px-3 py-2 flex items-center justify-between gap-2">
									<div class="min-w-0 flex-1">
										<p class="font-bold text-slate-800 text-xs truncate">{item.product_name}</p>
										<p class="text-[10px] text-slate-500 font-mono">
											{item.sku || '-'} • {item.unit}
										</p>
									</div>

									<div class="flex items-center gap-1.5 shrink-0">
										<button
											type="button"
											onclick={() => updateItemQty(item.product_id, item.qty - 1)}
											class="w-7 h-7 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer"
											aria-label="Kurangi jumlah"
										>
											<Minus class="w-3 h-3" />
										</button>
										<input
											type="number"
											min="1"
											value={item.qty}
											oninput={(e) =>
												updateItemQty(item.product_id, Number((e.currentTarget as HTMLInputElement).value))}
											class="w-14 text-center border border-slate-300 rounded py-1 font-mono font-bold text-slate-900 bg-white outline-none focus:border-blue-600"
										/>
										<button
											type="button"
											onclick={() => updateItemQty(item.product_id, item.qty + 1)}
											class="w-7 h-7 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer"
											aria-label="Tambah jumlah"
										>
											<Plus class="w-3 h-3" />
										</button>
										<button
											type="button"
											onclick={() => removeItem(item.product_id)}
											class="w-7 h-7 rounded text-rose-500 hover:bg-rose-50 hover:text-rose-700 flex items-center justify-center ml-1 cursor-pointer"
											title="Hapus barang dari paket"
										>
											<Trash2 class="w-3.5 h-3.5" />
										</button>
									</div>
								</div>
							{/each}
						</div>
					{:else}
						<div class="p-3 bg-white border border-dashed border-slate-300 rounded-lg text-center text-[11px] text-slate-500">
							Belum ada barang dipilih. Cari & klik produk di atas untuk dimasukkan ke daftar kirim.
						</div>
					{/if}
				</div>

				<div>
					<label for="shipment-notes" class="block font-bold text-slate-700 mb-1">
						Catatan Pengiriman <span class="font-normal text-slate-400">(Opsional, khusus arsip)</span>
					</label>
					<input
						id="shipment-notes"
						type="text"
						name="notes"
						bind:value={notes}
						placeholder="Contoh: Sudah dibayar via POS / Titipan order WA Bu Ani"
						class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:bg-white focus:border-blue-600 text-slate-900"
					/>
				</div>

				<!-- Submit Buttons -->
				<div class="pt-1 flex flex-col sm:flex-row gap-2">
					<button
						type="submit"
						disabled={isSubmitting}
						onclick={() => (pendingSubmitIntent = 'print')}
						class="flex-1 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white py-3 px-4 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-all active:scale-[0.99]"
					>
						<Printer class="w-4 h-4" />
						<span>{isSubmitting && pendingSubmitIntent === 'print' ? 'Menyimpan & Menyiapkan Print...' : 'Simpan & Print Label Kirim'}</span>
					</button>

					<button
						type="submit"
						disabled={isSubmitting}
						onclick={() => (pendingSubmitIntent = 'save')}
						class="sm:w-auto bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-800 border border-slate-300 py-3 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
					>
						<PackageCheck class="w-4 h-4 text-emerald-600" />
						<span>Simpan Saja</span>
					</button>
				</div>
			</form>
		</div>

		<!-- RIGHT: LIVE PREVIEW LABEL KIRIM & KONTROL KERTAS -->
		<div class="lg:col-span-5 pos-panel bg-white p-4 sm:p-5 space-y-3.5 border-t-4 border-t-emerald-600">
			<div class="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
				<div>
					<h3 class="text-sm font-black text-slate-900 flex items-center gap-1.5">
						<Eye class="w-4 h-4 text-emerald-600" />
						<span>Preview Label Kirim</span>
					</h3>
					<p class="text-[11px] text-slate-500 mt-0.5">
						Tampilan presisi yang keluar di kertas stiker / A4 saat dicetak.
					</p>
				</div>
				{#if selectedHistoryLabel}
					<button
						type="button"
						onclick={() => (selectedHistoryLabel = null)}
						class="text-[11px] font-bold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 px-2.5 py-1 rounded-lg cursor-pointer shrink-0"
					>
						Kembali ke Draft
					</button>
				{/if}
			</div>

			{#if selectedHistoryLabel}
				<div class="px-3 py-2 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 text-[11px] flex items-center justify-between gap-2">
					<span>
						Menampilkan riwayat: <strong class="font-mono">{selectedHistoryLabel.label_code}</strong> ({selectedHistoryLabel.recipient_name})
					</span>
					<button
						type="button"
						onclick={() => triggerBrowserPrint(selectedHistoryLabel?.id)}
						class="px-2 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-bold flex items-center gap-1 cursor-pointer shrink-0"
					>
						<Printer class="w-3 h-3" />
						<span>Print Ulang</span>
					</button>
				</div>
			{/if}

			<!-- Pemilih Format Kertas -->
			<div class="space-y-1.5">
				<span class="block text-[11px] font-bold text-slate-700">Pilih Ukuran Kertas Printer:</span>
				<div class="grid grid-cols-3 gap-1.5">
					{#each Object.values(SHIPPING_PAPER_FORMATS) as fmt}
						<button
							type="button"
							onclick={() => (paperFormat = fmt.id)}
							class="px-2 py-2 rounded-lg border text-center transition-all cursor-pointer {paperFormat === fmt.id
								? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
								: 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}"
						>
							<span class="block text-[11px] font-bold leading-tight">{fmt.shortLabel}</span>
						</button>
					{/each}
				</div>
				<p class="text-[10px] text-slate-500">{activePaperConfig.description}</p>
			</div>

			<!-- Checkbox Ringkasan Barang di Kertas -->
			<label class="flex items-center gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer select-none">
				<input
					type="checkbox"
					bind:checked={showItemsOnLabel}
					class="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
				/>
				<span class="text-xs font-semibold text-slate-700">
					Sertakan ringkasan isi paket di kertas label
				</span>
			</label>

			<!-- Preview Frame -->
			<div class="p-3 bg-slate-100 border border-slate-200 rounded-xl">
				<ShippingLabelCard
					{profile}
					label={activeLabelData}
					{paperFormat}
					showItems={showItemsOnLabel}
					isPrintTarget={false}
				/>
			</div>

			<button
				type="button"
				onclick={() => triggerBrowserPrint(selectedHistoryLabel?.id)}
				class="w-full bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-2xs"
			>
				<Printer class="w-4 h-4" />
				<span>
					{selectedHistoryLabel ? `Cetak Label ${selectedHistoryLabel.label_code}` : 'Test Print Preview Ini Sekarang'}
				</span>
			</button>
		</div>
	</div>

	<!-- BOTTOM: RIWAYAT KIRIM BARANG & CETAK ULANG -->
	<section class="pos-panel bg-white overflow-hidden">
		<div class="p-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
			<div class="flex items-center gap-2">
				<Clock class="w-4 h-4 text-slate-600 shrink-0" />
				<div>
					<h3 class="text-sm font-black text-slate-900">Riwayat Kirim Barang & Label Kirim</h3>
					<p class="text-[11px] text-slate-500">
						Daftar lengkap label pengiriman yang pernah dibuat. Klik Print Ulang atau Salin untuk order berulang.
					</p>
				</div>
			</div>

			<div class="relative w-full sm:w-72">
				<Search class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
				<input
					type="text"
					bind:value={historySearch}
					placeholder="Cari nama penerima, kode, atau produk..."
					class="w-full bg-white border border-slate-300 rounded-lg pl-8 pr-3 py-1.5 text-xs outline-none focus:border-blue-600 text-slate-900"
				/>
			</div>
		</div>

		{#if filteredLabels.length > 0}
			<div class="overflow-x-auto">
				<table class="w-full text-left border-collapse text-xs">
					<thead>
						<tr class="bg-slate-50/70 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
							<th class="px-4 py-3">Kode & Waktu</th>
							<th class="px-4 py-3">Penerima & Alamat</th>
							<th class="px-4 py-3">Daftar Barang Dikirim</th>
							<th class="px-4 py-3">Kasir & Cetak</th>
							<th class="px-4 py-3 text-right">Aksi</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-100">
						{#each filteredLabels as lbl (lbl.id)}
							<tr class="hover:bg-slate-50/80 transition-colors {selectedHistoryLabel?.id === lbl.id ? 'bg-blue-50/50' : ''}">
								<td class="px-4 py-3 align-top whitespace-nowrap">
									<span class="font-mono font-black text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded text-[11px]">
										{lbl.label_code}
									</span>
									{#if lbl.courier}
										<span class="ml-1 inline-block font-bold text-[10px] bg-slate-100 text-slate-700 border border-slate-200 px-1.5 py-0.5 rounded">
											{lbl.courier}
										</span>
									{/if}
									<div class="text-[11px] text-slate-500 mt-1">{formatDateTime(lbl.created_at)}</div>
								</td>

								<td class="px-4 py-3 align-top max-w-xs">
									<div class="font-bold text-slate-900">{lbl.recipient_name}</div>
									{#if lbl.recipient_phone}
										<div class="text-[11px] font-mono text-slate-600">{lbl.recipient_phone}</div>
									{/if}
									<p class="text-[11px] text-slate-600 mt-0.5 leading-snug break-words">{lbl.recipient_address}</p>
									{#if lbl.notes}
										<p class="text-[10px] italic text-slate-500 mt-1">Catatan: {lbl.notes}</p>
									{/if}
								</td>

								<td class="px-4 py-3 align-top max-w-sm">
									<div class="flex flex-wrap gap-1">
										{#each lbl.items as item}
											<span class="inline-flex items-center gap-1 bg-slate-100 border border-slate-200 text-slate-800 px-2 py-0.5 rounded text-[11px] font-medium">
												<span>{item.product_name}</span>
												<strong class="font-mono text-blue-700">×{item.qty}</strong>
											</span>
										{/each}
									</div>
								</td>

								<td class="px-4 py-3 align-top whitespace-nowrap">
									<div class="font-semibold text-slate-700">{lbl.created_by}</div>
									<div class="text-[11px] font-mono mt-0.5 {lbl.print_count > 0 ? 'text-blue-700 font-semibold' : 'text-slate-400'}">
										{lbl.print_count > 0 ? `Dicetak ${lbl.print_count}x` : 'Belum dicetak'}
									</div>
								</td>

								<td class="px-4 py-3 align-top text-right whitespace-nowrap">
									<div class="inline-flex items-center gap-1.5">
										<button
											type="button"
											onclick={() => printHistoryLabel(lbl)}
											class="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
											title="Print ulang label ini"
										>
											<Printer class="w-3 h-3" />
											<span>Print Ulang</span>
										</button>

										<button
											type="button"
											onclick={() => (selectedHistoryLabel = lbl)}
											class="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
											title="Lihat di Preview"
										>
											<Eye class="w-3.5 h-3.5" />
										</button>

										<button
											type="button"
											onclick={() => copyHistoryToDraft(lbl)}
											class="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
											title="Salin data penerima ke form baru"
										>
											<Copy class="w-3.5 h-3.5" />
										</button>

										<form
											method="POST"
											action="?/deleteLabel"
											use:enhance={() => {
												return async ({ update }) => {
													if (selectedHistoryLabel?.id === lbl.id) selectedHistoryLabel = null;
													await update();
												};
											}}
											class="inline"
										>
											<input type="hidden" name="id" value={lbl.id} />
											<button
												type="submit"
												onclick={(e) => {
													if (!confirm(`Hapus riwayat label ${lbl.label_code} untuk ${lbl.recipient_name}? (Stok tidak berubah)`)) {
														e.preventDefault();
													}
												}}
												class="p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer"
												title="Hapus riwayat"
											>
												<Trash2 class="w-3.5 h-3.5" />
											</button>
										</form>
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<div class="p-8 text-center text-xs text-slate-500">
				{historySearch
					? `Tidak ada riwayat kirim yang cocok dengan "${historySearch}".`
					: 'Belum ada Label Kirim yang dibuat. Isi form di atas untuk membuat label pertama!'}
			</div>
		{/if}
	</section>
</div>

<!-- MODAL EDIT PROFIL PENGIRIM & BADGE SOSMED -->
{#if showProfileModal}
	<div class="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-4 print:hidden">
		<div class="pos-panel bg-white border-slate-300 w-full max-w-xl max-h-[92vh] overflow-y-auto shadow-2xl">
			<div class="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50 sticky top-0 z-10">
				<div>
					<h3 class="text-sm font-black text-slate-900">Pengaturan Pengirim & Badge Sosmed</h3>
					<p class="text-[11px] text-slate-500">Disimpan permanen ke database untuk seluruh cetakan Label Kirim</p>
				</div>
				<button
					type="button"
					onclick={() => (showProfileModal = false)}
					class="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
					aria-label="Tutup modal"
				>
					<X class="w-4 h-4" />
				</button>
			</div>

			<form
				method="POST"
				action="?/saveProfile"
				use:enhance={() => {
					isSavingProfile = true;
					return async ({ update, result }) => {
						await update();
						isSavingProfile = false;
						if (result.type === 'success' && (result.data as any)?.success) {
							showProfileModal = false;
						}
					};
				}}
				class="p-5 space-y-3.5 text-xs"
			>
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<div>
						<label for="prof-store-name" class="block font-bold text-slate-700 mb-1">Nama Toko (Header & Pengirim)</label>
						<input
							id="prof-store-name"
							type="text"
							name="store_name"
							bind:value={editStoreName}
							required
							class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:bg-white focus:border-blue-600 text-slate-900 font-bold"
						/>
					</div>

					<div>
						<label for="prof-tagline" class="block font-bold text-slate-700 mb-1">Tagline Toko</label>
						<input
							id="prof-tagline"
							type="text"
							name="tagline"
							bind:value={editTagline}
							required
							class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:bg-white focus:border-blue-600 text-slate-900"
						/>
					</div>
				</div>

				<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<div>
						<label for="prof-phone" class="block font-bold text-slate-700 mb-1">No HP Toko</label>
						<input
							id="prof-phone"
							type="text"
							name="sender_phone"
							bind:value={editSenderPhone}
							required
							class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:bg-white focus:border-blue-600 text-slate-900 font-mono"
						/>
					</div>

					<div>
						<label for="prof-website" class="block font-bold text-slate-700 mb-1">Website</label>
						<input
							id="prof-website"
							type="text"
							name="website_url"
							bind:value={editWebsiteUrl}
							required
							class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:bg-white focus:border-blue-600 text-slate-900"
						/>
					</div>
				</div>

				<div>
					<label for="prof-address" class="block font-bold text-slate-700 mb-1">Alamat Lengkap Toko (Pengirim)</label>
					<textarea
						id="prof-address"
						name="sender_address"
						bind:value={editSenderAddress}
						rows="2"
						required
						class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:bg-white focus:border-blue-600 text-slate-900"
					></textarea>
				</div>

				<div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
					<div>
						<label for="prof-shopee" class="block font-bold text-slate-700 mb-1">Shopee</label>
						<input
							id="prof-shopee"
							type="text"
							name="shopee_handle"
							bind:value={editShopeeHandle}
							placeholder="@tokoanekarasa99"
							class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:bg-white focus:border-blue-600 text-slate-900"
						/>
					</div>

					<div>
						<label for="prof-tiktok" class="block font-bold text-slate-700 mb-1">TikTok</label>
						<input
							id="prof-tiktok"
							type="text"
							name="tiktok_handle"
							bind:value={editTiktokHandle}
							placeholder="@anekarasa99"
							class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:bg-white focus:border-blue-600 text-slate-900"
						/>
					</div>

					<div>
						<label for="prof-ig" class="block font-bold text-slate-700 mb-1">Instagram</label>
						<input
							id="prof-ig"
							type="text"
							name="instagram_handle"
							bind:value={editInstagramHandle}
							placeholder="@anekarasa99"
							class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:bg-white focus:border-blue-600 text-slate-900"
						/>
					</div>
				</div>

				<div>
					<label for="prof-thanks" class="block font-bold text-slate-700 mb-1">Kalimat Ucapan Terima Kasih (Miring di Bawah)</label>
					<textarea
						id="prof-thanks"
						name="thank_you_note"
						bind:value={editThankYouNote}
						rows="2"
						required
						class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:bg-white focus:border-blue-600 text-slate-900"
					></textarea>
				</div>

				<div class="pt-2 flex justify-end gap-2 border-t border-slate-100">
					<button
						type="button"
						onclick={() => (showProfileModal = false)}
						class="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 font-semibold cursor-pointer"
					>
						Batal
					</button>
					<button
						type="submit"
						disabled={isSavingProfile}
						class="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer"
					>
						{isSavingProfile ? 'Menyimpan...' : 'Simpan Profil Pengirim'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<!-- AREA KHUSUS CETAK LABEL KIRIM (HIDDEN DI LAYAR, TAMPIL PENUH SAAT WINDOW.PRINT()) -->
<div id="shipping-label-print-area" class="paper-{paperFormat} {isPrinting ? 'is-printing' : ''}">
	<ShippingLabelCard
		{profile}
		label={activeLabelData}
		{paperFormat}
		showItems={showItemsOnLabel}
		isPrintTarget={true}
	/>
</div>

<style>
	#shipping-label-print-area {
		display: none;
	}

	@media print {
		:global(html),
		:global(body),
		:global(main),
		:global(.min-h-screen),
		:global(.lg\:h-screen) {
			height: auto !important;
			min-height: 0 !important;
			max-height: none !important;
			background: #ffffff !important;
			overflow: visible !important;
			margin: 0 !important;
			padding: 0 !important;
		}

		:global(body:has(#shipping-label-print-area) *) {
			visibility: hidden !important;
		}

		:global(body:has(#shipping-label-print-area) #shipping-label-print-area),
		:global(body:has(#shipping-label-print-area) #shipping-label-print-area *) {
			visibility: visible !important;
			-webkit-print-color-adjust: exact !important;
			print-color-adjust: exact !important;
		}

		#shipping-label-print-area {
			display: flex !important;
			position: fixed !important;
			top: 0 !important;
			left: 0 !important;
			margin: 0 !important;
			background: #ffffff !important;
			align-items: flex-start !important;
			justify-content: center !important;
		}

		#shipping-label-print-area.paper-100x70 {
			width: 100mm !important;
			height: 69mm !important;
			padding: 1.5mm 2mm !important;
		}

		#shipping-label-print-area.paper-100x150 {
			width: 100mm !important;
			height: 148mm !important;
			padding: 2.5mm !important;
		}

		#shipping-label-print-area.paper-a4 {
			width: 100% !important;
			padding: 6mm 0 !important;
		}
	}
</style>
