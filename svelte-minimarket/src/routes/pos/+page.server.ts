import type { PageServerLoad } from './$types';
import { loadPosCatalogProducts } from '$lib/server/pos-catalog-loader';

export const load: PageServerLoad = async ({ setHeaders }) => {
	setHeaders({
		'cache-control': 'private, no-cache, no-store, must-revalidate'
	});

	try {
		const { products } = await loadPosCatalogProducts();
		return {
			initialCatalog: products,
			initialCatalogFetchedAt: Date.now()
		};
	} catch {
		return {
			initialCatalog: [],
			initialCatalogFetchedAt: 0
		};
	}
};
