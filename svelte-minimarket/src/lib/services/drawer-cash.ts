import type { DrawerCashMovementType, PettyCashExpense, ShiftCloseType } from '$lib/types';

export const DEFAULT_SHIFT_STARTING_CASH = 250000;

export const OPENING_CASH_PRESETS = [
	{ label: 'Rp 250.000', amount: 250000, hint: 'Standar Reset' },
	{ label: 'Rp 300.000', amount: 300000, hint: 'Cadangan' },
	{ label: 'Rp 500.000', amount: 500000, hint: 'Hari Ramai' }
] as const;

export const PETTY_CASH_CATEGORIES = [
	'Kantong / Plastik',
	'Ongkir / Ekspedisi',
	'Konsumsi / Air Minum',
	'Parkir / Keamanan',
	'Alat Tulis / Lakban',
	'Lain-lain'
] as const;

export const PETTY_CASH_QUICK_AMOUNTS = [5000, 10000, 20000, 50000, 100000] as const;

export interface ShiftDepositBreakdown {
	physicalCash: number;
	closeType: ShiftCloseType;
	nextStartingCash: number;
	/** Total uang fisik di laci saat tutup shift */
	fullDrawerCash: number;
	/** Setoran bersih ke owner (untuk Ganti Shift: fisik - modal reset 250rb; untuk Tutup Toko: seluruh fisik laci) */
	ownerDepositAmount: number;
	/** Jika fisik di laci kurang dari modal reset 250rb saat Ganti Shift, berapa kekurangan yang perlu ditambah owner */
	ownerTopupNeeded: number;
}

export interface ShiftHistoryTotals {
	shiftCount: number;
	handoverCount: number;
	endOfDayCount: number;
	totalCashSales: number;
	totalQrisSales: number;
	totalDebitSales: number;
	totalNonCashSales: number;
	totalExpenses: number;
	totalOwnerDeposit: number;
	totalDifference: number;
}

/**
 * Mengembalikan kunci tanggal WIB (YYYY-MM-DD) agar penomoran Shift 1, Shift 2, ...
 * otomatis reset ke Shift 1 setiap pergantian hari pukul 00:00 WIB.
 */
export function getWibDateKey(input: string | Date = new Date()): string {
	try {
		const date = input instanceof Date ? input : new Date(input);
		if (isNaN(date.getTime())) return new Date().toISOString().slice(0, 10);
		const parts = new Intl.DateTimeFormat('en-CA', {
			timeZone: 'Asia/Jakarta',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit'
		}).formatToParts(date);
		const y = parts.find((p) => p.type === 'year')?.value || '2026';
		const m = parts.find((p) => p.type === 'month')?.value || '01';
		const d = parts.find((p) => p.type === 'day')?.value || '01';
		return `${y}-${m}-${d}`;
	} catch {
		return new Date().toISOString().slice(0, 10);
	}
}

export function isShiftTodayWib(closedAt: string | Date | null | undefined, now: Date = new Date()): boolean {
	if (!closedAt) return false;
	return getWibDateKey(closedAt) === getWibDateKey(now);
}

export function formatShiftLabel(shiftNumber: number | null | undefined): string {
	const num = Math.max(1, Math.round(Number(shiftNumber) || 1));
	return `Shift ${num}`;
}

export function normalizeShiftCloseType(raw: unknown): ShiftCloseType {
	const upper = String(raw || '').trim().toUpperCase();
	if (upper === 'HANDOVER' || upper === 'GANTI_SHIFT') return 'HANDOVER';
	return 'END_OF_DAY';
}

export function normalizeDrawerMovementType(raw: unknown): DrawerCashMovementType {
	const upper = String(raw || '').trim().toUpperCase();
	if (upper === 'CASH_IN') return 'CASH_IN';
	if (upper === 'CASH_SWAP') return 'CASH_SWAP';
	return 'CASH_OUT';
}

/**
 * Hanya menjumlahkan Kas Keluar (CASH_OUT) dari daftar pengeluaran shift.
 * Catatan legacy tanpa movement_type otomatis dianggap CASH_OUT.
 */
