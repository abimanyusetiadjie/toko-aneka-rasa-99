export interface ShippingProfile {
	id: string;
	store_name: string;
	tagline: string;
	sender_address: string;
	sender_phone: string;
	thank_you_note: string;
	shopee_handle: string;
	tiktok_handle: string;
	instagram_handle: string;
	website_url: string;
	updated_at?: string;
}

export interface ShipmentLabelItem {
	product_id: string;
	product_name: string;
	sku: string;
	unit: string;
	qty: number;
}

export interface ShipmentLabel {
	id: string;
	label_code: string;
	recipient_name: string;
	recipient_phone: string;
	recipient_address: string;
	courier: string;
	items: ShipmentLabelItem[];
	notes: string;
	created_by: string;
	print_count: number;
	created_at: string;
}

export type ShippingPaperFormat = '100x70' | '100x150' | 'a4';

export interface PaperFormatConfig {
	id: ShippingPaperFormat;
	label: string;
	shortLabel: string;
	description: string;
	pageSizeCss: string;
	pageMarginCss: string;
}

export const SHIPPING_PAPER_FORMATS: Record<ShippingPaperFormat, PaperFormatConfig> = {
	'100x70': {
		id: '100x70',
		label: 'Stiker Thermal 100 x 70 mm (Landscape)',
		shortLabel: 'Thermal 100x70mm',
		description: 'Proporsi persis contoh label box (horizontal 100x70mm)',
		pageSizeCss: '100mm 70mm',
		pageMarginCss: '0'
	},
	'100x150': {
		id: '100x150',
		label: 'Stiker Resi Thermal 100 x 150 mm (A6)',
		shortLabel: 'Resi 100x150mm',
		description: 'Standar stiker resi ekspedisi vertikal 100x150mm (A6)',
		pageSizeCss: '100mm 150mm',
		pageMarginCss: '0'
	},
	a4: {
		id: 'a4',
		label: 'Kertas Biasa A4 (Landscape Box Label)',
		shortLabel: 'Kertas A4',
		description: 'Cetak di kertas HVS A4 biasa lalu tempel di kardus paket',
		pageSizeCss: 'A4 portrait',
		pageMarginCss: '10mm'
	}
};

export const DEFAULT_SHIPPING_PROFILE: ShippingProfile = {
	id: 'default',
	store_name: 'ANEKA RASA 99',
	tagline: 'Oleh-Oleh Khas Bangka',
	sender_address: 'Perumahan Poris Indah Blok B 11 No. 1, Cipondoh, Tangerang',
	sender_phone: '0813-8710-9586',
	thank_you_note: 'Terima kasih sudah berbelanja, semoga oleh-olehnya sampai dengan selamat dan disukai',
	shopee_handle: '@tokoanekarasa99',
	tiktok_handle: '@anekarasa99',
	instagram_handle: '@anekarasa99',
	website_url: 'tokoanekarasa99.my.id'
};

/**
 * Ensures social handle carries a single '@' prefix when non-empty.
 */
export function normalizeSocialHandle(value: unknown, fallback: string): string {
	const trimmed = String(value ?? '').trim();
	if (!trimmed) return fallback;
	const clean = trimmed.replace(/^@+/, '');
	return clean ? `@${clean}` : fallback;
}

/**
 * Sanitizes website URL display string by stripping protocol while keeping path clean.
 */
