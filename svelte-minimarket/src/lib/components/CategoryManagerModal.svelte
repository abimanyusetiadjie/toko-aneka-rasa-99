<script lang="ts">
	import { enhance } from '$app/forms';
	import type { Category } from '$lib/types';
	import {
		SYSTEM_DEFAULT_CATEGORY_ID,
		isProtectedSystemCategory
	} from '$lib/services/category-manager';
	import {
		FolderCog,
		Plus,
		Edit2,
		Trash2,
		X,
		Lock,
		Check,
		AlertTriangle,
		CheckCircle2,
		AlertCircle,
		Search,
		ArrowRight
	} from 'lucide-svelte';

	interface Props {
		open: boolean;
		categories: Category[];
		onClose: () => void;
	}

	let { open, categories, onClose }: Props = $props();

	let newCategoryName = $state('');
	let searchFilter = $state('');
	let editingId = $state<string | null>(null);
	let editingName = $state('');
	let deletingId = $state<string | null>(null);
	let migrationTargetId = $state<string>(SYSTEM_DEFAULT_CATEGORY_ID);

	let isSubmitting = $state(false);
	let feedback = $state<{ success: boolean; message: string } | null>(null);

	let wasOpen = false;

	$effect(() => {
		if (open && !wasOpen) {
			wasOpen = true;
			newCategoryName = '';
			searchFilter = '';
			editingId = null;
			editingName = '';
			deletingId = null;
			migrationTargetId = SYSTEM_DEFAULT_CATEGORY_ID;
			feedback = null;
		} else if (!open && wasOpen) {
			wasOpen = false;
		}
	});

	const totalActiveProducts = $derived(
		(categories || []).reduce((sum, cat) => sum + Number(cat.product_count || 0), 0)
	);

	const filteredCategories = $derived.by(() => {
		const q = searchFilter.trim().toLowerCase();
		const sorted = [...(categories || [])].sort((a, b) => {
			const aSys = isProtectedSystemCategory(a.id);
			const bSys = isProtectedSystemCategory(b.id);
			if (aSys !== bSys) return aSys ? 1 : -1;
			return String(a.name).localeCompare(String(b.name), 'id', { sensitivity: 'base' });
		});
		if (!q) return sorted;
		return sorted.filter((c) => String(c.name).toLowerCase().includes(q));
	});

	function getMigrationTargets(sourceId: string | number): Category[] {
		const src = String(sourceId);
		return [...(categories || [])]
			.filter((c) => String(c.id) !== src)
			.sort((a, b) => {
				const aSys = isProtectedSystemCategory(a.id);
				const bSys = isProtectedSystemCategory(b.id);
				if (aSys !== bSys) return aSys ? -1 : 1; // Taruh 'Umum' paling atas sebagai pilihan default teraman
				return String(a.name).localeCompare(String(b.name), 'id', { sensitivity: 'base' });
			});
	}

	function startEdit(cat: Category) {
		deletingId = null;
		editingId = String(cat.id);
		editingName = String(cat.name);
		feedback = null;
	}

	function cancelEdit() {
		editingId = null;
		editingName = '';
	}

	function startDelete(cat: Category) {
		if (isProtectedSystemCategory(cat.id)) return;
		editingId = null;
		deletingId = String(cat.id);
		const targets = getMigrationTargets(cat.id);
		const defaultUmum = targets.find((t) => isProtectedSystemCategory(t.id));
		migrationTargetId = String(defaultUmum?.id || targets[0]?.id || SYSTEM_DEFAULT_CATEGORY_ID);
		feedback = null;
	}

	function cancelDelete() {
		deletingId = null;
	}

	function handleKeydown(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === 'Escape') {
			if (editingId) {
				cancelEdit();
			} else if (deletingId) {
				cancelDelete();
			} else {
				onClose();
			}
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<div
		id="category-manager-modal"
		class="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-4 print:hidden"
		role="dialog"
		aria-modal="true"
		aria-labelledby="category-modal-title"
	>
		<div class="bg-white rounded-2xl border border-slate-300 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
			<!-- Header Modal -->
			<div class="px-5 py-4 bg-white border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
				<div class="flex items-center gap-3 min-w-0">
					<div class="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center shrink-0">
						<FolderCog class="w-5 h-5" />
					</div>
					<div class="min-w-0">
						<div class="flex items-center gap-2 flex-wrap">
							<h3 id="category-modal-title" class="font-extrabold text-sm sm:text-base text-slate-900">
								Kelola Master Kategori
							</h3>
							<span class="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
								Khusus Owner
							</span>
						</div>
						<p class="text-[11px] text-slate-500 mt-0.5">
							{categories.length} kategori terdaftar &bull; {totalActiveProducts} produk aktif tersinkron real-time
						</p>
					</div>
				</div>

				<button
					type="button"
					onclick={onClose}
					class="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
					aria-label="Tutup"
				>
					<X class="w-5 h-5" />
				</button>
			</div>

			<!-- Body -->
			<div class="p-4 sm:p-5 space-y-4 overflow-y-auto custom-scrollbar flex-1">
				<!-- Inline Feedback Banner -->
				{#if feedback}
					<div
						class="p-3 rounded-xl text-xs font-semibold flex items-start gap-2 border {feedback.success
							? 'bg-emerald-50 border-emerald-200 text-emerald-800'
							: 'bg-red-50 border-red-200 text-red-800'}"
					>
						{#if feedback.success}
							<CheckCircle2 class="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
						{:else}
							<AlertCircle class="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
						{/if}
						<span>{feedback.message}</span>
					</div>
				{/if}

				<!-- Form Tambah Kategori Baru -->
				<form
					method="POST"
					action="?/createCategory"
					use:enhance={() => {
						isSubmitting = true;
						feedback = null;
						return async ({ update, result }) => {
							await update({ reset: false });
							isSubmitting = false;
							if (result.type === 'success') {
								const data = result.data as any;
								feedback = {
									success: true,
									message: data?.message || 'Kategori baru berhasil ditambahkan.'
								};
								newCategoryName = '';
							} else if (result.type === 'failure') {
								const data = result.data as any;
								feedback = {
									success: false,
									message: data?.message || 'Gagal menambahkan kategori.'
								};
							} else if (result.type === 'error') {
								feedback = {
									success: false,
									message: 'Gagal terhubung ke server. Periksa koneksi lalu coba lagi.'
								};
							}
						};
					}}
					class="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2"
				>
					<label for="new-category-name" class="block text-[11px] font-bold text-slate-700 uppercase tracking-wide">
						Tambah Kategori Baru
					</label>
					<div class="flex flex-col sm:flex-row gap-2">
						<input
							id="new-category-name"
							name="name"
							type="text"
							required
							minlength={2}
							maxlength={80}
							bind:value={newCategoryName}
							placeholder="Contoh: MINUMAN SEGAR, SAMBAL KHAS, PAKET OLEH-OLEH..."
							class="flex-1 bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-900 font-medium outline-none focus:border-blue-600"
						/>
						<button
							type="submit"
							disabled={isSubmitting || !newCategoryName.trim()}
							class="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer shrink-0 shadow-xs"
						>
							<Plus class="w-4 h-4" />
							<span>Tambah</span>
						</button>
					</div>
				</form>

				<!-- Cari Kategori (jika daftar panjang) -->
				{#if categories.length > 6}
					<div class="relative">
						<Search class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
						<input
							type="text"
							bind:value={searchFilter}
							placeholder="Cari nama kategori..."
							class="w-full bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-800 outline-none focus:bg-white focus:border-blue-500"
						/>
					</div>
				{/if}

				<!-- Daftar Kategori -->
				<div class="border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden bg-white">
					{#each filteredCategories as cat (cat.id)}
						{@const catId = String(cat.id)}
						{@const isProtected = isProtectedSystemCategory(cat.id)}
						{@const prodCount = Number(cat.product_count || 0)}
						{@const isEditing = editingId === catId}
						{@const isDeleting = deletingId === catId}

						<div class="p-3 sm:px-4 transition-colors {isDeleting ? 'bg-red-50/40' : isEditing ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'}">
							{#if isEditing}
								<!-- Mode Inline Edit -->
								<form
									method="POST"
									action="?/updateCategory"
									use:enhance={() => {
										isSubmitting = true;
										feedback = null;
										return async ({ update, result }) => {
											await update({ reset: false });
											isSubmitting = false;
											if (result.type === 'success') {
												const data = result.data as any;
												feedback = {
													success: true,
													message: data?.message || 'Nama kategori berhasil diperbarui.'
												};
												editingId = null;
												editingName = '';
											} else if (result.type === 'failure') {
												const data = result.data as any;
												feedback = {
													success: false,
													message: data?.message || 'Gagal memperbarui kategori.'
												};
											} else if (result.type === 'error') {
												feedback = {
													success: false,
													message: 'Gagal terhubung ke server saat menyimpan perubahan kategori.'
												};
											}
										};
									}}
									class="space-y-2"
								>
									<input type="hidden" name="id" value={catId} />
									<div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
										<input
											type="text"
											name="name"
											required
											minlength={2}
											maxlength={80}
											bind:value={editingName}
											aria-label="Edit nama kategori"
											class="flex-1 bg-white border border-blue-400 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-200"
										/>
										<div class="flex items-center gap-1.5 shrink-0">
											<button
												type="submit"
												disabled={isSubmitting || !editingName.trim()}
												class="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer"
											>
												<Check class="w-3.5 h-3.5" />
												<span>Simpan</span>
											</button>
											<button
												type="button"
												onclick={cancelEdit}
												class="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-600 rounded-lg text-xs font-semibold cursor-pointer"
											>
												Batal
											</button>
										</div>
									</div>
									<p class="text-[10.5px] text-blue-700">
										Aman: ID kategori tetap sama — seluruh {prodCount} produk, barcode lama, POS kasir, &amp; laporan BI otomatis ikut nama baru.
									</p>
								</form>
							{:else}
								<!-- Mode Tampil Normal -->
								<div class="flex items-center justify-between gap-3">
									<div class="min-w-0 flex items-center gap-2 flex-wrap">
										<span class="font-bold text-xs sm:text-[13px] text-slate-900 truncate">
											{cat.name}
										</span>
										<span
											class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border {prodCount > 0
												? 'bg-slate-100 text-slate-700 border-slate-200'
												: 'bg-slate-50 text-slate-400 border-slate-200'}"
										>
											{prodCount} produk
										</span>
										{#if isProtected}
											<span
												class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200"
												title="Kategori cadangan sistem tidak boleh dihapus"
											>
												<Lock class="w-2.5 h-2.5" />
												<span>Sistem</span>
											</span>
										{/if}
									</div>

									<div class="flex items-center gap-1.5 shrink-0">
										<button
											type="button"
											onclick={() => startEdit(cat)}
											class="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700 text-slate-700 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
											title="Ubah nama kategori"
										>
											<Edit2 class="w-3 h-3" />
											<span>Edit</span>
										</button>

										{#if isProtected}
											<span
												class="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-100 text-slate-400 text-[11px] font-semibold flex items-center gap-1 cursor-not-allowed"
												title="Kategori sistem Umum terkunci untuk keamanan cadangan database"
											>
												<Lock class="w-3 h-3" />
												<span>Terkunci</span>
											</span>
										{:else}
											<button
												type="button"
												onclick={() => startDelete(cat)}
												class="px-2.5 py-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
												title="Hapus kategori (produk di dalamnya akan dipindahkan aman)"
											>
												<Trash2 class="w-3 h-3" />
												<span>Hapus</span>
											</button>
										{/if}
									</div>
								</div>

								<!-- Panel Konfirmasi Hapus & Migrasi Atomik (Pilihan 2) -->
								{#if isDeleting}
									{@const targets = getMigrationTargets(cat.id)}
									<form
										method="POST"
										action="?/deleteCategory"
										use:enhance={() => {
											isSubmitting = true;
											feedback = null;
											return async ({ update, result }) => {
												await update({ reset: false });
												isSubmitting = false;
												if (result.type === 'success') {
													const data = result.data as any;
													feedback = {
														success: true,
														message: data?.message || 'Kategori berhasil dihapus.'
													};
													deletingId = null;
												} else if (result.type === 'failure') {
													const data = result.data as any;
													feedback = {
														success: false,
														message: data?.message || 'Gagal menghapus kategori.'
													};
												} else if (result.type === 'error') {
													feedback = {
														success: false,
														message: 'Gagal terhubung ke server saat menghapus kategori.'
													};
												}
											};
										}}
										class="mt-3 p-3 rounded-xl bg-white border border-red-300 space-y-2.5 shadow-xs"
									>
										<input type="hidden" name="id" value={catId} />

										<div class="flex items-start gap-2 text-xs text-red-900">
											<AlertTriangle class="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
											<div class="space-y-1">
												{#if prodCount > 0}
													<p class="font-bold">
														Kategori "{cat.name}" masih memiliki {prodCount} produk aktif.
													</p>
													<p class="text-[11px] text-slate-600">
														Pilih kategori tujuan untuk memindahkan seluruh produk tersebut secara otomatis dalam 1 transaksi aman sebelum menghapus kategori ini:
													</p>
												{:else}
													<p class="font-bold">
														Yakin ingin menghapus kategori "{cat.name}"?
													</p>
													<p class="text-[11px] text-slate-600">
														Kategori ini tidak memiliki produk aktif dan aman untuk dihapus.
													</p>
												{/if}
											</div>
										</div>

										{#if prodCount > 0}
											<div class="flex flex-col sm:flex-row sm:items-center gap-2 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
												<span class="text-[11px] font-bold text-slate-700 flex items-center gap-1 shrink-0">
													<ArrowRight class="w-3.5 h-3.5 text-red-600" />
													<span>Pindahkan {prodCount} produk ke:</span>
												</span>
												<select
													name="target_category_id"
													bind:value={migrationTargetId}
													required
													class="flex-1 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-900 outline-none focus:border-red-500"
												>
													{#each targets as t (t.id)}
														<option value={String(t.id)}>
															{t.name}{isProtectedSystemCategory(t.id) ? ' (Cadangan Sistem)' : ''}
														</option>
													{/each}
												</select>
											</div>
										{:else}
											<input type="hidden" name="target_category_id" value={migrationTargetId} />
										{/if}

										<div class="flex items-center justify-end gap-2 pt-1">
											<button
												type="button"
												onclick={cancelDelete}
												class="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
											>
												Batal
											</button>
											<button
												type="submit"
												disabled={isSubmitting}
												class="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
											>
												<Trash2 class="w-3.5 h-3.5" />
												<span>{prodCount > 0 ? `Pindahkan ${prodCount} Produk & Hapus` : 'Ya, Hapus Kategori'}</span>
											</button>
										</div>
									</form>
								{/if}
							{/if}
						</div>
					{:else}
						<div class="py-8 text-center text-xs text-slate-400">
							Tidak ada kategori yang cocok dengan pencarian "{searchFilter}".
						</div>
					{/each}
				</div>
			</div>

			<!-- Footer Modal -->
			<div class="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 text-[11px] text-slate-500 shrink-0">
				<span>Perubahan langsung tersinkron ke Kasir POS, BI Dashboard, Cetak Barcode &amp; Stok ≤5.</span>
				<button
					type="button"
					onclick={onClose}
					class="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer shrink-0"
				>
					Tutup
				</button>
			</div>
		</div>
	</div>
{/if}
