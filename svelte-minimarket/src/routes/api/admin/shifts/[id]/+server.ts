import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDbShiftDetailById } from '$lib/server/db';

export const GET: RequestHandler = async ({ params, locals, setHeaders }) => {
	if (!locals.user || locals.user.role_id !== 1) {
		throw error(403, 'Akses rincian tutup shift khusus Pemilik Toko (Owner).');
	}

	const shiftId = String(params.id || '').trim();
	if (!shiftId) {
		throw error(400, 'ID shift tidak valid.');
	}

	setHeaders({
		'cache-control': 'private, no-cache'
	});

	const detail = await getDbShiftDetailById(shiftId);
	if (!detail) {
		throw error(404, 'Detail riwayat tutup shift tidak ditemukan.');
	}

	return json({
		status: 'success',
		shift: detail
	});
};