export function normalizeWebsiteDisplay(value: unknown, fallback: string): string {
	const trimmed = String(value ?? '').trim();
	if (!trimmed) return fallback;
	return trimmed.replace(/^https?:\/\//i, '').replace(/\/+$/, '') || fallback;
}

/**
 * Normalizes and validates sender profile settings for printed shipping labels.
 */
export function normalizeShippingProfile(raw: Partial<ShippingProfile> | null | undefined): ShippingProfile {
	const src = raw || {};
	return {
		id: 'default',
		store_name: String(src.store_name ?? '').trim() || DEFAULT_SHIPPING_PROFILE.store_name,
		tagline: String(src.tagline ?? '').trim() || DEFAULT_SHIPPING_PROFILE.tagline,
		sender_address: String(src.sender_address ?? '').trim() || DEFAULT_SHIPPING_PROFILE.sender_address,
		sender_phone: String(src.sender_phone ?? '').trim() || DEFAULT_SHIPPING_PROFILE.sender_phone,
		thank_you_note: String(src.thank_you_note ?? '').trim() || DEFAULT_SHIPPING_PROFILE.thank_you_note,
		shopee_handle: normalizeSocialHandle(src.shopee_handle, DEFAULT_SHIPPING_PROFILE.shopee_handle),
		tiktok_handle: normalizeSocialHandle(src.tiktok_handle, DEFAULT_SHIPPING_PROFILE.tiktok_handle),
		instagram_handle: normalizeSocialHandle(src.instagram_handle, DEFAULT_SHIPPING_PROFILE.instagram_handle),
		website_url: normalizeWebsiteDisplay(src.website_url, DEFAULT_SHIPPING_PROFILE.website_url),
		updated_at: src.updated_at
	};
}

/**
 * Merges duplicate product selections and filters invalid item rows.
 */
export function normalizeShipmentItems(rawItems: unknown): ShipmentLabelItem[] {
	if (!Array.isArray(rawItems)) return [];
	const byKey = new Map<string, ShipmentLabelItem>();

	for (const entry of rawItems) {
		if (!entry || typeof entry !== 'object') continue;
		const item = entry as Record<string, unknown>;
		const product_id = String(item.product_id ?? '').trim();
		const product_name = String(item.product_name ?? '').trim();
		const sku = String(item.sku ?? '').trim();
		const unit = String(item.unit ?? 'Pcs').trim() || 'Pcs';
		const qty = Math.floor(Number(item.qty ?? 0));

		if (!product_name || !Number.isFinite(qty) || qty <= 0) continue;

		const key = product_id || `${product_name.toLowerCase()}::${sku.toLowerCase()}`;
		const existing = byKey.get(key);
		if (existing) {
			existing.qty += qty;
		} else {
			byKey.set(key, {
				product_id: product_id || key,
				product_name,
				sku,
				unit,
				qty
			});
		}
	}

	return Array.from(byKey.values());
}

/**
 * Validates form input for creating a shipping label without affecting warehouse stock.
 */
export function validateShipmentLabelInput(input: {
	recipient_name: unknown;
	recipient_phone: unknown;
	recipient_address: unknown;
	courier?: unknown;
	notes?: unknown;
	items?: unknown;
}):
	| {
			ok: true;
			data: {
				recipient_name: string;
				recipient_phone: string;
				recipient_address: string;
				courier: string;
				notes: string;
				items: ShipmentLabelItem[];
			};
	  }
	| { ok: false; error: string } {
	const recipient_name = String(input.recipient_name ?? '').trim();
	const recipient_phone = String(input.recipient_phone ?? '').trim();
	const recipient_address = String(input.recipient_address ?? '').trim();
	const courier = String(input.courier ?? '').trim();
	const notes = String(input.notes ?? '').trim();
	const items = normalizeShipmentItems(input.items);

	if (recipient_name.length < 2) {
		return { ok: false, error: 'Nama penerima wajib diisi (minimal 2 karakter).' };
	}
	if (recipient_address.length < 5) {
		return { ok: false, error: 'Alamat lengkap penerima wajib diisi (minimal 5 karakter).' };
	}
	if (items.length === 0) {
		return { ok: false, error: 'Pilih minimal 1 barang yang dikirim agar tercatat rapi di riwayat.' };
	}

	return {
		ok: true,
		data: {
			recipient_name,
			recipient_phone,
			recipient_address,
			courier,
			notes,
			items
		}
	};
}

/**
 * Generates a unique human-readable shipping label code (e.g. KRM-261209-4F9A).
 */
export function generateLabelCode(now: Date = new Date()): string {
	const yy = String(now.getFullYear()).slice(-2);
	const mm = String(now.getMonth() + 1).padStart(2, '0');
	const dd = String(now.getDate()).padStart(2, '0');
	const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
	return `KRM-${yy}${mm}${dd}-${rand}`;
}
