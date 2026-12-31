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

export interface ShiftExpenseItem {
	id: string;
	category: string;
	amount: number;
	notes: string;
	cashier: string;
	created_at: string;
}

export interface ShiftDetailTransaction {
	id: string;
	receipt_number: string;
	created_at: string;
	payment_method: string;
	payment_reference: string;
	status: string;
	cashier_name: string;
	item_types_count: number;
	total_qty: number;
	total_amount: number;
}

export interface ShiftDetailResponse {
	id: string;
	shift_number: number;
	shift_label: string;
	close_type: ShiftCloseType;
	status: string;
	cashier_name: string;
	opened_at: string;
	closed_at: string;
	notes: string;
	starting_cash: number;
	total_cash_sales: number;
	total_debit_sales: number;
	total_qris_sales: number;
	total_non_cash_sales: number;
	total_gross_sales: number;
	total_expenses: number;
	expected_drawer_cash: number;
	actual_physical_cash: number | null;
	cash_difference: number | null;
	owner_deposit_amount: number;
	next_starting_cash: number;
	transactions_count: number;
	expenses: ShiftExpenseItem[];
	transactions: ShiftDetailTransaction[];
}

/**
 * Menormalkan daftar pengeluaran kasir (Kas Keluar) agar aman disimpan ke JSONB maupun ditampilkan di Detail Shift.
 */
export function normalizeShiftExpenseItems(raw: unknown): ShiftExpenseItem[] {
	let list: any[] = [];
	if (Array.isArray(raw)) {
		list = raw;
	} else if (typeof raw === 'string' && raw.trim()) {
		try {
			const parsed = JSON.parse(raw);
			if (Array.isArray(parsed)) list = parsed;
		} catch {
			list = [];
		}
	}

	const cleaned: ShiftExpenseItem[] = [];
	for (let i = 0; i < list.length; i++) {
		const item = list[i];
		if (!item || typeof item !== 'object') continue;
		const type = normalizeDrawerMovementType(item.movement_type);
		if (type !== 'CASH_OUT') continue;
		const amount = Math.round(Number(item.amount) || 0);
		if (amount <= 0) continue;
		const category = String(item.category || 'Kebutuhan Toko Lainnya').trim() || 'Kebutuhan Toko Lainnya';
		cleaned.push({
			id: String(item.id || `exp-${i + 1}`),
			category,
			amount,
			notes: String(item.notes || category).trim() || category,
			cashier: String(item.cashier || 'Kasir').trim() || 'Kasir',
			created_at:
				item.created_at instanceof Date
					? item.created_at.toISOString()
					: String(item.created_at || new Date().toISOString())
		});
	}
	return cleaned;
}

/**
 * Format label 1 baris untuk 1 item pengeluaran kasir (memprioritaskan keterangan bebas yang diisi kasir).
 */
export function formatExpenseItemLabel(item: Pick<ShiftExpenseItem, 'category' | 'notes'>): string {
	const cat = String(item?.category || '').trim();
	const notes = String(item?.notes || '').trim();
	if (notes && notes.toLowerCase() !== cat.toLowerCase()) {
		return cat && cat.toLowerCase() !== 'lain-lain' ? `${notes} (${cat})` : notes;
	}
	return notes || cat || 'Pengeluaran Kasir';
}

/**
 * Ringkasan teks pengeluaran kasir untuk ditampilkan di baris tabel BI Dashboard, PDF A4, dan Excel.
 */
export function formatShiftExpensesSummary(
	raw: unknown,
	options?: { maxItems?: number; includeAmount?: boolean }
): string {
	const items = normalizeShiftExpenseItems(raw);
	if (items.length === 0) return '';
	const maxItems = options?.maxItems ?? 3;
	const includeAmount = options?.includeAmount ?? false;

	const parts = items.slice(0, maxItems).map((item) => {
		const primary =
			item.notes && item.notes.toLowerCase() !== item.category.toLowerCase()
				? item.notes
				: item.category;
		if (!includeAmount) return primary;
		const shortAmt =
			item.amount >= 1000 && item.amount % 1000 === 0
				? `${item.amount / 1000}rb`
				: `Rp${item.amount.toLocaleString('id-ID')}`;
		return `${primary} (${shortAmt})`;
	});

	if (items.length > maxItems) {
		parts.push(`+${items.length - maxItems} lainnya`);
	}
	return parts.join(', ');
}

