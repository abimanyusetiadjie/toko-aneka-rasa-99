import { describe, it, expect } from 'vitest';
import {
	BI_SHIFT_INITIAL_VISIBLE,
	DEFAULT_SHIFT_STARTING_CASH,
	buildShiftDetailSummary,
	calculateShiftDepositBreakdown,
	calculateShiftExpectedCash,
	filterShiftsByPeriod,
	formatExpenseItemLabel,
	formatShiftExpensesSummary,
	formatShiftLabel,
	getShiftRowDepositAmount,
	getWibDateKey,
	normalizeShiftExpenseItems,
	resolveNextShiftNumber,
	sliceVisibleShifts,
	summarizeShiftExpenses,
	summarizeShiftHistory,
	validateShiftCloseInput
} from '../../src/lib/services/drawer-cash';
import type { PettyCashExpense } from '../../src/lib/types';

describe('Unit Tests: Ganti Shift, Reset Modal Rp 250.000 & Histori BI Dashboard', () => {
	it('Uses Rp 250.000 as default shift opening cash and formats Shift labels cleanly', () => {
		expect(DEFAULT_SHIFT_STARTING_CASH).toBe(250000);
		expect(formatShiftLabel(1)).toBe('Shift 1');
		expect(formatShiftLabel(2)).toBe('Shift 2');
		expect(formatShiftLabel(0)).toBe('Shift 1');
	});

	it('Calculates simple Wajib di Laci formula: Modal Awal + Tunai Masuk - Kas Keluar', () => {
		const expenses: PettyCashExpense[] = [
			{ id: 'e1', category: 'Kantong / Plastik', amount: 25000, notes: 'Kresek', cashier: 'Siti', created_at: '' },
			{ id: 'e2', movement_type: 'CASH_OUT', category: 'Parkir', amount: 5000, notes: '', cashier: 'Siti', created_at: '' },
			// Legacy non-cash-out entry should be ignored safely
			{ id: 'e3', movement_type: 'CASH_SWAP', category: 'Tukar Pecahan', amount: 300000, notes: '', cashier: 'Siti', created_at: '' }
		];

		const expSummary = summarizeShiftExpenses(expenses);
		expect(expSummary.entries).toHaveLength(2);
		expect(expSummary.totalExpenses).toBe(30000);

		const expected = calculateShiftExpectedCash({
			startingCash: DEFAULT_SHIFT_STARTING_CASH,
			totalCashSales: 780000,
			totalExpenses: expSummary.totalExpenses
		});
		// 250.000 + 780.000 - 30.000 = 1.000.000
		expect(expected).toBe(1000000);
	});

	it('Computes net owner deposit accurately for Ganti Shift (Reset Rp 250.000) vs Tutup Toko', () => {
		// Ganti Shift Siang: Fisik Rp 1.000.000 -> Reset Rp 250.000 -> Setoran bersih Rp 750.000
		const handover = calculateShiftDepositBreakdown({
			countedPhysicalCash: 1000000,
			expectedDrawerCash: 1000000,
			closeType: 'HANDOVER',
			nextStartingCash: 250000
		});
		expect(handover.ownerDepositAmount).toBe(750000);
		expect(handover.ownerTopupNeeded).toBe(0);
		expect(handover.nextStartingCash).toBe(250000);

		// Ganti Shift saat fisik kurang dari Rp 250.000 (misal baru belanja kas keluar besar)
		const lowHandover = calculateShiftDepositBreakdown({
			countedPhysicalCash: 210000,
			expectedDrawerCash: 210000,
			closeType: 'HANDOVER',
			nextStartingCash: 250000
		});
		expect(lowHandover.ownerDepositAmount).toBe(0);
		expect(lowHandover.ownerTopupNeeded).toBe(40000);

		// Tutup Toko Malam: seluruh fisik laci diamankan/disetor ke owner
		const eod = calculateShiftDepositBreakdown({
			countedPhysicalCash: 850000,
			expectedDrawerCash: 850000,
			closeType: 'END_OF_DAY'
		});
		expect(eod.ownerDepositAmount).toBe(850000);
		expect(eod.nextStartingCash).toBe(0);
	});

	it('Increments shift numbers within the same WIB day and resets to Shift 1 on a new day', () => {
		const today = new Date('2026-12-21T06:00:00Z'); // 13:00 WIB on 2026-12-21
		const todayKey = getWibDateKey(today);
		expect(todayKey).toBe('2026-12-21');

		// Same day with 1 closed shift -> Shift 2
		expect(
			resolveNextShiftNumber({
				savedDateKey: '2026-12-21',
				savedShiftNumber: 2,
				todayClosedShiftCount: 1,
				now: today
			})
		).toBe(2);

		// New WIB day -> resets cleanly to Shift 1
		expect(
			resolveNextShiftNumber({
				savedDateKey: '2026-12-20',
				savedShiftNumber: 3,
				todayClosedShiftCount: 0,
				now: today
			})
		).toBe(1);
	});

	it('Summarizes multi-shift history accurately for BI Dashboard and PDF totals', () => {
		const shifts = [
			{
				id: 's1',
				shift_number: 1,
				shift_label: 'Shift 1',
				close_type: 'HANDOVER',
				starting_cash: 250000,
				total_cash_sales: 500000,
				total_qris_sales: 200000,
				total_transfer_sales: 50000,
				total_expenses: 25000,
				expected_drawer_cash: 725000,
				actual_physical_cash: 725000,
				cash_difference: 0,
				owner_deposit_amount: 475000,
				next_starting_cash: 250000
			},
			{
				id: 's2',
				shift_number: 2,
				shift_label: 'Shift 2',
				close_type: 'END_OF_DAY',
				starting_cash: 250000,
				total_cash_sales: 600000,
				total_qris_sales: 150000,
				total_transfer_sales: 0,
				total_expenses: 10000,
				expected_drawer_cash: 840000,
				actual_physical_cash: 840000,
				cash_difference: 0,
				owner_deposit_amount: 840000,
				next_starting_cash: 0
			}
		];

		expect(getShiftRowDepositAmount(shifts[0])).toBe(475000);
		expect(getShiftRowDepositAmount(shifts[1])).toBe(840000);

		const totals = summarizeShiftHistory(shifts);
		expect(totals.shiftCount).toBe(2);
		expect(totals.handoverCount).toBe(1);
		expect(totals.endOfDayCount).toBe(1);
		expect(totals.totalCashSales).toBe(1100000);
		expect(totals.totalNonCashSales).toBe(400000);
		expect(totals.totalExpenses).toBe(35000);
		// Total setoran ke owner = 475.000 + 840.000 = 1.315.000
		// = Modal Awal Pagi (250.000) + Tunai Seharian (1.100.000) - Kas Keluar (35.000)
		expect(totals.totalOwnerDeposit).toBe(1315000);
		expect(totals.totalDifference).toBe(0);
	});

	it('Requires both physical cash count and officer name (starts blank) before closing shift', () => {
		const bothMissing = validateShiftCloseInput({ countedPhysicalCash: null, closingPersonName: '' });
		expect(bothMissing.valid).toBe(false);
		expect(bothMissing.helperText).toContain('Nama Petugas');

		const nameMissing = validateShiftCloseInput({ countedPhysicalCash: 250000, closingPersonName: '   ' });
		expect(nameMissing.valid).toBe(false);
		expect(nameMissing.helperText).toContain('Ketik Nama Petugas');

		const cashMissing = validateShiftCloseInput({ countedPhysicalCash: null, closingPersonName: 'Tetik' });
		expect(cashMissing.valid).toBe(false);
		expect(cashMissing.helperText).toContain('Total Uang Fisik');

		const ready = validateShiftCloseInput({ countedPhysicalCash: 250000, closingPersonName: '  Tetik  ' });
		expect(ready.valid).toBe(true);
		expect(ready.normalizedName).toBe('Tetik');
		expect(ready.helperText).toBe('');
	});

	it('Normalizes itemized cashier expenses and builds complete Shift Detail summary for BI Dashboard', () => {
		const rawJson = JSON.stringify([
			{
				id: 'exp-1',
				movement_type: 'CASH_OUT',
				category: 'Belanja Plastik / Kresek',
				amount: 20000,
				notes: 'Kresek besar 2 pack',
				cashier: 'Tetik',
				created_at: '2026-12-28T05:00:00.000Z'
			},
			{
				id: 'exp-2',
				movement_type: 'CASH_SWAP',
				category: 'Tukar Pecahan',
				amount: 200000,
				notes: 'Ignored legacy swap',
				cashier: 'Tetik',
				created_at: '2026-12-28T05:10:00.000Z'
			}
		]);

		const normalized = normalizeShiftExpenseItems(rawJson);
		expect(normalized).toHaveLength(1);
		expect(normalized[0].amount).toBe(20000);
		expect(normalized[0].cashier).toBe('Tetik');

		const detail = buildShiftDetailSummary({
			shift: {
				id: 'shift-22',
				shift_number: 2,
				shift_label: 'Shift 2',
				close_type: 'HANDOVER',
				cashier_name: 'Tetik',
				starting_cash: 250000,
				total_cash_sales: 600000,
				total_transfer_sales: 150000,
				total_qris_sales: 100000,
				total_expenses: 20000,
				expected_drawer_cash: 830000,
				actual_physical_cash: 830000,
				cash_difference: 0,
				owner_deposit_amount: 580000,
				next_starting_cash: 250000,
				opened_at: '2026-12-28T02:00:00.000Z',
				closed_at: '2026-12-28T08:00:00.000Z',
				notes: 'Serah terima ke Nur'
			},
			expenses: normalized,
			transactions: [
				{
					id: 'tx-10',
					receipt_number: 'RCPT-SHIFT2-001',
					created_at: '2026-12-28T04:00:00.000Z',
					payment_method: 'DEBIT',
					payment_reference: 'EDC BCA',
					status: 'COMPLETED',
					cashier_name: 'Tetik',
					item_types_count: 2,
					total_qty: 3,
					total_amount: 150000
				}
			]
		});

		expect(detail.total_gross_sales).toBe(850000);
		expect(detail.total_debit_sales).toBe(150000);
		expect(detail.total_qris_sales).toBe(100000);
		expect(detail.total_expenses).toBe(20000);
		expect(detail.expenses).toHaveLength(1);
		expect(detail.transactions).toHaveLength(1);
		expect(detail.transactions[0].payment_method).toBe('DEBIT');
		expect(detail.owner_deposit_amount).toBe(580000);

		expect(formatExpenseItemLabel({ category: 'Lain-lain', notes: 'Beli es batu & lakban' })).toBe('Beli es batu & lakban');
		expect(formatExpenseItemLabel({ category: 'Kantong / Plastik', notes: 'Kresek besar 2 pack' })).toBe(
			'Kresek besar 2 pack (Kantong / Plastik)'
		);
		expect(
			formatShiftExpensesSummary(
				[
					{ category: 'Konsumsi / Air Minum', amount: 10000, notes: 'Beli galon air' },
					{ category: 'Lain-lain', amount: 15000, notes: 'Beli lakban 3 roll' }
				],
				{ maxItems: 2, includeAmount: true }
			)
		).toBe('Beli galon air (10rb), Beli lakban 3 roll (15rb)');
	});

	it('Filters shifts by active BI Dashboard period (daily, weekly, monthly, custom, all) and slices initial 10 rows', () => {
		const now = new Date('2026-12-31T14:00:00Z'); // 21:00 WIB on 2026-12-31
		const shifts = [
			{ id: 's-today-2', closed_at: '2026-12-31T13:53:00Z' }, // 31 Des 20:53 WIB
			{ id: 's-today-1', closed_at: '2026-12-31T06:33:00Z' }, // 31 Des 13:33 WIB
			{ id: 's-yest', closed_at: '2026-12-30T15:08:00Z' }, // 30 Des 22:08 WIB
			{ id: 's-5d', closed_at: '2026-12-26T10:00:00Z' }, // 26 Des 17:00 WIB
			{ id: 's-15d', closed_at: '2026-12-16T10:00:00Z' }, // 16 Des 17:00 WIB
			{ id: 's-prev-mo', closed_at: '2026-11-28T10:00:00Z' } // 28 Nov 17:00 WIB
		];

		expect(filterShiftsByPeriod(shifts, { period: 'daily', now }).map((s) => s.id)).toEqual([
			's-today-2',
			's-today-1'
		]);
		expect(filterShiftsByPeriod(shifts, { period: 'weekly', now }).map((s) => s.id)).toEqual([
			's-today-2',
			's-today-1',
			's-yest',
			's-5d'
		]);
		expect(filterShiftsByPeriod(shifts, { period: 'monthly', now })).toHaveLength(5);
		expect(
			filterShiftsByPeriod(shifts, {
				period: 'custom',
				dateFrom: '2026-12-26',
				dateTo: '2026-12-30',
				now
			}).map((s) => s.id)
		).toEqual(['s-yest', 's-5d']);
		expect(filterShiftsByPeriod(shifts, { period: 'all', now })).toHaveLength(6);

		const twentyFive = Array.from({ length: 25 }, (_, i) => ({ id: `s-${i + 1}` }));
		const collapsed = sliceVisibleShifts(twentyFive, false);
		expect(collapsed.items).toHaveLength(BI_SHIFT_INITIAL_VISIBLE);
		expect(collapsed.hasMore).toBe(true);
		expect(collapsed.hiddenCount).toBe(15);

		const expanded = sliceVisibleShifts(twentyFive, true);
		expect(expanded.items).toHaveLength(25);
		expect(expanded.hasMore).toBe(false);
	});
});
