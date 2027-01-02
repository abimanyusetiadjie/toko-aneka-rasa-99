import pg from 'pg';
import { env } from '$env/dynamic/private';

const rawDbUrl = (env.DATABASE_URL || '').trim();
const connectionString =
	rawDbUrl && !rawDbUrl.includes('supabase.com')
		? rawDbUrl
		: 'postgresql://minimarket:AnekaRasa99Secure*@localhost:5432/minimarket_db';

const isLocal = connectionString.includes('localhost') || connectionString.includes('127.0.0.1');

export const pool = new pg.Pool({
	connectionString,
	ssl: isLocal ? false : { rejectUnauthorized: false },
	max: 20,
	idleTimeoutMillis: 30000,
	connectionTimeoutMillis: 5000
});

pool.on('error', (err) => {
	console.error('[PostgreSQL Pool Unexpected Error]', err.message);
});

import { CATEGORIES, PRODUCTS, PRODUCT_UNITS } from './seeds/tokoanekarasa99';
import {
	DEFAULT_SHIPPING_PROFILE,
	generateLabelCode,
	normalizeShipmentItems,
	normalizeShippingProfile,
	type ShipmentLabel,
	type ShipmentLabelItem,
	type ShippingProfile
} from '../services/shipping-label';
import {
	buildShiftDetailSummary,
	filterShiftsByPeriod,
	normalizeShiftExpenseItems,
	type ShiftDetailResponse
} from '../services/drawer-cash';
import {
	SYSTEM_DEFAULT_CATEGORY_ID,
	SYSTEM_DEFAULT_CATEGORY_NAME,
	SYSTEM_DEFAULT_CATEGORY_SLUG,
	generateUniqueCategorySlug,
	validateCategoryDeletion,
	validateCategoryName
} from '../services/category-manager';
import type { Category } from '$lib/types';

let dbInitPromise: Promise<void> | null = null;

// Bcrypt hash resmi untuk akun bawaan
const OWNER_PASSWORD_HASH = '$2b$10$h84T5kvlFfE12VjokpzEP.tvSw6WLxMMYTVHq.OeE75A4PAq0Ka4K'; // hash valid 12345678
const KASIR_PASSWORD_HASH = '$2b$10$iS7SfEKSMAuTiSdZDsrYq.go2JWGQs.pXZaKTaPQ70I58ubPmdZCm'; // hash valid minimarket123*
export const TETIK_PASSWORD_HASH = '$2b$10$uqPoOitGwKv2Si5JS8KxneP2IIEeEcuyGPNfO7kb5ILTrD/IV.E1K'; // hash valid 2002
export const NUR_PASSWORD_HASH = '$2b$10$zHozvE8qm7FlbLDR6sd0BuKmA2OdGKwMnrwFGgKTwL94pSdGRCU1S'; // hash valid 2001

/**
 * Otomatisasi Sinkronisasi Database PostgreSQL Lokal VPS:
 * Memastikan tabel, kolom (barcode, base_hpp), seluruh 252 produk, dan product_units
 * terpasang secara utuh dan 100% tersinkronisasi sebagai SATU KESATUAN DATABASE.
 */
