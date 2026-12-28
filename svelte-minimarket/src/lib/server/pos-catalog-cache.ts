export interface CachedPosCatalogProduct {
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

export const POS_CATALOG_CACHE_TTL_MS = 30_000;

interface CatalogCacheState {
	products: CachedPosCatalogProduct[] | null;
	cachedAt: number;
	version: number;
	inflight: Promise<CachedPosCatalogProduct[]> | null;
}

const cacheState: CatalogCacheState = {
	products: null,
	cachedAt: 0,
	version: 0,
	inflight: null
};

/**
 * Ambil katalog POS lengkap dari RAM server jika masih segar,
 * dengan request coalescing agar query DB paralel tidak menumpuk.
 */
export async function getCachedPosCatalog(
	loader: () => Promise<CachedPosCatalogProduct[]>,
	options?: { ttlMs?: number; now?: number }
): Promise<{ products: CachedPosCatalogProduct[]; cacheHit: boolean; cachedAt: number }> {
	const ttlMs = options?.ttlMs ?? POS_CATALOG_CACHE_TTL_MS;
	const now = options?.now ?? Date.now();

	if (cacheState.products !== null && now - cacheState.cachedAt < ttlMs) {
		return {
			products: cacheState.products,
			cacheHit: true,
			cachedAt: cacheState.cachedAt
		};
	}

	if (cacheState.inflight) {
		const products = await cacheState.inflight;
		return {
			products,
			cacheHit: true,
			cachedAt: cacheState.cachedAt || now
		};
	}

	const startVersion = cacheState.version;
	const pending = (async () => {
		const fresh = (await loader()) || [];
		// Hanya simpan ke cache jika belum ada invalidasi di tengah proses query
		if (cacheState.version === startVersion) {
			cacheState.products = fresh;
			cacheState.cachedAt = options?.now ?? Date.now();
		}
		return fresh;
	})();

	cacheState.inflight = pending;
	try {
		const products = await pending;
		return {
			products,
			cacheHit: false,
			cachedAt: cacheState.cachedAt || now
		};
	} finally {
		if (cacheState.inflight === pending) {
			cacheState.inflight = null;
		}
	}
}

/**
 * Kosongkan cache katalog server seketika saat ada transaksi, edit produk,
 * perubahan stok gudang, void, atau pesanan Shopee masuk.
 */
export function invalidatePosCatalogCache(): void {
	cacheState.version += 1;
	cacheState.products = null;
	cacheState.cachedAt = 0;
	cacheState.inflight = null;
}

export function getPosCatalogCacheStats(): {
	hasCache: boolean;
	itemCount: number;
	cachedAt: number;
	version: number;
} {
	return {
		hasCache: cacheState.products !== null,
		itemCount: cacheState.products ? cacheState.products.length : 0,
		cachedAt: cacheState.cachedAt,
		version: cacheState.version
	};
}
