import { describe, it, expect, beforeEach } from 'vitest';
import {
	getCachedPosCatalog,
	invalidatePosCatalogCache,
	getPosCatalogCacheStats,
	type CachedPosCatalogProduct
} from '$lib/server/pos-catalog-cache';
import { broadcastRealtimeEvent } from '$lib/server/realtime-hub';
import {
	POS_CATALOG_INITIAL_VISIBLE,
	POS_CATALOG_STALE_MS,
	applyStockPatchesToCatalog,
	deductCatalogStockInMemory,
	filterQuickCatalogProducts,
	readCatalogSnapshot,
	shouldBackgroundRefreshCatalog,
	sliceVisibleCatalogProducts,
	writeCatalogSnapshot,
	type QuickCatalogProduct
} from './pos-catalog-state';

const sampleProducts: QuickCatalogProduct[] = Array.from({ length: 120 }, (_, i) => ({
	id: `prod-${i + 1}`,
	sku: `SKU-${String(i + 1).padStart(3, '0')}`,
	name: i === 0 ? 'Getas Obor Biru Bulat 250g' : i === 1 ? 'Kemplang Panggang 33 Besar' : `Produk Oleh-Oleh ${i + 1}`,
	category_name: i % 2 === 0 ? 'GETAS BANGKA' : 'KEMPLANG',
	stock: 20,
	price: 35000,
	barcode: `700${String(i + 100)}`
}));

describe('POS Quick Catalog Server Cache & Auto-Invalidation', () => {
	beforeEach(() => {
		invalidatePosCatalogCache();
	});

	it('caches catalog in RAM and coalesces concurrent DB loads', async () => {
		let dbCalls = 0;
		const loader = async (): Promise<CachedPosCatalogProduct[]> => {
			dbCalls += 1;
			await new Promise((r) => setTimeout(r, 15));
			return sampleProducts.slice(0, 5);
		};

		const [first, second] = await Promise.all([
			getCachedPosCatalog(loader, { now: 1000 }),
			getCachedPosCatalog(loader, { now: 1005 })
		]);

		expect(dbCalls).toBe(1);
		expect(first.products).toHaveLength(5);
		expect(second.products).toHaveLength(5);

		const third = await getCachedPosCatalog(loader, { now: 5000 });
		expect(dbCalls).toBe(1);
		expect(third.cacheHit).toBe(true);
		expect(getPosCatalogCacheStats().hasCache).toBe(true);
	});

	it('refreshes automatically after TTL expires', async () => {
		let dbCalls = 0;
		const loader = async () => {
			dbCalls += 1;
			return [{ id: `p-${dbCalls}`, name: `Item ${dbCalls}`, stock: 10, price: 10000 }];
		};

		const r1 = await getCachedPosCatalog(loader, { now: 1000, ttlMs: 30_000 });
		const r2 = await getCachedPosCatalog(loader, { now: 35_000, ttlMs: 30_000 });

		expect(dbCalls).toBe(2);
		expect(r1.products[0].id).toBe('p-1');
		expect(r2.products[0].id).toBe('p-2');
		expect(r2.cacheHit).toBe(false);
	});

	it('invalidates server catalog cache immediately when STOCK_CHANGED or TRANSACTION_COMPLETED broadcasts', async () => {
		let dbCalls = 0;
		const loader = async () => {
			dbCalls += 1;
			return [{ id: 'p-1', name: 'Getas', stock: 20 - dbCalls, price: 35000 }];
		};

		await getCachedPosCatalog(loader, { now: 1000 });
		expect(getPosCatalogCacheStats().hasCache).toBe(true);

		broadcastRealtimeEvent({
			type: 'STOCK_CHANGED',
			data: { timestamp: new Date().toISOString(), items: [{ productId: 'p-1', newBalance: 18 }] }
		});
		expect(getPosCatalogCacheStats().hasCache).toBe(false);

		const afterStockChange = await getCachedPosCatalog(loader, { now: 1100 });
		expect(dbCalls).toBe(2);
		expect(afterStockChange.cacheHit).toBe(false);

		broadcastRealtimeEvent({
			type: 'TRANSACTION_COMPLETED',
			data: { timestamp: new Date().toISOString(), receiptNumber: 'RCPT-001' }
		});
		expect(getPosCatalogCacheStats().hasCache).toBe(false);
	});
});