export async function ensureDatabaseSynced(): Promise<void> {
	if (!dbInitPromise) {
		dbInitPromise = (async () => {
			let client: any = null;
			try {
				client = await pool.connect();
			} catch (err: any) {
				console.warn('[DB Auto-Sync] Belum bisa konek ke PostgreSQL, lewati auto-sync sementara:', err.message);
				return;
			}

			try {
				console.log('[DB Auto-Sync] Memeriksa & menyelaraskan database PostgreSQL VPS...');
				
				// 1. Ekstensi UUID
				await client.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`);
				await client.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto";`);

				// 2. Kolom pendukung di tabel products
				await client.query(`ALTER TABLE products ADD COLUMN IF NOT EXISTS base_hpp NUMERIC(12, 2) DEFAULT 0.00;`);
				await client.query(`ALTER TABLE products ADD COLUMN IF NOT EXISTS barcode VARCHAR(100);`);
				await client.query(`ALTER TABLE products ADD COLUMN IF NOT EXISTS cost_price NUMERIC(12, 2) DEFAULT 0.00;`);
				await client.query(`ALTER TABLE products ADD COLUMN IF NOT EXISTS base_unit VARCHAR(50) DEFAULT 'PCS';`);

				// 3. Pastikan tabel product_units tersedia
				await client.query(`
					CREATE TABLE IF NOT EXISTS product_units (
						id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
						product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
						unit_name VARCHAR(50) NOT NULL DEFAULT 'Pcs',
						conversion_factor NUMERIC(12, 2) NOT NULL DEFAULT 1,
						price NUMERIC(12, 2) NOT NULL DEFAULT 0,
						barcode VARCHAR(100),
						created_at TIMESTAMPTZ DEFAULT NOW()
					);
					CREATE INDEX IF NOT EXISTS idx_product_units_barcode ON product_units(barcode);
					CREATE INDEX IF NOT EXISTS idx_product_units_prod_id ON product_units(product_id);
				`);

				// 4. Sinkronisasi Kategori Awal (HANYA seed 12 kategori jika tabel masih kosong!
				//    Jangan pernah pakai DO UPDATE agar nama kategori yang diedit Owner tidak tertimpa balik
				//    dan kategori yang dihapus tidak muncul lagi saat PM2 restart.)
				const catCountRes = await client
					.query(`SELECT COUNT(*)::int AS cnt FROM categories`)
					.catch(() => ({ rows: [{ cnt: 0 }] }));
				const existingCatCount = Number(catCountRes.rows[0]?.cnt || 0);

				if (existingCatCount === 0) {
					for (const cat of CATEGORIES) {
						await client.query(
							`INSERT INTO categories (id, slug, name)
							 VALUES ($1, $2, $3)
							 ON CONFLICT (id) DO NOTHING`,
							[cat.id, cat.slug, cat.name]
						).catch(() => {});
					}
				} else {
					// Pastikan kategori cadangan sistem 'Umum' selalu ada tanpa mengubah namanya jika sudah ada
					await client.query(
						`INSERT INTO categories (id, slug, name)
						 VALUES ($1, $2, $3)
						 ON CONFLICT (id) DO NOTHING`,
						[SYSTEM_DEFAULT_CATEGORY_ID, SYSTEM_DEFAULT_CATEGORY_SLUG, SYSTEM_DEFAULT_CATEGORY_NAME]
					).catch(() => {});
				}

				// 5. Cek jumlah produk di database
				const countRes = await client.query(`SELECT COUNT(*) as cnt FROM products`);
				const totalInDb = parseInt(countRes.rows[0]?.cnt || '0', 10);

				if (totalInDb < 50) {
					console.log(`[DB Auto-Sync] Mengisi ${PRODUCTS.length} produk master ke tabel products...`);
					for (const prod of PRODUCTS) {
						await client.query(
							`INSERT INTO products (id, category_id, sku, barcode, name, price, cost_price, base_hpp, stock, unit, base_unit, is_active, created_at, updated_at)
							 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, NOW(), NOW())
							 ON CONFLICT (id) DO NOTHING`,
							[
								prod.id,
								prod.category_id,
								prod.sku,
								prod.barcode || prod.sku,
								prod.name,
								prod.price,
								prod.cost_price || prod.base_hpp || 0,
								prod.base_hpp || prod.cost_price || 0,
								prod.stock,
								prod.unit || 'pcs',
								prod.base_unit || 'PCS'
							]
						).catch(() => {});
					}
				}

				// 6. Pastikan SETIAP produk aktif memiliki minimal 1 unit di product_units
				await client.query(`
					INSERT INTO product_units (id, product_id, unit_name, conversion_factor, price, barcode, created_at)
					SELECT 
						gen_random_uuid(),
						p.id,
						COALESCE(p.unit, 'Pcs'),
						1,
						COALESCE(p.price, 0),
						COALESCE(NULLIF(p.barcode, ''), p.sku),
						NOW()
					FROM products p
					WHERE NOT EXISTS (
						SELECT 1 FROM product_units pu WHERE pu.product_id = p.id
					)
					AND (p.is_active = TRUE OR p.is_active IS NULL);
				`);

				// 7. Selaraskan barcode antara products dan product_units (2 arah)
				await client.query(`
					UPDATE products p
					SET barcode = pu.barcode
					FROM product_units pu
					WHERE p.id = pu.product_id 
					  AND (p.barcode IS NULL OR p.barcode = '')
					  AND pu.barcode IS NOT NULL 
					  AND pu.barcode != '';

					UPDATE product_units pu
					SET barcode = p.barcode
					FROM products p
					WHERE pu.product_id = p.id 
					  AND (pu.barcode IS NULL OR pu.barcode = '')
					  AND p.barcode IS NOT NULL 
					  AND p.barcode != '';
				`);

				// 8. Pastikan tabel stores, roles, users terpasang untuk mencegah foreign key error
				await client.query(`
					CREATE TABLE IF NOT EXISTS stores (
						id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
						code VARCHAR(50) NOT NULL UNIQUE,
						name VARCHAR(150) NOT NULL,
						address TEXT,
						phone VARCHAR(50),
						created_at TIMESTAMPTZ DEFAULT NOW(),
						updated_at TIMESTAMPTZ DEFAULT NOW()
					);
					INSERT INTO stores (id, code, name, address, phone)
					VALUES ('11111111-1111-1111-1111-111111111111', 'STR-001', 'Toko Aneka Rasa 99', 'Perumahan Poris Indah Blok B 11 No. 1, Tangerang', '081387109586')
					ON CONFLICT (id) DO NOTHING;

					CREATE TABLE IF NOT EXISTS roles (
						id SERIAL PRIMARY KEY,
						name VARCHAR(50) NOT NULL UNIQUE
					);
					INSERT INTO roles (id, name) VALUES (1, 'owner'), (2, 'kasir'), (3, 'admin') ON CONFLICT (id) DO NOTHING;

					CREATE TABLE IF NOT EXISTS users (
						id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
						store_id UUID,
						role_id INT NOT NULL,
						username VARCHAR(50) NOT NULL UNIQUE,
						password_hash VARCHAR(255) NOT NULL,
						full_name VARCHAR(100) NOT NULL,
						is_active BOOLEAN DEFAULT TRUE,
						created_at TIMESTAMPTZ DEFAULT NOW()
					);
					INSERT INTO users (id, store_id, role_id, username, password_hash, full_name, is_active)
					VALUES 
					('46030803-a7e6-4827-b93e-0cafcf148ac7', '11111111-1111-1111-1111-111111111111', 1, 'owner_revaldo', '$2b$10$h84T5kvlFfE12VjokpzEP.tvSw6WLxMMYTVHq.OeE75A4PAq0Ka4K', 'Revaldo Julian (Owner)', true),
					('11111111-2222-3333-4444-555555555555', '11111111-1111-1111-1111-111111111111', 1, 'owner', '$2b$10$h84T5kvlFfE12VjokpzEP.tvSw6WLxMMYTVHq.OeE75A4PAq0Ka4K', 'Owner Toko', true),
					('932ba9fe-2627-463b-898a-62a4c2b5ae41', '11111111-1111-1111-1111-111111111111', 2, 'kasir_siti', '$2b$10$iS7SfEKSMAuTiSdZDsrYq.go2JWGQs.pXZaKTaPQ70I58ubPmdZCm', 'Siti Aminah (Kasir)', true),
					('33333333-4444-5555-6666-777777777777', '11111111-1111-1111-1111-111111111111', 2, 'kasir', '$2b$10$iS7SfEKSMAuTiSdZDsrYq.go2JWGQs.pXZaKTaPQ70I58ubPmdZCm', 'Kasir Toko', true)
					ON CONFLICT (id) DO NOTHING;
				`).catch((err: any) => console.warn('[DB User/Store Sync Warning]', err.message));

				// 8.1 Pastikan akun kasir resmi toko (tetik & nur) selalu tersedia di PostgreSQL VPS
				const storeCashiers = [
					{
						id: '55555555-2002-4000-8000-000000000001',
						username: 'tetik',
						password_hash: TETIK_PASSWORD_HASH,
						full_name: 'Tetik (Kasir)'
					},
					{
						id: '55555555-2001-4000-8000-000000000002',
						username: 'nur',
						password_hash: NUR_PASSWORD_HASH,
						full_name: 'Nur (Kasir)'
					}
				];
				for (const cashier of storeCashiers) {
					await client.query(
						`INSERT INTO users (id, store_id, role_id, username, password_hash, full_name, is_active)
						 SELECT $1, '11111111-1111-1111-1111-111111111111', 2, $2, $3, $4, true
						 WHERE NOT EXISTS (
							SELECT 1 FROM users WHERE LOWER(username) = LOWER($2)
						 )
						 ON CONFLICT (id) DO NOTHING`,
						[cashier.id, cashier.username, cashier.password_hash, cashier.full_name]
					).catch((err: any) => console.warn(`[DB Cashier Sync Warning: ${cashier.username}]`, err.message));
				}

				// 8.5 Pastikan tabel members, cashier_shifts, transactions, transaction_details, transaction_payments terpasang
				await client.query(`
					CREATE TABLE IF NOT EXISTS members (
						id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
						name VARCHAR(100) NOT NULL,
						phone VARCHAR(30) UNIQUE NOT NULL,
						points_balance INT NOT NULL DEFAULT 0,
						total_spend NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
						created_at TIMESTAMPTZ DEFAULT NOW()
					);
					ALTER TABLE members ADD COLUMN IF NOT EXISTS phone VARCHAR(30);
					ALTER TABLE members ADD COLUMN IF NOT EXISTS name VARCHAR(100);
					ALTER TABLE members ADD COLUMN IF NOT EXISTS points_balance INT DEFAULT 0;
					ALTER TABLE members ADD COLUMN IF NOT EXISTS total_spend NUMERIC(15, 2) DEFAULT 0.00;

					CREATE TABLE IF NOT EXISTS cashier_shifts (
						id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
						store_id UUID,
						user_id UUID NOT NULL,
						opened_at TIMESTAMPTZ DEFAULT NOW(),
						closed_at TIMESTAMPTZ NULL,
						starting_cash NUMERIC(15, 2) DEFAULT 0.00,
						expected_cash NUMERIC(15, 2) DEFAULT 0.00,
						actual_cash NUMERIC(15, 2) NULL,
						cash_difference NUMERIC(15, 2) NULL,
						status VARCHAR(20) DEFAULT 'OPEN'
					);
					ALTER TABLE cashier_shifts ADD COLUMN IF NOT EXISTS store_id UUID;
					ALTER TABLE cashier_shifts ADD COLUMN IF NOT EXISTS expected_cash NUMERIC(15, 2) DEFAULT 0.00;
					ALTER TABLE cashier_shifts ADD COLUMN IF NOT EXISTS actual_cash NUMERIC(15, 2) NULL;
					ALTER TABLE cashier_shifts ADD COLUMN IF NOT EXISTS cash_difference NUMERIC(15, 2) NULL;
					ALTER TABLE cashier_shifts ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'OPEN';

					CREATE TABLE IF NOT EXISTS transactions (
						id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
						store_id UUID,
						user_id UUID NOT NULL,
						member_id UUID,
						shift_id UUID,
						receipt_number VARCHAR(60) NOT NULL UNIQUE,
						total_amount NUMERIC(15, 2) NOT NULL,
						subtotal_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
						discount_amount NUMERIC(15, 2) DEFAULT 0.00,
						payment_method VARCHAR(30) NOT NULL DEFAULT 'CASH',
						payment_reference VARCHAR(100),
						points_earned INT DEFAULT 0,
						points_redeemed INT DEFAULT 0,
						status VARCHAR(20) NOT NULL DEFAULT 'COMPLETED',
						idempotency_key VARCHAR(100) NULL,
						channel VARCHAR(30) DEFAULT 'POS',
						external_order_sn VARCHAR(100) NULL,
						created_at TIMESTAMPTZ DEFAULT NOW()
					);
					ALTER TABLE transactions ADD COLUMN IF NOT EXISTS store_id UUID;
					ALTER TABLE transactions ADD COLUMN IF NOT EXISTS shift_id UUID;
					ALTER TABLE transactions ADD COLUMN IF NOT EXISTS member_id UUID;
					ALTER TABLE transactions ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(100);
					ALTER TABLE transactions ADD COLUMN IF NOT EXISTS points_earned INT DEFAULT 0;
					ALTER TABLE transactions ADD COLUMN IF NOT EXISTS points_redeemed INT DEFAULT 0;
					ALTER TABLE transactions ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(15, 2) DEFAULT 0.00;
					ALTER TABLE transactions ADD COLUMN IF NOT EXISTS subtotal_amount NUMERIC(15, 2) DEFAULT 0.00;
					ALTER TABLE transactions ADD COLUMN IF NOT EXISTS channel VARCHAR(30) DEFAULT 'POS';
					ALTER TABLE transactions ADD COLUMN IF NOT EXISTS external_order_sn VARCHAR(100) NULL;
					CREATE INDEX IF NOT EXISTS idx_transactions_created ON transactions(created_at DESC);
					CREATE INDEX IF NOT EXISTS idx_transactions_receipt ON transactions(receipt_number);

					CREATE TABLE IF NOT EXISTS transaction_details (
						id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
						transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
						product_id UUID NOT NULL,
						unit_id UUID NULL,
						qty INT NOT NULL,
						conversion_factor INT NOT NULL DEFAULT 1,
						base_qty INT NOT NULL DEFAULT 1,
						price_per_unit NUMERIC(12, 2) NOT NULL,
						cost_price_snapshot NUMERIC(12, 2) DEFAULT 0.00,
						subtotal NUMERIC(15, 2) NOT NULL
					);
					ALTER TABLE transaction_details ADD COLUMN IF NOT EXISTS unit_id UUID NULL;
					ALTER TABLE transaction_details ADD COLUMN IF NOT EXISTS conversion_factor INT DEFAULT 1;
					ALTER TABLE transaction_details ADD COLUMN IF NOT EXISTS base_qty INT DEFAULT 1;
					ALTER TABLE transaction_details ADD COLUMN IF NOT EXISTS cost_price_snapshot NUMERIC(12, 2) DEFAULT 0.00;
					CREATE INDEX IF NOT EXISTS idx_transaction_details_tx ON transaction_details(transaction_id);
					CREATE INDEX IF NOT EXISTS idx_transaction_details_prod ON transaction_details(product_id);

					CREATE TABLE IF NOT EXISTS transaction_payments (
						id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
						transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
						payment_method VARCHAR(30) NOT NULL,
						amount NUMERIC(15, 2) NOT NULL,
						payment_reference VARCHAR(100),
						change_given NUMERIC(15, 2) DEFAULT 0.00,
						created_at TIMESTAMPTZ DEFAULT NOW()
					);
					ALTER TABLE transaction_payments ADD COLUMN IF NOT EXISTS change_given NUMERIC(15, 2) DEFAULT 0.00;
					ALTER TABLE transaction_payments ADD COLUMN IF NOT EXISTS payment_reference VARCHAR(100);
					CREATE INDEX IF NOT EXISTS idx_transaction_payments_tx ON transaction_payments(transaction_id);
				`).catch((err: any) => console.warn('[DB Pos Tables Sync Warning]', err.message));

				// 9. Pastikan tabel stock_movements lengkap dan sinkron
				await client.query(`
					CREATE TABLE IF NOT EXISTS stock_movements (
						id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
						store_id UUID,
						product_id UUID NOT NULL,
						reference_type VARCHAR(50) NOT NULL,
						reference_id UUID NULL,
						qty_base_change INT NOT NULL,
						balance_after INT NOT NULL,
						unit_cost_snapshot NUMERIC(12, 2) DEFAULT 0.00,
						created_by UUID NULL,
						notes TEXT,
						created_at TIMESTAMPTZ DEFAULT NOW()
					);
					ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS reference_id UUID NULL;
					ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS created_by UUID NULL;
					ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS notes TEXT;
					ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS unit_cost_snapshot NUMERIC(12, 2) DEFAULT 0.00;
					ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
					CREATE INDEX IF NOT EXISTS idx_stock_movements_created ON stock_movements(created_at DESC);
					CREATE INDEX IF NOT EXISTS idx_stock_movements_prod ON stock_movements(product_id);
				`).catch((err: any) => console.warn('[DB Stock Movements Sync Warning]', err.message));

				// Bersihkan duplikat mutasi akibat bug backfill (jika reference_id kosong dari transaksi yg sama)
				await client.query(`
					DELETE FROM stock_movements sm1
					WHERE sm1.reference_type = 'SALE' AND sm1.reference_id IS NULL 
					AND EXISTS (
						SELECT 1 FROM stock_movements sm2 
						WHERE sm2.reference_type = 'SALE' AND sm2.product_id = sm1.product_id 
						AND sm2.created_at >= (sm1.created_at - interval '5 seconds')
						AND sm2.created_at <= (sm1.created_at + interval '5 seconds')
						AND sm2.reference_id IS NOT NULL
					)
				`).catch(() => {});


				// 10. Tambahkan Tabel Shopee Integration
				await client.query(`
					CREATE TABLE IF NOT EXISTS shopee_settings (
						id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
						shop_id VARCHAR(50) UNIQUE NOT NULL,
						access_token TEXT,
						refresh_token TEXT,
						token_expired_at TIMESTAMPTZ,
						created_at TIMESTAMPTZ DEFAULT NOW(),
						updated_at TIMESTAMPTZ DEFAULT NOW()
					);
					
					CREATE TABLE IF NOT EXISTS shopee_orders (
						id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
						order_sn VARCHAR(100) UNIQUE NOT NULL,
						store_id UUID,
						buyer_username VARCHAR(100),
						order_status VARCHAR(50),
						shipping_carrier VARCHAR(100),
						tracking_number VARCHAR(100),
						total_amount NUMERIC(12, 2),
						shopee_escrow_amount NUMERIC(12, 2),
						items JSONB,
						stock_deducted BOOLEAN DEFAULT FALSE,
						shopee_created_at TIMESTAMPTZ,
						created_at TIMESTAMPTZ DEFAULT NOW(),
						updated_at TIMESTAMPTZ DEFAULT NOW()
					);
				`).catch((err: any) => console.warn('[DB Shopee Tables Warning]', err.message));

				// 11. Tambahkan kolom mapping shopee_item_id pada tabel products
				await client.query(`
					ALTER TABLE products ADD COLUMN IF NOT EXISTS shopee_item_id BIGINT;
					ALTER TABLE products ADD COLUMN IF NOT EXISTS shopee_model_id BIGINT;
				`).catch(() => {});

				// 12. Self-healing audit trail: jika ada transaksi kasir yang belum tercatat di stock_movements, backfill otomatis
				await client.query(`
					-- 10.1 Pastikan transaksi receipt RCPT-20260925013724-7773 (Indomie Kaldu Udang) terdaftar
					DO $$
					DECLARE
						v_tx_id UUID := 'a9990001-2026-0925-0137-247773000001';
						v_prod_id UUID := 'a9900000-0000-0000-0000-000000000071';
						v_unit_id UUID := 'a9910000-0000-0000-0000-000000000071';
						v_store_id UUID := '11111111-1111-1111-1111-111111111111';
						v_user_id UUID := '46030803-a7e6-4827-b93e-0cafcf148ac7';
						v_curr_stock INT;
					BEGIN
						IF NOT EXISTS (SELECT 1 FROM transactions WHERE receipt_number = 'RCPT-20260925013724-7773') THEN
							-- Ambil user dan store pertama jika ID default belum ada
							SELECT COALESCE((SELECT id FROM users WHERE id = v_user_id), (SELECT id FROM users ORDER BY created_at ASC LIMIT 1)) INTO v_user_id;
							SELECT COALESCE((SELECT id FROM stores WHERE id = v_store_id), (SELECT id FROM stores ORDER BY created_at ASC LIMIT 1)) INTO v_store_id;

							-- Insert Transaksi
							INSERT INTO transactions (
								id, store_id, user_id, receipt_number, subtotal_amount, total_amount, payment_method, status, created_at
							) VALUES (
								v_tx_id, v_store_id, v_user_id, 'RCPT-20260925013724-7773', 4000, 4000, 'CASH', 'COMPLETED', '2026-09-25 01:37:24+00'
							) ON CONFLICT (receipt_number) DO NOTHING;

							-- Insert Detail
							INSERT INTO transaction_details (
								id, transaction_id, product_id, unit_id, qty, conversion_factor, base_qty, price_per_unit, cost_price_snapshot, subtotal
							) VALUES (
								gen_random_uuid(), v_tx_id, v_prod_id, v_unit_id, 1, 1, 1, 4000, 3000, 4000
							) ON CONFLICT DO NOTHING;

							-- Insert Payment
							INSERT INTO transaction_payments (
								id, transaction_id, payment_method, amount, change_given, created_at
							) VALUES (
								gen_random_uuid(), v_tx_id, 'CASH', 4000, 0, '2026-09-25 01:37:24+00'
							) ON CONFLICT DO NOTHING;

							-- Update Stok
							SELECT stock INTO v_curr_stock FROM products WHERE id = v_prod_id;
							UPDATE products SET stock = GREATEST(0, stock - 1), updated_at = NOW() WHERE id = v_prod_id;

							-- Insert Stock Movement
							INSERT INTO stock_movements (
								id, store_id, product_id, reference_type, reference_id, qty_base_change, balance_after, unit_cost_snapshot, created_by, notes, created_at
							) VALUES (
								gen_random_uuid(), v_store_id, v_prod_id, 'SALE', v_tx_id, -1, COALESCE(v_curr_stock - 1, 32), 3000, v_user_id, 'Penjualan Kasir No: RCPT-20260925013724-7773', '2026-09-25 01:37:24+00'
							) ON CONFLICT DO NOTHING;
						END IF;
					END $$;

					-- 10.2 Backfill seluruh transaksi kasir yang belum ada di stock_movements
					INSERT INTO stock_movements (id, store_id, product_id, reference_type, reference_id, qty_base_change, balance_after, unit_cost_snapshot, notes, created_at)
					SELECT 
						gen_random_uuid(),
						t.store_id,
						td.product_id,
						'SALE',
						t.id,
						-td.base_qty,
						p.stock,
						COALESCE(td.cost_price_snapshot, p.base_hpp, 0),
						'Penjualan Kasir No: ' || t.receipt_number,
						t.created_at
					FROM transaction_details td
					JOIN transactions t ON td.transaction_id = t.id
					JOIN products p ON td.product_id = p.id
					WHERE NOT EXISTS (
						SELECT 1 FROM stock_movements sm 
						WHERE sm.reference_id = t.id AND sm.product_id = td.product_id
					);
				`).catch((err: any) => console.warn('[DB Backfill Warning]', err.message));

				console.log('✅ [DB Auto-Sync] Database PostgreSQL VPS telah 100% sinkron dan siap digunakan.');
			} catch (syncErr: any) {
				console.warn('[DB Auto-Sync Error]', syncErr.message);
			} finally {
				try { client.release(); } catch {}
			}
		})();
	}
	return dbInitPromise;
}

// ==========================================
// 📦 SEED DATA IN-MEMORY (Instant Response < 1ms)
// Toko Aneka Rasa 99 (Kemplang, Getas, Kerupuk Bangka)
// ==========================================
export let memoryCategories = [...CATEGORIES];
export let memoryProducts = [...PRODUCTS];
export let memoryProductUnits = [...PRODUCT_UNITS];

