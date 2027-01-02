import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { loadPosCatalogProducts } from '$lib/server/pos-catalog-loader';

export const GET: RequestHandler = async ({ url, setHeaders }) => {
	setHeaders({
		'cache-control': 'private, no-cache, no-store, must-revalidate'
	});
	const search = url.searchParams.get('q')?.trim() || '';
	const forceFresh = url.searchParams.get('fresh') === '1';

	try {
		const { products, cacheHit } = await loadPosCatalogProducts({ search, forceFresh });
		if (!search) {
			setHeaders({
				'x-catalog-cache': cacheHit ? 'HIT' : 'MISS'
			});
		}
		return json({ products });
	} catch {
		return json({ products: [], error: true }, { status: 503 });
	}
};
