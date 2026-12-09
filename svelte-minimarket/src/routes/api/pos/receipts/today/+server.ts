import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	pool,
	ensureDatabaseSynced,
	getDbShippingProfile,
	getOfflineDashboardTransactions
} from '$lib/server/db';
import {
	DEFAULT_RECEIPT_STORE,
	getWibDateKey,
	isSameWibDay,
	type ReceiptStoreMeta,
	type ThermalReceiptData
} from '$lib/services/receipt-print';

async function loadReceiptStoreMeta(): Promise<ReceiptStoreMeta> {
	try {
		const prof = await getDbShippingProfile();
		return {
			store_name: prof.store_name
				? prof.store_name.toUpperCase().startsWith('TOKO')
					? prof.store_name.toUpperCase()
					: `TOKO ${prof.store_name.toUpperCase()}`
				: DEFAULT_RECEIPT_STORE.store_name,
			address: prof.sender_address || DEFAULT_RECEIPT_STORE.address,
			phone: prof.sender_phone || DEFAULT_RECEIPT_STORE.phone,
			shopee_handle: prof.shopee_handle || DEFAULT_RECEIPT_STORE.shopee_handle,
			instagram_handle: prof.instagram_handle || DEFAULT_RECEIPT_STORE.instagram_handle,
			website_url: prof.website_url || DEFAULT_RECEIPT_STORE.website_url
		};
	} catch {
		return { ...DEFAULT_RECEIPT_STORE };
	}
}

