import { describe, it, expect } from 'vitest';
import {
	buildSwapAuditNote,
	calculateExpectedDrawerCash,
	normalizeDrawerMovementType,
	summarizeDrawerMovements
} from '../../src/lib/services/drawer-cash';
import type { PettyCashExpense } from '../../src/lib/types';

describe('Unit Tests: Kas Laci (Refill Kembalian, Tukar Pecahan & Kas Keluar)', () => {
	it('Defaults legacy entries without movement_type to CASH_OUT safely', () => {
		expect(normalizeDrawerMovementType(undefined)).toBe('CASH_OUT');
		expect(normalizeDrawerMovementType('')).toBe('CASH_OUT');
		expect(normalizeDrawerMovementType('cash_in')).toBe('CASH_IN');
		expect(normalizeDrawerMovementType('CASH_SWAP')).toBe('CASH_SWAP');
		expect(normalizeDrawerMovementType('UNKNOWN')).toBe('CASH_OUT');
	});

	it('Summarizes CASH_IN, CASH_SWAP, and CASH_OUT accurately without double-counting swaps', () => {
		const entries: PettyCashExpense[] = [
			{
				id: 'e1',
				category: 'Kantong / Plastik',
				amount: 25000,
				notes: 'Legacy entry tanpa movement_type',
				cashier: 'Siti',
				created_at: '2026-12-21T03:00:00Z'
			},
			{
				id: 'e2',
				movement_type: 'CASH_IN',
				category: 'Refill Kembalian',
				amount: 200000,
				notes: 'Amplop receh siang dari brankas',
				cashier: 'Siti',
				created_at: '2026-12-21T05:00:00Z'
			},
			{
				id: 'e3',
				movement_type: 'CASH_SWAP',
				category: 'Tukar Pecahan',
				amount: 300000,
				notes: 'Tukar 3 lbr 100rb -> pecahan 5rb, 2rb',
				cashier: 'Siti',
				created_at: '2026-12-21T06:00:00Z'
			},
			{
				id: 'e4',
				movement_type: 'CASH_OUT',
				category: 'Ongkir / Ekspedisi',
				amount: 15000,
				notes: 'Bensin kurir',
				cashier: 'Siti',
				created_at: '2026-12-21T07:00:00Z'
			}
		];

		const summary = summarizeDrawerMovements(entries);
		expect(summary.totalCashIn).toBe(200000);
		expect(summary.totalCashOut).toBe(40000);
		expect(summary.totalCashSwap).toBe(300000);
		expect(summary.swapCount).toBe(1);
		expect(summary.netCashAdjustment).toBe(160000);
	});

	it('Calculates Wajib di Laci: Modal Awal + Refill Kembalian + Tunai Masuk - Pengeluaran (Tukar Pecahan = Rp 0 impact)', () => {
		const expectedBeforeSwap = calculateExpectedDrawerCash({
			startingCash: 400000,
			totalCashSales: 350000,
			totalCashIn: 200000,
			totalCashOut: 40000
		});
		// 400.000 + 200.000 + 350.000 - 40.000 = 910.000
		expect(expectedBeforeSwap).toBe(910000);

		// Even with Rp 300.000 denomination swaps recorded in summary, expected drawer cash remains identical
		const entries: PettyCashExpense[] = [
			{ id: '1', movement_type: 'CASH_IN', category: 'Refill Kembalian', amount: 200000, notes: '', cashier: 'Siti', created_at: '' },
			{ id: '2', movement_type: 'CASH_OUT', category: 'Plastik', amount: 40000, notes: '', cashier: 'Siti', created_at: '' },
			{ id: '3', movement_type: 'CASH_SWAP', category: 'Tukar Pecahan', amount: 300000, notes: '', cashier: 'Siti', created_at: '' }
		];
		const sum = summarizeDrawerMovements(entries);
		const expectedWithSwap = calculateExpectedDrawerCash({
			startingCash: 400000,
			totalCashSales: 350000,
			totalCashIn: sum.totalCashIn,
			totalCashOut: sum.totalCashOut
		});
		expect(expectedWithSwap).toBe(910000);
	});

	it('Builds readable denomination swap audit notes', () => {
		expect(buildSwapAuditNote('3 lbr 100rb', ['10rb', '5rb', '2rb'])).toBe(
			'Tukar 3 lbr 100rb → pecahan 10rb, 5rb, 2rb'
		);
		expect(buildSwapAuditNote('2 lbr 50rb', ['5rb'], 'Tukar ke warung sebelah')).toBe(
			'Tukar ke warung sebelah'
		);
	});
});
