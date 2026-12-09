import { describe, it, expect } from 'vitest';
import {
	DEFAULT_SHIPPING_PROFILE,
	SHIPPING_PAPER_FORMATS,
	generateLabelCode,
	normalizeShipmentItems,
	normalizeShippingProfile,
	validateShipmentLabelInput
} from '../../src/lib/services/shipping-label';

describe('Unit Tests: Kirim Barang & Label Kirim Logic', () => {
	it('Normalizes sender profile with Toko Aneka Rasa 99 defaults and clean handles', () => {
		const fallback = normalizeShippingProfile({});
		expect(fallback.store_name).toBe('ANEKA RASA 99');
		expect(fallback.tagline).toBe('Oleh-Oleh Khas Bangka');
		expect(fallback.sender_phone).toBe('0813-8710-9586');
		expect(fallback.website_url).toBe('tokoanekarasa99.my.id');

		const custom = normalizeShippingProfile({
			shopee_handle: 'anekarasa99',
			tiktok_handle: '@@anekarasa99_id',
			website_url: 'https://www.anekarasa99.my.id/'
		});
		expect(custom.shopee_handle).toBe('@anekarasa99');
		expect(custom.tiktok_handle).toBe('@anekarasa99_id');
		expect(custom.website_url).toBe('www.anekarasa99.my.id');
		expect(custom.instagram_handle).toBe(DEFAULT_SHIPPING_PROFILE.instagram_handle);
	});

	it('Merges duplicate products and drops zero/invalid qty items safely', () => {
		const items = normalizeShipmentItems([
			{ product_id: 'p1', product_name: 'Kemplang MM', sku: 'KMP-1', unit: 'Bungkus', qty: 2 },
			{ product_id: 'p1', product_name: 'Kemplang MM', sku: 'KMP-1', unit: 'Bungkus', qty: 3 },
			{ product_id: 'p2', product_name: 'Getas Obor', sku: 'GTS-2', unit: 'Pcs', qty: 0 },
			{ product_id: 'p3', product_name: 'Kopi Kingkong', sku: 'KP-3', unit: 'Pcs', qty: -2 },
			{ product_id: 'p4', product_name: 'Terasi Bangka', sku: 'TRS-4', unit: 'Pcs', qty: 1.9 }
		]);

		expect(items).toHaveLength(2);
		expect(items[0]).toEqual({
			product_id: 'p1',
			product_name: 'Kemplang MM',
			sku: 'KMP-1',
			unit: 'Bungkus',
			qty: 5
		});
		expect(items[1].qty).toBe(1);
	});

	it('Validates required recipient name, full address, and at least 1 selected product', () => {
		const missingName = validateShipmentLabelInput({
			recipient_name: 'A',
			recipient_phone: '0812',
			recipient_address: 'Jl. Merdeka No. 10 Jakarta',
			items: [{ product_id: 'p1', product_name: 'Getas', sku: 'G1', unit: 'Pcs', qty: 1 }]
		});
		expect(missingName.ok).toBe(false);

		const missingAddr = validateShipmentLabelInput({
			recipient_name: 'Budi',
			recipient_phone: '',
			recipient_address: 'Jkt',
			items: [{ product_id: 'p1', product_name: 'Getas', sku: 'G1', unit: 'Pcs', qty: 1 }]
		});
		expect(missingAddr.ok).toBe(false);

		const missingItems = validateShipmentLabelInput({
			recipient_name: 'Budi Santoso',
			recipient_phone: '',
			recipient_address: 'Jl. Kebon Jeruk No. 12, Jakarta Barat',
			items: []
		});
		expect(missingItems.ok).toBe(false);

		const valid = validateShipmentLabelInput({
			recipient_name: '  Ibu Ani Wijaya ',
			recipient_phone: ' 0812-3456-7890 ',
			recipient_address: ' Jl. Sudirman No. 45 Jakarta ',
			courier: ' JNE ',
			items: [{ product_id: 'p1', product_name: 'Getas Obor', sku: 'G1', unit: 'Pcs', qty: 2 }]
		});
		expect(valid.ok).toBe(true);
		if (valid.ok) {
			expect(valid.data.recipient_name).toBe('Ibu Ani Wijaya');
			expect(valid.data.courier).toBe('JNE');
			expect(valid.data.items).toHaveLength(1);
		}
	});

	it('Generates predictable label codes and provides 100x70, 100x150, and a4 formats', () => {
		const code = generateLabelCode(new Date('2026-12-09T10:00:00+07:00'));
		expect(code).toMatch(/^KRM-\d{6}-[A-Z0-9]{4}$/);
		expect(Object.keys(SHIPPING_PAPER_FORMATS)).toEqual(['100x70', '100x150', 'a4']);
	});
});
