export interface InventoryCategoryQty {
	category_name: string;
	sku_count: number;
	total_qty: number;
	stock_hpp_value: number;
}

export interface SystemInventorySummary {
	total_sku: number;
	total_qty: number;
	ready_sku: number;
	low_stock_sku: number;
	out_of_stock_sku: number;
	total_stock_hpp_value: number;
	total_stock_retail_value: number;
	categories: InventoryCategoryQty[];
}

export interface TransactionDetailItem {
	id: string;
	product_id: string;
	product_name: string;
	sku: string;
	barcode: string;
	qty: number;
	unit_name: string;
	conversion_factor: number;
	base_qty: number;
	price_per_unit: number;
	subtotal: number;
	unit_hpp: number;
	cogs: number;
	profit: number;
}

export interface TransactionPaymentRow {
	id: string;
	payment_method: string;
	amount: number;
	payment_reference: string;
	change_given: number;
}

export interface TransactionDetailResponse {
	id: string;
	receipt_number: string;
	created_at: string;
	channel: 'POS' | 'SHOPEE';
	status: string;
	cashier_name: string;
	customer_name: string;
	customer_phone: string;
	item_types_count: number;
	total_qty: number;
	subtotal_amount: number;
	discount_amount: number;
	total_amount: number;
	total_cogs: number;
	gross_profit: number;
	margin_percent: number;
	points_earned: number;
	points_redeemed: number;
	items: TransactionDetailItem[];
	payments: TransactionPaymentRow[];
	total_paid: number;
	total_change: number;
}

/**
 * Computes consistent item-level and receipt-level financial figures (subtotal, discount, HPP, net profit, margin, change).
 */
export function buildTransactionDetailSummary(params: {
	id: string;
	receipt_number: string;
	created_at: string;
	channel?: string;
	status?: string;
	cashier_name?: string;
	customer_name?: string;
	customer_phone?: string;
	subtotal_amount?: number;
	discount_amount?: number;
	total_amount: number;
	points_earned?: number;
	points_redeemed?: number;
	payment_method?: string;
	payment_reference?: string;
	rawItems: Array<{
		id?: string;
		product_id?: string;
		product_name?: string;
		sku?: string;
		barcode?: string;
		qty?: number;
		unit_name?: string;
		conversion_factor?: number;
		base_qty?: number;
		price_per_unit?: number;
		subtotal?: number;
		cost_price_snapshot?: number;
		product_base_hpp?: number;
		product_cost_price?: number;
	}>;
	rawPayments?: Array<{
		id?: string;
		payment_method?: string;
		amount?: number;
		payment_reference?: string | null;
		change_given?: number;
	}>;
}): TransactionDetailResponse {
	const channel: 'POS' | 'SHOPEE' =
		String(params.channel || 'POS').toUpperCase() === 'SHOPEE' ? 'SHOPEE' : 'POS';

	const items: TransactionDetailItem[] = (params.rawItems || []).map((row, idx) => {
		const qty = Math.max(0, Number(row.qty || 0));
		const conversion_factor = Math.max(1, Number(row.conversion_factor || 1));
		const base_qty =
			row.base_qty !== undefined && Number(row.base_qty) > 0
				? Number(row.base_qty)
				: Math.round(qty * conversion_factor);
		const price_per_unit = Math.max(0, Number(row.price_per_unit || 0));
		const subtotal =
			row.subtotal !== undefined && Number(row.subtotal) >= 0
				? Number(row.subtotal)
				: Math.round(qty * price_per_unit);

		const snap = Number(row.cost_price_snapshot || 0);
		const prodBase = Number(row.product_base_hpp || 0);
		const prodCost = Number(row.product_cost_price || 0);
		const unit_hpp = snap > 0 ? snap : prodBase > 0 ? prodBase : Math.max(0, prodCost);
		const cogs = Math.round(base_qty * unit_hpp);
		const profit = subtotal - cogs;

		return {
			id: String(row.id || `item-${idx + 1}`),
			product_id: String(row.product_id || ''),
			product_name: String(row.product_name || 'Produk'),
			sku: String(row.sku || '-'),
			barcode: String(row.barcode || row.sku || '-'),
			qty,
			unit_name: String(row.unit_name || 'Pcs'),
			conversion_factor,
			base_qty,
			price_per_unit,
			subtotal,
			unit_hpp,
			cogs,
			profit
		};
	});

	const itemsSubtotalSum = items.reduce((s, i) => s + i.subtotal, 0);
	const total_qty = items.reduce((s, i) => s + i.qty, 0);
	const total_cogs = items.reduce((s, i) => s + i.cogs, 0);
	const total_amount = Math.max(0, Number(params.total_amount || 0));

	const rawSubtotal = Number(params.subtotal_amount || 0);
	const subtotal_amount = rawSubtotal > 0 ? rawSubtotal : itemsSubtotalSum > 0 ? itemsSubtotalSum : total_amount;

	const rawDiscount = Number(params.discount_amount || 0);
	const discount_amount = rawDiscount > 0 ? rawDiscount : Math.max(0, subtotal_amount - total_amount);

	const gross_profit = total_amount - total_cogs;
	const margin_percent = total_amount > 0 ? Math.round((gross_profit / total_amount) * 1000) / 10 : 0;

	let payments: TransactionPaymentRow[] = (params.rawPayments || []).map((p, idx) => ({
		id: String(p.id || `pay-${idx + 1}`),
		payment_method: String(p.payment_method || params.payment_method || 'CASH').toUpperCase(),
		amount: Math.max(0, Number(p.amount || 0)),
		payment_reference: String(p.payment_reference || '').trim(),
		change_given: Math.max(0, Number(p.change_given || 0))
	}));

	if (payments.length === 0) {
		payments = [
			{
				id: 'pay-default',
				payment_method: String(params.payment_method || (channel === 'SHOPEE' ? 'SHOPEEPAY' : 'CASH')).toUpperCase(),
				amount: total_amount,
				payment_reference: String(params.payment_reference || '').trim(),
				change_given: 0
			}
		];
	}

	const total_paid = payments.reduce((s, p) => s + p.amount, 0);
	const recordedChange = payments.reduce((s, p) => s + p.change_given, 0);
	const total_change = recordedChange > 0 ? recordedChange : Math.max(0, total_paid - total_amount);

	return {
		id: String(params.id),
		receipt_number: String(params.receipt_number || '-'),
		created_at: String(params.created_at || new Date().toISOString()),
		channel,
		status: String(params.status || 'COMPLETED').toUpperCase(),
		cashier_name: String(params.cashier_name || (channel === 'SHOPEE' ? 'Shopee Auto' : 'Kasir')),
		customer_name: String(params.customer_name || 'Umum (Non-Member)'),
		customer_phone: String(params.customer_phone || ''),
		item_types_count: items.length,
		total_qty,
		subtotal_amount,
		discount_amount,
		total_amount,
		total_cogs,
		gross_profit,
		margin_percent,
		points_earned: Number(params.points_earned || 0),
		points_redeemed: Number(params.points_redeemed || 0),
		items,
		payments,
		total_paid,
		total_change
	};
}

