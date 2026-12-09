import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { pool, updateMemoryProductStock, voidMemoryTransaction } from '$lib/server/db';
import { broadcastRealtimeEvent } from '$lib/server/realtime-hub';
import { syncShopeeStock } from '$lib/server/shopee-service';

export const POST: RequestHandler = async ({ params, locals }) => {
	// 1. Verifikasi Akses: Hanya Manager / Owner yang boleh melakukan Void
	if (!locals.user || locals.user.role_id > 2) {
		throw error(403, 'Hanya Manager atau Owner yang dapat melakukan Void Transaksi');
	}

	const transactionId = params.id;
	let client: any = null;
	try {
		client = await pool.connect();
	} catch {
		client = null;
	}

	if (!client) {
		voidMemoryTransaction(transactionId);
		return json({
			status: 'success',
			message: `Transaksi berhasil di-VOID (Mode Offline).`
		});
	}

	try {
		await client.query('BEGIN');

		// 2. Kunci row transaksi
		const txRes = await client.query(
			`SELECT id, status, store_id, receipt_number, total_amount, member_id, points_earned, points_redeemed 
			 FROM transactions WHERE id = $1 FOR UPDATE`,
			[transactionId]
		);

		if (txRes.rows.length === 0) {
			throw new Error('Transaksi tidak ditemukan.');
		}

		const tx = txRes.rows[0];

		if (tx.status === 'VOID') {
			throw new Error('Transaksi ini sudah dibatalkan sebelumnya.');
		}

		// 3. Ambil detail produk untuk pengembalian stok
		const detailsRes = await client.query(
			`SELECT id, product_id, base_qty, cost_price_snapshot, unit_id
			 FROM transaction_details WHERE transaction_id = $1 FOR UPDATE`,
			[transactionId]
		);

		// 4. Proses pengembalian stok
		const restoredProducts: Array<{ product_id: string; newStock: number; qty: number }> = [];
		for (const detail of detailsRes.rows) {
			// Update stok
			const updRes = await client.query(
				`UPDATE products SET stock = stock + $1, updated_at = NOW() WHERE id = $2 RETURNING stock`,
				[detail.base_qty, detail.product_id]
			);
			const newStock = Number(updRes.rows[0]?.stock ?? 0);
			restoredProducts.push({
				product_id: detail.product_id,
				newStock,
				qty: Number(detail.base_qty || 0)
			});

			// Catat di ledger stock_movements
			await client.query(
				`INSERT INTO stock_movements (
					id, store_id, product_id, reference_type, reference_id, qty_base_change, balance_after, unit_cost_snapshot, created_by, notes
				) VALUES ($1, $2, $3, 'VOID', $4, $5, $6, $7, $8, $9)`,
				[
					crypto.randomUUID(),
					tx.store_id,
					detail.product_id,
					transactionId,
					detail.base_qty, // Nilai positif karena stok kembali
					newStock,
					detail.cost_price_snapshot,
					locals.user.id,
					`VOID Transaksi: ${tx.receipt_number}`
				]
			);
		}

		// 5. Kembalikan Poin Member (Jika ada)
		if (tx.member_id) {
			// Jika transaksi asli memberikan poin, kurangi poin tersebut
			// Jika transaksi asli mereedem poin, kembalikan poin tersebut
			const netPointChangeToReverse = (tx.points_redeemed || 0) - (tx.points_earned || 0);
			const netTotalSpendToReverse = -Number(tx.total_amount);

			await client.query(
				`UPDATE members 
				 SET points_balance = GREATEST(0, points_balance + $1),
				     total_spend = GREATEST(0, total_spend + $2)
				 WHERE id = $3`,
				[netPointChangeToReverse, netTotalSpendToReverse, tx.member_id]
			);
		}

		// 6. Ubah status transaksi menjadi VOID
		await client.query(
			`UPDATE transactions SET status = 'VOID' WHERE id = $1`,
			[transactionId]
		);

		await client.query('COMMIT');

		// Sinkronisasi stok & realtime SSE secara non-blocking setelah commit
		for (const item of restoredProducts) {
			updateMemoryProductStock(item.product_id, item.newStock);
		}
		if (restoredProducts.length > 0) {
			syncShopeeStock(
				restoredProducts.map((r) => ({ product_id: r.product_id, newStock: r.newStock }))
			).catch((e: any) => console.error('[Shopee Sync Void Error]', e));

			broadcastRealtimeEvent({
				type: 'STOCK_CHANGED',
				data: {
					items: restoredProducts.map((r) => ({
						productId: r.product_id,
						qty: r.qty,
						baseQty: r.qty,
						newBalance: r.newStock
					})),
					timestamp: new Date().toISOString(),
					message: `VOID Struk ${tx.receipt_number}: stok barang dikembalikan ke gudang`
				}
			});
		}

		return json({
			status: 'success',
			message: `Transaksi ${tx.receipt_number} berhasil di-VOID. Stok telah dikembalikan.`
		});
	} catch (err: any) {
		await client.query('ROLLBACK');
		throw error(500, err.message || 'Gagal melakukan Void Transaksi');
	} finally {
		client.release();
	}
};
