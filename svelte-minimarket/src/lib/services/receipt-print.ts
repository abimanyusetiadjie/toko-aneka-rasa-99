export interface ThermalReceiptItem {
	name: string;
	qty: number;
	unit_name?: string;
	price: number;
	subtotal: number;
}

export interface ThermalReceiptPayment {
	payment_method: string;
	amount: number;
	payment_reference?: string;
	change_given?: number;
}

export interface ThermalReceiptData {
	id?: string;
	receipt_number: string;
	created_at: string;
	cashier_name: string;
	payment_method: string;
	payment_reference?: string;
	items: ThermalReceiptItem[];
	subtotal: number;
	discount: number;
	total: number;
	paid_amount: number;
	change_amount: number;
	payments?: ThermalReceiptPayment[];
	status?: string;
}

export interface ReceiptStoreMeta {
	store_name: string;
	address: string;
	phone: string;
	shopee_handle: string;
	instagram_handle?: string;
	website_url: string;
}

export const DEFAULT_RECEIPT_STORE: ReceiptStoreMeta = {
	store_name: 'TOKO ANEKA RASA 99',
	address: 'Perum. Poris Indah Blok B 11 No. 1, Tangerang',
	phone: '0813-8710-9586',
	shopee_handle: 'tokoanekarasa99',
	instagram_handle: '@anekarasa99',
	website_url: 'tokoanekarasa99.my.id'
};

/**
 * Returns YYYY-MM-DD date string strictly in Asia/Jakarta (WIB) timezone.
 * Guarantees today's receipt list resets automatically at 00:00 WIB every day.
 */
export function getWibDateKey(input: Date | string = new Date()): string {
	const d = input instanceof Date ? input : new Date(input);
	if (Number.isNaN(d.getTime())) return '';
	const parts = new Intl.DateTimeFormat('en-CA', {
		timeZone: 'Asia/Jakarta',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).formatToParts(d);
	const y = parts.find((p) => p.type === 'year')?.value || '1970';
	const m = parts.find((p) => p.type === 'month')?.value || '01';
	const day = parts.find((p) => p.type === 'day')?.value || '01';
	return `${y}-${m}-${day}`;
}

/**
 * Checks whether a timestamp falls on the same calendar day in WIB (Asia/Jakarta).
 */
export function isSameWibDay(iso: string, referenceDate: Date = new Date()): boolean {
	const targetKey = getWibDateKey(iso);
	const refKey = getWibDateKey(referenceDate);
	return Boolean(targetKey && refKey && targetKey === refKey);
}

/**
 * Formats integer currency amounts without 'Rp' prefix using Indonesian dot grouping (e.g. 332.000).
 */
export function formatReceiptNumber(val: number): string {
	return Math.round(Number(val || 0)).toLocaleString('id-ID');
}

/**
 * Formats long Indonesian date in WIB (e.g. "9 Desember 2026").
 */
export function formatReceiptDateLong(iso: string): string {
	try {
		return new Date(iso).toLocaleDateString('id-ID', {
			day: 'numeric',
			month: 'long',
			year: 'numeric',
			timeZone: 'Asia/Jakarta'
		});
	} catch {
		return iso;
	}
}

/**
 * Formats HH:mm in WIB (e.g. "07:26").
 */
export function formatReceiptTimeHHMM(iso: string): string {
	try {
		return new Date(iso)
			.toLocaleTimeString('id-ID', {
				hour: '2-digit',
				minute: '2-digit',
				hour12: false,
				timeZone: 'Asia/Jakarta'
			})
			.replace(/\./g, ':');
	} catch {
		return '--:--';
	}
}

/**
 * Formats receipt footer timestamp in WIB (e.g. "07:26, Rabu, 09 Des 2026").
 */
export function formatReceiptFooterStamp(iso: string): string {
	try {
		const d = new Date(iso);
		const hhmm = formatReceiptTimeHHMM(iso);
		const weekday = d.toLocaleDateString('id-ID', {
			weekday: 'long',
			timeZone: 'Asia/Jakarta'
		});
		const dateShort = d.toLocaleDateString('id-ID', {
			day: '2-digit',
			month: 'short',
			year: 'numeric',
			timeZone: 'Asia/Jakarta'
		});
		return `${hhmm}, ${weekday}, ${dateShort}`;
	} catch {
		return iso;
	}
}

/**
 * Summarizes item list cleanly for today's receipt history modal cards.
 */
export function summarizeReceiptItems(items: ThermalReceiptItem[]): string {
	if (!items || items.length === 0) return '-';
	return items.map((i) => `${i.name} ×${i.qty}`).join(', ');
}

/**
 * Filters today's receipt list by WIB time, total amount, product name, payment method/ref, cashier, or receipt number.
 */
export function filterTodayReceipts(
	receipts: ThermalReceiptData[],
	rawQuery: string
): ThermalReceiptData[] {
	const q = String(rawQuery || '').trim().toLowerCase();
	if (!q) return receipts || [];

	const numericQuery = q.replace(/[^0-9]/g, '');
	const normalizedTimeQuery = q.replace(/\./g, ':');

	return (receipts || []).filter((r) => {
		const timeStr = formatReceiptTimeHHMM(r.created_at).toLowerCase();
		const timeDot = timeStr.replace(/:/g, '.');
		const receiptNo = String(r.receipt_number || '').toLowerCase();
		const cashier = String(r.cashier_name || '').toLowerCase();
		const method = String(r.payment_method || '').toLowerCase();
		const ref = String(r.payment_reference || '').toLowerCase();
		const totalRaw = String(Math.round(Number(r.total || 0)));
		const totalFormatted = formatReceiptNumber(r.total).toLowerCase();
		const itemNames = (r.items || []).map((i) => String(i.name || '').toLowerCase()).join(' ');
		const paymentRefs = (r.payments || [])
			.map((p) => `${p.payment_method || ''} ${p.payment_reference || ''}`.toLowerCase())
			.join(' ');

		if (timeStr.includes(normalizedTimeQuery) || timeDot.includes(q)) return true;
		if (receiptNo.includes(q)) return true;
		if (cashier.includes(q)) return true;
		if (method.includes(q) || ref.includes(q) || paymentRefs.includes(q)) return true;
		if (itemNames.includes(q)) return true;
		if (totalFormatted.includes(q)) return true;
		if (numericQuery.length >= 3 && totalRaw.includes(numericQuery)) return true;

		return false;
	});
}