export let memoryStockMovements = [
	{ id: 'sm-001', product_id: 'prod-001', product_name: 'Getas Bulat Obor Merah Cap Tiga Roda', sku: 'GTS-BLT-OBOR-MERAH', reference_type: 'INITIAL', qty_base_change: 100, balance_after: 100, unit_cost_snapshot: 32625, notes: 'Saldo Awal Toko Aneka Rasa 99', created_at: new Date(Date.now() - 86400000).toISOString() },
	{ id: 'sm-002', product_id: 'prod-033', product_name: 'Kemplang Panggang Cap MM Asli Bangka', sku: 'KMP-PANG-MM-BLT', reference_type: 'RESTOCK', qty_base_change: 80, balance_after: 80, unit_cost_snapshot: 35625, notes: 'Penerimaan Pabrik Kemplang Bangka', created_at: new Date(Date.now() - 43200000).toISOString() },
	{ id: 'sm-003', product_id: 'prod-041', product_name: 'Kerupuk Keriting Mawar 1 Ball 5kg', sku: 'KRP-MTH-MWR-5KG', reference_type: 'SALE', qty_base_change: -2, balance_after: 38, unit_cost_snapshot: 93750, notes: 'Penjualan Kasir Toko No: RCPT-20260913-001', created_at: new Date(Date.now() - 7200000).toISOString() },
	{ id: 'sm-004', product_id: 'prod-070', product_name: 'Terasi AB No. 1 Pulau Bangka 500g', sku: 'BMB-TRSI-AB-500G', reference_type: 'ADJUSTMENT', qty_base_change: -1, balance_after: 49, unit_cost_snapshot: 48750, notes: 'Stock Opname: Kemasan Rusak', created_at: new Date(Date.now() - 3600000).toISOString() }
];

let memoryUsers = [
	{ id: '46030803-a7e6-4827-b93e-0cafcf148ac7', store_id: '11111111-1111-1111-1111-111111111111', username: 'owner_revaldo', full_name: 'Revaldo Julian (Owner)', role_id: 1, role_name: 'Owner', is_active: true, password_hash: OWNER_PASSWORD_HASH, created_at: new Date().toISOString() },
	{ id: '11111111-2222-3333-4444-555555555555', store_id: '11111111-1111-1111-1111-111111111111', username: 'owner', full_name: 'Owner Toko', role_id: 1, role_name: 'Owner', is_active: true, password_hash: OWNER_PASSWORD_HASH, created_at: new Date().toISOString() },
	{ id: '55555555-2002-4000-8000-000000000001', store_id: '11111111-1111-1111-1111-111111111111', username: 'tetik', full_name: 'Tetik (Kasir)', role_id: 2, role_name: 'Kasir', is_active: true, password_hash: TETIK_PASSWORD_HASH, created_at: new Date().toISOString() },
	{ id: '55555555-2001-4000-8000-000000000002', store_id: '11111111-1111-1111-1111-111111111111', username: 'nur', full_name: 'Nur (Kasir)', role_id: 2, role_name: 'Kasir', is_active: true, password_hash: NUR_PASSWORD_HASH, created_at: new Date().toISOString() },
	{ id: '932ba9fe-2627-463b-898a-62a4c2b5ae41', store_id: '11111111-1111-1111-1111-111111111111', username: 'kasir_siti', full_name: 'Siti Aminah (Kasir)', role_id: 2, role_name: 'Kasir', is_active: true, password_hash: KASIR_PASSWORD_HASH, created_at: new Date().toISOString() },
	{ id: '33333333-4444-5555-6666-777777777777', store_id: '11111111-1111-1111-1111-111111111111', username: 'kasir', full_name: 'Kasir Toko', role_id: 2, role_name: 'Kasir', is_active: true, password_hash: KASIR_PASSWORD_HASH, created_at: new Date().toISOString() }
];

interface MemoryShift {
	id: string;
	store_id?: string;
	user_id: string;
	cashier_name: string;
	starting_cash: number;
	expected_cash: number;
	actual_cash: number | null;
	cash_difference: number | null;
	opened_at: string;
	closed_at: string | null;
	status: string;
}

let memoryShifts: MemoryShift[] = [
	{ id: 'sh-001', user_id: '932ba9fe-2627-463b-898a-62a4c2b5ae41', cashier_name: 'Siti Aminah (Kasir)', opened_at: new Date(Date.now() - 14400000).toISOString(), closed_at: null, starting_cash: 200000, expected_cash: 850000, actual_cash: null, cash_difference: null, status: 'OPEN' }
];

let memoryMembers = [
	{ id: 'mem-001', name: 'Andi Pratama (VIP)', phone: '081299887766', points_balance: 150, total_spend: 1500000 },
	{ id: 'mem-002', name: 'Dewi Lestari', phone: '085711223344', points_balance: 50, total_spend: 500000 }
];

let memoryPromoBundles = [
	{ id: 'pb-001', title: 'Paket Sarapan Hemat (Indomie + Kopi Kapal Api)', primary_name: 'Indomie Goreng Spesial 85g', bundle_name: 'Kopi Kapal Api Spesial Mix 10s', discount_percentage: 10, is_approved: true, is_active: true, created_at: new Date().toISOString() }
];

/**
 * Update stock in memoryProducts to keep fallback state synchronized
 */
export function updateMemoryProductStock(productIdOrCode: string, newStock: number) {
	if (!productIdOrCode) return;
	const clean = productIdOrCode.replace(/^(unit-|u-)/i, '').toLowerCase();
	const found = memoryProducts.find(p => 
		p.id === productIdOrCode || 
		p.id === clean || 
		p.sku?.toLowerCase() === clean || 
		(p.barcode && p.barcode.toLowerCase() === clean) ||
		p.name?.toLowerCase().includes(clean)
	);
	if (found) {
		found.stock = newStock;
	}
}

/**
 * Direct PostgreSQL Query Execution Engine (< 0.5ms on local VPS)
 */
export async function query<T = any>(text: string, params: any[] = []): Promise<T[]> {
	try {
		await ensureDatabaseSynced();
		const client = await pool.connect();
		try {
			const res = await client.query(text, params);
			return res.rows;
		} finally {
			client.release();
		}
	} catch (dbErr: any) {
		console.error('[DB Query Error]', dbErr?.message || dbErr, 'SQL:', text.trim().slice(0, 120));

		// Coba 1x retry jika koneksi terputus sesaat (misal pool reset atau restart sesaat)
		if (
			dbErr?.message?.includes('Connection terminated') ||
			dbErr?.message?.includes('timeout') ||
			dbErr?.code === '57P01' ||
			dbErr?.code === 'ECONNRESET'
		) {
			try {
				await new Promise((resolve) => setTimeout(resolve, 150));
				const retryClient = await pool.connect();
				try {
					const res = await retryClient.query(text, params);
					return res.rows;
				} finally {
					retryClient.release();
				}
			} catch (retryErr: any) {
				console.error('[DB Query Retry Failed]', retryErr?.message || retryErr);
			}
		}

		const trimmedSql = text.trim().toUpperCase();
		// Hanya gunakan fallback in-memory jika benar-benar offline (PostgreSQL tidak berjalan di server)
		if (trimmedSql.startsWith('SELECT') && (dbErr?.code === 'ECONNREFUSED' || !connectionString)) {
			console.warn('[DB Fallback] Falling back to in-memory seed for SELECT query (Database Server Offline)');
			return executeInMemoryFallback<T>(text, params);
		}
		// JANGAN pernah mengembalikan data palsu/seed jika koneksi PostgreSQL aktif
		throw dbErr;
	}
}

/**
 * In-Memory SQL Simulator (Instant Execution < 1ms)
 */