/**
 * Aggregates system-wide product inventory quantity & valuation cleanly from product rows.
 */
export function aggregateSystemInventory(
	products: Array<{
		stock?: number;
		price?: number;
		base_hpp?: number;
		cost_price?: number;
		category_name?: string;
		is_active?: boolean;
	}>
): SystemInventorySummary {
	const active = (products || []).filter((p) => p.is_active !== false);
	const catMap = new Map<string, InventoryCategoryQty>();

	let total_qty = 0;
	let ready_sku = 0;
	let low_stock_sku = 0;
	let out_of_stock_sku = 0;
	let total_stock_hpp_value = 0;
	let total_stock_retail_value = 0;

	for (const p of active) {
		const qty = Math.max(0, Math.floor(Number(p.stock || 0)));
		const hpp = Number(p.base_hpp || 0) > 0 ? Number(p.base_hpp) : Math.max(0, Number(p.cost_price || 0));
		const price = Math.max(0, Number(p.price || 0));
		const catName = String(p.category_name || 'Lainnya').trim() || 'Lainnya';

		total_qty += qty;
		if (qty > 5) ready_sku += 1;
		else if (qty > 0) low_stock_sku += 1;
		else out_of_stock_sku += 1;

		const rowHppValue = qty * hpp;
		total_stock_hpp_value += rowHppValue;
		total_stock_retail_value += qty * price;

		const existing = catMap.get(catName);
		if (existing) {
			existing.sku_count += 1;
			existing.total_qty += qty;
			existing.stock_hpp_value += rowHppValue;
		} else {
			catMap.set(catName, {
				category_name: catName,
				sku_count: 1,
				total_qty: qty,
				stock_hpp_value: rowHppValue
			});
		}
	}

	const categories = Array.from(catMap.values()).sort(
		(a, b) => b.total_qty - a.total_qty || a.category_name.localeCompare(b.category_name)
	);

	return {
		total_sku: active.length,
		total_qty,
		ready_sku,
		low_stock_sku,
		out_of_stock_sku,
		total_stock_hpp_value: Math.round(total_stock_hpp_value),
		total_stock_retail_value: Math.round(total_stock_retail_value),
		categories
	};
}

export interface PaymentMethodBreakdownItem {
	method: string;
	label: string;
	shortLabel: string;
	amount: number;
	count: number;
	color: string;
	percent: number;
}

export const PAYMENT_METHOD_META: Record<
	string,
	{ label: string; shortLabel: string; color: string }
