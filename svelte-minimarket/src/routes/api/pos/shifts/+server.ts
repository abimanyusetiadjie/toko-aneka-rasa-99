import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { saveDbShiftClosing, getDbRecentShifts } from '$lib/server/db';
import { broadcastRealtimeEvent } from '$lib/server/realtime-hub';
import {
	DEFAULT_SHIFT_STARTING_CASH,
	calculateShiftDepositBreakdown,
	formatShiftExpensesSummary,
	formatShiftLabel,
	isShiftTodayWib,
	normalizeShiftCloseType,
	normalizeShiftExpenseItems
} from '$lib/services/drawer-cash';

export const GET: RequestHandler = async () => {
	const shifts = await getDbRecentShifts();
	const todayClosedCount = shifts.filter((s: any) => isShiftTodayWib(s?.closed_at)).length;
	return json({
		status: 'success',
		shifts,
		today_closed_count: todayClosedCount,
		next_shift_number: todayClosedCount + 1
	});
};

export const POST: RequestHandler = async ({ request, locals }) => {
	let body: any;
	try {
		body = await request.json();
	} catch {
		throw error(400, 'Format payload JSON tidak valid');
	}

	const cashierName = String(body.cashier_name || '').trim() || locals.user?.full_name || 'Kasir';
	const shiftNumber = Math.max(1, Math.round(Number(body.shift_number) || 1));
	const shiftLabel = (body.shift_label || formatShiftLabel(shiftNumber)).trim();
	const closeType = normalizeShiftCloseType(body.close_type);
	const transactionsCount = Math.max(0, Math.round(Number(body.transactions_count) || 0));

	const startingCash = Number(body.starting_cash) || 0;
	const totalCashSales = Number(body.total_cash_sales) || 0;
	const totalQrisSales = Number(body.total_qris_sales) || 0;
	const totalTransferSales = Number(body.total_transfer_sales) || 0;
	const expensesDetail = normalizeShiftExpenseItems(body.expenses_detail);
	const expensesDetailSum = expensesDetail.reduce((sum, e) => sum + e.amount, 0);
	const totalExpenses =
		Number(body.total_expenses) > 0 ? Number(body.total_expenses) : expensesDetailSum;
	const expectedDrawerCash = Number(body.expected_drawer_cash) || 0;
	const actualPhysicalCash =
		body.actual_physical_cash !== null && body.actual_physical_cash !== undefined
			? Number(body.actual_physical_cash)
			: null;
	const cashDifference =
		body.cash_difference !== null && body.cash_difference !== undefined
			? Number(body.cash_difference)
			: null;

	const nextStartingCash =
		closeType === 'HANDOVER'
			? Math.max(0, Math.round(Number(body.next_starting_cash ?? DEFAULT_SHIFT_STARTING_CASH)))
			: 0;

	const depositCalc = calculateShiftDepositBreakdown({
		countedPhysicalCash: actualPhysicalCash,
		expectedDrawerCash,
		closeType,
		nextStartingCash
	});

	const shiftRecord = {
		id: body.id || `shift-${Date.now().toString().slice(-6)}-${crypto.randomUUID().slice(0, 8)}`,
		shift_number: shiftNumber,
		shift_label: shiftLabel,
		close_type: closeType,
		transactions_count: transactionsCount,
		cashier_name: cashierName,
		starting_cash: startingCash,
		total_cash_in: Number(body.total_cash_in) || 0,
		total_cash_swap: Number(body.total_cash_swap) || 0,
		cash_swap_count: Number(body.cash_swap_count) || 0,
		total_cash_sales: totalCashSales,
		total_qris_sales: totalQrisSales,
		total_transfer_sales: totalTransferSales,
		total_expenses: totalExpenses,
		expenses_detail: expensesDetail,
		expected_drawer_cash: expectedDrawerCash,
		actual_physical_cash: actualPhysicalCash,
		cash_difference: cashDifference,
		owner_deposit_amount:
			body.owner_deposit_amount !== undefined && body.owner_deposit_amount !== null
				? Math.max(0, Math.round(Number(body.owner_deposit_amount)))
				: depositCalc.ownerDepositAmount,
		next_starting_cash: nextStartingCash,
		status: 'CLOSED',
		notes: (body.notes || '').trim(),
		opened_at: body.opened_at || new Date(Date.now() - 14400000).toISOString(),
		closed_at: new Date().toISOString()
	};

	const saved = await saveDbShiftClosing(shiftRecord);
	const expSummary = formatShiftExpensesSummary(expensesDetail, { maxItems: 2, includeAmount: true });

	// Siarkan ke seluruh tab admin & BI Dashboard agar laporan shift langsung muncul real-time tanpa F5
	broadcastRealtimeEvent({
		type: 'SHIFT_CLOSED',
		data: {
			shiftId: saved.id,
			shiftLabel: saved.shift_label,
			cashierName: saved.cashier_name,
			closeType: saved.close_type,
			totalExpenses: saved.total_expenses,
			expensesSummary: expSummary,
			message: `${saved.shift_label} (${saved.cashier_name}) selesai diarsipkan${saved.total_expenses > 0 ? ` • Kas keluar -Rp ${Number(saved.total_expenses).toLocaleString('id-ID')}` : ''}`,
			timestamp: new Date().toISOString()
		}
	});

	return json(
		{
			status: 'success',
			message:
				closeType === 'HANDOVER'
					? `${shiftLabel} berhasil diarsipkan. Siap lanjut ke Shift ${shiftNumber + 1} (modal reset Rp ${nextStartingCash.toLocaleString('id-ID')}).`
					: `${shiftLabel} berhasil ditutup & diarsipkan ke BI Dashboard.`,
			shift: saved
		},
		{ status: 201 }
	);
};