export function summarizeShiftExpenses(entries: PettyCashExpense[] | null | undefined): {
	entries: PettyCashExpense[];
	totalExpenses: number;
} {
	const list = Array.isArray(entries) ? entries : [];
	const cashOutEntries: PettyCashExpense[] = [];
	let totalExpenses = 0;

	for (const entry of list) {
		const type = normalizeDrawerMovementType(entry?.movement_type);
		if (type !== 'CASH_OUT') continue;
		const amt = Math.max(0, Math.round(Number(entry?.amount || 0)));
		cashOutEntries.push({ ...entry, movement_type: 'CASH_OUT', amount: amt });
		totalExpenses += amt;
	}

	return { entries: cashOutEntries, totalExpenses };
}

/**
 * Rumus Sederhana Wajib Ada di Laci:
 * Modal Awal (default Rp 250.000) + Penjualan Tunai Shift Ini - Kas Keluar Shift Ini.
 */
export function calculateShiftExpectedCash(params: {
	startingCash: number;
	totalCashSales: number;
	totalExpenses: number;
}): number {
	const starting = Number(params.startingCash) || 0;
	const sales = Number(params.totalCashSales) || 0;
	const expenses = Number(params.totalExpenses) || 0;
	return Math.max(0, Math.round(starting + sales - expenses));
}

/**
 * Menghitung setoran shift ke owner dengan konsep Ganti Shift & Reset Laci Rp 250.000:
 * - HANDOVER (Ganti Shift): Kasir serahkan seluruh fisik laci lalu terima bundel receh baru Rp 250.000
 *   (atau sisakan Rp 250.000 di laci). Setoran bersih ke owner = Fisik - Rp 250.000.
 * - END_OF_DAY (Tutup Toko): Seluruh uang fisik di laci diamankan/disetor ke owner.
 */
export function calculateShiftDepositBreakdown(params: {
	countedPhysicalCash: number | null;
	expectedDrawerCash: number;
	closeType: ShiftCloseType;
	nextStartingCash?: number;
}): ShiftDepositBreakdown {
	const closeType = normalizeShiftCloseType(params.closeType);
	const nextStartingCash =
		closeType === 'HANDOVER'
			? Math.max(0, Math.round(Number(params.nextStartingCash ?? DEFAULT_SHIFT_STARTING_CASH)))
			: 0;
	const physicalCash = Math.max(
		0,
		Math.round(
			params.countedPhysicalCash !== null && params.countedPhysicalCash !== undefined
				? Number(params.countedPhysicalCash)
				: Number(params.expectedDrawerCash) || 0
		)
	);

	if (closeType === 'HANDOVER') {
		const net = physicalCash - nextStartingCash;
		return {
			physicalCash,
			closeType,
			nextStartingCash,
			fullDrawerCash: physicalCash,
			ownerDepositAmount: Math.max(0, net),
			ownerTopupNeeded: net < 0 ? Math.abs(net) : 0
		};
	}

	return {
		physicalCash,
		closeType,
		nextStartingCash: 0,
		fullDrawerCash: physicalCash,
		ownerDepositAmount: physicalCash,
		ownerTopupNeeded: 0
	};
}

/**
 * Menentukan nomor shift berikutnya untuk hari WIB yang sama (1, 2, 3, ...).
 * Jika hari sudah berganti, nomor shift otomatis kembali ke 1.
 */
export function resolveNextShiftNumber(params: {
	savedDateKey: string | null | undefined;
	savedShiftNumber: number | null | undefined;
	todayClosedShiftCount?: number;
	now?: Date;
}): number {
	const todayKey = getWibDateKey(params.now || new Date());
	const closedToday = Math.max(0, Math.round(Number(params.todayClosedShiftCount) || 0));

	if (params.savedDateKey === todayKey) {
		const savedNum = Math.max(1, Math.round(Number(params.savedShiftNumber) || 1));
		return Math.max(savedNum, closedToday + 1);
	}
	return closedToday + 1;
}

/**
 * Menghitung setoran yang ditampilkan untuk sebuah baris riwayat shift (termasuk data lama yang belum punya owner_deposit_amount).
 */