export const BI_SHIFT_INITIAL_VISIBLE = 10;

/**
 * Filter daftar riwayat shift berdasarkan periode filter atas BI Dashboard (WIB-accurate).
 * Dipakai untuk fallback in-memory & unit testing agar konsisten 100% dengan query PostgreSQL.
 */
export function filterShiftsByPeriod<T extends { closed_at?: string | Date | null }>(
	shifts: T[] | null | undefined,
	options: {
		period?: string;
		dateFrom?: string;
		dateTo?: string;
		now?: Date;
	}
): T[] {
	const list = Array.isArray(shifts) ? shifts : [];
	const period = String(options?.period || 'daily').toLowerCase();
	if (period === 'all') return list;

	const now = options?.now ?? new Date();
	const todayWibKey = getWibDateKey(now);

	if (period === 'daily') {
		return list.filter((s) => Boolean(s?.closed_at) && getWibDateKey(s.closed_at as any) === todayWibKey);
	}

	if (period === 'weekly') {
		const cutoffMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
		return list.filter((s) => {
			if (!s?.closed_at) return false;
			const ms = new Date(s.closed_at as any).getTime();
			return !isNaN(ms) && ms >= cutoffMs;
		});
	}

	if (period === 'monthly') {
		const currentMonthPrefix = todayWibKey.slice(0, 7); // YYYY-MM in WIB
		return list.filter((s) => Boolean(s?.closed_at) && getWibDateKey(s.closed_at as any).startsWith(currentMonthPrefix));
	}

	if (period === 'custom' && options?.dateFrom) {
		const safeFrom = String(options.dateFrom).replace(/[^0-9-]/g, '').slice(0, 10);
		const safeTo = options?.dateTo
			? String(options.dateTo).replace(/[^0-9-]/g, '').slice(0, 10)
			: todayWibKey;
		if (!safeFrom) return list;
		const startKey = safeFrom <= safeTo ? safeFrom : safeTo;
		const endKey = safeFrom <= safeTo ? safeTo : safeFrom;
		return list.filter((s) => {
			if (!s?.closed_at) return false;
			const key = getWibDateKey(s.closed_at as any);
			return key >= startKey && key <= endKey;
		});
	}

	return list;
}

/**
 * Batasi baris shift yang ditampilkan di layar BI Dashboard untuk mencegah scroll fatigue,
 * sementara ringkasan total tetap dihitung dari seluruh shift pada periode aktif.
 */
export function sliceVisibleShifts<T>(
	shifts: T[] | null | undefined,
	showAll: boolean,
	initialLimit: number = BI_SHIFT_INITIAL_VISIBLE
): { items: T[]; hasMore: boolean; hiddenCount: number } {
	const list = Array.isArray(shifts) ? shifts : [];
	if (showAll || list.length <= initialLimit) {
		return {
			items: list,
			hasMore: false,
			hiddenCount: 0
		};
	}
	return {
		items: list.slice(0, initialLimit),
		hasMore: true,
		hiddenCount: list.length - initialLimit
	};
}

/**
 * Menyusun payload Detail Shift lengkap untuk modal audit BI Dashboard (konsisten antara DB & fallback).
 */