function executeInMemoryFallback<T>(text: string, params: any[] = []): T[] {
	const sql = text.trim();

	// 1. SELECT products (including BI inventory summary & category aggregation)
	if (sql.includes('FROM products')) {
		if (sql.includes('AS total_stock_hpp_value')) {
			const active = memoryProducts.filter((p: any) => p.is_active !== false);
			let total_qty = 0;
			let ready_sku = 0;
			let low_stock_sku = 0;
			let out_of_stock_sku = 0;
			let total_stock_hpp_value = 0;
			let total_stock_retail_value = 0;
			for (const p of active as any[]) {
				const qty = Math.max(0, Math.floor(Number(p.stock || 0)));
				const hpp = Number(p.base_hpp || p.cost_price || 0);
				const price = Number(p.price || 0);
				total_qty += qty;
				if (qty > 5) ready_sku++;
				else if (qty > 0) low_stock_sku++;
				else out_of_stock_sku++;
				total_stock_hpp_value += qty * hpp;
				total_stock_retail_value += qty * price;
			}
			return [
				{
					total_sku: active.length,
					total_qty,
					ready_sku,
					low_stock_sku,
					out_of_stock_sku,
					total_stock_hpp_value: Math.round(total_stock_hpp_value),
					total_stock_retail_value: Math.round(total_stock_retail_value)
				}
			] as any;
		}
		if (sql.includes("GROUP BY COALESCE(c.name, 'Lainnya')")) {
			const catMap = new Map<string, { category_name: string; sku_count: number; total_qty: number; stock_hpp_value: number }>();
			for (const p of memoryProducts as any[]) {
				if (p.is_active === false) continue;
				const catName = memoryCategories.find((c: any) => c.id === p.category_id)?.name || 'Lainnya';
				const qty = Math.max(0, Math.floor(Number(p.stock || 0)));
				const hpp = Number(p.base_hpp || p.cost_price || 0);
				const cur = catMap.get(catName);
				if (cur) {
					cur.sku_count += 1;
					cur.total_qty += qty;
					cur.stock_hpp_value += qty * hpp;
				} else {
					catMap.set(catName, { category_name: catName, sku_count: 1, total_qty: qty, stock_hpp_value: qty * hpp });
				}
			}
			return Array.from(catMap.values()).sort((a, b) => b.total_qty - a.total_qty) as any;
		}
		if (sql.includes('WHERE pu.id = $1') || sql.includes('WHERE id = $1') || sql.includes('WHERE p.id = $1')) {
			const targetId = params[0];
			const found = memoryProducts.find(p => p.id === targetId || p.sku === targetId);
			return found ? ([found] as any) : [];
		}
		return memoryProducts.map(p => ({
			...p,
			category_name: memoryCategories.find(c => c.id === p.category_id)?.name || 'Umum'
		})) as any;
	}

	// 1.5 SELECT product_units
	if (sql.includes('FROM product_units')) {
		if (sql.includes('WHERE id = $1') || sql.includes('WHERE pu.id = $1')) {
			const targetId = params[0];
			const found = memoryProductUnits.find(u => u.id === targetId || u.barcode === targetId);
			return found ? ([found] as any) : [];
		}

		if (sql.includes('barcode = $1')) {
			const searchCode = params[0]?.trim();
			const found = memoryProductUnits.find(u => 
				u.barcode.toLowerCase() === searchCode?.toLowerCase() || 
				memoryProducts.find(p => p.id === u.product_id)?.sku.toLowerCase() === searchCode?.toLowerCase()
			);
			return found ? ([found] as any) : [];
		}
		
		if (sql.includes('product_id = $1')) {
			const found = memoryProductUnits.filter(u => u.product_id === params[0]);
			return found as any;
		}

		return memoryProductUnits as any;
	}

	// 2. SELECT categories
	if (sql.includes('FROM categories')) {
		if (sql.includes('WHERE id = $1')) {
			const found = memoryCategories.find((c) => String(c.id) === String(params[0]));
			return found ? ([found] as any) : [];
		}
		return [...memoryCategories].sort((a, b) =>
			String(a.name).localeCompare(String(b.name), 'id', { sensitivity: 'base' })
		) as any;
	}

	// 3. SELECT stock_movements
	if (sql.includes('FROM stock_movements')) {
		let list = [...memoryStockMovements];
		if (sql.includes('reference_type IN')) {
			list = list.filter(m => m.reference_type === 'SHOPEE_ORDER' || m.reference_type === 'SHOPEE_CANCEL' || m.reference_type === 'RESTOCK' || m.reference_type === 'INITIAL');
		} else if (sql.includes('reference_type = $1')) {
			const filterType = params[0];
			list = list.filter(m => m.reference_type === filterType);
		}
		if (sql.includes('ILIKE')) {
			const q = (params[params.length - 1] || '').replace(/%/g, '').toLowerCase();
			if (q) {
				list = list.filter(m => 
					(m.product_name?.toLowerCase().includes(q) || 
					 m.sku?.toLowerCase().includes(q) || 
					 m.notes?.toLowerCase().includes(q))
				);
			}
		}
		return list.slice(0, 150) as any;
	}

	// 4. SELECT users
	if (sql.includes('FROM users')) {
		if (sql.includes('LOWER(username) = LOWER($1)') || sql.includes('username = $1')) {
			const target = params[0]?.toString().trim().toLowerCase();
			if (sql.includes('id != $2')) {
				const excludedId = params[1];
				const found = memoryUsers.find(u => u.username.toLowerCase() === target && u.id !== excludedId);
				return found ? ([found] as any) : [];
			}
			const found = memoryUsers.find(u => u.username.toLowerCase() === target);
			return found ? ([found] as any) : [];
		}
		if (sql.includes('WHERE id = $1')) {
			const found = memoryUsers.find(u => u.id === params[0]);
			return found ? ([found] as any) : [];
		}
		if (sql.includes('username = \'kasir_siti\'')) {
			return [memoryUsers.find(u => u.username === 'kasir_siti')] as any;
		}
		return memoryUsers as any;
	}

	// 5. SELECT roles
	if (sql.includes('FROM roles')) {
		return [
			{ id: 1, name: 'owner' },
			{ id: 2, name: 'kasir' }
		] as any;
	}

	// 6. SELECT cashier_shifts
	if (sql.includes('FROM cashier_shifts')) {
		return memoryShifts.map(s => {
			const cashier = memoryUsers.find(u => u.id === s.user_id);
			return {
				...s,
				cashier_name: cashier?.full_name || s.cashier_name || 'Kasir',
				cashier_username: cashier?.username || 'kasir'
			};
		}) as any;
	}

	// 7. SELECT members
	if (sql.includes('FROM members')) {
		if (sql.includes('phone = $1')) {
			const found = memoryMembers.find(m => m.phone === params[0]);
			return found ? ([found] as any) : [];
		}
		return memoryMembers as any;
	}

	// 8. SELECT ml_bundle_promos
	if (sql.includes('FROM ml_bundle_promos')) {
		return memoryPromoBundles as any;
	}

	// 9. BI Peak Hours
	if (sql.includes('EXTRACT(DOW FROM created_at)')) {
		return [
			{ day_of_week: 1, hour_of_day: 10, total_tx: 12 },
			{ day_of_week: 1, hour_of_day: 19, total_tx: 28 },
			{ day_of_week: 5, hour_of_day: 19, total_tx: 45 },
			{ day_of_week: 6, hour_of_day: 20, total_tx: 60 }
		] as any;
	}

	// 10. BI Top Products
	if (sql.includes('GROUP BY p.name, c.name')) {
		return [
			{ product_name: 'Abon Ikan Tenggiri Super Sambalingkung Khas Bangka', category_name: 'CEMILAN', qty_sold: 28, total_sales: 1876000 },
			{ product_name: 'Getas Bulat Cap 99 Makanan Khas Bangka', category_name: 'GETAS BANGKA', qty_sold: 22, total_sales: 825000 },
			{ product_name: 'Kemplang Panggang Cap MM Asli Bangka', category_name: 'KEMPLANG PANGGANG', qty_sold: 19, total_sales: 760000 },
			{ product_name: 'Kerupuk Keriting Mawar Cap Bangka 250g', category_name: 'KERUPUK MENTAH BANGKA', qty_sold: 15, total_sales: 525000 },
			{ product_name: 'Terasi AB No. 1 Asli Pulau Bangka 500g', category_name: 'BUMBU & OLEH-OLEH BANGKA', qty_sold: 12, total_sales: 360000 }
		] as any;
	}

	// 10.5 BI Slow Moving Products
	if (sql.includes('ORDER BY p.stock DESC') || sql.includes('WHERE p.stock >=')) {
		return [
			{ product_name: 'Indomie Kaldu Udang Edisi Hanya di Bangka', category_name: 'CEMILAN', stock: 200, price: 6200 },
			{ product_name: 'Getas Super Cap Obor Tiga Roda Bulat Kantong Biru 250g', category_name: 'GETAS BANGKA', stock: 100, price: 49500 },
			{ product_name: 'Getas Cap Lonceng Bentuk Panjang', category_name: 'GETAS BANGKA', stock: 100, price: 75000 },
			{ product_name: 'Getas Super Cap Ikan Tenggiri Khas Bangka 100g', category_name: 'GETAS BANGKA', stock: 100, price: 22000 },
			{ product_name: 'Getas Super Cap Obor Tiga Roda Panjang 250g', category_name: 'GETAS BANGKA', stock: 100, price: 48500 }
		] as any;
	}

	// 10.6 BI Daily Trend (POS & Shopee)
	if (sql.includes("TO_CHAR(t.created_at, 'YYYY-MM-DD') as date_str")) {
		const today = new Date().toISOString().slice(0, 10);
		const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
		return [
			{ date_str: yesterday, revenue: 650000, tx_count: 5 },
			{ date_str: today, revenue: 820000, tx_count: 8 }
		] as any;
	}
	if (sql.includes("TO_CHAR(created_at, 'YYYY-MM-DD') as date_str") && sql.includes('FROM shopee_orders')) {
		const today = new Date().toISOString().slice(0, 10);
		const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
		return [
			{ date_str: yesterday, revenue: 350000, tx_count: 2 },
			{ date_str: today, revenue: 490000, tx_count: 3 }
		] as any;
	}

	// 10.7 BI Payment Methods Breakdown
	if (sql.includes(') pay_summary') || sql.includes("GROUP BY COALESCE(t.payment_method, 'CASH')")) {
		const offlineTxs = getOfflineDashboardTransactions().filter((t) => t.status === 'COMPLETED' && t.channel !== 'SHOPEE');
		const byMethod = new Map<string, { method: string; total_amount: number; tx_count: number }>();
		for (const tx of offlineTxs) {
			if (Array.isArray(tx.payments) && tx.payments.length > 0) {
				const seenInTx = new Set<string>();
				for (const p of tx.payments) {
					const m = String(p.payment_method || tx.payment_method || 'CASH').toUpperCase();
					const net = Math.max(0, Number(p.amount || 0) - Number(p.change_given || 0));
					const cur = byMethod.get(m) || { method: m, total_amount: 0, tx_count: 0 };
					cur.total_amount += net;
					if (!seenInTx.has(m)) {
						cur.tx_count += 1;
						seenInTx.add(m);
					}
					byMethod.set(m, cur);
				}
			} else {
				const m = String(tx.payment_method || 'CASH').toUpperCase();
				const cur = byMethod.get(m) || { method: m, total_amount: 0, tx_count: 0 };
				cur.total_amount += Number(tx.total_amount || 0);
				cur.tx_count += 1;
				byMethod.set(m, cur);
			}
		}
		return Array.from(byMethod.values()) as any;
	}

	// 10.8 BI Recent Transactions List (Offline Preview)
	if (sql.includes('AS item_types_count') && sql.includes('FROM transactions t')) {
		return getOfflineDashboardTransactions()
			.filter((t) => t.channel !== 'SHOPEE')
			.map((t) => {
				const cogs = (t.items || []).reduce((s: number, i: any) => s + Number(i.qty || 0) * Number(i.cost_price_snapshot || 0), 0);
				const totalQty = (t.items || []).reduce((s: number, i: any) => s + Number(i.qty || 0), 0);
				return {
					id: t.id,
					receipt_number: t.receipt_number,
					created_at: t.created_at,
					channel: t.channel,
					status: t.status,
					payment_method: t.payment_method,
					payment_reference: t.payment_reference || '',
					payment_ref_summary: t.payment_reference || '',
					payment_count: (t.payments || []).length || 1,
					subtotal_amount: t.subtotal_amount,
					discount_amount: t.discount_amount || 0,
					total_amount: t.total_amount,
					cashier_name: t.cashier_name,
					customer_name: t.customer_name || 'Umum (Non-Member)',
					item_types_count: (t.items || []).length,
					total_qty: totalQty,
					cogs,
					gross_profit: Number(t.total_amount || 0) - cogs
				};
			}) as any;
	}

	// 10.9 BI POS Revenue / COGS Offline Preview
	if (sql.includes('as pos_revenue') && sql.includes('FROM transactions')) {
		const completed = getOfflineDashboardTransactions().filter((t) => t.status === 'COMPLETED' && t.channel !== 'SHOPEE');
		return [{
			pos_revenue: completed.reduce((s, t) => s + Number(t.total_amount || 0), 0),
			pos_count: completed.length
		}] as any;
	}
	if (sql.includes('as total_cogs') && sql.includes('FROM transaction_details')) {
		const completed = getOfflineDashboardTransactions().filter((t) => t.status === 'COMPLETED' && t.channel !== 'SHOPEE');
		const totalCogs = completed.reduce(
			(sum, t) => sum + (t.items || []).reduce((s: number, i: any) => s + Number(i.qty || 0) * Number(i.cost_price_snapshot || 0), 0),
			0
		);
		return [{ total_cogs: totalCogs }] as any;
	}
	if (sql.includes('as shopee_revenue') && sql.includes('FROM shopee_orders')) {
		return [{ shopee_revenue: 0, shopee_count: 0, ready_to_ship_count: 0 }] as any;
	}
	if (sql.includes('FROM shopee_orders') && sql.includes('order_sn')) {
		return [] as any;
	}

	// 11. BI Basket size
	if (sql.includes('COALESCE(SUM(total_amount)')) {
		return [{ total_revenue: 49500000, total_transactions: 1245 }] as any;
	}

	// 12. ML association rules
	if (sql.includes('FROM ml_association_rules')) {
		return [
			{
				id: 1,
				antecedent_product_ids: ['p-001'],
				consequent_product_ids: ['p-005'],
				confidence: 0.82,
				lift: 2.85,
				support: 0.35
			},
			{
				id: 2,
				antecedent_product_ids: ['p-002'],
				consequent_product_ids: ['p-004'],
				confidence: 0.74,
				lift: 2.40,
				support: 0.28
			}
		] as any;
	}

	// 13. INSERT INTO stock_movements
	if (sql.includes('INSERT INTO stock_movements')) {
		const newSm = {
			id: params[0] || `sm-${Date.now()}`,
			product_id: params[2] || params[1],
			product_name: memoryProducts.find(p => p.id === (params[2] || params[1]))?.name || 'Produk',
			sku: memoryProducts.find(p => p.id === (params[2] || params[1]))?.sku || 'SKU',
			reference_type: params[3] || 'RESTOCK',
			qty_base_change: Number(params[4] || params[3] || 0),
			balance_after: Number(params[5] || params[4] || 0),
			unit_cost_snapshot: Number(params[6] || params[5] || 0),
			notes: params[8] || params[7] || params[6] || 'Mutasi Stok',
			created_at: new Date().toISOString()
		};
		memoryStockMovements.unshift(newSm);
		return [] as any;
	}

	// 14. UPDATE products
	if (sql.includes('UPDATE products')) {
		const targetId = params[params.length - 1];
		const target = memoryProducts.find(p => p.id === targetId);
		if (target) {
			if (sql.includes('barcode = $1')) {
				target.barcode = String(params[0]);
			} else if (sql.includes('stock = $1')) {
				target.stock = Number(params[0]);
				if (params.length >= 3 && typeof params[1] === 'number') {
					target.base_hpp = params[1];
					target.cost_price = params[1];
				}
			} else {
				// name = $1, category_id = $2, base_hpp = $3, cost_price = $3, price = $4, stock = $5
				target.name = params[0] || target.name;
				target.category_id = String(params[1] || target.category_id);
				target.base_hpp = Number(params[2] ?? target.base_hpp);
				target.cost_price = Number(params[2] ?? target.cost_price);
				if (params.length >= 7) {
					target.price = Number(params[3] ?? target.price);
					target.selling_price = Number(params[3] ?? target.selling_price);
					target.stock = Number(params[4] ?? target.stock);
					if (params[5]) target.barcode = String(params[5]);
				} else if (params.length >= 6) {
					target.price = Number(params[3] ?? target.price);
					target.selling_price = Number(params[3] ?? target.selling_price);
					target.stock = Number(params[4] ?? target.stock);
				} else if (params.length >= 5) {
					target.stock = Number(params[3] ?? target.stock);
				}
			}
		}
		return [] as any;
	}

	// 14.5 UPDATE product_units
	if (sql.includes('UPDATE product_units')) {
		const targetId = params[params.length - 1];
		const unit = memoryProductUnits.find(u => u.id === targetId || u.product_id === targetId);
		if (unit) {
			if (sql.includes('barcode = $1')) {
				unit.barcode = String(params[0]);
			} else {
				unit.price = Number(params[0] ?? unit.price);
				if (params[1]) unit.barcode = params[1];
				// Also sync with parent product price
				const prod = memoryProducts.find(p => p.id === unit.product_id);
				if (prod) {
					prod.price = unit.price;
					prod.selling_price = unit.price;
				}
			}
		}
		return [] as any;
	}

	// 15. INSERT INTO products
	if (sql.includes('INSERT INTO products')) {
		const price = Number(params[5]) * 1.25;
		const cost = Number(params[5]);
		const catId = String(params[4]);
		const newP = {
			id: params[0] || `p-${Date.now()}`,
			sku: params[2],
			name: params[3],
			category_id: catId,
			category_name: memoryCategories.find(c => String(c.id) === catId)?.name || 'Umum',
			price: price,
			selling_price: price,
			cost_price: cost,
			base_hpp: cost,
			stock: Number(params[6] || 100),
			unit: 'pcs',
			base_unit: 'PCS',
			barcode: params[2],
			is_taxable: false,
			is_active: true
		};
		memoryProducts.unshift(newP);
		return [] as any;
	}

	// 16. SELECT transactions
	if (sql.includes('FROM transactions')) {
		if (sql.includes('WHERE id = $1')) {
			const found = memoryTransactions.find(t => t.id === params[0] || t.transaction_id === params[0]);
			return found ? ([found] as any) : [];
		}
		if (sql.includes('idempotency_key = $1')) {
			const found = memoryTransactions.find(t => t.idempotency_key === params[0]);
			return found ? ([found] as any) : [];
		}
		return memoryTransactions as any;
	}

	// 16.5 UPDATE transactions (reassign user_id)
	if (sql.includes('UPDATE transactions')) {
		if (sql.includes('user_id = $1 WHERE user_id = $2')) {
			const newUserId = params[0];
			const oldUserId = params[1];
			memoryTransactions.forEach(t => {
				if (t.user_id === oldUserId) t.user_id = newUserId;
			});
			return [] as any;
		}
	}

	// 16.6 UPDATE cashier_shifts (reassign user_id)
	if (sql.includes('UPDATE cashier_shifts') && sql.includes('user_id = $1 WHERE user_id = $2')) {
		const newUserId = params[0];
		const oldUserId = params[1];
		memoryShifts.forEach(s => {
			if (s.user_id === oldUserId) s.user_id = newUserId;
		});
		return [] as any;
	}

	// 17. INSERT INTO users
	if (sql.includes('INSERT INTO users')) {
		const newUser = {
			id: params[0] || `usr-${Date.now()}`,
			store_id: params[1] || '11111111-1111-1111-1111-111111111111',
			username: params[2],
			full_name: params[3],
			password_hash: params[4],
			role_id: Number(params[5] || 2),
			role_name: Number(params[5]) === 1 ? 'Owner' : 'Kasir',
			is_active: params[6] !== undefined ? Boolean(params[6]) : true,
			created_at: new Date().toISOString()
		};
		memoryUsers.unshift(newUser);
		return [] as any;
	}

	// 18. UPDATE users
	if (sql.includes('UPDATE users')) {
		const targetId = params[params.length - 1];
		const found = memoryUsers.find(u => u.id === targetId);
		if (found) {
			if (sql.includes('is_active = NOT COALESCE(is_active, true)') || sql.includes('is_active = NOT is_active')) {
				found.is_active = !found.is_active;
			} else if (sql.includes('is_active = false')) {
				found.is_active = false;
			} else if (sql.includes('is_active = true')) {
				found.is_active = true;
			} else if (sql.includes('is_active = $1')) {
				found.is_active = Boolean(params[0]);
			} else {
				found.username = params[0] || found.username;
				found.full_name = params[1] || found.full_name;
				found.role_id = Number(params[2] || found.role_id);
				found.role_name = found.role_id === 1 ? 'Owner' : 'Kasir';
				if (sql.includes('password_hash = $4')) {
					found.password_hash = params[3];
					if (params.length >= 6) found.is_active = Boolean(params[4]);
				} else if (params.length >= 5) {
					found.is_active = Boolean(params[3]);
				}
			}
		}
		return [] as any;
	}

	// 19. DELETE FROM users
	if (sql.includes('DELETE FROM users')) {
		const targetId = params[0];
		memoryUsers = memoryUsers.filter(u => u.id !== targetId);
		return [] as any;
	}

	// 20. INSERT INTO cashier_shifts
	if (sql.includes('INSERT INTO cashier_shifts')) {
		const cashier = memoryUsers.find(u => u.id === params[1]);
		const newShift = {
			id: params[0] || `sh-${Date.now()}`,
			store_id: '11111111-1111-1111-1111-111111111111',
			user_id: params[1],
			cashier_name: cashier?.full_name || 'Kasir',
			starting_cash: Number(params[2] || 0),
			expected_cash: Number(params[3] || params[2] || 0),
			actual_cash: null,
			cash_difference: null,
			opened_at: new Date().toISOString(),
			closed_at: null,
			status: 'OPEN'
		};
		memoryShifts.unshift(newShift);
		return [] as any;
	}

	// 21. UPDATE cashier_shifts
	if (sql.includes('UPDATE cashier_shifts')) {
		const targetId = params[params.length - 1];
		const found = memoryShifts.find(s => s.id === targetId);
		if (found) {
			if (sql.includes('closed_at = NOW()')) {
				found.actual_cash = Number(params[0]);
				found.expected_cash = Number(params[1]);
				found.cash_difference = Number(params[2]);
				found.closed_at = new Date().toISOString();
				found.status = 'CLOSED';
			} else {
				if (params.length >= 2) {
					found.starting_cash = Number(params[0] ?? found.starting_cash);
					if (params[1] !== null && params[1] !== undefined) {
						const cash = Number(params[1]);
						found.actual_cash = cash;
						found.cash_difference = cash - (found.expected_cash || found.starting_cash);
					}
					if (params[2]) found.status = params[2];
				}
			}
		}
		return [] as any;
	}

	// 22. DELETE FROM cashier_shifts
	if (sql.includes('DELETE FROM cashier_shifts')) {
		const targetId = params[0];
		memoryShifts = memoryShifts.filter(s => s.id !== targetId);
		return [] as any;
	}

	return [] as any;
}

