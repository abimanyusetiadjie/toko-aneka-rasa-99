import { query } from '$lib/server/db';
import {
	getCachedPosCatalog,
	invalidatePosCatalogCache,
	type CachedPosCatalogProduct
} from '$lib/server/pos-catalog-cache';

const BASE_POS_CATALOG_SELECT = `
	SELECT 
		p.id, p.sku, p.name, p.category_id, p.stock, p.unit as base_unit,
		COALESCE(NULLIF(pu.price, 0), p.price, 0) as price,
		COALESCE(p.barcode, pu.barcode, p.sku) as barcode,
		COALESCE(pu.id, p.id) as unit_id,
		COALESCE(pu.unit_name, p.unit, 'Pcs') as unit_name,
		c.name as category_name
	FROM products p
	LEFT JOIN categories c ON p.category_id = c.id
	LEFT JOIN LATERAL (
		SELECT id, unit_name, price, barcode
		FROM product_units
		WHERE product_id = p.id AND (conversion_factor = 1 OR conversion_factor IS NULL)
		ORDER BY CASE WHEN price > 0 THEN 1 ELSE 2 END, created_at DESC
		LIMIT 1
	) pu ON true
	WHERE (p.is_active = true OR p.is_active IS NULL)
`;

export async function loadPosCatalogProducts(options?: {
	search?: string;
	forceFresh?: boolean;
}): Promise<{ products: CachedPosCatalogProduct[]; cacheHit: boolean }> {
	const search = options?.search?.trim() || '';
	const forceFresh = Boolean(options?.forceFresh);

	if (!search) {
		if (forceFresh) {
			invalidatePosCatalogCache();
		}
		const { products, cacheHit } = await getCachedPosCatalog(async () => {
			const rows = await query<CachedPosCatalogProduct>(
				`${BASE_POS_CATALOG_SELECT} ORDER BY p.name ASC LIMIT 1000`,
				[]
			);
			return rows || [];
		});
		return { products, cacheHit };
	}

	const clean = search.toUpperCase().replace(/^SKU-?/i, '').replace(/[^A-Z0-9]/g, '');
	const sql = `${BASE_POS_CATALOG_SELECT} AND (
		p.name ILIKE $1 
		OR p.sku ILIKE $1 
		OR pu.barcode ILIKE $1 
		OR p.barcode ILIKE $1
		OR REPLACE(REPLACE(UPPER(p.sku), 'SKU-', ''), '-', '') ILIKE $2
		OR REPLACE(REPLACE(UPPER(pu.barcode), 'SKU-', ''), '-', '') ILIKE $2
		OR REPLACE(REPLACE(UPPER(p.barcode), 'SKU-', ''), '-', '') ILIKE $2
	) ORDER BY p.name ASC LIMIT 1000`;

	const rows = await query<CachedPosCatalogProduct>(sql, [`%${search}%`, `%${clean || search}%`]);
	return { products: rows || [], cacheHit: false };
}
