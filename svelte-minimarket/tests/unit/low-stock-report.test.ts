import { describe, it, expect } from 'vitest';
import type { Category, Product } from '$lib/types';
import {
	LOW_STOCK_DEFAULT_MAX,
	UNCATEGORIZED_KEY,
	UNCATEGORIZED_LABEL,
	buildLowStockReport,
	formatLowStockWhatsAppText,
	isLowStockProduct
} from '$lib/services/low-stock-report';

const sampleCategories: Category[] = [
	{ id: 'cat-getas', name: 'Getas Bangka' },
	{ id: 'cat-kerupuk', name: 'Kerupuk Mentah' },
	{ id: 'cat-kopi', name: 'Kopi Bangka' },
	{ id: 'cat-aman', name: 'Terasi & Bumbu' }
];

const sampleProducts: Product[] = [
	{
		id: 'p1',
		sku: 'SKU-1',
		name: 'Getas Obor Biru Bulat 250g',
		category_id: 'cat-getas',
		category_name: 'Getas Bangka',
		base_unit: 'Pcs',
		base_hpp: 18000,
		selling_price: 25000,
		stock: 5, // stok 5 wajib termasuk <= 5!
		barcode: '100001'
	},
	{
		id: 'p2',
		sku: 'SKU-2',
		name: 'Getas Lonceng Mas 250g',
		category_id: 'cat-getas',
		category_name: 'Getas Bangka',
		base_unit: 'Pcs',
		base_hpp: 17000,
		selling_price: 24000,
		stock: 0, // habis -> harus tampil paling atas di kategori Getas
		barcode: '100002'
	},
	{
		id: 'p3',
		sku: 'SKU-3',
		name: 'Getas Obor Merah 250g',
		category_id: 'cat-getas',
		category_name: 'Getas Bangka',
		base_unit: 'Pcs',
		base_hpp: 19000,
		selling_price: 26000,
		stock: 2,
		barcode: '100003'
	},
	{
		id: 'p4',
		sku: 'SKU-4',
		name: 'Getas Aman Banyak',
		category_id: 'cat-getas',
		category_name: 'Getas Bangka',
		base_unit: 'Pcs',
		base_hpp: 15000,
		selling_price: 22000,
		stock: 6, // > 5 -> tidak boleh masuk default <= 5
		barcode: '100004'
	},
	{
		id: 'p5',
		sku: 'SKU-5',
		name: 'Kerupuk Mawar Putih 1kg',
		category_id: 'cat-kerupuk',
		category_name: 'Kerupuk Mentah',
		base_unit: 'Ball',
		base_hpp: 32000,
		selling_price: 42000,
		stock: 0,
		barcode: '200001'
	},
	{
		id: 'p6',
		sku: 'SKU-6',
		name: 'Kerupuk Bawang Bibir 500g',
		category_id: 'cat-kerupuk',
		category_name: 'Kerupuk Mentah',
		base_unit: 'Pcs',
		base_hpp: 14000,
		selling_price: 20000,
		stock: 4,
		barcode: '200002'
	},
	{
		id: 'p7',
		sku: 'SKU-7',
		name: 'Terasi AB 500g',
		category_id: 'cat-aman',
		category_name: 'Terasi & Bumbu',
		base_unit: 'Pcs',
		base_hpp: 25000,
		selling_price: 35000,
		stock: 15, // kategori aman -> tidak muncul di report
		barcode: '300001'
	},
	{
		id: 'p8',
		sku: 'SKU-8',
		name: 'Produk Baru Tanpa Kategori',
		category_id: '',
		category_name: '',
		base_unit: 'Pcs',
		base_hpp: 9000,
		selling_price: 12000,
		stock: 1,
		barcode: '900001'
	}
];