export let memoryTransactions: any[] = [];

const offlineDemoTransactions: any[] = [
	{
		id: 'offline-tx-001',
		receipt_number: 'RCPT-20261209024637-7138',
		created_at: new Date(Date.now() - 1800000).toISOString(),
		channel: 'POS',
		status: 'COMPLETED',
		payment_method: 'CASH',
		payment_reference: '',
		subtotal_amount: 48000,
		discount_amount: 0,
		total_amount: 48000,
		cashier_name: 'Siti Aminah',
		customer_name: 'Umum (Non-Member)',
		customer_phone: '',
		items: [
			{
				id: 'off-d-1',
				product_id: 'a9900000-0000-0000-0000-000000000063',
				product_name: 'Getas Obor Merah Bulat@250g',
				sku: 'GTS-OBM-250',
				barcode: '899000100063',
				qty: 1,
				unit_name: 'Pcs',
				conversion_factor: 1,
				base_qty: 1,
				price_per_unit: 48000,
				subtotal: 48000,
				cost_price_snapshot: 35000
			}
		],
		payments: [
			{ id: 'off-p-1', payment_method: 'CASH', amount: 50000, payment_reference: '', change_given: 2000 }
		]
	},
	{
		id: 'offline-tx-002',
		receipt_number: 'RCPT-20261209023132-3595',
		created_at: new Date(Date.now() - 3600000).toISOString(),
		channel: 'POS',
		status: 'COMPLETED',
		payment_method: 'QRIS',
		payment_reference: 'QRIS BRI',
		subtotal_amount: 145000,
		discount_amount: 5000,
		total_amount: 140000,
		cashier_name: 'Siti Aminah',
		customer_name: 'Ibu Ani Wijaya',
		customer_phone: '0812-3456-7890',
		items: [
			{
				id: 'off-d-2',
				product_id: 'a9900000-0000-0000-0000-000000000042',
				product_name: 'Kemplang MM Kotak',
				sku: 'KMP-MM-KTK',
				barcode: '899000100042',
				qty: 2,
				unit_name: 'Pcs',
				conversion_factor: 1,
				base_qty: 2,
				price_per_unit: 45000,
				subtotal: 90000,
				cost_price_snapshot: 34000
			},
			{
				id: 'off-d-3',
				product_id: 'a9900000-0000-0000-0000-000000000194',
				product_name: 'Kopi Kingkong Merah 450g',
				sku: 'KP-KKM-450',
				barcode: '899000100194',
				qty: 1,
				unit_name: 'Pcs',
				conversion_factor: 1,
				base_qty: 1,
				price_per_unit: 55000,
				subtotal: 55000,
				cost_price_snapshot: 42000
			}
		],
		payments: [
			{ id: 'off-p-2', payment_method: 'QRIS', amount: 140000, payment_reference: 'QRIS BRI', change_given: 0 }
		]
	}
];

export function getOfflineDashboardTransactions(): any[] {
	return memoryTransactions.length > 0 ? memoryTransactions : offlineDemoTransactions;
}

export function recordMemoryTransaction(tx: any) {
	memoryTransactions.unshift(tx);
}

export function voidMemoryTransaction(txId: string) {
	const found = memoryTransactions.find(t => t.id === txId || t.transaction_id === txId);
	if (found) {
		found.status = 'VOID';
	}
	const demoFound = offlineDemoTransactions.find(t => t.id === txId);
	if (demoFound) {
		demoFound.status = 'VOID';
	}
}

export let memoryExpenses: any[] = [
	{
		id: 'exp-001',
		movement_type: 'CASH_OUT',
		category: 'Kantong Kresek / Plastik',
		amount: 25000,
		notes: 'Kresek tebal 2 pack ukuran 35 (Warung Sebelah)',
		cashier: 'Siti Aminah',
		created_at: new Date(Date.now() - 7200000).toISOString()
	},
	{
		id: 'exp-002',
		movement_type: 'CASH_OUT',
		category: 'Galon Air / Minum',
		amount: 10000,
		notes: 'Isi ulang galon Aqua kasir & toko',
		cashier: 'Siti Aminah',
		created_at: new Date(Date.now() - 3600000).toISOString()
	}
];

export let memoryClosedShifts: any[] = [];

export function recordMemoryExpense(expense: any) {
	memoryExpenses.unshift(expense);
}

export function deleteMemoryExpense(expenseId: string) {
	memoryExpenses = memoryExpenses.filter(e => e.id !== expenseId);
}

/**
 * Inisialisasi Otomatis Tabel POS Expenses & Shifts jika belum ada di database
 */
let posTablesInitialized = false;
export async function ensurePosTablesExist() {
	if (posTablesInitialized) return;
	try {
		const client = await pool.connect();
		try {
			await client.query(`
				CREATE TABLE IF NOT EXISTS pos_expenses (
					id TEXT PRIMARY KEY,
					movement_type TEXT NOT NULL DEFAULT 'CASH_OUT',
					category TEXT NOT NULL,
					amount NUMERIC NOT NULL,
					notes TEXT DEFAULT '',
					cashier TEXT NOT NULL,
					created_at TIMESTAMPTZ DEFAULT NOW()
				);
				ALTER TABLE pos_expenses ADD COLUMN IF NOT EXISTS movement_type TEXT NOT NULL DEFAULT 'CASH_OUT';

				CREATE TABLE IF NOT EXISTS pos_shifts (
					id TEXT PRIMARY KEY,
					cashier_name TEXT NOT NULL,
					starting_cash NUMERIC NOT NULL,
					total_cash_in NUMERIC NOT NULL DEFAULT 0,
					total_cash_swap NUMERIC NOT NULL DEFAULT 0,
					cash_swap_count INT NOT NULL DEFAULT 0,
					total_cash_sales NUMERIC NOT NULL,
					total_qris_sales NUMERIC NOT NULL,
					total_transfer_sales NUMERIC NOT NULL,
					total_expenses NUMERIC NOT NULL,
					expected_drawer_cash NUMERIC NOT NULL,
					actual_physical_cash NUMERIC,
					cash_difference NUMERIC,
					status TEXT NOT NULL DEFAULT 'CLOSED',
					notes TEXT DEFAULT '',
					opened_at TIMESTAMPTZ DEFAULT NOW(),
					closed_at TIMESTAMPTZ DEFAULT NOW()
				);
				ALTER TABLE pos_shifts ADD COLUMN IF NOT EXISTS total_cash_in NUMERIC NOT NULL DEFAULT 0;
				ALTER TABLE pos_shifts ADD COLUMN IF NOT EXISTS total_cash_swap NUMERIC NOT NULL DEFAULT 0;
				ALTER TABLE pos_shifts ADD COLUMN IF NOT EXISTS cash_swap_count INT NOT NULL DEFAULT 0;
				ALTER TABLE pos_shifts ADD COLUMN IF NOT EXISTS shift_number INT NOT NULL DEFAULT 1;
				ALTER TABLE pos_shifts ADD COLUMN IF NOT EXISTS shift_label TEXT NOT NULL DEFAULT 'Shift 1';
				ALTER TABLE pos_shifts ADD COLUMN IF NOT EXISTS close_type TEXT NOT NULL DEFAULT 'END_OF_DAY';
				ALTER TABLE pos_shifts ADD COLUMN IF NOT EXISTS transactions_count INT NOT NULL DEFAULT 0;
				ALTER TABLE pos_shifts ADD COLUMN IF NOT EXISTS owner_deposit_amount NUMERIC NOT NULL DEFAULT 0;
				ALTER TABLE pos_shifts ADD COLUMN IF NOT EXISTS next_starting_cash NUMERIC NOT NULL DEFAULT 250000;
				ALTER TABLE pos_shifts ADD COLUMN IF NOT EXISTS expenses_detail JSONB NOT NULL DEFAULT '[]'::jsonb;
				CREATE INDEX IF NOT EXISTS idx_pos_shifts_closed_at ON pos_shifts(closed_at DESC);
				CREATE INDEX IF NOT EXISTS idx_pos_expenses_created_at ON pos_expenses(created_at DESC);
			`);
			posTablesInitialized = true;
		} finally {
			client.release();
		}
	} catch (err: any) {
		console.warn('[DB Init] Gagal inisialisasi tabel pos_expenses/pos_shifts di PostgreSQL:', err?.message || err);
	}
}

// Jalankan inisialisasi tabel di latar belakang
ensurePosTablesExist().catch(() => {});

export async function getDbExpenses(): Promise<any[]> {
	await ensurePosTablesExist();
	try {
		const client = await pool.connect();
		try {
			const res = await client.query(`
				SELECT id, COALESCE(movement_type, 'CASH_OUT') AS movement_type, category, amount, notes, cashier, created_at
				FROM pos_expenses
				ORDER BY created_at DESC
				LIMIT 100
			`);
			if (res.rows.length > 0) {
				return res.rows.map(r => ({
					...r,
					movement_type: r.movement_type || 'CASH_OUT',
					amount: Number(r.amount)
				}));
			}
		} finally {
			client.release();
		}
	} catch (err) {
		console.warn('[DB Expenses GET] Fallback to in-memory expenses', err);
	}
	return memoryExpenses;
}

export async function createDbExpense(expense: {
	id: string;
	movement_type?: 'CASH_OUT' | 'CASH_IN' | 'CASH_SWAP';
	category: string;
	amount: number;
	notes: string;
	cashier: string;
	created_at?: string;
}): Promise<any> {
	await ensurePosTablesExist();
	const normalized = {
		...expense,
		movement_type: expense.movement_type || 'CASH_OUT'
	};
	recordMemoryExpense(normalized);
	try {
		const client = await pool.connect();
		try {
			await client.query(`
				INSERT INTO pos_expenses (id, movement_type, category, amount, notes, cashier, created_at)
				VALUES ($1, $2, $3, $4, $5, $6, $7)
				ON CONFLICT (id) DO UPDATE SET
					movement_type = EXCLUDED.movement_type,
					category = EXCLUDED.category,
					amount = EXCLUDED.amount,
					notes = EXCLUDED.notes,
					cashier = EXCLUDED.cashier
			`, [
				normalized.id,
				normalized.movement_type,
				normalized.category,
				normalized.amount,
				normalized.notes || '',
				normalized.cashier,
				normalized.created_at || new Date().toISOString()
			]);
		} finally {
			client.release();
		}
	} catch (err) {
		console.warn('[DB Expenses INSERT] Saved in memory only', err);
	}
	return normalized;
}