export function buildShiftDetailSummary(params: {
	shift: any;
	expenses?: unknown;
	transactions?: any[];
}): ShiftDetailResponse {
	const s = params.shift || {};
	const shiftNumber = Math.max(1, Math.round(Number(s.shift_number) || 1));
	const closeType = normalizeShiftCloseType(s.close_type);
	const expenses = normalizeShiftExpenseItems(params.expenses ?? s.expenses_detail);
	const expensesSum = expenses.reduce((sum, e) => sum + e.amount, 0);

	const startingCash = Math.round(Number(s.starting_cash) || 0);
	const totalCashSales = Math.round(Number(s.total_cash_sales) || 0);
	const totalQrisSales = Math.round(Number(s.total_qris_sales) || 0);
	const totalDebitSales = Math.round(Number(s.total_transfer_sales) || 0);
	const totalNonCashSales = totalQrisSales + totalDebitSales;
	const totalGrossSales = totalCashSales + totalNonCashSales;
	const recordedExpenses = Math.round(Number(s.total_expenses) || 0);
	const totalExpenses = recordedExpenses > 0 ? recordedExpenses : expensesSum;

	const expectedDrawerCash =
		s.expected_drawer_cash !== null && s.expected_drawer_cash !== undefined
			? Math.round(Number(s.expected_drawer_cash) || 0)
			: calculateShiftExpectedCash({
					startingCash,
					totalCashSales,
					totalExpenses
				});

	const actualPhysicalCash =
		s.actual_physical_cash !== null && s.actual_physical_cash !== undefined
			? Math.round(Number(s.actual_physical_cash))
			: null;

	const cashDifference =
		s.cash_difference !== null && s.cash_difference !== undefined
			? Math.round(Number(s.cash_difference))
			: actualPhysicalCash !== null
				? actualPhysicalCash - expectedDrawerCash
				: null;

	const ownerDepositAmount = getShiftRowDepositAmount(s);
	const nextStartingCash =
		closeType === 'HANDOVER'
			? Math.max(0, Math.round(Number(s.next_starting_cash ?? DEFAULT_SHIFT_STARTING_CASH)))
			: 0;

	const transactions: ShiftDetailTransaction[] = (params.transactions || []).map((tx: any, idx: number) => ({
		id: String(tx.id || `tx-${idx + 1}`),
		receipt_number: String(tx.receipt_number || '-'),
		created_at:
			tx.created_at instanceof Date ? tx.created_at.toISOString() : String(tx.created_at || ''),
		payment_method:
			Number(tx.payment_count || 0) > 1
				? 'SPLIT'
				: String(tx.payment_method || 'CASH').toUpperCase(),
		payment_reference: String(tx.payment_ref_summary || tx.payment_reference || '').trim(),
		status: String(tx.status || 'COMPLETED').toUpperCase(),
		cashier_name: String(tx.cashier_name || 'Kasir'),
		item_types_count: Math.max(0, Math.round(Number(tx.item_types_count) || 0)),
		total_qty: Math.max(0, Math.round(Number(tx.total_qty) || 0)),
		total_amount: Math.round(Number(tx.total_amount) || 0)
	}));

	const txCount = Math.max(
		Math.round(Number(s.transactions_count) || 0),
		transactions.filter((t) => t.status !== 'VOID').length
	);

	return {
		id: String(s.id || ''),
		shift_number: shiftNumber,
		shift_label: String(s.shift_label || formatShiftLabel(shiftNumber)).trim() || formatShiftLabel(shiftNumber),
		close_type: closeType,
		status: String(s.status || 'CLOSED').toUpperCase(),
		cashier_name: String(s.cashier_name || 'Kasir').trim() || 'Kasir',
		opened_at:
			s.opened_at instanceof Date ? s.opened_at.toISOString() : String(s.opened_at || new Date().toISOString()),
		closed_at:
			s.closed_at instanceof Date ? s.closed_at.toISOString() : String(s.closed_at || new Date().toISOString()),
		notes: String(s.notes || '').trim(),
		starting_cash: startingCash,
		total_cash_sales: totalCashSales,
		total_debit_sales: totalDebitSales,
		total_qris_sales: totalQrisSales,
		total_non_cash_sales: totalNonCashSales,
		total_gross_sales: totalGrossSales,
		total_expenses: totalExpenses,
		expected_drawer_cash: expectedDrawerCash,
		actual_physical_cash: actualPhysicalCash,
		cash_difference: cashDifference,
		owner_deposit_amount: ownerDepositAmount,
		next_starting_cash: nextStartingCash,
		transactions_count: txCount,
		expenses,
		transactions
	};
}
