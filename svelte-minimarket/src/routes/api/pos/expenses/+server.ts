import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDbExpenses, createDbExpense, deleteDbExpense } from '$lib/server/db';
import { normalizeDrawerMovementType } from '$lib/services/drawer-cash';

export const GET: RequestHandler = async () => {
	const expenses = await getDbExpenses();
	return json({
		status: 'success',
		expenses
	});
};

export const POST: RequestHandler = async ({ request, locals }) => {
	let body: any;
	try {
		body = await request.json();
	} catch {
		throw error(400, 'Format payload JSON tidak valid');
	}

	const amount = Number(body.amount);
	if (!amount || isNaN(amount) || amount <= 0) {
		throw error(400, 'Nominal mutasi kas harus lebih besar dari 0');
	}

	const movementType = normalizeDrawerMovementType(body.movement_type);
	const defaultCategory =
		movementType === 'CASH_IN'
			? 'Refill Kembalian'
			: movementType === 'CASH_SWAP'
				? 'Tukar Pecahan'
				: 'Lain-lain';

	const category = (body.category || defaultCategory).trim();
	const notes = (body.notes || '').trim();
	const cashier = body.cashier || locals.user?.full_name || 'Kasir';

	const idPrefix =
		movementType === 'CASH_IN' ? 'cin' : movementType === 'CASH_SWAP' ? 'swp' : 'exp';

	const newEntry = {
		id: body.id || `${idPrefix}-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`,
		movement_type: movementType,
		category,
		amount,
		notes,
		cashier,
		created_at: body.created_at || new Date().toISOString()
	};

	const saved = await createDbExpense(newEntry);

	const messageMap = {
		CASH_IN: 'Refill uang kembalian (Kas Masuk) berhasil dicatat',
		CASH_SWAP: 'Tukar pecahan kas laci berhasil dicatat',
		CASH_OUT: 'Pengeluaran kas berhasil dicatat'
	};

	return json({
		status: 'success',
		message: messageMap[movementType],
		expense: saved
	}, { status: 201 });
};

export const DELETE: RequestHandler = async ({ url }) => {
	const id = url.searchParams.get('id');
	if (!id) {
		throw error(400, 'ID pengeluaran diperlukan');
	}

	await deleteDbExpense(id);

	return json({
		status: 'success',
		message: 'Pengeluaran kas berhasil dihapus'
	});
};