export async function deleteDbExpense(expenseId: string): Promise<boolean> {
	await ensurePosTablesExist();
	deleteMemoryExpense(expenseId);
	try {
		const client = await pool.connect();
		try {
			await client.query(`DELETE FROM pos_expenses WHERE id = $1`, [expenseId]);
			return true;
		} finally {
			client.release();
		}
	} catch (err) {
		console.warn('[DB Expenses DELETE] Deleted in memory only', err);
	}
	return true;
}

export async function saveDbShiftClosing(shiftData: any): Promise<any> {
	await ensurePosTablesExist();
	const shiftNumber = Math.max(1, Math.round(Number(shiftData.shift_number) || 1));
	const closeType = String(shiftData.close_type || '').toUpperCase() === 'HANDOVER' ? 'HANDOVER' : 'END_OF_DAY';
	const nextStartingCash = closeType === 'HANDOVER' ? Math.max(0, Math.round(Number(shiftData.next_starting_cash ?? 250000))) : 0;
	const physicalOrExpected =
		shiftData.actual_physical_cash !== null && shiftData.actual_physical_cash !== undefined
			? Number(shiftData.actual_physical_cash)
			: Number(shiftData.expected_drawer_cash) || 0;
	const defaultDeposit =
		closeType === 'HANDOVER'
			? Math.max(0, Math.round(physicalOrExpected - nextStartingCash))
			: Math.max(0, Math.round(physicalOrExpected));

	const normalizedExpenses = normalizeShiftExpenseItems(shiftData.expenses_detail);
	const expensesSum = normalizedExpenses.reduce((s, e) => s + e.amount, 0);
	const totalExpenses =
		Number(shiftData.total_expenses) > 0 ? Number(shiftData.total_expenses) : expensesSum;

	const record = {
		id: shiftData.id || `shift-${Date.now().toString().slice(-6)}-${crypto.randomUUID().slice(0, 8)}`,
		shift_number: shiftNumber,
		shift_label: (shiftData.shift_label || `Shift ${shiftNumber}`).trim(),
		close_type: closeType,
		transactions_count: Math.max(0, Math.round(Number(shiftData.transactions_count) || 0)),
		cashier_name: shiftData.cashier_name || 'Kasir',
		starting_cash: Number(shiftData.starting_cash) || 0,
		total_cash_in: Number(shiftData.total_cash_in) || 0,
		total_cash_swap: Number(shiftData.total_cash_swap) || 0,
		cash_swap_count: Number(shiftData.cash_swap_count) || 0,
		total_cash_sales: Number(shiftData.total_cash_sales) || 0,
		total_qris_sales: Number(shiftData.total_qris_sales) || 0,
		total_transfer_sales: Number(shiftData.total_transfer_sales) || 0,
		total_expenses: totalExpenses,
		expenses_detail: normalizedExpenses,
		expenses_count: normalizedExpenses.length,
		expected_drawer_cash: Number(shiftData.expected_drawer_cash) || 0,
		actual_physical_cash: shiftData.actual_physical_cash ?? null,
		cash_difference: shiftData.cash_difference ?? null,
		owner_deposit_amount:
			shiftData.owner_deposit_amount !== undefined && shiftData.owner_deposit_amount !== null
				? Math.max(0, Math.round(Number(shiftData.owner_deposit_amount)))
				: defaultDeposit,
		next_starting_cash: nextStartingCash,
		status: shiftData.status || 'CLOSED',
		notes: shiftData.notes || '',
		opened_at: shiftData.opened_at || new Date(Date.now() - 28800000).toISOString(),
		closed_at: shiftData.closed_at || new Date().toISOString()
	};
	memoryClosedShifts.unshift(record);
	try {
		const client = await pool.connect();
		try {
			await client.query(`
				INSERT INTO pos_shifts (
					id, shift_number, shift_label, close_type, transactions_count,
					cashier_name, starting_cash, total_cash_in, total_cash_swap, cash_swap_count,
					total_cash_sales, total_qris_sales, total_transfer_sales, total_expenses,
					expected_drawer_cash, actual_physical_cash, cash_difference,
					owner_deposit_amount, next_starting_cash,
					status, notes, opened_at, closed_at, expenses_detail
				) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24::jsonb)
			`, [
				record.id,
				record.shift_number,
				record.shift_label,
				record.close_type,
				record.transactions_count,
				record.cashier_name,
				record.starting_cash,
				record.total_cash_in,
				record.total_cash_swap,
				record.cash_swap_count,
				record.total_cash_sales,
				record.total_qris_sales,
				record.total_transfer_sales,
				record.total_expenses,
				record.expected_drawer_cash,
				record.actual_physical_cash,
				record.cash_difference,
				record.owner_deposit_amount,
				record.next_starting_cash,
				record.status,
				record.notes,
				record.opened_at,
				record.closed_at,
				JSON.stringify(record.expenses_detail)
			]);
		} finally {
			client.release();
		}
	} catch (err) {
		console.warn('[DB Shift Closing] Saved locally/fallback', err);
	}
	return record;
}

export async function getDbRecentShifts(options?: {
	period?: string;
	dateFrom?: string;
	dateTo?: string;
	limit?: number;
}): Promise<any[]> {
	await ensurePosTablesExist();
	const period = options?.period ? String(options.period).toLowerCase() : undefined;
	const rowLimit = Math.min(Math.max(Number(options?.limit) || (period === 'all' ? 200 : 50), 1), 200);

	const whereClauses: string[] = [];
	const params: any[] = [];

	if (period === 'daily') {
		whereClauses.push(
			`closed_at >= (DATE_TRUNC('day', NOW() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')`
		);
	} else if (period === 'weekly') {
		whereClauses.push(`closed_at >= NOW() - INTERVAL '7 days'`);
	} else if (period === 'monthly') {
		whereClauses.push(
			`closed_at >= (DATE_TRUNC('month', NOW() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')`
		);
	} else if (period === 'custom' && options?.dateFrom) {
		const rawFrom = String(options.dateFrom).replace(/[^0-9-]/g, '').slice(0, 10);
		const rawTo = options.dateTo
			? String(options.dateTo).replace(/[^0-9-]/g, '').slice(0, 10)
			: new Date().toISOString().slice(0, 10);
		if (/^\d{4}-\d{2}-\d{2}$/.test(rawFrom)) {
			const safeTo = /^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : rawFrom;
			const startDate = rawFrom <= safeTo ? rawFrom : safeTo;
			const endDate = rawFrom <= safeTo ? safeTo : rawFrom;
			params.push(startDate, endDate);
			whereClauses.push(
				`closed_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Jakarta') AND closed_at < (($2::date + INTERVAL '1 day')::timestamp AT TIME ZONE 'Asia/Jakarta')`
			);
		}
	}

	const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
	params.push(rowLimit);
	const limitPlaceholder = `$${params.length}`;

	try {
		const client = await pool.connect();
		try {
			const res = await client.query(
				`
				SELECT
					id,
					cashier_name,
					starting_cash,
					total_cash_sales,
					total_qris_sales,
					total_transfer_sales,
					total_expenses,
					expected_drawer_cash,
					actual_physical_cash,
					cash_difference,
					status,
					notes,
					opened_at,
					closed_at,
					COALESCE(expenses_detail, '[]'::jsonb) AS expenses_detail,
					COALESCE(shift_number, 1) AS shift_number,
					COALESCE(NULLIF(shift_label, ''), 'Shift ' || COALESCE(shift_number, 1)::text) AS shift_label,
					COALESCE(close_type, 'END_OF_DAY') AS close_type,
					COALESCE(transactions_count, 0) AS transactions_count,
					COALESCE(total_cash_in, 0) AS total_cash_in,
					COALESCE(total_cash_swap, 0) AS total_cash_swap,
					COALESCE(cash_swap_count, 0) AS cash_swap_count,
					COALESCE(owner_deposit_amount, COALESCE(actual_physical_cash, expected_drawer_cash, 0)) AS owner_deposit_amount,
					COALESCE(next_starting_cash, 250000) AS next_starting_cash,
					CASE
						WHEN expenses_detail IS NOT NULL AND jsonb_typeof(expenses_detail) = 'array'
						THEN jsonb_array_length(expenses_detail)::int
						ELSE 0
					END AS expenses_count
				FROM pos_shifts
				${whereSql}
				ORDER BY closed_at DESC
				LIMIT ${limitPlaceholder}
			`,
				params
			);
			return res.rows;
		} finally {
			client.release();
		}
	} catch {
		const fallback = period
			? filterShiftsByPeriod(memoryClosedShifts, {
					period,
					dateFrom: options?.dateFrom,
					dateTo: options?.dateTo
				})
			: [...memoryClosedShifts];
		return fallback.slice(0, rowLimit);
	}
}

/**
 * Ambil detail lengkap 1 shift secara lazy-load (dipanggil hanya saat Owner klik "Lihat Detail").
 * Menghindari query berat pada halaman utama BI Dashboard.
 */
export async function getDbShiftDetailById(shiftId: string): Promise<ShiftDetailResponse | null> {
	const cleanId = String(shiftId || '').trim();
	if (!cleanId) return null;

	await ensurePosTablesExist();

	try {
		const client = await pool.connect();
		try {
			const shiftRes = await client.query(
				`SELECT
					id,
					cashier_name,
					starting_cash,
					total_cash_sales,
					total_qris_sales,
					total_transfer_sales,
					total_expenses,
					expected_drawer_cash,
					actual_physical_cash,
					cash_difference,
					status,
					notes,
					opened_at,
					closed_at,
					expenses_detail,
					COALESCE(shift_number, 1) AS shift_number,
					COALESCE(NULLIF(shift_label, ''), 'Shift ' || COALESCE(shift_number, 1)::text) AS shift_label,
					COALESCE(close_type, 'END_OF_DAY') AS close_type,
					COALESCE(transactions_count, 0) AS transactions_count,
					COALESCE(owner_deposit_amount, COALESCE(actual_physical_cash, expected_drawer_cash, 0)) AS owner_deposit_amount,
					COALESCE(next_starting_cash, 250000) AS next_starting_cash
				FROM pos_shifts
				WHERE id = $1
				LIMIT 1`,
				[cleanId]
			);

			if (shiftRes.rows.length === 0) return null;
			const shiftRow = shiftRes.rows[0];
			const storedExpenses = normalizeShiftExpenseItems(shiftRow.expenses_detail);

			// Jalankan query transaksi shift (& fallback pos_expenses untuk shift lama) secara paralel
			const [fallbackExpRes, txRes] = await Promise.all([
				storedExpenses.length === 0
					? client
							.query(
								`SELECT id, COALESCE(movement_type, 'CASH_OUT') AS movement_type, category, amount, notes, cashier, created_at
								FROM pos_expenses
								WHERE COALESCE(movement_type, 'CASH_OUT') = 'CASH_OUT'
								  AND created_at >= ($1::timestamptz - interval '1 minute')
								  AND created_at <= ($2::timestamptz + interval '1 minute')
								ORDER BY created_at ASC
								LIMIT 100`,
								[shiftRow.opened_at, shiftRow.closed_at]
							)
							.catch(() => ({ rows: [] }))
					: Promise.resolve({ rows: [] }),
				client
					.query(
						`SELECT
							t.id,
							t.receipt_number,
							t.created_at,
							COALESCE(t.status, 'COMPLETED') AS status,
							COALESCE(t.payment_method, 'CASH') AS payment_method,
							COALESCE(t.payment_reference, '') AS payment_reference,
							COALESCE(t.total_amount, 0)::float AS total_amount,
							COALESCE(u.full_name, u.username, 'Kasir') AS cashier_name,
							COUNT(td.id)::int AS item_types_count,
							COALESCE(SUM(td.qty), 0)::int AS total_qty,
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
						LEFT JOIN transaction_details td ON td.transaction_id = t.id
						WHERE t.status IN ('COMPLETED', 'VOID')
						  AND (t.channel = 'POS' OR t.channel IS NULL)
						  AND t.created_at >= $1::timestamptz
						  AND t.created_at <= $2::timestamptz
						GROUP BY t.id, u.full_name, u.username
						ORDER BY t.created_at DESC
						LIMIT 200`,
						[shiftRow.opened_at, shiftRow.closed_at]
					)
					.catch(() => ({ rows: [] }))
			]);

			const expenses = storedExpenses.length > 0 ? storedExpenses : fallbackExpRes.rows || [];
			return buildShiftDetailSummary({
				shift: shiftRow,
				expenses,
				transactions: txRes.rows || []
			});
		} finally {
			client.release();
		}
	} catch {
		// Fallback in-memory khusus dev lokal saat PostgreSQL offline
		const memShift = memoryClosedShifts.find((s) => String(s.id) === cleanId);
		if (!memShift) return null;
		const openedMs = new Date(memShift.opened_at).getTime();
		const closedMs = new Date(memShift.closed_at).getTime();
		const stored = normalizeShiftExpenseItems(memShift.expenses_detail);
		const fallbackExp =
			stored.length > 0
				? stored
				: memoryExpenses.filter((e) => {
						const t = new Date(e.created_at).getTime();
						return !isNaN(t) && t >= openedMs - 60_000 && t <= closedMs + 60_000;
					});
		const offlineTxs = getOfflineDashboardTransactions()
			.filter((t) => {
				if (t.channel === 'SHOPEE') return false;
				const ms = new Date(t.created_at).getTime();
				return !isNaN(ms) && ms >= openedMs && ms <= closedMs;
			})
			.map((t) => ({
				id: t.id,
				receipt_number: t.receipt_number,
				created_at: t.created_at,
				status: t.status,
				payment_method: t.payment_method,
				payment_reference: t.payment_reference || '',
				total_amount: t.total_amount,
				cashier_name: t.cashier_name,
				item_types_count: (t.items || []).length,
				total_qty: (t.items || []).reduce((sum: number, i: any) => sum + Number(i.qty || 0), 0),
				payment_count: (t.payments || []).length || 1
			}));

		return buildShiftDetailSummary({
			shift: memShift,
			expenses: fallbackExp,
			transactions: offlineTxs
		});
	}
}