> = {
	CASH: { label: 'Tunai (Kasir Toko)', shortLabel: 'Tunai', color: '#10B981' },
	DEBIT: { label: 'Debit (EDC)', shortLabel: 'Debit', color: '#2563EB' },
	QRIS: { label: 'QRIS', shortLabel: 'QRIS', color: '#F97316' },
	TRANSFER: { label: 'Transfer Bank', shortLabel: 'Transfer', color: '#0EA5E9' },
	SHOPEEPAY: { label: 'Marketplace Shopee', shortLabel: 'ShopeePay', color: '#D97706' }
};

const CORE_POS_PAYMENT_ORDER = ['CASH', 'DEBIT', 'QRIS'] as const;

/**
 * Normalizes payment breakdown rows for BI Dashboard & Reports.
 * Always includes core POS methods (CASH = green, DEBIT = blue, QRIS = orange)
 * in stable order, followed by any additional active methods (e.g. TRANSFER, SHOPEEPAY).
 */
export function buildPaymentMethodBreakdown(
	rawRows: Array<{ method?: string; total_amount?: number; tx_count?: number }> | null | undefined
): PaymentMethodBreakdownItem[] {
	const totalsByMethod = new Map<string, { amount: number; count: number }>();

	for (const row of rawRows || []) {
		const rawKey = String(row?.method || 'CASH').trim().toUpperCase();
		const key = rawKey || 'CASH';
		const prev = totalsByMethod.get(key) || { amount: 0, count: 0 };
		prev.amount += Math.max(0, Math.round(Number(row?.total_amount || 0)));
		prev.count += Math.max(0, Math.round(Number(row?.tx_count || 0)));
		totalsByMethod.set(key, prev);
	}

	const items: PaymentMethodBreakdownItem[] = [];
	const included = new Set<string>();

	for (const coreKey of CORE_POS_PAYMENT_ORDER) {
		const meta = PAYMENT_METHOD_META[coreKey];
		const entry = totalsByMethod.get(coreKey) || { amount: 0, count: 0 };
		items.push({
			method: coreKey,
			label: meta.label,
			shortLabel: meta.shortLabel,
			amount: entry.amount,
			count: entry.count,
			color: meta.color,
			percent: 0
		});
		included.add(coreKey);
	}

	const extras: PaymentMethodBreakdownItem[] = [];
	for (const [key, entry] of totalsByMethod.entries()) {
		if (included.has(key)) continue;
		if (entry.amount <= 0 && entry.count <= 0) continue;
		const meta = PAYMENT_METHOD_META[key] || {
			label: key,
			shortLabel: key,
			color: '#64748B'
		};
		extras.push({
			method: key,
			label: meta.label,
			shortLabel: meta.shortLabel,
			amount: entry.amount,
			count: entry.count,
			color: meta.color,
			percent: 0
		});
	}
	extras.sort((a, b) => b.amount - a.amount);

	const combined = [...items, ...extras];
	const grandTotal = combined.reduce((sum, p) => sum + p.amount, 0);
	for (const item of combined) {
		item.percent = grandTotal > 0 ? Math.round((item.amount / grandTotal) * 1000) / 10 : 0;
	}

	return combined;
}

/**
 * Filters dashboard receipt ledger rows by channel tab, optional payment method, and free-text query.
 */
export function filterDashboardTransactions<
	T extends {
		channel?: string;
		receipt_number?: string;
		cashier_name?: string;
		payment_method?: string;
		payment_reference?: string;
		customer_name?: string;
	}
>(
	rows: T[],
	channelFilter: 'ALL' | 'POS' | 'SHOPEE',
	queryText: string,
	paymentFilter: 'ALL' | 'CASH' | 'DEBIT' | 'QRIS' = 'ALL'
): T[] {
	const q = String(queryText || '').trim().toLowerCase();
	return (rows || []).filter((tx) => {
		if (channelFilter === 'POS' && tx.channel === 'SHOPEE') return false;
		if (channelFilter === 'SHOPEE' && tx.channel !== 'SHOPEE') return false;
		if (paymentFilter !== 'ALL') {
			const method = String(tx.payment_method || 'CASH').toUpperCase();
			if (paymentFilter === 'DEBIT') {
				if (method !== 'DEBIT' && method !== 'TRANSFER') return false;
			} else if (method !== paymentFilter) {
				return false;
			}
		}
		if (!q) return true;

		return (
			String(tx.receipt_number || '').toLowerCase().includes(q) ||
			String(tx.cashier_name || '').toLowerCase().includes(q) ||
			String(tx.payment_method || '').toLowerCase().includes(q) ||
			String(tx.payment_reference || '').toLowerCase().includes(q) ||
			String(tx.customer_name || '').toLowerCase().includes(q)
		);
	});
}
