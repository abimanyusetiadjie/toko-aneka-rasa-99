export interface QuickCatalogProduct {
	id: string;
	sku?: string;
	name: string;
	category_id?: string | null;
	stock: number;
	base_unit?: string;
	price: number;
	barcode?: string;
	unit_id?: string;
	unit_name?: string;
	category_name?: string | null;
	[key: string]: any;
}

export const POS_CATALOG_SNAPSHOT_KEY = 'aneka_pos_quick_catalog_snapshot_v1';
export const POS_CATALOG_STALE_MS = 15_000;
export const POS_CATALOG_INITIAL_VISIBLE = 80;
export const POS_CATALOG_LOAD_STEP = 80;

export interface CatalogSnapshot {
	products: QuickCatalogProduct[];
	updatedAt: number;
}

/**
 * Putuskan apakah katalog perlu disegarkan di belakang layar saat modal dibuka.
 * Jika katalog kosong, wajib memuat. Jika sudah ada data, cukup refresh silent
 * bila data sudah lebih tua dari staleMs atau ditandai kotor (dirty).
 */
export function shouldBackgroundRefreshCatalog(params: {
	productCount: number;
	lastFetchedAt: number;
	dirty: boolean;
	now?: number;
	staleMs?: number;
}): boolean {
	if (params.productCount === 0) return true;
	if (params.dirty) return true;
	const now = params.now ?? Date.now();
	const staleMs = params.staleMs ?? POS_CATALOG_STALE_MS;
	return now - params.lastFetchedAt >= staleMs;
}

/**
 * Filter katalog dengan normalisasi kata kunci satu kali (lebih ringan saat ketik cepat).
 */
export function filterQuickCatalogProducts(
	products: QuickCatalogProduct[],
	queryText: string
): QuickCatalogProduct[] {
	const q = queryText.trim().toLowerCase();
	if (!q) return products;

	const results: QuickCatalogProduct[] = [];
	for (let i = 0; i < products.length; i++) {
		const p = products[i];
		const name = (p.name || '').toLowerCase();
		if (name.includes(q)) {
			results.push(p);
			continue;
		}
		if (p.barcode && String(p.barcode).toLowerCase().includes(q)) {
			results.push(p);
			continue;
		}
		if (p.sku && String(p.sku).toLowerCase().includes(q)) {
			results.push(p);
			continue;
		}
		if (p.category_name && String(p.category_name).toLowerCase().includes(q)) {
			results.push(p);
		}
	}
	return results;
}

/**
 * Batasi jumlah kartu DOM yang dirender saat tanpa pencarian agar popup terbuka instan
 * di PC kasir berspesifikasi ringan. Saat kasir mengetik pencarian, tampilkan hasil penuh.
 */
export function sliceVisibleCatalogProducts(
	filtered: QuickCatalogProduct[],
	queryText: string,
	visibleLimit: number = POS_CATALOG_INITIAL_VISIBLE
): { items: QuickCatalogProduct[]; hasMore: boolean; remainingCount: number } {
	if (queryText.trim().length > 0 || filtered.length <= visibleLimit) {
		return {
			items: filtered,
			hasMore: false,
			remainingCount: 0
		};
	}
	return {
		items: filtered.slice(0, visibleLimit),
		hasMore: true,
		remainingCount: filtered.length - visibleLimit
	};
}

/**
 * Terapkan perubahan stok / harga / nama dari event SSE secara instan di memori
 * tanpa perlu mengosongkan layar katalog.
 */
export function applyStockPatchesToCatalog(
	products: QuickCatalogProduct[],
	patches: Array<{
		productId?: string;
		product_id?: string | null;
		newBalance?: number;
		price?: number;
		barcode?: string;
		name?: string;
	}>
): { products: QuickCatalogProduct[]; changed: boolean; hasUnknownProduct: boolean } {
	if (!Array.isArray(patches) || patches.length === 0) {
		return { products, changed: false, hasUnknownProduct: false };
	}

	const patchMap = new Map<string, (typeof patches)[number]>();
	for (const item of patches) {
		const id = item.productId || item.product_id || '';
		if (id) patchMap.set(id, item);
	}
	if (patchMap.size === 0) {
		return { products, changed: false, hasUnknownProduct: false };
	}

	let changed = false;
	const matchedIds = new Set<string>();
	const next = products.map((prod) => {
		const patch = patchMap.get(prod.id);
		if (!patch) return prod;
		matchedIds.add(prod.id);
		const updated = { ...prod };
		if (typeof patch.newBalance === 'number') {
			updated.stock = patch.newBalance;
			changed = true;
		}
		if (typeof patch.price === 'number') {
			updated.price = patch.price;
			changed = true;
		}
		if (patch.barcode) {
			updated.barcode = patch.barcode;
			changed = true;
		}
		if (patch.name) {
			updated.name = patch.name;
			changed = true;
		}
		return updated;
	});

	const hasUnknownProduct = matchedIds.size < patchMap.size;
	return {
		products: changed ? next : products,
		changed,
		hasUnknownProduct
	};
}

/**
 * Kurangi stok lokal di memori Katalog Cepat seketika setelah transaksi kasir berhasil.
 */
export function deductCatalogStockInMemory(
	products: QuickCatalogProduct[],
	soldItems: Array<{ productId: string; baseQty: number }>
): QuickCatalogProduct[] {
	if (!Array.isArray(soldItems) || soldItems.length === 0 || products.length === 0) {
		return products;
	}
	const qtyByProduct = new Map<string, number>();
	for (const item of soldItems) {
		if (!item.productId) continue;
		qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) || 0) + Number(item.baseQty || 0));
	}
	if (qtyByProduct.size === 0) return products;

	let changed = false;
	const next = products.map((prod) => {
		const deduct = qtyByProduct.get(prod.id);
		if (!deduct) return prod;
		changed = true;
		return {
			...prod,
			stock: Math.max(0, Number(prod.stock || 0) - deduct)
		};
	});
	return changed ? next : products;
}

export function readCatalogSnapshot(storage?: Pick<Storage, 'getItem'> | null): CatalogSnapshot | null {
	if (!storage) return null;
	try {
		const raw = storage.getItem(POS_CATALOG_SNAPSHOT_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw);
		if (!parsed || !Array.isArray(parsed.products) || parsed.products.length === 0) return null;
		const validProducts = parsed.products.filter(
			(item: any) => item && typeof item.id === 'string' && typeof item.name === 'string'
		);
		if (validProducts.length === 0) return null;
		return {
			products: validProducts,
			updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0
		};
	} catch {
		return null;
	}
}

export function writeCatalogSnapshot(
	products: QuickCatalogProduct[],
	storage?: Pick<Storage, 'setItem'> | null,
	updatedAt: number = Date.now()
): void {
	if (!storage || !Array.isArray(products) || products.length === 0) return;
	try {
		storage.setItem(
			POS_CATALOG_SNAPSHOT_KEY,
			JSON.stringify({
				products,
				updatedAt
			})
		);
	} catch {
		// Abaikan jika kuota sessionStorage penuh
	}
}
