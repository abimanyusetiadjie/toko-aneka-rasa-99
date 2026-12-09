import { describe, it, expect } from 'vitest';
import {
	filterTodayReceipts,
	formatReceiptDateLong,
	formatReceiptFooterStamp,
	formatReceiptNumber,
	formatReceiptTimeHHMM,
	getWibDateKey,
	isSameWibDay,
	summarizeReceiptItems,
	type ThermalReceiptData
} from '../../src/lib/services/receipt-print';

describe('Unit Tests: 80x80mm Thermal Receipt & Today History (WIB Reset)', () => {
	it('Enforces exact Asia/Jakarta (WIB) midnight boundary for daily receipt reset', () => {
		// 2026-12-08 16:59 UTC = 2026-12-08 23:59 WIB (kemarin)
		const beforeMidnightWib = '2026-12-08T16:59:00.000Z';
		// 2026-12-08 17:01 UTC = 2026-12-09 00:01 WIB (hari ini)
		const afterMidnightWib = '2026-12-08T17:01:00.000Z';
		const nowRef = new Date('2026-12-09T03:30:00.000Z'); // 10:30 WIB

		expect(getWibDateKey(beforeMidnightWib)).toBe('2026-12-08');
		expect(getWibDateKey(afterMidnightWib)).toBe('2026-12-09');
		expect(isSameWibDay(beforeMidnightWib, nowRef)).toBe(false);
		expect(isSameWibDay(afterMidnightWib, nowRef)).toBe(true);
	});

	it('Formats receipt amounts and WIB timestamps cleanly for 80x80mm paper', () => {
		expect(formatReceiptNumber(332000)).toBe('332.000');
		expect(formatReceiptNumber(6000)).toBe('6.000');

		const sampleIso = '2026-12-09T00:26:00.000Z'; // 07:26 WIB Rabu 9 Des 2026
		expect(formatReceiptTimeHHMM(sampleIso)).toBe('07:26');
		expect(formatReceiptDateLong(sampleIso)).toBe('9 Desember 2026');
		expect(formatReceiptFooterStamp(sampleIso)).toContain('07:26');
		expect(formatReceiptFooterStamp(sampleIso)).toContain('Rabu');
	});

	it('Filters today receipts by time, total amount, product name, payment method/ref, and receipt number', () => {
		const receipts: ThermalReceiptData[] = [
			{
				id: '1',
				receipt_number: 'RCPT-20261209034434-1322',
				created_at: '2026-12-09T03:44:00.000Z', // 10:44 WIB
				cashier_name: 'Siti Aminah',
				payment_method: 'CASH',
				items: [{ name: 'KERUPUK CURAH KUNING 500g', qty: 1, price: 25000, subtotal: 25000 }],
				subtotal: 25000,
				discount: 2000,
				total: 23000,
				paid_amount: 25000,
				change_amount: 2000
			},
			{
				id: '2',
				receipt_number: 'RCPT-20261209023132-3595',
				created_at: '2026-12-09T02:31:00.000Z', // 09:31 WIB
				cashier_name: 'Marisa',
				payment_method: 'QRIS',
				payment_reference: 'QRIS BRI',
				items: [
					{ name: 'GETAS OBOR MERAH 250g', qty: 2, price: 48000, subtotal: 96000 },
					{ name: 'KEMPLANG MM KOTAK', qty: 1, price: 45000, subtotal: 45000 }
				],
				subtotal: 141000,
				discount: 0,
				total: 141000,
				paid_amount: 141000,
				change_amount: 0
			}
		];

		expect(filterTodayReceipts(receipts, '10:44')).toHaveLength(1);
		expect(filterTodayReceipts(receipts, '10.44')).toHaveLength(1);
		expect(filterTodayReceipts(receipts, 'getas')).toHaveLength(1);
		expect(filterTodayReceipts(receipts, 'qris bri')).toHaveLength(1);
		expect(filterTodayReceipts(receipts, '141000')).toHaveLength(1);
		expect(filterTodayReceipts(receipts, '3595')).toHaveLength(1);
		expect(summarizeReceiptItems(receipts[1].items)).toBe(
			'GETAS OBOR MERAH 250g ×2, KEMPLANG MM KOTAK ×1'
		);
	});
});
