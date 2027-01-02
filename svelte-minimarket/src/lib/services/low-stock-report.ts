import type { Category, Product } from '$lib/types';

export const LOW_STOCK_DEFAULT_MAX = 5;
export const UNCATEGORIZED_KEY = '__UNCATEGORIZED__';
export const UNCATEGORIZED_LABEL = 'Tanpa Kategori / Umum';

export interface LowStockThresholdPreset {
	id: 'lte5' | 'zero' | 'lt5' | 'lte10';
	label: string;
	shortLabel: string;
	maxStock: number;
}

export const LOW_STOCK_THRESHOLD_PRESETS: readonly LowStockThresholdPreset[] = [
	{ id: 'lte5', label: 'Stok ≤ 5 (0–5)', shortLabel: 'Stok ≤ 5', maxStock: 5 },
	{ id: 'zero', label: 'Habis Saja (0)', shortLabel: 'Stok Habis (0)', maxStock: 0 },
	{ id: 'lt5', label: 'Di Bawah 5 (0–4)', shortLabel: 'Stok < 5', maxStock: 4 },
	{ id: 'lte10', label: 'Stok ≤ 10 (0–10)', shortLabel: 'Stok ≤ 10', maxStock: 10 }
];

export interface LowStockItem {
	id: string;
	name: string;
	barcode: string;
	sku: string;
	categoryKey: string;
	categoryName: string;
	stock: number;
	unit: string;
	baseHpp: number;
	sellingPrice: number;
	isOutOfStock: boolean;
}

export interface LowStockCategoryGroup {
	categoryKey: string;
	categoryName: string;
	totalItems: number;
	outOfStockCount: number;
	lowOnlyCount: number;
	items: LowStockItem[];
}

export interface LowStockReportSummary {
	totalItems: number;
	outOfStockCount: number;
	lowOnlyCount: number;
	categoryCount: number;
	safeCategoryCount: number;
}

export interface LowStockReportResult {
	maxStock: number;
	groups: LowStockCategoryGroup[];
	summary: LowStockReportSummary;
}

export function normalizeStockValue(raw: unknown): number {
	const num = Number(raw);
	if (!Number.isFinite(num)) return 0;
	return num;
}

export function isLowStockProduct(product: Pick<Product, 'stock'>, maxStock = LOW_STOCK_DEFAULT_MAX): boolean {
	return normalizeStockValue(product.stock) <= maxStock;
}

export function getProductCategoryKey(product: Pick<Product, 'category_id'>): string {
	const raw = product.category_id;
	if (raw === null || raw === undefined) return UNCATEGORIZED_KEY;
	const str = String(raw).trim();
	return str.length > 0 ? str : UNCATEGORIZED_KEY;
}

/**
 * Mengelompokkan produk dengan stok <= maxStock berdasarkan kategori.
 * Di dalam setiap kategori, produk diurutkan dari stok terkecil (0 / HABIS paling atas),
 * kemudian urut abjad nama produk (locale id-ID).
 */