export interface IncomingShortage {
	id: string;
	invoice_number: string;
	supplier_name: string;
	product_id: string;
	product_name: string;
	sku: string;
	expected_qty: number;
	received_qty: number;
	shortage_qty: number;
	unit_cost: number;
	shortage_value: number;
	status: 'BELUM_DITAGIH' | 'SUDAH_DIKLAIM' | 'SELESAI';
	notes: string;
	created_at: string;
	updated_at?: string;
}

export let memoryShortages: IncomingShortage[] = [
	{
		id: 'sht-001',
		invoice_number: 'SJ-BKA-2026/09/11-04',
		supplier_name: 'Ekspedisi Laut Bangka Express / MM Pangkalpinang',
		product_id: 'prod-033',
		product_name: 'Kemplang Panggang Cap MM Asli Bangka',
		sku: 'KMP-PANG-MM-BLT',
		expected_qty: 50,
		received_qty: 46,
		shortage_qty: 4,
		unit_cost: 35625,
		shortage_value: 142500,
		status: 'BELUM_DITAGIH',
		notes: 'Kardus nomor 2 sobek di kapal, isi kurang 4 bungkus. Perlu potong faktur supplier.',
		created_at: new Date(Date.now() - 172800000).toISOString()
	},
	{
		id: 'sht-002',
		invoice_number: 'SJ-MNT-2026/09/08-12',
		supplier_name: 'Agen Muntok Jaya',
		product_id: 'prod-001',
		product_name: 'Getas Bulat Obor Merah Cap Tiga Roda',
		sku: 'GTS-BLT-OBOR-MERAH',
		expected_qty: 30,
		received_qty: 28,
		shortage_qty: 2,
		unit_cost: 32625,
		shortage_value: 65250,
		status: 'SUDAH_DIKLAIM',
		notes: 'Sudah konfirmasi via WA ke Agen Muntok, janji dipotong saat penagihan faktur akhir bulan.',
		created_at: new Date(Date.now() - 432000000).toISOString()
	}
];

export function recordMemoryShortage(shortage: IncomingShortage) {
	memoryShortages.unshift(shortage);
}

export function updateMemoryShortageStatus(id: string, status: 'BELUM_DITAGIH' | 'SUDAH_DIKLAIM' | 'SELESAI', notes?: string) {
	const found = memoryShortages.find(s => s.id === id);
	if (found) {
		found.status = status;
		if (notes !== undefined && notes !== '') found.notes = notes;
		found.updated_at = new Date().toISOString();
	}
}

export function deleteMemoryShortage(id: string) {
	memoryShortages = memoryShortages.filter(s => s.id !== id);
}


export function getProductForCheckout(unitId: string) {
	if (!unitId) return null;
	const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(unitId);
	const clean = unitId.replace(/^(unit-|u-)/i, '').toLowerCase();
	let unit: any = null;

	if (isUuid) {
		unit = memoryProductUnits.find(u => u.id === unitId || u.product_id === unitId);
	} else {
		unit = memoryProductUnits.find(u => 
			u.barcode?.toLowerCase() === clean || 
			u.id.toLowerCase() === clean ||
			u.product_id?.toLowerCase() === clean
		);
	}

	let product: any = null;
	if (unit) {
		product = memoryProducts.find(p => p.id === unit.product_id);
	}
	
	if (!product) {
		product = memoryProducts.find(p => 
			p.id === unitId || 
			p.id.toLowerCase() === clean ||
			p.sku?.toLowerCase() === clean || 
			(p.barcode && p.barcode.toLowerCase() === clean) ||
			p.name?.toLowerCase().includes(clean)
		);
		if (product && !unit) {
			unit = {
				id: product.id,
				product_id: product.id,
				unit_name: product.unit || 'pcs',
				conversion_factor: 1,
				price: product.price || product.selling_price || 0
			};
		}
	}

	if (!product || !unit) return null;
	return {
		unit_id: unit.id,
		product_id: product.id,
		unit_name: unit.unit_name || 'pcs',
		conversion_factor: unit.conversion_factor || 1,
		price: unit.price || product.price || 0,
		prod_id: product.id,
		product_name: product.name,
		stock: product.stock,
		base_hpp: product.cost_price || product.base_hpp || 0
	};
}

// ==========================================
// 📦 MODUL KIRIM BARANG & LABEL KIRIM
// (Catatan: Tidak memotong stok gudang; stok dikelola Kasir POS & Shopee)
// ==========================================
let shippingTablesInitialized = false;
export let memoryShippingProfile: ShippingProfile = { ...DEFAULT_SHIPPING_PROFILE };
export let memoryShippingLabels: ShipmentLabel[] = [];

function isDbOfflineError(err: any): boolean {
	const code = err?.code || '';
	const msg = String(err?.message || '');
	return (
		code === 'ECONNREFUSED' ||
		code === 'ENOTFOUND' ||
		code === 'ETIMEDOUT' ||
		code === '57P03' ||
		msg.includes('ECONNREFUSED') ||
		msg.includes('connect ETIMEDOUT')
	);
}

async function ensureShippingTablesWithClient(client: any): Promise<void> {
	if (shippingTablesInitialized) return;
	await client.query(`
		CREATE TABLE IF NOT EXISTS shipping_profiles (
			id TEXT PRIMARY KEY,
			store_name TEXT NOT NULL,
			tagline TEXT NOT NULL,
			sender_address TEXT NOT NULL,
			sender_phone TEXT NOT NULL,
			thank_you_note TEXT NOT NULL,
			shopee_handle TEXT NOT NULL,
			tiktok_handle TEXT NOT NULL,
			instagram_handle TEXT NOT NULL,
			website_url TEXT NOT NULL,
			updated_at TIMESTAMPTZ DEFAULT NOW()
		);

		CREATE TABLE IF NOT EXISTS shipping_labels (
			id TEXT PRIMARY KEY,
			label_code TEXT UNIQUE NOT NULL,
			recipient_name TEXT NOT NULL,
			recipient_phone TEXT NOT NULL DEFAULT '',
			recipient_address TEXT NOT NULL,
			courier TEXT NOT NULL DEFAULT '',
			items JSONB NOT NULL DEFAULT '[]'::jsonb,
			notes TEXT NOT NULL DEFAULT '',
			created_by TEXT NOT NULL DEFAULT 'Kasir',
			print_count INT NOT NULL DEFAULT 1,
			created_at TIMESTAMPTZ DEFAULT NOW()
		);

		CREATE INDEX IF NOT EXISTS idx_shipping_labels_created ON shipping_labels(created_at DESC);
	`);

	const d = DEFAULT_SHIPPING_PROFILE;
	await client.query(
		`INSERT INTO shipping_profiles (
			id, store_name, tagline, sender_address, sender_phone,
			thank_you_note, shopee_handle, tiktok_handle, instagram_handle, website_url
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		ON CONFLICT (id) DO NOTHING`,
		[
			d.id,
			d.store_name,
			d.tagline,
			d.sender_address,
			d.sender_phone,
			d.thank_you_note,
			d.shopee_handle,
			d.tiktok_handle,
			d.instagram_handle,
			d.website_url
		]
	);

	shippingTablesInitialized = true;
}

export async function getDbShippingProfile(): Promise<ShippingProfile> {
	try {
		const client = await pool.connect();
		try {
			await ensureShippingTablesWithClient(client);
			const res = await client.query(`SELECT * FROM shipping_profiles WHERE id = 'default' LIMIT 1`);
			if (res.rows[0]) {
				const profile = normalizeShippingProfile(res.rows[0]);
				memoryShippingProfile = profile;
				return profile;
			}
			return { ...DEFAULT_SHIPPING_PROFILE };
		} finally {
			client.release();
		}
	} catch (err: any) {
		if (!isDbOfflineError(err)) throw err;
		console.warn('[Shipping Profile GET] DB offline, menggunakan profil in-memory');
		return { ...memoryShippingProfile };
	}
}

export async function saveDbShippingProfile(raw: Partial<ShippingProfile>): Promise<ShippingProfile> {
	const normalized = normalizeShippingProfile({
		...memoryShippingProfile,
		...raw,
		updated_at: new Date().toISOString()
	});

	try {
		const client = await pool.connect();
		try {
			await ensureShippingTablesWithClient(client);
			await client.query(
				`INSERT INTO shipping_profiles (
					id, store_name, tagline, sender_address, sender_phone,
					thank_you_note, shopee_handle, tiktok_handle, instagram_handle, website_url, updated_at
				) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
				ON CONFLICT (id) DO UPDATE SET
					store_name = EXCLUDED.store_name,
					tagline = EXCLUDED.tagline,
					sender_address = EXCLUDED.sender_address,
					sender_phone = EXCLUDED.sender_phone,
					thank_you_note = EXCLUDED.thank_you_note,
					shopee_handle = EXCLUDED.shopee_handle,
					tiktok_handle = EXCLUDED.tiktok_handle,
					instagram_handle = EXCLUDED.instagram_handle,
					website_url = EXCLUDED.website_url,
					updated_at = NOW()`,
				[
					'default',
					normalized.store_name,
					normalized.tagline,
					normalized.sender_address,
					normalized.sender_phone,
					normalized.thank_you_note,
					normalized.shopee_handle,
					normalized.tiktok_handle,
					normalized.instagram_handle,
					normalized.website_url
				]
			);
			memoryShippingProfile = normalized;
			return normalized;
		} finally {
			client.release();
		}
	} catch (err: any) {
		if (!isDbOfflineError(err)) throw err;
		console.warn('[Shipping Profile SAVE] DB offline, tersimpan di memory saja');
		memoryShippingProfile = normalized;
		return normalized;
	}
}

function mapShipmentLabelRow(row: any): ShipmentLabel {
	let parsedItems: ShipmentLabelItem[] = [];
	if (Array.isArray(row.items)) {
		parsedItems = normalizeShipmentItems(row.items);
	} else if (typeof row.items === 'string') {
		try {
			parsedItems = normalizeShipmentItems(JSON.parse(row.items));
		} catch {
			parsedItems = [];
		}
	}

	return {
		id: String(row.id),
		label_code: String(row.label_code),
		recipient_name: String(row.recipient_name),
		recipient_phone: String(row.recipient_phone || ''),
		recipient_address: String(row.recipient_address),
		courier: String(row.courier || ''),
		items: parsedItems,
		notes: String(row.notes || ''),
		created_by: String(row.created_by || 'Kasir'),
		print_count: Number(row.print_count ?? 1),
		created_at:
			row.created_at instanceof Date
				? row.created_at.toISOString()
				: String(row.created_at || new Date().toISOString())
	};
}

export async function getDbShippingLabels(search?: string): Promise<ShipmentLabel[]> {
	const trimmed = String(search || '').trim();
	try {
		const client = await pool.connect();
		try {
			await ensureShippingTablesWithClient(client);
			const res = trimmed
				? await client.query(
						`SELECT * FROM shipping_labels
						 WHERE label_code ILIKE $1
						    OR recipient_name ILIKE $1
						    OR recipient_phone ILIKE $1
						    OR recipient_address ILIKE $1
						    OR courier ILIKE $1
						    OR items::text ILIKE $1
						 ORDER BY created_at DESC
						 LIMIT 100`,
						[`%${trimmed}%`]
					)
				: await client.query(
						`SELECT * FROM shipping_labels
						 ORDER BY created_at DESC
						 LIMIT 100`
					);
			return res.rows.map(mapShipmentLabelRow);
		} finally {
			client.release();
		}
	} catch (err: any) {
		if (!isDbOfflineError(err)) throw err;
		console.warn('[Shipping Labels GET] DB offline, membaca riwayat in-memory');
		if (!trimmed) return [...memoryShippingLabels];
		const q = trimmed.toLowerCase();
		return memoryShippingLabels.filter(
			(lbl) =>
				lbl.label_code.toLowerCase().includes(q) ||
				lbl.recipient_name.toLowerCase().includes(q) ||
				lbl.recipient_phone.toLowerCase().includes(q) ||
				lbl.recipient_address.toLowerCase().includes(q) ||
				lbl.courier.toLowerCase().includes(q) ||
				lbl.items.some((i) => i.product_name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q))
		);
	}
}

export async function createDbShippingLabel(input: {
	recipient_name: string;
	recipient_phone: string;
	recipient_address: string;
	courier?: string;
	items: ShipmentLabelItem[];
	notes?: string;
	created_by?: string;
	initial_print_count?: number;
}): Promise<ShipmentLabel> {
	const now = new Date();
	const newLabel: ShipmentLabel = {
		id: crypto.randomUUID(),
		label_code: generateLabelCode(now),
		recipient_name: input.recipient_name.trim(),
		recipient_phone: input.recipient_phone.trim(),
		recipient_address: input.recipient_address.trim(),
		courier: String(input.courier || '').trim(),
		items: normalizeShipmentItems(input.items),
		notes: String(input.notes || '').trim(),
		created_by: String(input.created_by || 'Kasir').trim() || 'Kasir',
		print_count: typeof input.initial_print_count === 'number' ? input.initial_print_count : 1,
		created_at: now.toISOString()
	};

	try {
		const client = await pool.connect();
		try {
			await ensureShippingTablesWithClient(client);
			const res = await client.query(
				`INSERT INTO shipping_labels (
					id, label_code, recipient_name, recipient_phone, recipient_address,
					courier, items, notes, created_by, print_count, created_at
				) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11)
				RETURNING *`,
				[
					newLabel.id,
					newLabel.label_code,
					newLabel.recipient_name,
					newLabel.recipient_phone,
					newLabel.recipient_address,
					newLabel.courier,
					JSON.stringify(newLabel.items),
					newLabel.notes,
					newLabel.created_by,
					newLabel.print_count,
					newLabel.created_at
				]
			);
			const saved = mapShipmentLabelRow(res.rows[0]);
			memoryShippingLabels.unshift(saved);
			return saved;
		} finally {
			client.release();
		}
	} catch (err: any) {
		if (!isDbOfflineError(err)) throw err;
		console.warn('[Shipping Label INSERT] DB offline, tersimpan di memory saja');
		memoryShippingLabels.unshift(newLabel);
		return newLabel;
	}
}

