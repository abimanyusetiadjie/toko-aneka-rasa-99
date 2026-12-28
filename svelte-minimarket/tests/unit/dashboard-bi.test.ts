import { describe, it, expect } from 'vitest';
import {
	aggregateSystemInventory,
	buildPaymentMethodBreakdown,
	buildTransactionDetailSummary,
	filterDashboardTransactions
} from '../../src/lib/services/dashboard-bi';

describe('Unit Tests: BI Dashboard Inventory Quantity & Receipt Detail Logic', () => {
	it('Aggregates total inventory quantity, SKU health buckets, valuation, and sorted category breakdown', () => {
		const summary = aggregateSystemInventory([
			{ stock: 12, price: 25000, base_hpp: 18000, category_name: 'KERUPUK MENTAH', is_active: true },
			{ stock: 4, price: 30000, cost_price: 20000, category_name: 'GETAS BANGKA', is_active: true },
			{ stock: 0, price: 15000, base_hpp: 10000, category_name: 'GETAS BANGKA', is_active: true },
			{ stock: -3, price: 10000, base_hpp: 5000, category_name: 'CEMILAN', is_active: true },
			{ stock: 50, price: 10000, base_hpp: 5000, category_name: 'ARCHIVED', is_active: false }
		]);

		expect(summary.total_sku).toBe(4);
		expect(summary.total_qty).toBe(16);
		expect(summary.ready_sku).toBe(1);
		expect(summary.low_stock_sku).toBe(1);
		expect(summary.out_of_stock_sku).toBe(2);
		expect(summary.total_stock_hpp_value).toBe(12 * 18000 + 4 * 20000);
		expect(summary.total_stock_retail_value).toBe(12 * 25000 + 4 * 30000);
		expect(summary.categories[0].category_name).toBe('KERUPUK MENTAH');
		expect(summary.categories[0].total_qty).toBe(12);
		expect(summary.categories[1].category_name).toBe('GETAS BANGKA');
		expect(summary.categories[1].total_qty).toBe(4);
	});

	it('Computes exact item HPP, discount, net profit, margin percent, and cash change for Detail Struk', () => {
		const detail = buildTransactionDetailSummary({
			id: 'tx-1',
			receipt_number: 'RCPT-20261209024637-7138',
			created_at: '2026-12-09T02:46:37.000Z',
			channel: 'POS',
			status: 'COMPLETED',
			cashier_name: 'Marisa',
			subtotal_amount: 6000,
			discount_amount: 0,
			total_amount: 6000,
			rawItems: [
				{
					id: 'd-1',
					product_id: 'p-1',
					product_name: 'COCA COLA 390ML',
					sku: 'SKU-COC-351',
					barcode: '8992761002015',
					qty: 1,
					unit_name: 'Pcs',
					conversion_factor: 1,
					price_per_unit: 6000,
					subtotal: 6000,
					cost_price_snapshot: 3050
				}
			],
			rawPayments: [
				{
					id: 'pay-1',
					payment_method: 'CASH',
					amount: 10000,
					payment_reference: null,
					change_given: 4000
				}
			]
		});

		expect(detail.item_types_count).toBe(1);
		expect(detail.total_qty).toBe(1);
		expect(detail.total_cogs).toBe(3050);
		expect(detail.gross_profit).toBe(2950);
		expect(detail.margin_percent).toBe(49.2);
		expect(detail.total_paid).toBe(10000);
		expect(detail.total_change).toBe(4000);
		expect(detail.items[0].profit).toBe(2950);
	});

	it('Falls back to product HPP when snapshot is 0 and deducts discount from net profit cleanly', () => {
		const detail = buildTransactionDetailSummary({
			id: 'tx-2',
			receipt_number: 'RCPT-DISCOUNT-01',
			created_at: '2026-12-09T03:00:00.000Z',
			subtotal_amount: 50000,
			discount_amount: 5000,
			total_amount: 45000,
			rawItems: [
				{
					product_name: 'Getas Obor Biru',
					qty: 2,
					price_per_unit: 25000,
					subtotal: 50000,
					cost_price_snapshot: 0,
					product_base_hpp: 15000
				}
			]
		});

		expect(detail.total_cogs).toBe(30000);
		expect(detail.gross_profit).toBe(15000);
		expect(detail.margin_percent).toBe(33.3);
		expect(detail.discount_amount).toBe(5000);
	});

	it('Filters receipt history by channel tab, payment method, and search query', () => {
		const rows = [
			{ receipt_number: 'RCPT-001', channel: 'POS', cashier_name: 'Marisa', payment_method: 'CASH', payment_reference: '' },
			{ receipt_number: 'RCPT-002', channel: 'POS', cashier_name: 'Siti', payment_method: 'QRIS', payment_reference: 'QRIS BRI' },
			{ receipt_number: 'RCPT-003', channel: 'POS', cashier_name: 'Tetik', payment_method: 'DEBIT', payment_reference: 'EDC BCA' },
			{ receipt_number: 'SHP-999', channel: 'SHOPEE', cashier_name: 'Shopee Auto', payment_method: 'SHOPEEPAY', payment_reference: 'SPX' }
		];

		expect(filterDashboardTransactions(rows, 'POS', '')).toHaveLength(3);
		expect(filterDashboardTransactions(rows, 'SHOPEE', '')).toHaveLength(1);
		expect(filterDashboardTransactions(rows, 'ALL', 'qris bri')).toHaveLength(1);
		expect(filterDashboardTransactions(rows, 'POS', 'marisa')).toHaveLength(1);
		expect(filterDashboardTransactions(rows, 'POS', '', 'DEBIT')).toHaveLength(1);
		expect(filterDashboardTransactions(rows, 'POS', '', 'QRIS')).toHaveLength(1);
		expect(filterDashboardTransactions(rows, 'POS', '', 'CASH')).toHaveLength(1);
	});

	it('Builds BI payment breakdown with green CASH, blue DEBIT, and orange QRIS in fixed order', () => {
		const emptyBreakdown = buildPaymentMethodBreakdown([]);
		expect(emptyBreakdown.map((p) => p.method)).toEqual(['CASH', 'DEBIT', 'QRIS']);
		expect(emptyBreakdown.find((p) => p.method === 'CASH')?.color).toBe('#10B981');
		expect(emptyBreakdown.find((p) => p.method === 'DEBIT')?.color).toBe('#2563EB');
		expect(emptyBreakdown.find((p) => p.method === 'QRIS')?.color).toBe('#F97316');

		const activeBreakdown = buildPaymentMethodBreakdown([
			{ method: 'CASH', total_amount: 500000, tx_count: 5 },
			{ method: 'DEBIT', total_amount: 300000, tx_count: 2 },
			{ method: 'QRIS', total_amount: 200000, tx_count: 3 }
		]);
		expect(activeBreakdown.find((p) => p.method === 'CASH')?.percent).toBe(50);
		expect(activeBreakdown.find((p) => p.method === 'DEBIT')?.percent).toBe(30);
		expect(activeBreakdown.find((p) => p.method === 'QRIS')?.percent).toBe(20);
		expect(activeBreakdown.find((p) => p.method === 'DEBIT')?.label).toBe('Debit (EDC)');
	});
});