describe('low-stock-report service', () => {
	it('memasukkan stok angka 5 secara inklusif pada batas default <= 5', () => {
		expect(LOW_STOCK_DEFAULT_MAX).toBe(5);
		expect(isLowStockProduct({ stock: 0 })).toBe(true);
		expect(isLowStockProduct({ stock: 5 })).toBe(true);
		expect(isLowStockProduct({ stock: 6 })).toBe(false);
		expect(isLowStockProduct({ stock: -1 })).toBe(true);
	});

	it('mengelompokkan produk per kategori, mengurutkan stok 0 paling atas, dan menaruh tanpa kategori di akhir', () => {
		const report = buildLowStockReport(sampleProducts, sampleCategories);

		// Kategori aman (Terasi & Bumbu) dan Kopi (tanpa produk) tidak boleh muncul
		expect(report.groups.map((g) => g.categoryName)).toEqual([
			'Getas Bangka',
			'Kerupuk Mentah',
			UNCATEGORIZED_LABEL
		]);

		// Di dalam Getas Bangka: 0 -> 2 -> 5 (p4 stok 6 tidak masuk)
		const getas = report.groups[0];
		expect(getas.totalItems).toBe(3);
		expect(getas.outOfStockCount).toBe(1);
		expect(getas.lowOnlyCount).toBe(2);
		expect(getas.items.map((i) => i.stock)).toEqual([0, 2, 5]);
		expect(getas.items[0].name).toBe('Getas Lonceng Mas 250g');
		expect(getas.items[0].isOutOfStock).toBe(true);
		expect(getas.items[2].stock).toBe(5);

		// Summary total: 3 + 2 + 1 = 6 item, 2 habis (p2 & p5), 4 menipis
		expect(report.summary.totalItems).toBe(6);
		expect(report.summary.outOfStockCount).toBe(2);
		expect(report.summary.lowOnlyCount).toBe(4);
		expect(report.summary.categoryCount).toBe(3);
		expect(report.summary.safeCategoryCount).toBe(2); // Kopi Bangka + Terasi & Bumbu
	});

	it('mendukung filter kategori terpilih (1 atau beberapa kategori saja)', () => {
		const onlyKerupuk = buildLowStockReport(sampleProducts, sampleCategories, {
			selectedCategoryKeys: ['cat-kerupuk']
		});
		expect(onlyKerupuk.groups).toHaveLength(1);
		expect(onlyKerupuk.groups[0].categoryName).toBe('Kerupuk Mentah');
		expect(onlyKerupuk.summary.totalItems).toBe(2);
		expect(onlyKerupuk.summary.outOfStockCount).toBe(1);

		const uncategorizedOnly = buildLowStockReport(sampleProducts, sampleCategories, {
			selectedCategoryKeys: [UNCATEGORIZED_KEY]
		});
		expect(uncategorizedOnly.groups).toHaveLength(1);
		expect(uncategorizedOnly.groups[0].items[0].name).toBe('Produk Baru Tanpa Kategori');
	});

	it('menjaga keamanan RBAC: baseHpp = 0 saat includeHpp false dan terisi saat includeHpp true (Owner)', () => {
		const kasirReport = buildLowStockReport(sampleProducts, sampleCategories, {
			includeHpp: false
		});
		for (const g of kasirReport.groups) {
			for (const item of g.items) {
				expect(item.baseHpp).toBe(0);
			}
		}

		const ownerReport = buildLowStockReport(sampleProducts, sampleCategories, {
			includeHpp: true
		});
		const getasFirst = ownerReport.groups[0].items[0];
		expect(getasFirst.baseHpp).toBe(17000);
	});

	it('mendukung preset batas stok lain seperti Habis (0) dan Di Bawah 5 (0-4)', () => {
		const onlyZero = buildLowStockReport(sampleProducts, sampleCategories, { maxStock: 0 });
		expect(onlyZero.summary.totalItems).toBe(2);
		expect(onlyZero.summary.outOfStockCount).toBe(2);

		const underFiveStrict = buildLowStockReport(sampleProducts, sampleCategories, { maxStock: 4 });
		// p1 (stok 5) tidak masuk saat maxStock = 4
		expect(underFiveStrict.summary.totalItems).toBe(5);
	});

	it('menghasilkan format teks WhatsApp per kategori yang rapi tanpa membocorkan HPP', () => {
		const report = buildLowStockReport(sampleProducts, sampleCategories, {
			includeHpp: true,
			selectedCategoryKeys: ['cat-getas']
		});

		const waText = formatLowStockWhatsAppText(report, {
			printedBy: 'Hendra (Owner)',
			printedAtText: '02 Jan 2027 14:15 WIB'
		});

		expect(waText).toContain('*DAFTAR STOK MENIPIS / RESTOCK*');
		expect(waText).toContain('*[GETAS BANGKA]* (3 item | 1 Habis)');
		expect(waText).toContain('1. Getas Lonceng Mas 250g — *HABIS (0)*');
		expect(waText).toContain('3. Getas Obor Biru Bulat 250g — Sisa 5 Pcs');
		expect(waText).toContain('Dicek oleh: Hendra (Owner)');
		// Tidak boleh membocorkan angka HPP ke pesan WA supplier
		expect(waText).not.toContain('17.000');
		expect(waText).not.toContain('17000');
	});
});