export const GET: RequestHandler = async ({ locals, setHeaders }) => {
	setHeaders({
		'cache-control': 'no-store, no-cache, must-revalidate'
	});

	if (!locals.user) {
		throw error(401, 'Silakan login terlebih dahulu.');
	}

	const todayWib = getWibDateKey(new Date());
	const store = await loadReceiptStoreMeta();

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

	// Mode fallback offline lokal (tetap menerapkan reset harian WIB)
	if (!client) {
		const now = new Date();
		const offlineRows = getOfflineDashboardTransactions().filter(
			(t) =>
				String(t.status || 'COMPLETED').toUpperCase() === 'COMPLETED' &&
				String(t.channel || 'POS').toUpperCase() !== 'SHOPEE' &&
				isSameWibDay(t.created_at, now)
		);

		const receipts: ThermalReceiptData[] = offlineRows.map((t) => {
			const items = (t.items || []).map((i: any) => ({
				name: String(i.product_name || i.name || 'Produk'),
				qty: Number(i.qty || 1),
				unit_name: String(i.unit_name || 'Pcs'),
				price: Number(i.price_per_unit ?? i.price ?? 0),
				subtotal: Number(i.subtotal ?? Number(i.qty || 1) * Number(i.price_per_unit ?? i.price ?? 0))
			}));
			const payments = (t.payments || []).map((p: any) => ({
				payment_method: String(p.payment_method || t.payment_method || 'CASH').toUpperCase(),
				amount: Number(p.amount || 0),
				payment_reference: String(p.payment_reference || '').trim(),
				change_given: Number(p.change_given || 0)
			}));
			const total = Number(t.total_amount || 0);
			const paid =
				payments.length > 0
					? payments.reduce((s: number, p: any) => s + Number(p.amount || 0), 0)
					: total;
			const recordedChange = payments.reduce((s: number, p: any) => s + Number(p.change_given || 0), 0);
			const change = recordedChange > 0 ? recordedChange : Math.max(0, paid - total);
			const itemsSum = items.reduce((s: number, i: any) => s + i.subtotal, 0);
			const subtotal = Number(t.subtotal_amount || 0) || itemsSum || total;
			const discount = Number(t.discount_amount || 0) || Math.max(0, subtotal - total);
			const refs = payments
				.map((p: any) => p.payment_reference)
				.filter(Boolean)
				.join(', ');

			return {
				id: String(t.id),
				receipt_number: String(t.receipt_number),
				created_at: String(t.created_at),
				cashier_name: String(t.cashier_name || 'Kasir'),
				payment_method: payments.length > 1 ? 'SPLIT' : String(t.payment_method || 'CASH').toUpperCase(),
				payment_reference: refs || String(t.payment_reference || '').trim(),
				items,
				subtotal,
				discount,
				total,
				paid_amount: paid,
				change_amount: change,
				payments,
				status: 'COMPLETED'
			};
		});

		return json({
			status: 'success',
			date_wib: todayWib,
			store,
			receipts
		});
	}

	try {
		// 1. Ambil seluruh transaksi POS COMPLETED hari ini berdasarkan kalender Asia/Jakarta (reset 00:00 WIB)
		const txRes = await client.query(`
			SELECT
				t.id,
				t.receipt_number,
				t.created_at,
				COALESCE(t.status, 'COMPLETED') AS status,
				COALESCE(t.subtotal_amount, 0)::float AS subtotal_amount,
				COALESCE(t.discount_amount, 0)::float AS discount_amount,
				COALESCE(t.total_amount, 0)::float AS total_amount,
				COALESCE(t.payment_method, 'CASH') AS payment_method,
				COALESCE(t.payment_reference, '') AS payment_reference,
				COALESCE(u.full_name, u.username, 'Kasir') AS cashier_name
			FROM transactions t
			LEFT JOIN users u ON t.user_id = u.id
			WHERE t.status = 'COMPLETED'
			  AND (t.channel = 'POS' OR t.channel IS NULL)
			  AND (t.created_at AT TIME ZONE 'Asia/Jakarta')::date = (NOW() AT TIME ZONE 'Asia/Jakarta')::date
			ORDER BY t.created_at DESC
			LIMIT 250
		`);

		const txRows = txRes.rows || [];
		if (txRows.length === 0) {
			return json({
				status: 'success',
				date_wib: todayWib,
				store,
				receipts: []
			});
		}

		const txIds = txRows.map((r: any) => r.id);

		// 2. Ambil seluruh detail barang & pembayaran dalam 2 batch query (tanpa N+1)
		const [detailsRes, paymentsRes] = await Promise.all([
			client.query(
				`SELECT
					td.transaction_id,
					COALESCE(p.name, 'Produk') AS product_name,
					COALESCE(td.qty, 1)::int AS qty,
					COALESCE(pu.unit_name, p.unit, 'Pcs') AS unit_name,
					COALESCE(td.price_per_unit, 0)::float AS price_per_unit,
					COALESCE(td.subtotal, 0)::float AS subtotal
				FROM transaction_details td
				LEFT JOIN products p ON td.product_id = p.id
				LEFT JOIN product_units pu ON td.unit_id = pu.id
				WHERE td.transaction_id = ANY($1::uuid[])
				ORDER BY td.id ASC`,
				[txIds]
			),
			client.query(
				`SELECT
					transaction_id,
					COALESCE(payment_method, 'CASH') AS payment_method,
					COALESCE(amount, 0)::float AS amount,
					COALESCE(payment_reference, '') AS payment_reference,
					COALESCE(change_given, 0)::float AS change_given
				FROM transaction_payments
				WHERE transaction_id = ANY($1::uuid[])
				ORDER BY created_at ASC`,
				[txIds]
			)
		]);

		const itemsByTx = new Map<string, ThermalReceiptData['items']>();
		for (const row of detailsRes.rows || []) {
			const tid = String(row.transaction_id);
			const list = itemsByTx.get(tid) || [];
			list.push({
				name: String(row.product_name || 'Produk'),
				qty: Number(row.qty || 1),
				unit_name: String(row.unit_name || 'Pcs'),
				price: Number(row.price_per_unit || 0),
				subtotal: Number(row.subtotal || 0)
			});
			itemsByTx.set(tid, list);
		}

		const paymentsByTx = new Map<string, NonNullable<ThermalReceiptData['payments']>>();
		for (const row of paymentsRes.rows || []) {
			const tid = String(row.transaction_id);
			const list = paymentsByTx.get(tid) || [];
			list.push({
				payment_method: String(row.payment_method || 'CASH').toUpperCase(),
				amount: Number(row.amount || 0),
				payment_reference: String(row.payment_reference || '').trim(),
				change_given: Number(row.change_given || 0)
			});
			paymentsByTx.set(tid, list);
		}

		const receipts: ThermalReceiptData[] = txRows.map((t: any) => {
			const tid = String(t.id);
			const items = itemsByTx.get(tid) || [];
			const payments = paymentsByTx.get(tid) || [];
			const total = Number(t.total_amount || 0);
			const itemsSum = items.reduce((s, i) => s + i.subtotal, 0);
			const subtotal = Number(t.subtotal_amount || 0) || itemsSum || total;
			const discount = Number(t.discount_amount || 0) || Math.max(0, subtotal - total);
			const paid =
				payments.length > 0 ? payments.reduce((s, p) => s + p.amount, 0) : total;
			const recordedChange = payments.reduce((s, p) => s + Number(p.change_given || 0), 0);
			const change = recordedChange > 0 ? recordedChange : Math.max(0, paid - total);
			const refs = Array.from(
				new Set(payments.map((p) => p.payment_reference).filter(Boolean))
			).join(', ');

			return {
				id: tid,
				receipt_number: String(t.receipt_number || '-'),
				created_at:
					t.created_at instanceof Date ? t.created_at.toISOString() : String(t.created_at),
				cashier_name: String(t.cashier_name || 'Kasir'),
				payment_method:
					payments.length > 1 ? 'SPLIT' : String(t.payment_method || 'CASH').toUpperCase(),
				payment_reference: refs || String(t.payment_reference || '').trim(),
				items,
				subtotal,
				discount,
				total,
				paid_amount: paid,
				change_amount: change,
				payments,
				status: String(t.status || 'COMPLETED').toUpperCase()
			};
		});

		return json({
			status: 'success',
			date_wib: todayWib,
			store,
			receipts
		});
	} catch (err: any) {
		console.error('[Today Receipts API Error]', err);
		throw error(500, 'Gagal memuat riwayat struk hari ini: ' + (err?.message || 'Error database'));
	} finally {
		try {
			client.release();
		} catch {}
	}
};