export function getShiftRowDepositAmount(shift: any): number {
	if (shift?.owner_deposit_amount !== undefined && shift?.owner_deposit_amount !== null) {
		const val = Number(shift.owner_deposit_amount);
		if (!isNaN(val) && val >= 0) return Math.round(val);
	}
	const physical =
		shift?.actual_physical_cash !== null && shift?.actual_physical_cash !== undefined
			? Number(shift.actual_physical_cash)
			: Number(shift?.expected_drawer_cash) || 0;
	const closeType = normalizeShiftCloseType(shift?.close_type);
	if (closeType === 'HANDOVER') {
		const resetCash = Number(shift?.next_starting_cash ?? DEFAULT_SHIFT_STARTING_CASH) || DEFAULT_SHIFT_STARTING_CASH;
		return Math.max(0, Math.round(physical - resetCash));
	}
	return Math.max(0, Math.round(physical));
}

/**
 * Merangkum total histori pergantian shift untuk ringkasan & baris total BI Dashboard / PDF.
 */
export function summarizeShiftHistory(shifts: any[] | null | undefined): ShiftHistoryTotals {
	const list = Array.isArray(shifts) ? shifts : [];
	let handoverCount = 0;
	let endOfDayCount = 0;
	let totalCashSales = 0;
	let totalQrisSales = 0;
	let totalDebitSales = 0;
	let totalNonCashSales = 0;
	let totalExpenses = 0;
	let totalOwnerDeposit = 0;
	let totalDifference = 0;

	for (const s of list) {
		const closeType = normalizeShiftCloseType(s?.close_type);
		if (closeType === 'HANDOVER') handoverCount += 1;
		else endOfDayCount += 1;

		const qris = Number(s?.total_qris_sales) || 0;
		const debitTransfer = Number(s?.total_transfer_sales) || 0;
		totalCashSales += Number(s?.total_cash_sales) || 0;
		totalQrisSales += qris;
		totalDebitSales += debitTransfer;
		totalNonCashSales += qris + debitTransfer;
		totalExpenses += Number(s?.total_expenses) || 0;
		totalOwnerDeposit += getShiftRowDepositAmount(s);
		if (s?.cash_difference !== null && s?.cash_difference !== undefined) {
			totalDifference += Number(s.cash_difference) || 0;
		}
	}

	return {
		shiftCount: list.length,
		handoverCount,
		endOfDayCount,
		totalCashSales: Math.round(totalCashSales),
		totalQrisSales: Math.round(totalQrisSales),
		totalDebitSales: Math.round(totalDebitSales),
		totalNonCashSales: Math.round(totalNonCashSales),
		totalExpenses: Math.round(totalExpenses),
		totalOwnerDeposit: Math.round(totalOwnerDeposit),
		totalDifference: Math.round(totalDifference)
	};
}

/**
 * Validasi ringkas sebelum Ganti Shift / Tutup Toko agar petugas tidak lupa mengisi nama atau fisik laci.
 */
export function validateShiftCloseInput(params: {
	countedPhysicalCash: number | null;
	closingPersonName: string;
}): {
	valid: boolean;
	normalizedName: string;
	helperText: string;
} {
	const normalizedName = String(params.closingPersonName || '').trim();
	const hasCash =
		params.countedPhysicalCash !== null &&
		params.countedPhysicalCash !== undefined &&
		!isNaN(Number(params.countedPhysicalCash)) &&
		Number(params.countedPhysicalCash) >= 0;
	const hasName = normalizedName.length > 0;

	if (!hasCash && !hasName) {
		return {
			valid: false,
			normalizedName,
			helperText: 'Isi Total Uang Fisik (atau klik Isi Pas) dan Nama Petugas untuk melanjutkan.'
		};
	}
	if (!hasCash) {
		return {
			valid: false,
			normalizedName,
			helperText: 'Isi Total Uang Fisik di laci (atau klik Isi Pas) untuk melanjutkan.'
		};
	}
	if (!hasName) {
		return {
			valid: false,
			normalizedName,
			helperText: 'Ketik Nama Petugas yang ganti / tutup shift untuk mengaktifkan tombol.'
		};
	}
	return {
		valid: true,
		normalizedName,
		helperText: ''
	};
}
