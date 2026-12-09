import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import {
	createDbShippingLabel,
	deleteDbShippingLabel,
	getDbShippingLabels,
	getDbShippingProfile,
	incrementDbShippingLabelPrintCount,
	saveDbShippingProfile,
	query
} from '$lib/server/db';
import {
	DEFAULT_SHIPPING_PROFILE,
	validateShipmentLabelInput
} from '$lib/services/shipping-label';

export const load: PageServerLoad = async ({ url }) => {
	const search = (url.searchParams.get('q') || '').trim();

	try {
		const [products, profile, labels] = await Promise.all([
			query<any>(
				`SELECT id, name, sku, unit, stock FROM products WHERE is_active = true ORDER BY name ASC`
			),
			getDbShippingProfile(),
			getDbShippingLabels(search)
		]);

		return {
			products: products || [],
			profile,
			labels,
			search
		};
	} catch (err: any) {
		console.error('[Kirim Barang Load Error]', err);
		return {
			products: [],
			profile: { ...DEFAULT_SHIPPING_PROFILE },
			labels: [],
			search,
			error: err?.message || 'Gagal memuat data pengiriman'
		};
	}
};

export const actions: Actions = {
	createLabel: async ({ request, locals }) => {
		const formData = await request.formData();
		const recipient_name = String(formData.get('recipient_name') || '');
		const recipient_phone = String(formData.get('recipient_phone') || '');
		const recipient_address = String(formData.get('recipient_address') || '');
		const courier = String(formData.get('courier') || '');
		const notes = String(formData.get('notes') || '');
		const itemsRaw = String(formData.get('items_json') || '[]');

		let parsedItems: unknown = [];
		try {
			parsedItems = JSON.parse(itemsRaw);
		} catch {
			return fail(400, {
				success: false,
				action: 'createLabel',
				message: 'Format daftar barang tidak valid.'
			});
		}

		const validated = validateShipmentLabelInput({
			recipient_name,
			recipient_phone,
			recipient_address,
			courier,
			notes,
			items: parsedItems
		});

		if (!validated.ok) {
			return fail(400, {
				success: false,
				action: 'createLabel',
				message: validated.error
			});
		}

		try {
			const creatorName = locals.user?.full_name || locals.user?.username || 'Kasir';
			const printIntent = String(formData.get('print_intent') || 'print');
			const created = await createDbShippingLabel({
				...validated.data,
				created_by: creatorName,
				initial_print_count: printIntent === 'save' ? 0 : 1
			});

			return {
				success: true,
				action: 'createLabel',
				label: created,
				message: `Label Kirim ${created.label_code} untuk ${created.recipient_name} berhasil disimpan${printIntent === 'save' ? '' : ' & siap dicetak'} (stok gudang tidak berubah).`
			};
		} catch (err: any) {
			console.error('[Kirim Barang Create Error]', err);
			return fail(500, {
				success: false,
				action: 'createLabel',
				message: 'Gagal membuat label kirim: ' + (err?.message || 'Error database')
			});
		}
	},

	saveProfile: async ({ request }) => {
		const formData = await request.formData();

		try {
			const updated = await saveDbShippingProfile({
				store_name: String(formData.get('store_name') || ''),
				tagline: String(formData.get('tagline') || ''),
				sender_address: String(formData.get('sender_address') || ''),
				sender_phone: String(formData.get('sender_phone') || ''),
				thank_you_note: String(formData.get('thank_you_note') || ''),
				shopee_handle: String(formData.get('shopee_handle') || ''),
				tiktok_handle: String(formData.get('tiktok_handle') || ''),
				instagram_handle: String(formData.get('instagram_handle') || ''),
				website_url: String(formData.get('website_url') || '')
			});

			return {
				success: true,
				action: 'saveProfile',
				profile: updated,
				message: 'Profil pengirim & badge sosmed Label Kirim berhasil diperbarui.'
			};
		} catch (err: any) {
			console.error('[Kirim Barang Save Profile Error]', err);
			return fail(500, {
				success: false,
				action: 'saveProfile',
				message: 'Gagal menyimpan profil pengirim: ' + (err?.message || 'Error database')
			});
		}
	},

	trackPrint: async ({ request }) => {
		const formData = await request.formData();
		const id = String(formData.get('id') || '').trim();
		if (!id) return fail(400, { success: false, action: 'trackPrint', message: 'ID label kosong' });

		try {
			const count = await incrementDbShippingLabelPrintCount(id);
			return { success: true, action: 'trackPrint', id, print_count: count };
		} catch (err: any) {
			return fail(500, { success: false, action: 'trackPrint', message: err?.message });
		}
	},

	deleteLabel: async ({ request }) => {
		const formData = await request.formData();
		const id = String(formData.get('id') || '').trim();
		if (!id) {
			return fail(400, { success: false, action: 'deleteLabel', message: 'ID label tidak valid.' });
		}

		try {
			await deleteDbShippingLabel(id);
			return {
				success: true,
				action: 'deleteLabel',
				deletedId: id,
				message: 'Riwayat Label Kirim dihapus (stok gudang tetap tidak berubah).'
			};
		} catch (err: any) {
			return fail(500, {
				success: false,
				action: 'deleteLabel',
				message: 'Gagal menghapus riwayat label: ' + (err?.message || 'Error database')
			});
		}
	}
};
