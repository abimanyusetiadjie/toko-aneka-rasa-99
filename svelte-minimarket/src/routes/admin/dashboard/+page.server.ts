import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { query, getDbRecentShifts } from '$lib/server/db';
import type { SystemInventorySummary } from '$lib/services/dashboard-bi';

const EMPTY_INVENTORY_SUMMARY: SystemInventorySummary = {
	total_sku: 0,
	total_qty: 0,
	ready_sku: 0,
	low_stock_sku: 0,
	out_of_stock_sku: 0,
	total_stock_hpp_value: 0,
	total_stock_retail_value: 0,
	categories: []
};

export const load: PageServerLoad = async ({ locals, url, setHeaders }) => {
	setHeaders({
		'cache-control': 'private, no-cache, no-store, must-revalidate'
	});
	// Role RBAC: Khusus Owner (role_id === 1)
	if (!locals.user || locals.user.role_id !== 1) {
		throw redirect(303, '/admin/inventory');
	}

	const period = url.searchParams.get('period') || 'daily'; // 'daily' | 'weekly' | 'monthly' | 'all' | 'custom'
	const dateFrom = url.searchParams.get('from') || '';
	const dateTo = url.searchParams.get('to') || '';

	let txFilterSql = '';
	let shopeeFilterSql = '';
	let rawDateFilter = '';

	if (period === 'daily') {
		txFilterSql = 'AND t.created_at >= CURRENT_DATE';
		shopeeFilterSql = 'AND created_at >= CURRENT_DATE';
		rawDateFilter = 'AND created_at >= CURRENT_DATE';
	} else if (period === 'weekly') {
		txFilterSql = "AND t.created_at >= NOW() - INTERVAL '7 days'";
		shopeeFilterSql = "AND created_at >= NOW() - INTERVAL '7 days'";
		rawDateFilter = "AND created_at >= NOW() - INTERVAL '7 days'";
	} else if (period === 'monthly') {
		txFilterSql = "AND t.created_at >= DATE_TRUNC('month', NOW())";
		shopeeFilterSql = "AND created_at >= DATE_TRUNC('month', NOW())";
		rawDateFilter = "AND created_at >= DATE_TRUNC('month', NOW())";
	} else if (period === 'custom' && dateFrom) {
		const safeFrom = dateFrom.replace(/[^0-9-]/g, '');
		const safeTo = dateTo ? dateTo.replace(/[^0-9-]/g, '') : new Date().toISOString().slice(0, 10);
		txFilterSql = `AND t.created_at >= '${safeFrom}'::date AND t.created_at < ('${safeTo}'::date + INTERVAL '1 day')`;
		shopeeFilterSql = `AND created_at >= '${safeFrom}'::date AND created_at < ('${safeTo}'::date + INTERVAL '1 day')`;
		rawDateFilter = `AND created_at >= '${safeFrom}'::date AND created_at < ('${safeTo}'::date + INTERVAL '1 day')`;
	}

	try {
		// Jalankan seluruh query BI esensial secara paralel
		const [
			posRows,
			shopeeRows,
			cogsRows,
			shopeeCogsRows,
			txListRows,
			shopeeOrderListRows,
			topProductRows,
			slowProductRows,
			inventoryTotalsRows,
			inventoryCategoryRows,
			paymentMethodRows
		] = await Promise.all([
			// 1. POS Offline Revenue & Count (hanya transaksi COMPLETED)
			query(`
				SELECT 
					COALESCE(SUM(total_amount), 0)::float as pos_revenue,
					COUNT(id)::int as pos_count
				FROM transactions
				WHERE status = 'COMPLETED' AND (channel = 'POS' OR channel IS NULL) ${rawDateFilter}
			`),
			// 2. Shopee Marketplace Revenue & Count
			query(`
				SELECT 
					COALESCE(SUM(total_amount), 0)::float as shopee_revenue,
					COUNT(id)::int as shopee_count,
					COUNT(CASE WHEN order_status = 'READY_TO_SHIP' THEN 1 END)::int as ready_to_ship_count
				FROM shopee_orders
				WHERE order_status != 'CANCELLED' ${shopeeFilterSql}
			`),
			// 3. POS COGS (Konsisten dengan rincian detail struk)
			query(`
				SELECT 
					COALESCE(SUM(
						td.qty * COALESCE(td.conversion_factor, 1) * COALESCE(NULLIF(td.cost_price_snapshot, 0), NULLIF(p.base_hpp, 0), p.cost_price, 0)
					), 0)::float as total_cogs
				FROM transaction_details td
				JOIN products p ON td.product_id = p.id
				JOIN transactions t ON td.transaction_id = t.id
				WHERE t.status = 'COMPLETED' ${txFilterSql}
			`),
			// 4. Shopee COGS (via stock movements)
			query(`
				SELECT COALESCE(SUM(ABS(qty_base_change) * COALESCE(unit_cost_snapshot, 0)), 0)::float as shopee_cogs
				FROM stock_movements 
				WHERE reference_type = 'SHOPEE_ORDER' ${rawDateFilter}
			`),
			// 5. Rincian Transaksi POS & Riwayat Struk (lengkap item count, qty, metode & ref, status)
			query(`
				SELECT 
					t.id,
					t.receipt_number,
					t.created_at,
					COALESCE(t.channel, 'POS') as channel,
					COALESCE(t.status, 'COMPLETED') as status,
					COALESCE(t.payment_method, 'CASH') as payment_method,
					COALESCE(t.payment_reference, '') as payment_reference,
					COALESCE(t.subtotal_amount, t.total_amount)::float as subtotal_amount,
					COALESCE(t.discount_amount, 0)::float as discount_amount,
					COALESCE(t.total_amount, 0)::float as total_amount,
					COALESCE(u.full_name, u.username, 'Kasir') as cashier_name,
					COALESCE(m.name, 'Umum (Non-Member)') as customer_name,
					COUNT(td.id)::int AS item_types_count,
					COALESCE(SUM(td.qty), 0)::int AS total_qty,
					COALESCE(SUM(
						td.qty * COALESCE(td.conversion_factor, 1) * COALESCE(NULLIF(td.cost_price_snapshot, 0), NULLIF(p.base_hpp, 0), p.cost_price, 0)
					), 0)::float as cogs,
					(t.total_amount - COALESCE(SUM(
						td.qty * COALESCE(td.conversion_factor, 1) * COALESCE(NULLIF(td.cost_price_snapshot, 0), NULLIF(p.base_hpp, 0), p.cost_price, 0)
					), 0))::float as gross_profit,
					(
						SELECT STRING_AGG(DISTINCT NULLIF(TRIM(tp.payment_reference), ''), ', ')
						FROM transaction_payments tp
						WHERE tp.transaction_id = t.id
					) AS payment_ref_summary,
					(
						SELECT COUNT(*)::int
						FROM transaction_payments tp
						WHERE tp.transaction_id = t.id
					) AS payment_count
				FROM transactions t
				LEFT JOIN users u ON t.user_id = u.id
				LEFT JOIN members m ON t.member_id = m.id
				LEFT JOIN transaction_details td ON td.transaction_id = t.id
				LEFT JOIN products p ON td.product_id = p.id
				WHERE t.status IN ('COMPLETED', 'VOID') ${txFilterSql}
				GROUP BY t.id, u.full_name, u.username, m.name
				ORDER BY t.created_at DESC
				LIMIT 100
			`),
			// 5b. Riwayat Pesanan Shopee untuk tab Shopee & Semua pada tabel Transaksi Terkini
			query(`
				SELECT
					so.id,
					so.order_sn,
					COALESCE(so.buyer_username, 'Pembeli Shopee') AS buyer_username,
					COALESCE(so.order_status, 'COMPLETED') AS order_status,
					COALESCE(so.shipping_carrier, '') AS shipping_carrier,
					COALESCE(so.tracking_number, '') AS tracking_number,
					COALESCE(so.total_amount, 0)::float AS total_amount,
					so.items,
					COALESCE(so.shopee_created_at, so.created_at) AS created_at,
					(
						SELECT COALESCE(SUM(ABS(sm.qty_base_change) * COALESCE(sm.unit_cost_snapshot, 0)), 0)::float
						FROM stock_movements sm
						WHERE sm.reference_type = 'SHOPEE_ORDER'
						  AND (sm.reference_id = so.id OR sm.notes ILIKE '%' || so.order_sn || '%')
					) AS cogs
				FROM shopee_orders so
				WHERE so.order_status IS NOT NULL ${shopeeFilterSql.replaceAll('created_at', 'so.created_at')}
				ORDER BY so.created_at DESC
				LIMIT 50
			`),
			// 6. Top 5 Best Sellers
			query(`
				SELECT 
					p.name as product_name,
					c.name as category_name,
					COALESCE(SUM(td.qty), 0)::int as qty_sold,
					COALESCE(SUM(td.subtotal), 0)::float as total_sales
				FROM transaction_details td
				JOIN products p ON td.product_id = p.id
				JOIN categories c ON p.category_id = c.id
				JOIN transactions t ON td.transaction_id = t.id
				WHERE t.status = 'COMPLETED' ${txFilterSql}
				GROUP BY p.name, c.name
				ORDER BY total_sales DESC
				LIMIT 5
			`),
			// 7. Slow Moving / Dead Stock Alert (Tepat 5 produk)
			query(`
				SELECT 
					p.name as product_name,
					p.stock,
					COALESCE(p.price, 0)::float as price,
					MAX(t.created_at) as last_sold_at,
					COALESCE(SUM(td.qty), 0)::int as qty_sold_period
				FROM products p
				LEFT JOIN transaction_details td ON p.id = td.product_id
				LEFT JOIN transactions t ON td.transaction_id = t.id AND t.status = 'COMPLETED' ${txFilterSql}
				WHERE p.is_active = true
				GROUP BY p.id, p.name, p.stock
				ORDER BY qty_sold_period ASC, p.stock DESC
				LIMIT 5
			`),
			// 8. Total Kuantitas Barang Seluruhnya di Sistem (Pengganti Grafik Tren Penjualan Harian)
			query(`
				SELECT
					COUNT(id)::int AS total_sku,
					COALESCE(SUM(GREATEST(stock, 0)), 0)::int AS total_qty,
					COUNT(CASE WHEN stock > 5 THEN 1 END)::int AS ready_sku,
					COUNT(CASE WHEN stock > 0 AND stock <= 5 THEN 1 END)::int AS low_stock_sku,
					COUNT(CASE WHEN stock <= 0 THEN 1 END)::int AS out_of_stock_sku,
					COALESCE(SUM(GREATEST(stock, 0) * COALESCE(NULLIF(base_hpp, 0), cost_price, 0)), 0)::float AS total_stock_hpp_value,
					COALESCE(SUM(GREATEST(stock, 0) * COALESCE(price, 0)), 0)::float AS total_stock_retail_value
				FROM products
				WHERE is_active = true
			`),
			// 9. Sebaran Kuantitas Stok Barang per Kategori di Sistem
			query(`
				SELECT
					COALESCE(c.name, 'Lainnya') AS category_name,
					COUNT(p.id)::int AS sku_count,
					COALESCE(SUM(GREATEST(p.stock, 0)), 0)::int AS total_qty,
					COALESCE(SUM(GREATEST(p.stock, 0) * COALESCE(NULLIF(p.base_hpp, 0), p.cost_price, 0)), 0)::float AS stock_hpp_value
				FROM products p
				LEFT JOIN categories c ON p.category_id = c.id
				WHERE p.is_active = true
				GROUP BY COALESCE(c.name, 'Lainnya')
				ORDER BY total_qty DESC, category_name ASC
			`),
			// 10. Komposisi Metode Pembayaran (Cash, QRIS, dsb)
			query(`
				SELECT 
					COALESCE(t.payment_method, 'CASH') as method,
					COALESCE(SUM(t.total_amount), 0)::float as total_amount,
					COUNT(t.id)::int as tx_count
				FROM transactions t
				WHERE t.status = 'COMPLETED' ${txFilterSql}
				GROUP BY COALESCE(t.payment_method, 'CASH')
			`)
		]);

		const posData = (posRows as any)[0] || { pos_revenue: 0, pos_count: 0 };
		const shopeeData = (shopeeRows as any)[0] || {
			shopee_revenue: 0,
			shopee_count: 0,
			ready_to_ship_count: 0
		};
		const posCogsData = (cogsRows as any)[0] || { total_cogs: 0 };
		const shopeeCogsData = (shopeeCogsRows as any)[0] || { shopee_cogs: 0 };

		const posRevenue = Number(posData.pos_revenue) || 0;
		const posCount = Number(posData.pos_count) || 0;
		const posCogs = Number(posCogsData.total_cogs) || 0;
		const posProfit = posRevenue - posCogs;
		const posMargin = posRevenue > 0 ? Math.round((posProfit / posRevenue) * 1000) / 10 : 0;
		const posAvg = posCount > 0 ? Math.round(posRevenue / posCount) : 0;

		const shopeeRevenue = Number(shopeeData.shopee_revenue) || 0;
		const shopeeCount = Number(shopeeData.shopee_count) || 0;
		const shopeeReadyToShip = Number(shopeeData.ready_to_ship_count) || 0;
		const shopeeCogs = Number(shopeeCogsData.shopee_cogs) || 0;
		const shopeeProfit = shopeeRevenue - shopeeCogs;
		const shopeeMargin = shopeeRevenue > 0 ? Math.round((shopeeProfit / shopeeRevenue) * 1000) / 10 : 0;
		const shopeeAvg = shopeeCount > 0 ? Math.round(shopeeRevenue / shopeeCount) : 0;

		const totalTransactions = posCount + shopeeCount;
		const totalRevenue = posRevenue + shopeeRevenue;
		const totalCogs = posCogs + shopeeCogs;
		const grossProfit = totalRevenue - totalCogs;
		const grossProfitMargin = totalRevenue > 0 ? Math.round((grossProfit / totalRevenue) * 1000) / 10 : 0;
		const avgBasketSize = totalTransactions > 0 ? Math.round(totalRevenue / totalTransactions) : 0;

		// Gabungkan riwayat transaksi POS + Shopee secara rapi
		const normalizedPosTx = (txListRows || []).map((tx: any) => {
			const totalAmt = Number(tx.total_amount) || 0;
			const cogs = Number(tx.cogs) || 0;
			const status = String(tx.status || 'COMPLETED').toUpperCase();
			return {
				id: String(tx.id),
				receipt_number: String(tx.receipt_number || '-'),
				created_at:
					tx.created_at instanceof Date ? tx.created_at.toISOString() : String(tx.created_at),
				channel: String(tx.channel || 'POS').toUpperCase(),
				status,
				payment_method:
					Number(tx.payment_count || 0) > 1
						? 'SPLIT'
						: String(tx.payment_method || 'CASH').toUpperCase(),
				payment_reference: String(tx.payment_ref_summary || tx.payment_reference || '').trim(),
				subtotal_amount: Number(tx.subtotal_amount) || totalAmt,
				discount_amount: Number(tx.discount_amount) || 0,
				total_amount: totalAmt,
				cashier_name: String(tx.cashier_name || 'Kasir'),
				customer_name: String(tx.customer_name || 'Umum (Non-Member)'),
				item_types_count: Number(tx.item_types_count) || 0,
				total_qty: Number(tx.total_qty) || 0,
				cogs,
				gross_profit: totalAmt - cogs
			};
		});

		const seenReceipts = new Set(normalizedPosTx.map((t) => t.receipt_number));
		const normalizedShopeeTx = (shopeeOrderListRows || [])
			.filter((ord: any) => !seenReceipts.has(String(ord.order_sn || '')))
			.map((ord: any) => {
				let itemsArr: any[] = [];
				if (Array.isArray(ord.items)) itemsArr = ord.items;
				else if (typeof ord.items === 'string') {
					try {
						itemsArr = JSON.parse(ord.items);
					} catch {
						itemsArr = [];
					}
				}
				const totalQty = itemsArr.reduce(
					(s, it) => s + Number(it?.model_quantity_purchased ?? it?.qty ?? it?.quantity ?? 1),
					0
				);
				const totalAmt = Number(ord.total_amount) || 0;
				const cogs = Number(ord.cogs) || 0;
				const isCancelled = String(ord.order_status || '').toUpperCase() === 'CANCELLED';
				const ref = [ord.shipping_carrier, ord.tracking_number].filter(Boolean).join(' • ');

				return {
					id: String(ord.id),
					receipt_number: String(ord.order_sn || '-'),
					created_at:
						ord.created_at instanceof Date ? ord.created_at.toISOString() : String(ord.created_at),
					channel: 'SHOPEE',
					status: isCancelled ? 'VOID' : 'COMPLETED',
					payment_method: 'SHOPEEPAY',
					payment_reference: ref || String(ord.order_status || 'SHOPEE'),
					subtotal_amount: totalAmt,
					discount_amount: 0,
					total_amount: totalAmt,
					cashier_name: 'Shopee Auto',
					customer_name: String(ord.buyer_username || 'Pembeli Shopee'),
					item_types_count: itemsArr.length,
					total_qty: totalQty || itemsArr.length,
					cogs,
					gross_profit: totalAmt - cogs
				};
			});

		const recentTransactions = [...normalizedPosTx, ...normalizedShopeeTx].sort(
			(a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
		);

		// Pastikan Top Products selalu memiliki 5 produk terbaik
		let finalTopProducts = topProductRows || [];
		if (finalTopProducts.length < 5) {
			const allTimeTop = await query(`
				SELECT 
					p.name as product_name,
					c.name as category_name,
					COALESCE(SUM(td.qty), 0)::int as qty_sold,
					COALESCE(SUM(td.subtotal), 0)::float as total_sales
				FROM transaction_details td
				JOIN products p ON td.product_id = p.id
				JOIN categories c ON p.category_id = c.id
				JOIN transactions t ON td.transaction_id = t.id
				WHERE t.status = 'COMPLETED'
				GROUP BY p.name, c.name
				ORDER BY total_sales DESC
				LIMIT 5
			`);
			const existingNames = new Set(finalTopProducts.map((p: any) => p.product_name));
			for (const p of allTimeTop) {
				if (!existingNames.has(p.product_name) && finalTopProducts.length < 5) {
					finalTopProducts.push(p);
					existingNames.add(p.product_name);
				}
			}

			if (finalTopProducts.length < 5) {
				const catalogProducts = await query(`
					SELECT 
						p.name as product_name,
						c.name as category_name,
						1 as qty_sold,
						p.price::float as total_sales
					FROM products p
					JOIN categories c ON p.category_id = c.id
					WHERE p.is_active = true
					ORDER BY p.price DESC
					LIMIT 10
				`);
				for (const p of catalogProducts) {
					if (!existingNames.has(p.product_name) && finalTopProducts.length < 5) {
						finalTopProducts.push({
							product_name: p.product_name,
							category_name: p.category_name,
							qty_sold: 1,
							total_sales: Number(p.total_sales) || 0
						});
						existingNames.add(p.product_name);
					}
				}
			}
		}

		// Pastikan Slow Moving selalu tepat 5 produk
		const finalSlowMoving = (slowProductRows || []).slice(0, 5);

		// ==========================================
		// 📦 Visual 1: Total Kuantitas Barang Seluruhnya di Sistem
		// ==========================================
		const invRaw = (inventoryTotalsRows as any[])?.[0] || {};
		const inventorySummary: SystemInventorySummary = {
			total_sku: Number(invRaw.total_sku) || 0,
			total_qty: Number(invRaw.total_qty) || 0,
			ready_sku: Number(invRaw.ready_sku) || 0,
			low_stock_sku: Number(invRaw.low_stock_sku) || 0,
			out_of_stock_sku: Number(invRaw.out_of_stock_sku) || 0,
			total_stock_hpp_value: Math.round(Number(invRaw.total_stock_hpp_value) || 0),
			total_stock_retail_value: Math.round(Number(invRaw.total_stock_retail_value) || 0),
			categories: (inventoryCategoryRows || []).map((row: any) => ({
				category_name: String(row.category_name || 'Lainnya'),
				sku_count: Number(row.sku_count) || 0,
				total_qty: Number(row.total_qty) || 0,
				stock_hpp_value: Math.round(Number(row.stock_hpp_value) || 0)
			}))
		};

		// ==========================================
		// 🍩 Visual 2: Komposisi Metode Pembayaran (Donut)
		// ==========================================
		const colorMap: Record<string, { label: string; color: string }> = {
			CASH: { label: 'Tunai (Kasir Toko)', color: '#10B981' },
			QRIS: { label: 'QRIS Dinamis', color: '#0284C7' },
			DEBIT: { label: 'Kartu Debit', color: '#8B5CF6' },
			TRANSFER: { label: 'Transfer Bank', color: '#6366F1' },
			SHOPEEPAY: { label: 'Marketplace Shopee', color: '#EA580C' }
		};

		const paymentMethods: Array<{
			method: string;
			label: string;
			amount: number;
			count: number;
			color: string;
			percent: number;
		}> = [];

		for (const row of (paymentMethodRows as any[]) || []) {
			const key = (row.method || 'CASH').toUpperCase();
			const meta = colorMap[key] || { label: key, color: '#64748B' };
			paymentMethods.push({
				method: key,
				label: meta.label,
				amount: Number(row.total_amount) || 0,
				count: Number(row.tx_count) || 0,
				color: meta.color,
				percent: 0
			});
		}

		if (paymentMethods.length === 0) {
			paymentMethods.push(
				{ method: 'CASH', label: 'Tunai (Kasir Toko)', amount: 0, count: 0, color: '#10B981', percent: 50 },
				{ method: 'QRIS', label: 'QRIS Dinamis', amount: 0, count: 0, color: '#0284C7', percent: 50 }
			);
		}

		const grandTotalPay = paymentMethods.reduce((acc, p) => acc + p.amount, 0);
		for (const p of paymentMethods) {
			p.percent = grandTotalPay > 0 ? Math.round((p.amount / grandTotalPay) * 1000) / 10 : 0;
		}
		paymentMethods.sort((a, b) => b.amount - a.amount);

		const recentShifts = await getDbRecentShifts();

		return {
			period,
			dateFrom,
			dateTo,
			posMetrics: {
				revenue: posRevenue,
				count: posCount,
				cogs: posCogs,
				profit: posProfit,
				margin: posMargin,
				avg: posAvg
			},
			shopeeMetrics: {
				revenue: shopeeRevenue,
				count: shopeeCount,
				cogs: shopeeCogs,
				profit: shopeeProfit,
				margin: shopeeMargin,
				avg: shopeeAvg
			},
			totalTransactions,
			totalRevenue,
			totalCogs,
			grossProfit,
			grossProfitMargin,
			avgBasketSize,
			posRevenue,
			posCount,
			shopeeRevenue,
			shopeeCount,
			shopeeReadyToShip,
			channelBreakdown: {
				posRevenue,
				shopeeRevenue,
				posPercent: totalRevenue > 0 ? Math.round((posRevenue / totalRevenue) * 100) : 100,
				shopeePercent: totalRevenue > 0 ? Math.round((shopeeRevenue / totalRevenue) * 100) : 0
			},
			recentTransactions,
			topProducts: finalTopProducts.slice(0, 5),
			slowMovingProducts: finalSlowMoving,
			inventorySummary,
			paymentMethods,
			recentShifts,
			user: locals.user
		};
	} catch (e: any) {
		console.error('BI Dashboard Load Error:', e);
		return {
			period,
			dateFrom,
			dateTo,
			posMetrics: { revenue: 0, count: 0, cogs: 0, profit: 0, margin: 0, avg: 0 },
			shopeeMetrics: { revenue: 0, count: 0, cogs: 0, profit: 0, margin: 0, avg: 0 },
			totalTransactions: 0,
			totalRevenue: 0,
			totalCogs: 0,
			grossProfit: 0,
			grossProfitMargin: 0,
			avgBasketSize: 0,
			posRevenue: 0,
			posCount: 0,
			shopeeRevenue: 0,
			shopeeCount: 0,
			shopeeReadyToShip: 0,
			channelBreakdown: { posRevenue: 0, shopeeRevenue: 0, posPercent: 100, shopeePercent: 0 },
			recentTransactions: [],
			topProducts: [],
			slowMovingProducts: [],
			inventorySummary: { ...EMPTY_INVENTORY_SUMMARY },
			paymentMethods: [],
			recentShifts: [],
			user: locals.user,
			error: e.message
		};
	}
};