describe('POS Quick Catalog Client State & Instant Render Helpers', () => {
	it('skips background refresh when data is fresh and clean, refreshes when stale or dirty', () => {
		expect(
			shouldBackgroundRefreshCatalog({
				productCount: 120,
				lastFetchedAt: 10_000,
				dirty: false,
				now: 15_000,
				staleMs: POS_CATALOG_STALE_MS
			})
		).toBe(false);

		expect(
			shouldBackgroundRefreshCatalog({
				productCount: 120,
				lastFetchedAt: 10_000,
				dirty: true,
				now: 11_000
			})
		).toBe(true);

		expect(
			shouldBackgroundRefreshCatalog({
				productCount: 120,
				lastFetchedAt: 10_000,
				dirty: false,
				now: 26_000,
				staleMs: POS_CATALOG_STALE_MS
			})
		).toBe(true);

		expect(
			shouldBackgroundRefreshCatalog({
				productCount: 0,
				lastFetchedAt: 10_000,
				dirty: false,
				now: 10_000
			})
		).toBe(true);
	});

	it('filters by name, barcode, SKU, and category and slices initial render cleanly', () => {
		expect(filterQuickCatalogProducts(sampleProducts, 'obor biru')).toHaveLength(1);
		expect(filterQuickCatalogProducts(sampleProducts, '700101')).toHaveLength(1);
		expect(filterQuickCatalogProducts(sampleProducts, 'SKU-002')).toHaveLength(1);
		expect(filterQuickCatalogProducts(sampleProducts, 'kemplang')).toHaveLength(60);

		const initialSlice = sliceVisibleCatalogProducts(sampleProducts, '', POS_CATALOG_INITIAL_VISIBLE);
		expect(initialSlice.items).toHaveLength(POS_CATALOG_INITIAL_VISIBLE);
		expect(initialSlice.hasMore).toBe(true);
		expect(initialSlice.remainingCount).toBe(40);

		const searchSlice = sliceVisibleCatalogProducts(sampleProducts, 'produk', POS_CATALOG_INITIAL_VISIBLE);
		expect(searchSlice.items).toHaveLength(120);
		expect(searchSlice.hasMore).toBe(false);
	});

	it('patches SSE stock changes and deducts local checkout stock in RAM without clearing catalog', () => {
		const patched = applyStockPatchesToCatalog(sampleProducts.slice(0, 3), [
			{ productId: 'prod-1', newBalance: 14, price: 38000 }
		]);
		expect(patched.changed).toBe(true);
		expect(patched.hasUnknownProduct).toBe(false);
		expect(patched.products[0].stock).toBe(14);
		expect(patched.products[0].price).toBe(38000);

		const deducted = deductCatalogStockInMemory(patched.products, [{ productId: 'prod-1', baseQty: 3 }]);
		expect(deducted[0].stock).toBe(11);

		const unknownPatch = applyStockPatchesToCatalog(deducted, [{ productId: 'prod-999', newBalance: 5 }]);
		expect(unknownPatch.hasUnknownProduct).toBe(true);
	});

	it('serializes and hydrates catalog snapshots safely via sessionStorage', () => {
		const store = new Map<string, string>();
		const mockStorage = {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => {
				store.set(k, v);
			}
		};

		writeCatalogSnapshot(sampleProducts.slice(0, 4), mockStorage, 123456);
		const restored = readCatalogSnapshot(mockStorage);
		expect(restored).not.toBeNull();
		expect(restored?.products).toHaveLength(4);
		expect(restored?.updatedAt).toBe(123456);
	});
});
