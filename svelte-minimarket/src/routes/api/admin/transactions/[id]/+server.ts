import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { pool, ensureDatabaseSynced, getOfflineDashboardTransactions } from '$lib/server/db';
import { buildTransactionDetailSummary } from '$lib/services/dashboard-bi';

export const GET: RequestHandler = async ({ params, url, locals }) => {
	if (!locals.user || locals.user.role_id !== 1) {
		throw error(403, 'Akses rincian struk khusus Pemilik Toko (Owner).');
	}

	const txId = String(params.id || '').trim();
	const channelHint = String(url.searchParams.get('channel') || '').toUpperCase();
	if (!txId) {
		throw error(400, 'ID transaksi tidak valid.');
	}

	let client: any = null;
	try {
		await ensureDatabaseSynced();
		client = await pool.connect();
	} catch (connErr: any) {
		const code = connErr?.code || '';
		const msg = String(connErr?.message || '');
		if (code === 'ECONNREFUSED' || msg.includes('ECONNREFUSED')) {
			client = null;
		} else {
			throw error(500, 'Gagal terhubung ke database: ' + (connErr?.message || 'Unknown error'));
		}
	}

	// Fallback in-memory khusus jika database offline (dev lokal)
	if (!client) {
		const offlineList = getOfflineDashboardTransactions();
		const found = offlineList.find((t) => t.id === txId || t.receipt_number === txId);
		if (!found) {
			throw error(404, 'Detail transaksi tidak ditemukan.');
		}
		return json({
			status: 'success',
			transaction: buildTransactionDetailSummary({
				id: found.id,
				receipt_number: found.receipt_number,
				created_at: found.created_at,
				channel: found.channel,
				status: found.status,
				cashier_name: found.cashier_name,
				customer_name: found.customer_name,
				customer_phone: found.customer_phone,
				subtotal_amount: found.subtotal_amount,
				discount_amount: found.discount_amount,
				total_amount: found.total_amount,
				payment_method: found.payment_method,
				payment_reference: found.payment_reference,
				rawItems: found.items || [],
				rawPayments: found.payments || []
			})
		});
	}

	try {
		// 1. Cek transaksi di tabel transactions (POS / gabungan) kecuali secara eksplisit diminta SHOPEE
		if (channelHint !== 'SHOPEE') {
			const txRes = await client.query(
				`SELECT
					t.id,
					t.receipt_number,
					t.created_at,
					COALESCE(t.channel, 'POS') AS channel,
					COALESCE(t.status, 'COMPLETED') AS status,
					COALESCE(t.payment_method, 'CASH') AS payment_method,
					COALESCE(t.payment_reference, '') AS payment_reference,
					COALESCE(t.subtotal_amount, 0)::float AS subtotal_amount,
					COALESCE(t.discount_amount, 0)::float AS discount_amount,
					COALESCE(t.total_amount, 0)::float AS total_amount,
					COALESCE(t.points_earned, 0)::int AS points_earned,
					COALESCE(t.points_redeemed, 0)::int AS points_redeemed,
					COALESCE(u.full_name, u.username, 'Kasir') AS cashier_name,
					COALESCE(m.name, 'Umum (Non-Member)') AS customer_name,
					COALESCE(m.phone, '') AS customer_phone
				FROM transactions t
				LEFT JOIN users u ON t.user_id = u.id
				LEFT JOIN members m ON t.member_id = m.id
				WHERE t.id::text = $1 OR t.receipt_number = $1
				LIMIT 1`,
				[txId]
			);

			if (txRes.rows.length > 0) {
				const tx = txRes.rows[0];
				const [itemsRes, paymentsRes] = await Promise.all([
					client.query(
						`SELECT
							td.id,
							td.product_id,
							COALESCE(p.name, 'Produk Terhapus') AS product_name,
							COALESCE(p.sku, '-') AS sku,
							COALESCE(pu.barcode, p.barcode, p.sku, '-') AS barcode,
							COALESCE(td.qty, 0)::int AS qty,
							COALESCE(pu.unit_name, p.unit, 'Pcs') AS unit_name,
							COALESCE(td.conversion_factor, 1)::int AS conversion_factor,
							COALESCE(td.base_qty, td.qty)::int AS base_qty,
							COALESCE(td.price_per_unit, 0)::float AS price_per_unit,
							COALESCE(td.subtotal, 0)::float AS subtotal,
							COALESCE(td.cost_price_snapshot, 0)::float AS cost_price_snapshot,
							COALESCE(p.base_hpp, 0)::float AS product_base_hpp,
							COALESCE(p.cost_price, 0)::float AS product_cost_price
						FROM transaction_details td
						LEFT JOIN products p ON td.product_id = p.id
						LEFT JOIN product_units pu ON td.unit_id = pu.id
						WHERE td.transaction_id = $1
						ORDER BY td.id ASC`,
						[tx.id]
					),
					client.query(
						`SELECT
							id,
							COALESCE(payment_method, 'CASH') AS payment_method,
							COALESCE(amount, 0)::float AS amount,
							COALESCE(payment_reference, '') AS payment_reference,
							COALESCE(change_given, 0)::float AS change_given
						FROM transaction_payments
						WHERE transaction_id = $1
						ORDER BY created_at ASC`,
						[tx.id]
					)
				]);

				return json({
					status: 'success',
					transaction: buildTransactionDetailSummary({
						id: tx.id,
						receipt_number: tx.receipt_number,
						created_at:
							tx.created_at instanceof Date ? tx.created_at.toISOString() : String(tx.created_at),
						channel: tx.channel,
						status: tx.status,
						cashier_name: tx.cashier_name,
						customer_name: tx.customer_name,
						customer_phone: tx.customer_phone,
						subtotal_amount: Number(tx.subtotal_amount || 0),
						discount_amount: Number(tx.discount_amount || 0),
						total_amount: Number(tx.total_amount || 0),
						points_earned: Number(tx.points_earned || 0),
						points_redeemed: Number(tx.points_redeemed || 0),
						payment_method: tx.payment_method,
						payment_reference: tx.payment_reference,
						rawItems: itemsRes.rows,
						rawPayments: paymentsRes.rows
					})
				});
			}
		}

		// 2. Cek pesanan Shopee di tabel shopee_orders
		const shopeeRes = await client.query(
			`SELECT
				id,
				order_sn,
				COALESCE(buyer_username, 'Pembeli Shopee') AS buyer_username,
				COALESCE(order_status, 'COMPLETED') AS order_status,
				COALESCE(shipping_carrier, '') AS shipping_carrier,
				COALESCE(tracking_number, '') AS tracking_number,
				COALESCE(total_amount, 0)::float AS total_amount,
				items,
				COALESCE(shopee_created_at, created_at) AS created_at
			FROM shopee_orders
			WHERE id::text = $1 OR order_sn = $1
			LIMIT 1`,
			[txId]
		);

		if (shopeeRes.rows.length > 0) {
			const ord = shopeeRes.rows[0];
			let parsedItems: any[] = [];
			if (Array.isArray(ord.items)) {
				parsedItems = ord.items;
			} else if (typeof ord.items === 'string') {
				try {
					parsedItems = JSON.parse(ord.items);
				} catch {
					parsedItems = [];
				}
			}

			// Cocokkan HPP produk lokal jika item_id / product_id ter-mapping
			const mappedItems = [];
			for (let i = 0; i < parsedItems.length; i++) {
				const it = parsedItems[i] || {};
				const qty = Number(it.model_quantity_purchased ?? it.qty ?? it.quantity ?? 1);
				const price = Number(
					it.model_discounted_price ?? it.model_original_price ?? it.price ?? it.price_per_unit ?? 0
				);
				const name = String(it.item_name ?? it.product_name ?? it.name ?? 'Produk Shopee');
				const sku = String(it.model_sku ?? it.item_sku ?? it.sku ?? '-');
				let hpp = Number(it.cost_price ?? it.base_hpp ?? 0);

				if (hpp <= 0 && (it.product_id || it.item_id || sku !== '-')) {
					try {
						const prodMatch = await client.query(
							`SELECT COALESCE(NULLIF(base_hpp, 0), cost_price, 0)::float AS hpp, sku, barcode
							 FROM products
							 WHERE ($1::text != '' AND id::text = $1::text)
							    OR ($2::text != '' AND shopee_item_id::text = $2::text)
							    OR ($3::text != '-' AND sku = $3::text)
							 LIMIT 1`,
							[String(it.product_id || ''), String(it.item_id || ''), sku]
						);
						if (prodMatch.rows[0]) {
							hpp = Number(prodMatch.rows[0].hpp || 0);
						}
					} catch {}
				}

				mappedItems.push({
					id: `shp-${i + 1}`,
					product_id: String(it.product_id || it.item_id || ''),
					product_name: it.model_name ? `${name} (${it.model_name})` : name,
					sku,
					barcode: sku,
					qty,
					unit_name: 'Pcs',
					conversion_factor: 1,
					base_qty: qty,
					price_per_unit: price,
					subtotal: Math.round(qty * price),
					cost_price_snapshot: hpp
				});
			}

			const ref = [ord.shipping_carrier, ord.tracking_number].filter(Boolean).join(' • ');
			return json({
				status: 'success',
				transaction: buildTransactionDetailSummary({
					id: ord.id,
					receipt_number: ord.order_sn,
					created_at:
						ord.created_at instanceof Date ? ord.created_at.toISOString() : String(ord.created_at),
					channel: 'SHOPEE',
					status: ord.order_status === 'CANCELLED' ? 'VOID' : 'COMPLETED',
					cashier_name: 'Shopee Auto',
					customer_name: ord.buyer_username,
					total_amount: Number(ord.total_amount || 0),
					payment_method: 'SHOPEEPAY',
					payment_reference: ref,
					rawItems: mappedItems
				})
			});
		}

		throw error(404, 'Transaksi tidak ditemukan.');
	} catch (err: any) {
		if (err?.status) throw err;
		console.error('[Transaction Detail API Error]', err);
		throw error(500, 'Gagal memuat rincian transaksi: ' + (err?.message || 'Error database'));
	} finally {
		try {
			client.release();
		} catch {}
	}
};