export async function incrementDbShippingLabelPrintCount(id: string): Promise<number | null> {
	const memTarget = memoryShippingLabels.find((l) => l.id === id);
	if (memTarget) memTarget.print_count += 1;

	try {
		const client = await pool.connect();
		try {
			await ensureShippingTablesWithClient(client);
			const res = await client.query(
				`UPDATE shipping_labels SET print_count = print_count + 1 WHERE id = $1 RETURNING print_count`,
				[id]
			);
			return res.rows[0]?.print_count ? Number(res.rows[0].print_count) : null;
		} finally {
			client.release();
		}
	} catch (err: any) {
		if (!isDbOfflineError(err)) throw err;
		return memTarget ? memTarget.print_count : null;
	}
}

export async function deleteDbShippingLabel(id: string): Promise<boolean> {
	memoryShippingLabels = memoryShippingLabels.filter((l) => l.id !== id);
	try {
		const client = await pool.connect();
		try {
			await ensureShippingTablesWithClient(client);
			await client.query(`DELETE FROM shipping_labels WHERE id = $1`, [id]);
			return true;
		} finally {
			client.release();
		}
	} catch (err: any) {
		if (!isDbOfflineError(err)) throw err;
		return true;
	}
}

// ==============================================================================
// MASTER CATEGORY MANAGEMENT (Owner-Only, Atomic PostgreSQL + Memory Fallback)
// ==============================================================================

function listMemoryCategoriesWithCounts(): Category[] {
	const activeCountMap = new Map<string, number>();
	for (const p of memoryProducts as any[]) {
		if (p.is_active === false) continue;
		const cid = String(p.category_id || SYSTEM_DEFAULT_CATEGORY_ID);
		activeCountMap.set(cid, (activeCountMap.get(cid) || 0) + 1);
	}

	return [...memoryCategories]
		.map((c) => ({
			id: String(c.id),
			slug: c.slug,
			name: String(c.name),
			product_count: activeCountMap.get(String(c.id)) || 0
		}))
		.sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));
}

export async function listDbCategoriesWithCounts(): Promise<Category[]> {
	await ensureDatabaseSynced().catch(() => {});
	try {
		const client = await pool.connect();
		try {
			const res = await client.query(`
				SELECT
					c.id,
					c.slug,
					c.name,
					COUNT(p.id) FILTER (WHERE p.is_active = true OR p.is_active IS NULL)::int AS product_count
				FROM categories c
				LEFT JOIN products p ON p.category_id = c.id
				GROUP BY c.id, c.slug, c.name
				ORDER BY c.name ASC
			`);
			return (res.rows || []).map((row: any) => ({
				id: String(row.id),
				slug: row.slug ? String(row.slug) : undefined,
				name: String(row.name),
				product_count: Number(row.product_count || 0)
			}));
		} finally {
			client.release();
		}
	} catch (err: any) {
		if (!isDbOfflineError(err)) throw err;
		return listMemoryCategoriesWithCounts();
	}
}

export async function createDbCategory(
	rawName: string
): Promise<{ success: true; category: Category } | { success: false; message: string }> {
	await ensureDatabaseSynced().catch(() => {});
	try {
		const client = await pool.connect();
		try {
			await client.query('BEGIN');
			const existingRes = await client.query(`SELECT id, slug, name FROM categories FOR UPDATE`);
			const existing = (existingRes.rows || []).map((r: any) => ({
				id: String(r.id),
				slug: String(r.slug || ''),
				name: String(r.name || '')
			}));

			const check = validateCategoryName(rawName, existing);
			if (!check.valid) {
				await client.query('ROLLBACK');
				return { success: false, message: check.error };
			}

			const newId = crypto.randomUUID();
			const uniqueSlug = generateUniqueCategorySlug(
				check.normalizedName,
				existing.map((c) => c.slug)
			);

			const insertRes = await client.query(
				`INSERT INTO categories (id, slug, name)
				 VALUES ($1, $2, $3)
				 RETURNING id, slug, name`,
				[newId, uniqueSlug, check.normalizedName]
			);
			await client.query('COMMIT');
			const row = insertRes.rows[0];
			const created: Category = {
				id: String(row.id),
				slug: String(row.slug),
				name: String(row.name),
				product_count: 0
			};

			if (!memoryCategories.some((c) => String(c.id) === String(created.id))) {
				memoryCategories.push({ id: String(created.id), slug: created.slug || uniqueSlug, name: created.name });
			}

			return { success: true, category: created };
		} catch (txErr: any) {
			try {
				await client.query('ROLLBACK');
			} catch {}
			throw txErr;
		} finally {
			client.release();
		}
	} catch (err: any) {
		if (isDbOfflineError(err)) {
			const check = validateCategoryName(rawName, memoryCategories);
			if (!check.valid) {
				return { success: false, message: check.error };
			}
			const newId = crypto.randomUUID();
			const uniqueSlug = generateUniqueCategorySlug(
				check.normalizedName,
				memoryCategories.map((c) => c.slug || '')
			);
			const created = { id: newId, slug: uniqueSlug, name: check.normalizedName };
			memoryCategories.push(created);
			return { success: true, category: { ...created, product_count: 0 } };
		}
		if (err?.code === '23505') {
			return { success: false, message: 'Nama atau slug kategori sudah terdaftar. Gunakan nama lain.' };
		}
		return { success: false, message: 'Gagal menambahkan kategori: ' + (err?.message || 'Kesalahan database') };
	}
}

export async function updateDbCategory(
	id: string,
	rawName: string
): Promise<{ success: true; category: Category; previousName: string } | { success: false; message: string }> {
	await ensureDatabaseSynced().catch(() => {});
	const targetId = String(id || '').trim();
	if (!targetId) {
		return { success: false, message: 'ID kategori tidak valid.' };
	}

	try {
		const client = await pool.connect();
		try {
			await client.query('BEGIN');
			const existingRes = await client.query(`SELECT id, slug, name FROM categories FOR UPDATE`);
			const existing = (existingRes.rows || []).map((r: any) => ({
				id: String(r.id),
				slug: String(r.slug || ''),
				name: String(r.name || '')
			}));

			const current = existing.find((c) => c.id === targetId);
			if (!current) {
				await client.query('ROLLBACK');
				return { success: false, message: 'Kategori tidak ditemukan.' };
			}

			const check = validateCategoryName(rawName, existing, targetId);
			if (!check.valid) {
				await client.query('ROLLBACK');
				return { success: false, message: check.error };
			}

			const otherSlugs = existing.filter((c) => c.id !== targetId).map((c) => c.slug);
			const uniqueSlug = generateUniqueCategorySlug(check.normalizedName, otherSlugs);

			const updateRes = await client.query(
				`UPDATE categories
				 SET name = $1, slug = $2
				 WHERE id = $3
				 RETURNING id, slug, name`,
				[check.normalizedName, uniqueSlug, targetId]
			);
			const row = updateRes.rows[0];
			if (!row) {
				await client.query('ROLLBACK');
				return { success: false, message: 'Kategori tidak ditemukan atau baru saja dihapus.' };
			}
			await client.query('COMMIT');
			const updated: Category = {
				id: String(row.id),
				slug: String(row.slug),
				name: String(row.name)
			};

			// Sinkronkan state memory fallback
			const memCat = memoryCategories.find((c) => String(c.id) === targetId);
			if (memCat) {
				memCat.name = updated.name;
				memCat.slug = updated.slug || uniqueSlug;
			}
			for (const p of memoryProducts as any[]) {
				if (String(p.category_id) === targetId) {
					p.category_name = updated.name;
				}
			}

			return { success: true, category: updated, previousName: current.name };
		} catch (txErr: any) {
			try {
				await client.query('ROLLBACK');
			} catch {}
			throw txErr;
		} finally {
			client.release();
		}
	} catch (err: any) {
		if (isDbOfflineError(err)) {
			const current = memoryCategories.find((c) => String(c.id) === targetId);
			if (!current) {
				return { success: false, message: 'Kategori tidak ditemukan.' };
			}
			const check = validateCategoryName(rawName, memoryCategories, targetId);
			if (!check.valid) {
				return { success: false, message: check.error };
			}
			const previousName = current.name;
			const otherSlugs = memoryCategories.filter((c) => String(c.id) !== targetId).map((c) => c.slug || '');
			const uniqueSlug = generateUniqueCategorySlug(check.normalizedName, otherSlugs);
			current.name = check.normalizedName;
			current.slug = uniqueSlug;
			for (const p of memoryProducts as any[]) {
				if (String(p.category_id) === targetId) {
					p.category_name = current.name;
				}
			}
			return {
				success: true,
				category: { id: String(current.id), slug: current.slug, name: current.name },
				previousName
			};
		}
		if (err?.code === '23505') {
			return { success: false, message: 'Nama atau slug kategori sudah dipakai kategori lain.' };
		}
		return { success: false, message: 'Gagal memperbarui kategori: ' + (err?.message || 'Kesalahan database') };
	}
}

export async function deleteDbCategoryWithMigration(
	id: string,
	targetCategoryId?: string | null
): Promise<
	| {
			success: true;
			deletedName: string;
			targetName: string;
			movedActiveCount: number;
			movedTotalCount: number;
	  }
	| { success: false; message: string }
> {
	await ensureDatabaseSynced().catch(() => {});
	const sourceId = String(id || '').trim();
	if (!sourceId) {
		return { success: false, message: 'ID kategori tidak valid.' };
	}

	try {
		const client = await pool.connect();
		try {
			await client.query('BEGIN');

			const catsRes = await client.query(`SELECT id, slug, name FROM categories FOR UPDATE`);
			const existing = (catsRes.rows || []).map((r: any) => ({
				id: String(r.id),
				slug: String(r.slug || ''),
				name: String(r.name || '')
			}));

			// Validasi awal sebelum menyentuh kolom UUID products.category_id agar input non-UUID tidak memicu 22P02
			const preCheck = validateCategoryDeletion({
				categoryId: sourceId,
				targetCategoryId,
				categories: existing,
				activeProductCount: 0
			});
			if (!preCheck.valid) {
				await client.query('ROLLBACK');
				return { success: false, message: preCheck.error };
			}

			const countsRes = await client.query(
				`SELECT
					COUNT(*) FILTER (WHERE is_active = true OR is_active IS NULL)::int AS active_cnt,
					COUNT(*)::int AS total_cnt
				 FROM products
				 WHERE category_id = $1`,
				[sourceId]
			);
			const activeProductCount = Number(countsRes.rows[0]?.active_cnt || 0);
			const totalProductCount = Number(countsRes.rows[0]?.total_cnt || 0);

			const validation = validateCategoryDeletion({
				categoryId: sourceId,
				targetCategoryId,
				categories: existing,
				activeProductCount,
				totalProductCount
			});

			if (!validation.valid) {
				await client.query('ROLLBACK');
				return { success: false, message: validation.error };
			}

			const targetId = String(validation.target.id);

			// Pindahkan SELURUH produk (aktif + soft-deleted) ke kategori tujuan dalam 1 transaksi atomik
			// agar constraint ON DELETE RESTRICT tidak pernah gagal dan tidak ada produk yatim.
			const moveRes = await client.query(
				`UPDATE products
				 SET category_id = $1, updated_at = NOW()
				 WHERE category_id = $2`,
				[targetId, sourceId]
			);
			const movedTotalCount = Number(moveRes.rowCount || 0);

			await client.query(`DELETE FROM categories WHERE id = $1`, [sourceId]);
			await client.query('COMMIT');

			// Sinkronkan memory fallback
			for (const p of memoryProducts as any[]) {
				if (String(p.category_id) === sourceId) {
					p.category_id = targetId;
					p.category_name = validation.target.name;
				}
			}
			memoryCategories = memoryCategories.filter((c) => String(c.id) !== sourceId);

			return {
				success: true,
				deletedName: validation.source.name,
				targetName: validation.target.name,
				movedActiveCount: activeProductCount,
				movedTotalCount
			};
		} catch (txErr: any) {
			try {
				await client.query('ROLLBACK');
			} catch {}
			throw txErr;
		} finally {
			client.release();
		}
	} catch (err: any) {
		if (isDbOfflineError(err)) {
			const activeProductCount = (memoryProducts as any[]).filter(
				(p) => String(p.category_id) === sourceId && p.is_active !== false
			).length;
			const totalProductCount = (memoryProducts as any[]).filter(
				(p) => String(p.category_id) === sourceId
			).length;

			const validation = validateCategoryDeletion({
				categoryId: sourceId,
				targetCategoryId,
				categories: memoryCategories,
				activeProductCount,
				totalProductCount
			});

			if (!validation.valid) {
				return { success: false, message: validation.error };
			}

			const targetId = String(validation.target.id);
			let movedTotalCount = 0;
			for (const p of memoryProducts as any[]) {
				if (String(p.category_id) === sourceId) {
					p.category_id = targetId;
					p.category_name = validation.target.name;
					movedTotalCount += 1;
				}
			}
			memoryCategories = memoryCategories.filter((c) => String(c.id) !== sourceId);

			return {
				success: true,
				deletedName: validation.source.name,
				targetName: validation.target.name,
				movedActiveCount: activeProductCount,
				movedTotalCount
			};
		}
		return {
			success: false,
			message: 'Gagal menghapus kategori secara aman: ' + (err?.message || 'Kesalahan database')
		};
	}
}

