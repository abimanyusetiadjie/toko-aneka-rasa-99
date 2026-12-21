import type { DrawerCashMovementType, PettyCashExpense } from '$lib/types';

export interface DrawerCashSummary {
	cashInEntries: PettyCashExpense[];
	cashSwapEntries: PettyCashExpense[];
	cashOutEntries: PettyCashExpense[];
	totalCashIn: number;
	totalCashSwap: number;
	totalCashOut: number;
	swapCount: number;
	netCashAdjustment: number;
}

export const REFILL_PRESETS = [
	{
		label: 'Amplop 100rb',
		amount: 100000,
		category: 'Refill Kembalian',
		note: 'Tambah uang kembalian pecahan kecil (2rb/5rb/10rb)'
	},
	{
		label: 'Amplop 200rb',
		amount: 200000,
		category: 'Refill Kembalian',
		note: 'Tambah uang kembalian pecahan kecil (2rb/5rb/10rb)'
	},
	{
		label: 'Amplop 300rb',
		amount: 300000,
		category: 'Refill Kembalian',
		note: 'Tambah uang kembalian pecahan kecil (2rb/5rb/10rb/20rb)'
	},
	{
		label: 'Paket 500rb',
		amount: 500000,
		category: 'Refill Kembalian',
		note: 'Refill paket pecahan kecil lengkap dari brankas'
	}
] as const;

export const SWAP_PRESETS = [
	{ label: '1×100rb', amount: 100000, sourceDesc: '1 lbr 100rb' },
	{ label: '2×100rb', amount: 200000, sourceDesc: '2 lbr 100rb' },
	{ label: '3×100rb', amount: 300000, sourceDesc: '3 lbr 100rb' },
	{ label: '5×100rb', amount: 500000, sourceDesc: '5 lbr 100rb' },
	{ label: '2×50rb', amount: 100000, sourceDesc: '2 lbr 50rb' },
	{ label: '4×50rb', amount: 200000, sourceDesc: '4 lbr 50rb' }
] as const;

export const SMALL_DENOM_OPTIONS = ['20rb', '10rb', '5rb', '2rb', '1rb / Koin'] as const;

export const OPENING_CASH_PRESETS = [
	{ label: 'Rp 250.000', amount: 250000, hint: 'Standar lama' },
	{ label: 'Rp 400.000', amount: 400000, hint: 'Disarankan' },
	{ label: 'Rp 500.000', amount: 500000, hint: 'Hari ramai' }
] as const;

/**
 * Normalizes any incoming/legacy drawer movement type safely.
 * Missing or unknown values default to 'CASH_OUT' for backward compatibility.
 */
export function normalizeDrawerMovementType(raw: unknown): DrawerCashMovementType {
	const upper = String(raw || '').trim().toUpperCase();
	if (upper === 'CASH_IN') return 'CASH_IN';
	if (upper === 'CASH_SWAP') return 'CASH_SWAP';
	return 'CASH_OUT';
}

/**
 * Splits shift cash drawer logs into Refill (CASH_IN), Tukar Pecahan (CASH_SWAP), and Pengeluaran (CASH_OUT).
 * Note: CASH_SWAP has zero net impact on expected drawer cash because equal nominal enters and leaves the drawer.
 */
export function summarizeDrawerMovements(entries: PettyCashExpense[] | null | undefined): DrawerCashSummary {
	const list = Array.isArray(entries) ? entries : [];
	const cashInEntries: PettyCashExpense[] = [];
	const cashSwapEntries: PettyCashExpense[] = [];
	const cashOutEntries: PettyCashExpense[] = [];

	let totalCashIn = 0;
	let totalCashSwap = 0;
	let totalCashOut = 0;

	for (const entry of list) {
		const type = normalizeDrawerMovementType(entry?.movement_type);
		const amt = Math.max(0, Math.round(Number(entry?.amount || 0)));
		const normalized: PettyCashExpense = {
			...entry,
			movement_type: type,
			amount: amt
		};

		if (type === 'CASH_IN') {
			cashInEntries.push(normalized);
			totalCashIn += amt;
		} else if (type === 'CASH_SWAP') {
			cashSwapEntries.push(normalized);
			totalCashSwap += amt;
		} else {
			cashOutEntries.push(normalized);
			totalCashOut += amt;
		}
	}

	return {
		cashInEntries,
		cashSwapEntries,
		cashOutEntries,
		totalCashIn,
		totalCashSwap,
		totalCashOut,
		swapCount: cashSwapEntries.length,
		netCashAdjustment: totalCashIn - totalCashOut
	};
}

/**
 * Calculates exact expected physical cash in drawer (Wajib di Laci).
 * Formula: Modal Awal + Refill Kembalian (CASH_IN) + Penjualan Tunai - Kas Keluar (CASH_OUT).
 * Tukar Pecahan (CASH_SWAP) intentionally does NOT change the total balance.
 */
export function calculateExpectedDrawerCash(params: {
	startingCash: number;
	totalCashSales: number;
	totalCashIn: number;
	totalCashOut: number;
}): number {
	const starting = Number(params.startingCash) || 0;
	const sales = Number(params.totalCashSales) || 0;
	const cashIn = Number(params.totalCashIn) || 0;
	const cashOut = Number(params.totalCashOut) || 0;
	return Math.max(0, Math.round(starting + cashIn + sales - cashOut));
}

/**
 * Builds an auditable Indonesian note for denomination swap logs.
 */
export function buildSwapAuditNote(sourceDesc: string, targetDenoms: string[], customNote?: string): string {
	const trimmedCustom = String(customNote || '').trim();
	if (trimmedCustom) return trimmedCustom;
	const src = String(sourceDesc || '').trim() || 'Uang besar dari laci';
	const targets = (targetDenoms || []).filter(Boolean);
	if (targets.length === 0) return `Tukar ${src} → pecahan kecil`;
	return `Tukar ${src} → pecahan ${targets.join(', ')}`;
}