export function buildLowStockReport(
	products: Product[],
	categories: Category[] = [],
	options?: {
		maxStock?: number;
		selectedCategoryKeys?: string[];
		includeHpp?: boolean;
	}
): LowStockReportResult {
	const maxStock =
		options?.maxStock !== undefined && Number.isFinite(options.maxStock)
			? Math.max(0, Math.floor(options.maxStock))
			: LOW_STOCK_DEFAULT_MAX;

	const includeHpp = Boolean(options?.includeHpp);

	const categoryNameMap = new Map<string, string>();
	for (const cat of categories || []) {
		if (cat && cat.id !== null && cat.id !== undefined) {
			const key = String(cat.id).trim();
			const name = String(cat.name || '').trim();
			if (key && name) {
				categoryNameMap.set(key, name);
			}
		}
	}

	const groupMap = new Map<string, LowStockCategoryGroup>();

	for (const p of products || []) {
		const stock = normalizeStockValue(p.stock);
		if (stock > maxStock) continue;

		const categoryKey = getProductCategoryKey(p);
		const rawName = String(p.category_name || '').trim();
		const resolvedCategoryName =
			categoryNameMap.get(categoryKey) ||
			rawName ||
			UNCATEGORIZED_LABEL;

		const finalKey =
			categoryKey === UNCATEGORIZED_KEY && rawName
				? `NAME:${rawName.toUpperCase()}`
				: categoryKey;

		let group = groupMap.get(finalKey);
		if (!group) {
			group = {
				categoryKey: finalKey,
				categoryName: resolvedCategoryName,
				totalItems: 0,
				outOfStockCount: 0,
				lowOnlyCount: 0,
				items: []
			};
			groupMap.set(finalKey, group);
		}

		const isOutOfStock = stock <= 0;
		const item: LowStockItem = {
			id: String(p.id),
			name: String(p.name || '-').trim(),
			barcode: String(p.barcode || p.sku || '-').trim(),
			sku: String(p.sku || '').trim(),
			categoryKey: finalKey,
			categoryName: resolvedCategoryName,
			stock,
			unit: String(p.base_unit || p.unit || 'Pcs').trim() || 'Pcs',
			baseHpp: includeHpp ? Math.max(0, Number(p.base_hpp || 0)) : 0,
			sellingPrice: Math.max(0, Number(p.selling_price || p.price || 0)),
			isOutOfStock
		};

		group.items.push(item);
		group.totalItems += 1;
		if (isOutOfStock) {
			group.outOfStockCount += 1;
		} else {
			group.lowOnlyCount += 1;
		}
	}

	const allGroups = Array.from(groupMap.values())
		.map((g) => ({
			...g,
			items: [...g.items].sort((a, b) => {
				if (a.stock !== b.stock) return a.stock - b.stock;
				return a.name.localeCompare(b.name, 'id', { sensitivity: 'base' });
			})
		}))
		.sort((a, b) => {
			const aUncat = a.categoryKey === UNCATEGORIZED_KEY;
			const bUncat = b.categoryKey === UNCATEGORIZED_KEY;
			if (aUncat !== bUncat) return aUncat ? 1 : -1;
			return a.categoryName.localeCompare(b.categoryName, 'id', { sensitivity: 'base' });
		});

	const selectedKeys =
		options?.selectedCategoryKeys && options.selectedCategoryKeys.length > 0
			? new Set(options.selectedCategoryKeys)
			: null;

	const filteredGroups = selectedKeys
		? allGroups.filter((g) => selectedKeys.has(g.categoryKey))
		: allGroups;

	let totalItems = 0;
	let outOfStockCount = 0;
	let lowOnlyCount = 0;
	for (const g of filteredGroups) {
		totalItems += g.totalItems;
		outOfStockCount += g.outOfStockCount;
		lowOnlyCount += g.lowOnlyCount;
	}

	const totalMasterCategories = new Set(
		(categories || [])
			.filter((c) => c && c.id !== null && c.id !== undefined)
			.map((c) => String(c.id).trim())
	).size;

	const safeCategoryCount = Math.max(0, totalMasterCategories - allGroups.filter((g) => categoryNameMap.has(g.categoryKey)).length);

	return {
		maxStock,
		groups: filteredGroups,
		summary: {
			totalItems,
			outOfStockCount,
			lowOnlyCount,
			categoryCount: filteredGroups.length,
			safeCategoryCount
		}
	};
}

export function formatLowStockThresholdLabel(maxStock: number): string {
	if (maxStock <= 0) return 'Stok Habis (0)';
	return `Stok ≤ ${maxStock} (0–${maxStock})`;
}

/**
 * Menghasilkan ringkasan teks rapi untuk langsung ditempel ke WhatsApp (Supplier / Owner).
 * Sengaja tidak mencantumkan HPP/Modal agar aman jika diteruskan langsung ke supplier.
 */
export function formatLowStockWhatsAppText(
	report: LowStockReportResult,
	options?: {
		storeName?: string;
		printedBy?: string;
		printedAtText?: string;
	}
): string {
	const storeName = options?.storeName || 'TOKO ANEKA RASA 99';
	const printedAtText =
		options?.printedAtText ||
		new Date().toLocaleString('id-ID', {
			day: '2-digit',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
			hour12: false,
			timeZone: 'Asia/Jakarta'
		}) + ' WIB';

	const lines: string[] = [
		`*DAFTAR STOK MENIPIS / RESTOCK*`,
		`*${storeName}*`,
		`Filter: ${formatLowStockThresholdLabel(report.maxStock)}`,
		`Tanggal: ${printedAtText}`
	];

	if (options?.printedBy) {
		lines.push(`Dicek oleh: ${options.printedBy}`);
	}

	lines.push(
		`Ringkasan: *${report.summary.totalItems} barang* (${report.summary.outOfStockCount} HABIS, ${report.summary.lowOnlyCount} menipis) di *${report.summary.categoryCount} kategori*`
	);

	if (report.groups.length === 0) {
		lines.push('', 'Semua stok pada kategori terpilih dalam kondisi aman.');
		return lines.join('\n');
	}

	for (const group of report.groups) {
		const habisTag = group.outOfStockCount > 0 ? ` | ${group.outOfStockCount} Habis` : '';
		lines.push('', `*[${group.categoryName.toUpperCase()}]* (${group.totalItems} item${habisTag})`);
		group.items.forEach((item, idx) => {
			const stockLabel = item.isOutOfStock ? '*HABIS (0)*' : `Sisa ${item.stock} ${item.unit}`;
			lines.push(`${idx + 1}. ${item.name} — ${stockLabel}`);
		});
	}

	lines.push('', '_Mohon dicek fisik rak & jadwalkan restock. Terima kasih._');
	return lines.join('\n');
}
