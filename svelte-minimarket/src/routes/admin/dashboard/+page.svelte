<script lang="ts">
	import { onMount, onDestroy, tick, getContext } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import logoWebp from '$lib/assets/logo.webp';
	import TransactionDetailModal from '$lib/components/TransactionDetailModal.svelte';
	import ShiftDetailModal from '$lib/components/ShiftDetailModal.svelte';
	import {
		filterDashboardTransactions,
		type TransactionDetailResponse
	} from '$lib/services/dashboard-bi';
	import {
		BI_SHIFT_INITIAL_VISIBLE,
		formatShiftExpensesSummary,
		formatShiftLabel,
		getShiftRowDepositAmount,
		isShiftTodayWib,
		normalizeShiftCloseType,
		sliceVisibleShifts,
		summarizeShiftHistory,
		type ShiftDetailResponse
	} from '$lib/services/drawer-cash';
	import {
		TrendingUp,
		ShoppingBag,
		Layers,
		AlertCircle,
		DollarSign,
		Store,
		Truck,
		FileSpreadsheet,
		FileText,
		Calendar,
		Package,
		AlertTriangle,
		X,
		Printer,
		CreditCard,
		Award,
		Clock,
		ArrowRight,
		Search,
		Eye
	} from 'lucide-svelte';

	let { data } = $props();

	let isPdfModalOpen = $state(false);
	let txFilter = $state<'ALL' | 'POS' | 'SHOPEE'>('POS');
	let txPaymentFilter = $state<'ALL' | 'CASH' | 'DEBIT' | 'QRIS'>('ALL');
	let txSearch = $state('');
	let showAllTransactions = $state(false);

	// State Modal Detail Struk & Print Mode Isolation
	let isTxDetailOpen = $state(false);
	let isTxDetailLoading = $state(false);
	let txDetailError = $state('');
	let selectedTxDetail = $state<TransactionDetailResponse | null>(null);
	let activePrintMode = $state<'report' | 'receipt' | 'a4' | null>(null);
	const txDetailCache = new Map<string, TransactionDetailResponse>();

	// State Modal Detail Tutup Shift (Lazy-Load On Demand + Client Cache 0ms)
	let isShiftDetailOpen = $state(false);
	let isShiftDetailLoading = $state(false);
	let shiftDetailError = $state('');
	let selectedShiftDetail = $state<ShiftDetailResponse | null>(null);
	let lastRequestedShift = $state<any>(null);
	const shiftDetailCache = new Map<string, ShiftDetailResponse>();
	const adminRealtime = getContext<
		| {
				connected: boolean;
				lastEvent: { type: string; message: string; seq: number } | null;
		  }
		| undefined
	>('adminRealtime');
	let lastShiftRealtimeSeq = 0;

	$effect(() => {
		const evt = adminRealtime?.lastEvent;
		if (evt && evt.type === 'SHIFT_CLOSED' && evt.seq > lastShiftRealtimeSeq) {
			lastShiftRealtimeSeq = evt.seq;
			shiftDetailCache.clear();
		}
	});

	async function openShiftDetail(shift: any) {
		if (!shift?.id) return;
		lastRequestedShift = shift;
		isShiftDetailOpen = true;
		shiftDetailError = '';

		const cacheKey = String(shift.id);
		const cached = shiftDetailCache.get(cacheKey);
		if (cached) {
			selectedShiftDetail = cached;
			isShiftDetailLoading = false;
			return;
		}

		isShiftDetailLoading = true;
		selectedShiftDetail = null;
		try {
			const res = await fetch(`/api/admin/shifts/${encodeURIComponent(cacheKey)}`, {
				cache: 'no-store'
			});
			const payload = await res.json().catch(() => ({}));
			if (!res.ok || !payload?.shift) {
				throw new Error(payload?.message || 'Gagal memuat detail tutup shift.');
			}
			shiftDetailCache.set(cacheKey, payload.shift);
			selectedShiftDetail = payload.shift;
		} catch (err: any) {
			shiftDetailError = err?.message || 'Terjadi kendala saat memuat detail shift.';
		} finally {
			isShiftDetailLoading = false;
		}
	}

	let metricTab = $state<'all' | 'pos' | 'shopee'>('pos');
	let m = $derived(
		metricTab === 'pos' ? data.posMetrics :
		metricTab === 'shopee' ? data.shopeeMetrics :
		{
			revenue: data.totalRevenue,
			count: data.totalTransactions,
			cogs: data.totalCogs,
			profit: data.grossProfit,
			margin: data.grossProfitMargin,
			avg: data.avgBasketSize
		}
	);

	let inventorySummary = $derived(
		data.inventorySummary || {
			total_sku: 0,
			total_qty: 0,
			ready_sku: 0,
			low_stock_sku: 0,
			out_of_stock_sku: 0,
			total_stock_hpp_value: 0,
			total_stock_retail_value: 0,
			categories: []
		}
	);
	let lastUpdated = $state('');

	let paymentChartContainer: HTMLDivElement | undefined = $state();
	let paymentChart: any = null;
	let ApexChartsModule: any = null;

	let inventoryCategoryBars = $derived.by(() => {
		const raw = (inventorySummary.categories || []).filter((c: any) => Number(c.total_qty || 0) > 0);
		if (raw.length === 0) return [];
		const list =
			raw.length <= 7
				? raw
				: [
						...raw.slice(0, 6),
						raw.slice(6).reduce(
							(acc: any, cur: any) => ({
								category_name: `Lainnya (${raw.length - 6} kategori)`,
								sku_count: acc.sku_count + Number(cur.sku_count || 0),
								total_qty: acc.total_qty + Number(cur.total_qty || 0),
								stock_hpp_value: acc.stock_hpp_value + Number(cur.stock_hpp_value || 0)
							}),
							{ category_name: '', sku_count: 0, total_qty: 0, stock_hpp_value: 0 }
						)
					];
		const maxQty = Math.max(...list.map((r: any) => Number(r.total_qty || 0)), 1);
		const grandQty = Math.max(Number(inventorySummary.total_qty || 0), 1);
		return list.map((r: any) => ({
			...r,
			widthPercent: Math.max(4, Math.round((Number(r.total_qty || 0) / maxQty) * 100)),
			sharePercent: Math.round((Number(r.total_qty || 0) / grandQty) * 1000) / 10
		}));
	});

	onMount(async () => {
		const now = new Date();
		const options: Intl.DateTimeFormatOptions = {
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		};
		lastUpdated = now.toLocaleDateString('id-ID', options) + ' WIB';

		try {
			const mod = await import('apexcharts');
			ApexChartsModule = mod.default;
			renderCharts();
		} catch (err) {
			console.error('Gagal memuat ApexCharts:', err);
		}
	});

	let filteredTransactions = $derived(
		filterDashboardTransactions(data.recentTransactions || [], txFilter, txSearch, txPaymentFilter)
	);

	let paymentMethodList = $derived(data.paymentMethods || []);
	let activePaymentSlices = $derived(
		paymentMethodList.filter((p: any) => Number(p.amount || 0) > 0)
	);
	let totalPaymentCollected = $derived(
		paymentMethodList.reduce((acc: number, p: any) => acc + Number(p.amount || 0), 0)
	);

	let completedTransactions = $derived(
		(data.recentTransactions || []).filter((tx: any) => tx.status !== 'VOID')
	);

	let displayedTransactions = $derived(
		showAllTransactions ? filteredTransactions : filteredTransactions.slice(0, 10)
	);

	// Histori Pergantian Shift mengikuti filter periode/tanggal BI Dashboard + batas 10 baris awal (anti scroll fatigue)
	let showAllShifts = $state(false);
	let periodShifts = $derived<any[]>((data.recentShifts || []) as any[]);
	let shiftVisibleState = $derived(
		sliceVisibleShifts<any>(periodShifts, showAllShifts, BI_SHIFT_INITIAL_VISIBLE)
	);
	let displayedShiftTotals = $derived(summarizeShiftHistory(periodShifts));

	$effect(() => {
		const _syncPeriodKey = `${data.period}:${data.dateFrom}:${data.dateTo}`;
		if (_syncPeriodKey) {
			showAllShifts = false;
		}
	});

	function formatWibClock(iso: string | null | undefined): string {
		if (!iso) return '--.--';
		try {
			return new Date(iso)
				.toLocaleTimeString('id-ID', {
					hour: '2-digit',
					minute: '2-digit',
					hour12: false,
					timeZone: 'Asia/Jakarta'
				})
				.replace(/:/g, '.');
		} catch {
			return '--.--';
		}
	}

	function formatWibShortDate(iso: string | null | undefined): string {
		if (!iso) return '-';
		try {
			return new Date(iso).toLocaleDateString('id-ID', {
				day: '2-digit',
				month: 'short',
				year: 'numeric',
				timeZone: 'Asia/Jakarta'
			});
		} catch {
			return '-';
		}
	}

	onDestroy(() => {
		if (paymentChart) {
			paymentChart.destroy();
			paymentChart = null;
		}
	});

	$effect(() => {
		if (ApexChartsModule && data.paymentMethods) {
			updateCharts();
		}
	});

	function renderCharts() {
		if (!ApexChartsModule) return;

		// Komposisi Metode Pembayaran (Donut Chart)
		if (paymentChartContainer) {
			if (paymentChart) paymentChart.destroy();

			const active = (data.paymentMethods || []).filter((p: any) => Number(p.amount || 0) > 0);
			const labels = active.length > 0 ? active.map((p: any) => p.label) : ['Belum Ada Pembayaran'];
			const series = active.length > 0 ? active.map((p: any) => Number(p.amount || 0)) : [1];
			const colors = active.length > 0 ? active.map((p: any) => p.color) : ['#CBD5E1'];

			const options = {
				chart: {
					type: 'donut',
					height: 255,
					fontFamily: 'inherit',
					animations: { enabled: true, speed: 600 }
				},
				series,
				labels,
				colors,
				plotOptions: {
					pie: {
						donut: {
							size: '68%',
							labels: {
								show: true,
								name: {
									show: true,
									fontSize: '12px',
									fontWeight: 600,
									color: '#64748B'
								},
								value: {
									show: true,
									fontSize: '15px',
									fontWeight: 800,
									fontFamily: 'monospace',
									color: '#0F172A',
									formatter: (val: number) =>
										active.length > 0 ? formatCurrency(Number(val)) : 'Rp 0'
								},
								total: {
									show: true,
									showAlways: true,
									label: 'Total Kas Masuk',
									fontSize: '10px',
									fontWeight: 700,
									color: '#64748B',
									formatter: (w: any) => {
										if (active.length === 0) return 'Rp 0';
										const total = w.globals.seriesTotals.reduce((a: number, b: number) => a + b, 0);
										return formatCurrency(total);
									}
								}
							}
						}
					}
				},
				dataLabels: { enabled: false },
				legend: {
					position: 'bottom',
					fontSize: '11px',
					fontWeight: 600,
					labels: { colors: '#334155' },
					markers: { radius: 12 }
				},
				tooltip: {
					theme: 'light',
					y: {
						formatter: (val: number) =>
							active.length > 0 ? formatCurrency(val) : 'Belum ada transaksi'
					}
				}
			};

			paymentChart = new ApexChartsModule(paymentChartContainer, options);
			paymentChart.render();
		}
	}

	function updateCharts() {
		if (paymentChart && data.paymentMethods) {
			const active = data.paymentMethods.filter((p: any) => Number(p.amount || 0) > 0);
			const labels = active.length > 0 ? active.map((p: any) => p.label) : ['Belum Ada Pembayaran'];
			const series = active.length > 0 ? active.map((p: any) => Number(p.amount || 0)) : [1];
			const colors = active.length > 0 ? active.map((p: any) => p.color) : ['#CBD5E1'];
			paymentChart.updateOptions({
				labels,
				colors
			});
			paymentChart.updateSeries(series);
		}
	}

	function formatCurrency(val: number): string {
		return new Intl.NumberFormat('id-ID', {
			style: 'currency',
			currency: 'IDR',
			maximumFractionDigits: 0
		}).format(val || 0);
	}

	function formatNumber(val: number): string {
		return new Intl.NumberFormat('id-ID').format(val || 0);
	}

	function formatShortDateTime(iso: string): string {
		try {
			const d = new Date(iso);
			const datePart = d.toLocaleDateString('id-ID', {
				day: '2-digit',
				month: '2-digit',
				timeZone: 'Asia/Jakarta'
			});
			const timePart = d
				.toLocaleTimeString('id-ID', {
					hour: '2-digit',
					minute: '2-digit',
					hour12: false,
					timeZone: 'Asia/Jakarta'
				})
				.replace(/:/g, '.');
			return `${datePart} ${timePart}`;
		} catch {
			return iso;
		}
	}

	function getMethodPillClass(method: string): string {
		const m = String(method || '').toUpperCase();
		if (m === 'CASH') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
		if (m === 'QRIS' || m === 'SHOPEEPAY') return 'bg-orange-50 text-orange-700 border-orange-200';
		if (m === 'SPLIT') return 'bg-purple-50 text-purple-700 border-purple-200';
		if (m === 'DEBIT' || m === 'TRANSFER') return 'bg-blue-50 text-blue-700 border-blue-200';
		return 'bg-slate-100 text-slate-700 border-slate-200';
	}

	async function openTransactionDetail(tx: any) {
		if (!tx?.id) return;
		isTxDetailOpen = true;
		txDetailError = '';

		const cacheKey = `${tx.channel || 'POS'}:${tx.id}`;
		const cached = txDetailCache.get(cacheKey);
		if (cached && cached.status === tx.status) {
			selectedTxDetail = cached;
			isTxDetailLoading = false;
			return;
		}

		selectedTxDetail = null;
		isTxDetailLoading = true;
		try {
			const res = await fetch(
				`/api/admin/transactions/${encodeURIComponent(tx.id)}?channel=${encodeURIComponent(tx.channel || 'POS')}`
			);
			const payload = await res.json().catch(() => ({}));
			if (!res.ok || !payload?.transaction) {
				txDetailError = payload?.message || 'Gagal memuat detail barang untuk transaksi ini.';
				return;
			}
			txDetailCache.set(cacheKey, payload.transaction);
			selectedTxDetail = payload.transaction;
		} catch (err: any) {
			txDetailError = err?.message || 'Gagal terhubung ke server saat memuat detail transaksi.';
		} finally {
			isTxDetailLoading = false;
		}
	}

	async function handleTransactionVoided(txId: string) {
		txDetailCache.clear();
		if (selectedTxDetail && selectedTxDetail.id === txId) {
			selectedTxDetail = { ...selectedTxDetail, status: 'VOID' };
		}
		await invalidateAll();
	}

	async function printOfficialReport() {
		activePrintMode = 'report';
		await tick();
		setTimeout(() => {
			window.print();
			setTimeout(() => {
				activePrintMode = null;
			}, 400);
		}, 120);
	}

	function getPeriodLabel(p: string): string {
		if (p === 'daily') return 'Hari Ini';
		if (p === 'weekly') return '7 Hari Terakhir';
		if (p === 'monthly') return 'Bulan Ini';
		if (p === 'custom') {
			const f = data.dateFrom || '';
			const t = data.dateTo || '';
			if (f && t && f !== t) return `${f} s/d ${t}`;
			if (f) return f;
			return 'Tanggal Khusus';
		}
		return 'Semua Waktu';
	}

	let showDatePicker = $state(false);
	let customFrom = $state(data.dateFrom || new Date().toISOString().slice(0, 10));
	let customTo = $state(data.dateTo || new Date().toISOString().slice(0, 10));

	function applyCustomDate() {
		if (customFrom) {
			const to = customTo || customFrom;
			window.location.href = `?period=custom&from=${customFrom}&to=${to}`;
		}
	}

	function exportToExcel() {
		const periodLabel = getPeriodLabel(data.period);
		const printDate = new Date().toLocaleString('id-ID');
		const ownerName = data.user?.full_name || 'Hendra Wijaya (Owner)';

		const tableHtml = `
		<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
		<head>
			<meta charset="utf-8">
			<!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>Laporan Penjualan</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]-->
			<style>
				body { font-family: Calibri, Arial, sans-serif; }
				.header-title { font-size: 16pt; font-weight: bold; color: #1e3a8a; }
				.header-sub { font-size: 10pt; color: #475569; }
				.kpi-table { border-collapse: collapse; margin-bottom: 20px; }
				.kpi-table td { padding: 6px 12px; border: 1px solid #cbd5e1; }
				.kpi-header { background-color: #f1f5f9; font-weight: bold; }
				.kpi-value { font-weight: bold; font-family: Consolas, monospace; }
				.data-table { border-collapse: collapse; width: 100%; margin-top: 15px; }
				.data-table th { background-color: #2563eb; color: #ffffff; font-weight: bold; padding: 8px 10px; border: 1px solid #1d4ed8; text-align: left; }
				.data-table td { padding: 6px 10px; border: 1px solid #e2e8f0; font-size: 10pt; }
				.text-right { text-align: right; }
				.text-center { text-align: center; }
				.currency { font-family: Consolas, monospace; text-align: right; }
				.total-row { background-color: #f8fafc; font-weight: bold; border-top: 2px solid #0f172a; }
			</style>
		</head>
		<body>
			<table>
				<tr><td colspan="10" class="header-title">Toko Aneka Rasa 99</td></tr>
				<tr><td colspan="10" class="header-sub">Agen Kerupuk Mentah & Pusat Oleh-Oleh Khas Bangka</td></tr>
				<tr><td colspan="10" class="header-sub">Perumahan Poris Indah Blok B 11 No. 1, Kota Tangerang | Telp: 0813-8710-9586</td></tr>
				<tr><td colspan="10"></td></tr>
				<tr><td colspan="10" style="font-size: 13pt; font-weight: bold; color: #0f172a;">LAPORAN REKAPITULASI PENJUALAN & LABA BERSIH</td></tr>
				<tr><td colspan="10">Periode Laporan: <b>${periodLabel}</b> | Waktu Unduh: <b>${printDate}</b> | Pemilik: <b>${ownerName}</b></td></tr>
				<tr><td colspan="10"></td></tr>
			</table>

			<table class="kpi-table">
				<tr class="kpi-header">
					<td>Total Omset Kotor</td>
					<td>Total Modal HPP</td>
					<td>Total Laba Bersih</td>
					<td>Gross Profit Margin (%)</td>
					<td>Total Transaksi</td>
					<td>Rata-rata Basket Size</td>
				</tr>
				<tr>
					<td class="kpi-value">${formatCurrency(m?.revenue || 0)}</td>
					<td class="kpi-value">${formatCurrency(m?.cogs || 0)}</td>
					<td class="kpi-value" style="color: #059669;">${formatCurrency(m?.profit || 0)}</td>
					<td class="kpi-value">${m?.margin || 0}%</td>
					<td class="kpi-value text-center">${m?.count || 0} Transaksi</td>
					<td class="kpi-value">${formatCurrency(m?.avg || 0)}</td>
				</tr>
			</table>

			<table class="kpi-table">
				<tr class="kpi-header">
					<td>Saluran Penjualan</td>
					<td>Omset (Rp)</td>
					<td>Jumlah Transaksi</td>
					<td>Kontribusi Omset (%)</td>
				</tr>
				<tr>
					<td><b>Kasir Offline Toko (POS)</b></td>
					<td class="currency">${formatCurrency(data.posRevenue)}</td>
					<td class="text-center">${data.posCount}</td>
					<td class="text-center">${data.channelBreakdown.posPercent}%</td>
				</tr>
				<tr>
					<td><b>Marketplace Shopee Online</b></td>
					<td class="currency">${formatCurrency(data.shopeeRevenue)}</td>
					<td class="text-center">${data.shopeeCount}</td>
					<td class="text-center">${data.channelBreakdown.shopeePercent}%</td>
				</tr>
			</table>

			<table class="kpi-table">
				<tr class="kpi-header">
					<td>Metode Pembayaran Kasir</td>
					<td class="text-center">Jumlah Transaksi</td>
					<td class="text-right">Total Nominal (Rp)</td>
					<td class="text-center">Porsi (%)</td>
				</tr>
				${(data.paymentMethods || []).map((pm: any) => `
					<tr>
						<td style="font-weight: bold; color: ${pm.color};">${pm.label}</td>
						<td class="text-center">${pm.count || 0}</td>
						<td class="currency">${formatCurrency(pm.amount || 0)}</td>
						<td class="text-center">${pm.percent || 0}%</td>
					</tr>
				`).join('')}
			</table>

			<table class="data-table">
				<thead>
					<tr>
						<th class="text-center" style="width: 40px;">No</th>
						<th>Tanggal & Waktu</th>
						<th>No. Struk / Order ID</th>
						<th>Saluran</th>
						<th>Metode Bayar</th>
						<th>Kasir</th>
						<th class="text-center">Total Qty</th>
						<th class="text-right">Omset (Rp)</th>
						<th class="text-right">Modal HPP (Rp)</th>
						<th class="text-right">Laba Bersih (Rp)</th>
					</tr>
				</thead>
				<tbody>
					${completedTransactions.map((tx: any, idx: number) => `
						<tr>
							<td class="text-center">${idx + 1}</td>
							<td>${new Date(tx.created_at).toLocaleString('id-ID')}</td>
							<td style="font-family: Consolas, monospace;">${tx.receipt_number}</td>
							<td>${tx.channel === 'SHOPEE' ? 'Shopee Marketplace' : 'Kasir Offline (POS)'}</td>
							<td>${tx.payment_method}${tx.payment_reference ? ' (' + tx.payment_reference + ')' : ''}</td>
							<td>${tx.cashier_name}</td>
							<td class="text-center">${tx.total_qty || 1}</td>
							<td class="currency">${Number(tx.total_amount).toLocaleString('id-ID')}</td>
							<td class="currency">${Number(tx.cogs || 0).toLocaleString('id-ID')}</td>
							<td class="currency" style="color: #059669; font-weight: bold;">${Number(tx.gross_profit || 0).toLocaleString('id-ID')}</td>
						</tr>
					`).join('')}
					<tr class="total-row">
						<td colspan="6" class="text-right"><b>TOTAL KESELURUHAN:</b></td>
						<td class="text-center"><b>${completedTransactions.reduce((acc: number, t: any) => acc + (t.total_qty || 0), 0)}</b></td>
						<td class="currency"><b>${data.totalRevenue.toLocaleString('id-ID')}</b></td>
						<td class="currency"><b>${data.totalCogs.toLocaleString('id-ID')}</b></td>
						<td class="currency" style="color: #059669;"><b>${data.grossProfit.toLocaleString('id-ID')}</b></td>
					</tr>
				</tbody>
			</table>

			${(periodShifts.length > 0) ? `
			<br>
			<table>
				<tr><td colspan="10" style="font-size: 11pt; font-weight: bold; color: #0f172a;">RIWAYAT PERGANTIAN SHIFT & TUTUP KASIR (${periodLabel.toUpperCase()})</td></tr>
			</table>
			<table class="data-table">
				<thead>
					<tr>
						<th>Shift</th>
						<th>Jenis</th>
						<th>Tanggal & Jam Shift</th>
						<th>Petugas / Kasir</th>
						<th class="text-right">Modal Awal</th>
						<th class="text-right">Tunai Masuk</th>
						<th class="text-right">Non-Tunai</th>
						<th class="text-right">Kas Keluar</th>
						<th class="text-right">Wajib Laci / Fisik</th>
						<th class="text-right">Setoran ke Owner</th>
					</tr>
				</thead>
				<tbody>
					${(data.recentShifts || []).map((s: any) => {
						const cType = normalizeShiftCloseType(s.close_type);
						const nonCash = (Number(s.total_qris_sales) || 0) + (Number(s.total_transfer_sales) || 0);
						const deposit = getShiftRowDepositAmount(s);
						const expNotes = formatShiftExpensesSummary(s.expenses_detail, { maxItems: 5, includeAmount: true });
						return `
						<tr>
							<td><b>${s.shift_label || formatShiftLabel(s.shift_number)}</b></td>
							<td>${cType === 'HANDOVER' ? 'Ganti Shift (Reset 250rb)' : 'Tutup Toko'}</td>
							<td>${formatWibShortDate(s.closed_at)} (${formatWibClock(s.opened_at)} - ${formatWibClock(s.closed_at)} WIB)</td>
							<td>${s.cashier_name}</td>
							<td class="currency">${Number(s.starting_cash || 0).toLocaleString('id-ID')}</td>
							<td class="currency">${Number(s.total_cash_sales || 0).toLocaleString('id-ID')}</td>
							<td class="currency">${nonCash.toLocaleString('id-ID')}</td>
							<td class="currency">${Number(s.total_expenses || 0).toLocaleString('id-ID')}${expNotes ? `<br><span style="font-family: Calibri, Arial, sans-serif; font-size: 8.5pt; color: #92400e;">${expNotes}</span>` : ''}</td>
							<td class="currency">${Number(s.expected_drawer_cash || 0).toLocaleString('id-ID')} / ${s.actual_physical_cash !== null ? Number(s.actual_physical_cash).toLocaleString('id-ID') : '-'}</td>
							<td class="currency" style="color: #059669; font-weight: bold;">${deposit.toLocaleString('id-ID')}</td>
						</tr>`;
					}).join('')}
				</tbody>
			</table>
			` : ''}

			<br><br>
			<table>
				<tr><td colspan="7"></td><td colspan="3" class="text-center">Kota Tangerang, ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</td></tr>
				<tr><td colspan="7"></td><td colspan="3" class="text-center">Mengetahui & Menyetujui,</td></tr>
				<tr><td colspan="7"></td><td colspan="3" class="text-center"><b>Pemilik Toko (Owner)</b></td></tr>
				<tr><td colspan="10" style="height: 50px;"></td></tr>
				<tr><td colspan="7"></td><td colspan="3" class="text-center"><b>( ${ownerName} )</b></td></tr>
			</table>
		</body>
		</html>
		`;

		const blob = new Blob([tableHtml], { type: 'application/vnd.ms-excel;charset=utf-8' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `Laporan_Penjualan_AnekaRasa99_${data.period}_${Date.now()}.xls`;
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
		URL.revokeObjectURL(url);
	}
</script>

<svelte:head>
	<title>BI Dashboard & Laporan - Toko Aneka Rasa 99</title>
	{#if activePrintMode === 'receipt'}
		<style>
			@page {
				size: 80mm auto;
				margin: 0;
			}
		</style>
	{:else}
		<style>
			@page {
				size: A4 portrait;
				margin: 10mm;
			}
		</style>
	{/if}
</svelte:head>

<div class="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto w-full {activePrintMode ? 'print:hidden' : ''}">
	<!-- 1. Header & Filter Periode -->
	<header class="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
		<div>
			<div class="flex items-center gap-2 mb-1 flex-wrap">
				<span class="text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-full">
					Ringkasan Bisnis
				</span>
				{#if lastUpdated}
					<span class="text-xs text-slate-500 flex items-center gap-1 font-sans">
						<Clock class="w-3.5 h-3.5 text-slate-400" />
						Update terakhir: {lastUpdated}
					</span>
				{/if}
			</div>
			<h2 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">Performa Toko</h2>
			<p class="text-xs sm:text-sm text-slate-600 mt-0.5">Pantau omzet, modal barang, dan keuntungan bersih toko Anda dalam sekejap.</p>
		</div>

		<!-- Tombol Aksi & Ekspor -->
		<div class="flex items-center gap-2 flex-wrap">
			<button
				onclick={exportToExcel}
				class="bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
				title="Unduh data dalam format Excel (.xls)"
			>
				<FileSpreadsheet class="w-4 h-4 text-emerald-100" />
				<span>Unduh Excel</span>
			</button>

			<button
				onclick={() => (isPdfModalOpen = true)}
				class="bg-red-600 hover:bg-red-700 active:scale-95 text-white px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
				title="Buka pratinjau laporan PDF siap cetak"
			>
				<FileText class="w-4 h-4 text-red-100" />
				<span>Ekspor PDF</span>
			</button>
		</div>
	</header>

	<!-- Filter Periode -->
	<div class="bg-white p-3 sm:p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
		<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
			<div class="flex items-center gap-3 flex-wrap">
				<div class="flex items-center gap-1.5">
					<Calendar class="w-4 h-4 text-blue-600 shrink-0" />
					<span class="text-xs font-bold text-slate-700">Periode:</span>
				</div>
				<div class="inline-flex rounded-lg bg-slate-100 p-1 text-xs font-bold gap-0.5">
					<a
						href="?period=daily"
						class="px-3 py-1.5 rounded-md transition-all {data.period === 'daily'
							? 'bg-blue-600 text-white shadow-sm'
							: 'text-slate-600 hover:text-slate-900 hover:bg-white'}"
					>
						Hari Ini
					</a>
					<a
						href="?period=weekly"
						class="px-3 py-1.5 rounded-md transition-all {data.period === 'weekly'
							? 'bg-blue-600 text-white shadow-sm'
							: 'text-slate-600 hover:text-slate-900 hover:bg-white'}"
					>
						7 Hari
					</a>
					<a
						href="?period=monthly"
						class="px-3 py-1.5 rounded-md transition-all {data.period === 'monthly'
							? 'bg-blue-600 text-white shadow-sm'
							: 'text-slate-600 hover:text-slate-900 hover:bg-white'}"
					>
						1 Bulan
					</a>
					<a
						href="?period=all"
						class="px-3 py-1.5 rounded-md transition-all {data.period === 'all'
							? 'bg-blue-600 text-white shadow-sm'
							: 'text-slate-600 hover:text-slate-900 hover:bg-white'}"
					>
						Semua
					</a>
				</div>
				<button
					type="button"
					onclick={() => (showDatePicker = !showDatePicker)}
					class="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border transition-all cursor-pointer {data.period === 'custom'
						? 'bg-blue-600 text-white border-blue-600 shadow-sm'
						: 'bg-white text-slate-600 border-slate-300 hover:border-blue-400 hover:text-blue-700'}"
				>
					<Calendar class="w-3.5 h-3.5" />
					{#if data.period === 'custom'}
						{getPeriodLabel('custom')}
					{:else}
						Pilih Tanggal
					{/if}
				</button>
			</div>

			<div class="text-xs text-slate-500 flex items-center gap-2 px-1 shrink-0">
				<span class="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-pulse"></span>
				<span>Menampilkan: <strong class="text-slate-700">{getPeriodLabel(data.period)}</strong></span>
			</div>
		</div>

		<!-- Custom Date Picker Panel -->
		{#if showDatePicker}
			<div class="flex flex-col sm:flex-row items-end gap-3 p-3 bg-blue-50 border border-blue-200 rounded-lg animate-in fade-in slide-in-from-top-1 duration-150">
				<div class="flex-1 w-full sm:w-auto">
					<label for="dash-date-from" class="block text-[11px] font-bold text-slate-700 mb-1">Dari Tanggal:</label>
					<div class="relative cursor-pointer">
						<input
							id="dash-date-from"
							type="date"
							bind:value={customFrom}
							onclick={(e) => { try { e.currentTarget.showPicker() } catch(err){} }}
							onkeydown={(e) => e.preventDefault()}
							class="w-full pl-9 pr-3 py-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 cursor-pointer transition-colors"
						/>
						<Calendar class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
					</div>
				</div>
				<div class="flex-1 w-full sm:w-auto">
					<label for="dash-date-to" class="block text-[11px] font-bold text-slate-700 mb-1">Sampai Tanggal:</label>
					<div class="relative cursor-pointer">
						<input
							id="dash-date-to"
							type="date"
							bind:value={customTo}
							onclick={(e) => { try { e.currentTarget.showPicker() } catch(err){} }}
							onkeydown={(e) => e.preventDefault()}
							class="w-full pl-9 pr-3 py-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 cursor-pointer transition-colors"
						/>
						<Calendar class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
					</div>
				</div>
				<button
					type="button"
					onclick={applyCustomDate}
					class="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-sm transition-colors cursor-pointer flex items-center gap-1.5 shrink-0"
				>
					<ArrowRight class="w-3.5 h-3.5" /> Tampilkan Data
				</button>
			</div>
		{/if}
	</div>

	<!-- Error Message Alert -->
	{#if data?.error}
		<div class="p-3.5 rounded-lg text-xs font-semibold flex items-center gap-2 bg-red-50 border border-red-200 text-red-800">
			<AlertCircle class="w-4 h-4 text-red-600 shrink-0" />
			<span>{data.error}</span>
		</div>
	{/if}

	<!-- Segmented Control untuk Filter KPI -->
	<div class="flex justify-center mb-6">
		<div class="inline-flex bg-slate-100/80 rounded-xl p-1 border border-slate-200 shadow-inner">
			<button 
				onclick={() => metricTab = 'all'}
				class="flex-1 sm:flex-none px-5 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all {metricTab === 'all' ? 'bg-white text-slate-800 shadow-sm border border-slate-200/60' : 'text-slate-500 hover:text-slate-700'}"
			>
				🌟 Semua (Gabungan)
			</button>
			<button 
				onclick={() => metricTab = 'pos'}
				class="flex-1 sm:flex-none px-5 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all {metricTab === 'pos' ? 'bg-white text-blue-700 shadow-sm border border-slate-200/60' : 'text-slate-500 hover:text-slate-700'}"
			>
				🏪 Kasir Fisik
			</button>
			<button 
				onclick={() => metricTab = 'shopee'}
				class="flex-1 sm:flex-none px-5 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all {metricTab === 'shopee' ? 'bg-white text-orange-600 shadow-sm border border-slate-200/60' : 'text-slate-500 hover:text-slate-700'}"
			>
				🛒 Shopee Online
			</button>
		</div>
	</div>

	<!-- 2. 4 Kartu KPI Utama (Besar, Bold, Jelas & Bersih) -->
	<section class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
		<!-- 1. Omzet -->
		<div class="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-xs relative overflow-hidden flex flex-col justify-between">
			<div class="absolute top-0 left-0 right-0 h-1 bg-blue-600"></div>
			<div>
				<div class="flex items-center justify-between text-slate-500 mb-2">
					<span class="text-xs font-bold text-slate-600 uppercase tracking-wider">Omzet</span>
					<div class="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
						<DollarSign class="w-4 h-4" />
					</div>
				</div>
				<div class="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight font-mono">
					{formatCurrency(m?.revenue || 0)}
				</div>
			</div>
			<div class="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
				<span>Total dari <strong>{m?.count || 0}</strong> {metricTab === 'shopee' ? 'pesanan' : 'transaksi'}</span>
				<span class="text-blue-700 font-bold bg-blue-50 px-2 py-0.5 rounded text-[11px]">{metricTab === 'all' ? 'Gabungan' : (metricTab === 'pos' ? 'Kasir' : 'Shopee')}</span>
			</div>
		</div>

		<!-- 2. Modal Barang -->
		<div class="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-xs relative overflow-hidden flex flex-col justify-between">
			<div class="absolute top-0 left-0 right-0 h-1 bg-amber-500"></div>
			<div>
				<div class="flex items-center justify-between text-slate-500 mb-2">
					<span class="text-xs font-bold text-slate-600 uppercase tracking-wider">Modal Barang</span>
					<div class="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
						<Package class="w-4 h-4" />
					</div>
				</div>
				<div class="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight font-mono">
					{formatCurrency(m?.cogs || 0)}
				</div>
			</div>
			<div class="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
				<span>Uang modal buat stok</span>
				<span class="text-amber-700 font-bold bg-amber-50 px-2 py-0.5 rounded text-[11px]">HPP</span>
			</div>
		</div>

		<!-- 3. Keuntungan Bersih -->
		<div class="bg-white rounded-xl border border-emerald-200 p-4 sm:p-5 shadow-xs relative overflow-hidden flex flex-col justify-between bg-gradient-to-b from-emerald-50/20 to-white">
			<div class="absolute top-0 left-0 right-0 h-1 bg-emerald-500"></div>
			<div>
				<div class="flex items-center justify-between text-slate-500 mb-2">
					<span class="text-xs font-bold text-emerald-800 uppercase tracking-wider">Keuntungan Bersih</span>
					<div class="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
						<TrendingUp class="w-4 h-4" />
					</div>
				</div>
				<div class="text-2xl sm:text-3xl font-black text-emerald-600 tracking-tight font-mono">
					{formatCurrency(m?.profit || 0)}
				</div>
			</div>
			<div class="mt-3 pt-3 border-t border-emerald-100 flex items-center justify-between text-xs">
				<span class="text-slate-600">Margin Keuntungan:</span>
				<span class="font-extrabold text-emerald-800 bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded-full text-xs font-mono">
					{m?.margin || 0}%
				</span>
			</div>
		</div>

		<!-- 4. Rata-rata Belanja -->
		<div class="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-xs relative overflow-hidden flex flex-col justify-between">
			<div class="absolute top-0 left-0 right-0 h-1 bg-purple-600"></div>
			<div>
				<div class="flex items-center justify-between text-slate-500 mb-2">
					<span class="text-xs font-bold text-slate-600 uppercase tracking-wider">Rata-rata Belanja</span>
					<div class="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center">
						<ShoppingBag class="w-4 h-4" />
					</div>
				</div>
				<div class="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight font-mono">
					{formatCurrency(m?.avg || 0)}
				</div>
			</div>
			<div class="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
				<span>Rata-rata per transaksi</span>
				<span class="text-purple-700 font-bold bg-purple-50 px-2 py-0.5 rounded text-[11px]">Per Struk</span>
			</div>
		</div>
	</section>

	<!-- 3. Penjualan Offline vs Online (Omnichannel) -->
	<section class="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-xs space-y-4">
		<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
			<div>
				<div class="flex items-center gap-2">
					<h3 class="text-base sm:text-lg font-black text-slate-900">Penjualan Offline vs Online</h3>
					<span class="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
						<span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
						Data Terkini
					</span>
				</div>
				<p class="text-xs text-slate-500 mt-0.5">Perbandingan omzet kasir toko fisik dan marketplace online Shopee</p>
			</div>

			{#if data.shopeeReadyToShip > 0}
				<a
					href="/admin/shopee"
					class="inline-flex items-center gap-1.5 text-xs font-bold text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-200 px-3 py-1.5 rounded-lg transition-colors self-start sm:self-auto"
				>
					<Truck class="w-3.5 h-3.5 text-orange-600" />
					<span>{data.shopeeReadyToShip} Pesanan Shopee Perlu Dikirim</span>
					<ArrowRight class="w-3.5 h-3.5" />
				</a>
			{/if}
		</div>

		<!-- 2 Card Saluran Penjualan -->
		<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
			<!-- Toko Fisik (Kasir) -->
			<div class="p-4 rounded-xl bg-blue-50/50 border border-blue-200 flex flex-col justify-between">
				<div>
					<div class="flex items-center justify-between mb-1.5">
						<span class="text-xs font-bold text-blue-900 flex items-center gap-1.5">
							<Store class="w-4 h-4 text-blue-600" />
							Kasir Toko Fisik
						</span>
						<span class="text-xs font-black font-mono bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full">
							{data.channelBreakdown?.posPercent || 0}%
						</span>
					</div>
					<div class="text-2xl font-black text-slate-900 font-mono mt-2">
						{formatCurrency(data.posRevenue || 0)}
					</div>
				</div>
				<p class="text-xs text-slate-500 mt-3 pt-2.5 border-t border-blue-100 flex items-center justify-between">
					<span>{data.posCount || 0} transaksi di kasir</span>
					<span class="text-blue-700 font-bold">Penjualan Langsung</span>
				</p>
			</div>

			<!-- Marketplace Shopee -->
			<div class="p-4 rounded-xl bg-orange-50/50 border border-orange-200 flex flex-col justify-between">
				<div>
					<div class="flex items-center justify-between mb-1.5">
						<span class="text-xs font-bold text-orange-900 flex items-center gap-1.5">
							<ShoppingBag class="w-4 h-4 text-orange-600" />
							Shopee Marketplace
						</span>
						<span class="text-xs font-black font-mono bg-orange-100 text-orange-800 px-2 py-0.5 rounded-full">
							{data.channelBreakdown?.shopeePercent || 0}%
						</span>
					</div>
					<div class="text-2xl font-black text-orange-700 font-mono mt-2">
						{formatCurrency(data.shopeeRevenue || 0)}
					</div>
				</div>
				<div class="text-xs text-slate-500 mt-3 pt-2.5 border-t border-orange-100 flex items-center justify-between">
					{#if (data.shopeeCount || 0) > 0}
						<span>{data.shopeeCount} pesanan online</span>
						<a href="/admin/shopee" class="text-orange-700 hover:underline font-bold flex items-center gap-1">
							Buka Pesanan &rarr;
						</a>
					{:else}
						<span class="text-orange-800 font-medium italic">Belum ada penjualan Shopee di periode ini</span>
						<a href="/admin/shopee" class="text-orange-700 hover:underline font-bold text-[11px]">
							Cek Integrasi &rarr;
						</a>
					{/if}
				</div>
			</div>
		</div>

		<!-- Progress Bar Tebal Kontras -->
		<div class="space-y-1.5 pt-1">
			<div class="w-full bg-slate-100 rounded-full h-3.5 overflow-hidden flex p-0.5 border border-slate-200">
				<div
					class="bg-blue-600 h-full rounded-l-full transition-all duration-500"
					style="width: {data.channelBreakdown?.posPercent || 100}%"
					title="Kasir Toko: {data.channelBreakdown?.posPercent || 100}%"
				></div>
				<div
					class="bg-orange-500 h-full rounded-r-full transition-all duration-500"
					style="width: {data.channelBreakdown?.shopeePercent || 0}%"
					title="Shopee: {data.channelBreakdown?.shopeePercent || 0}%"
				></div>
			</div>
			<div class="flex justify-between text-xs text-slate-600 font-medium px-1">
				<span class="flex items-center gap-1.5">
					<span class="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block"></span>
					Kasir Toko: <strong>{data.channelBreakdown?.posPercent || 0}%</strong>
				</span>
				<span class="flex items-center gap-1.5">
					<span class="w-2.5 h-2.5 rounded-full bg-orange-500 inline-block"></span>
					Shopee: <strong>{data.channelBreakdown?.shopeePercent || 0}%</strong>
				</span>
			</div>
		</div>
	</section>

	<!-- 4. Dua Kolom Visual: Total Kuantitas Barang di Sistem & Komposisi Pembayaran -->
	<section class="grid grid-cols-1 lg:grid-cols-2 gap-5">
		<!-- Total Kuantitas Barang Seluruhnya di Sistem -->
		<div class="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col justify-between space-y-3.5">
			<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
				<div>
					<h3 class="text-sm sm:text-base font-black text-slate-900 flex items-center gap-1.5">
						<Layers class="w-4 h-4 text-blue-600" />
						Total Kuantitas Barang di Sistem
					</h3>
					<p class="text-xs text-slate-500">Akumulasi stok fisik seluruh produk aktif di gudang saat ini</p>
				</div>
				<a
					href="/admin/inventory"
					class="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2.5 py-1 rounded-lg transition-colors self-start sm:self-auto shrink-0"
				>
					<span>Kelola Stok</span>
					<ArrowRight class="w-3 h-3" />
				</a>
			</div>

			<!-- Hero Ringkasan Kuantitas & Valuasi Aset -->
			<div class="p-3.5 rounded-xl bg-gradient-to-r from-blue-50 via-sky-50/70 to-white border border-blue-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
				<div>
					<span class="text-[10px] font-bold uppercase tracking-wider text-blue-700">Total Kuantitas Stok Aktif</span>
					<div class="flex items-baseline gap-1.5 mt-0.5">
						<span class="text-3xl font-black font-mono text-slate-900 tracking-tight">
							{formatNumber(inventorySummary.total_qty)}
						</span>
						<span class="text-sm font-extrabold text-blue-700">Pcs</span>
					</div>
					<p class="text-[11px] text-slate-600 mt-0.5">
						Tersebar di <strong class="font-mono text-slate-900">{formatNumber(inventorySummary.total_sku)}</strong> produk aktif ({inventorySummary.categories.length} kategori)
					</p>
				</div>

				<div class="sm:text-right border-t sm:border-t-0 sm:border-l border-blue-200/70 pt-2 sm:pt-0 sm:pl-4 space-y-1 text-[11px]">
					<div>
						<span class="text-slate-500 block">Nilai Aset Modal (HPP):</span>
						<span class="font-mono font-black text-slate-900 text-xs">{formatCurrency(inventorySummary.total_stock_hpp_value)}</span>
					</div>
					<div>
						<span class="text-slate-500">Potensi Jual: </span>
						<span class="font-mono font-bold text-emerald-700">{formatCurrency(inventorySummary.total_stock_retail_value)}</span>
					</div>
				</div>
			</div>

			<!-- 3 Indikator Kesehatan Stok SKU -->
			<div class="grid grid-cols-3 gap-2 text-center">
				<div class="px-2.5 py-2 rounded-lg bg-emerald-50/80 border border-emerald-200/80">
					<span class="block text-[10px] font-bold text-emerald-700">Stok Aman (&gt;5)</span>
					<span class="block text-sm font-black font-mono text-emerald-900 mt-0.5">{formatNumber(inventorySummary.ready_sku)} SKU</span>
				</div>
				<div class="px-2.5 py-2 rounded-lg bg-amber-50/80 border border-amber-200/80">
					<span class="block text-[10px] font-bold text-amber-800">Menipis (1–5)</span>
					<span class="block text-sm font-black font-mono text-amber-900 mt-0.5">{formatNumber(inventorySummary.low_stock_sku)} SKU</span>
				</div>
				<div class="px-2.5 py-2 rounded-lg bg-rose-50/80 border border-rose-200/80">
					<span class="block text-[10px] font-bold text-rose-700">Stok Habis (0)</span>
					<span class="block text-sm font-black font-mono text-rose-900 mt-0.5">{formatNumber(inventorySummary.out_of_stock_sku)} SKU</span>
				</div>
			</div>

			<!-- Sebaran Kuantitas per Kategori (Presisi Tanpa Overlap) -->
			<div class="w-full pt-1 space-y-2.5">
				<div class="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider">
					<span>Sebaran Kuantitas per Kategori</span>
					<span class="font-mono text-[10px] text-slate-400">Stok Fisik (Pcs)</span>
				</div>

				{#if inventoryCategoryBars.length > 0}
					<div class="space-y-2">
						{#each inventoryCategoryBars as cat (cat.category_name)}
							<div
								class="space-y-1 group"
								title="{cat.category_name}: {formatNumber(cat.total_qty)} pcs ({cat.sku_count} SKU) • Nilai Modal HPP: {formatCurrency(cat.stock_hpp_value || 0)}"
							>
								<div class="flex items-center justify-between gap-2 text-xs">
									<div class="flex items-center gap-1.5 min-w-0">
										<span class="font-bold text-slate-800 truncate">{cat.category_name}</span>
										<span class="text-[10px] text-slate-400 font-mono shrink-0">({cat.sku_count} SKU)</span>
									</div>
									<div class="flex items-center gap-1.5 shrink-0 font-mono">
										<span class="font-black text-blue-700">{formatNumber(cat.total_qty)} pcs</span>
										<span class="text-[10px] text-slate-400 w-10 text-right">{cat.sharePercent}%</span>
									</div>
								</div>
								<div class="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
									<div
										class="h-full rounded-full bg-gradient-to-r from-blue-600 to-sky-500 transition-all duration-500 group-hover:from-blue-700 group-hover:to-blue-500"
										style="width: {cat.widthPercent}%"
									></div>
								</div>
							</div>
						{/each}
					</div>
				{:else}
					<div class="py-8 text-center text-xs text-slate-400 bg-slate-50 rounded-lg border border-dashed border-slate-200">
						Belum ada stok produk aktif di sistem.
					</div>
				{/if}
			</div>
		</div>

		<!-- Komposisi Pembayaran (Tunai Hijau, Debit Biru, QRIS Orange) -->
		<div class="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col justify-between space-y-3.5">
			<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
				<div>
					<h3 class="text-sm sm:text-base font-black text-slate-900 flex items-center gap-1.5">
						<CreditCard class="w-4 h-4 text-blue-600" />
						Komposisi Pembayaran
					</h3>
					<p class="text-xs text-slate-500">Rincian pemasukan kasir berdasarkan Tunai, Debit (EDC), dan QRIS</p>
				</div>
				<span class="text-[11px] font-mono font-bold text-slate-600 bg-slate-100 border border-slate-200 px-2.5 py-0.5 rounded-full self-start sm:self-auto">
					Total: {formatCurrency(totalPaymentCollected)}
				</span>
			</div>

			<!-- 3 Kartu Metode Pembayaran Utama (Tunai Hijau | Debit Biru | QRIS Orange) -->
			<div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
				{#each paymentMethodList.slice(0, 3) as pm (pm.method)}
					{@const cardStyle =
						pm.method === 'CASH'
							? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
							: pm.method === 'DEBIT'
								? 'bg-blue-50/80 border-blue-200 text-blue-900'
								: 'bg-orange-50/80 border-orange-200 text-orange-900'}
					{@const badgeStyle =
						pm.method === 'CASH'
							? 'bg-emerald-100 text-emerald-800 border-emerald-300'
							: pm.method === 'DEBIT'
								? 'bg-blue-100 text-blue-800 border-blue-300'
								: 'bg-orange-100 text-orange-800 border-orange-300'}
					<div class="p-3 rounded-xl border {cardStyle} flex flex-col justify-between gap-1.5">
						<div class="flex items-center justify-between gap-1">
							<span class="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide">
								<span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: {pm.color}"></span>
								{pm.shortLabel || pm.label}
							</span>
							<span class="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border {badgeStyle}">
								{pm.percent}%
							</span>
						</div>
						<div class="text-base sm:text-lg font-black font-mono text-slate-900 leading-tight">
							{formatCurrency(pm.amount)}
						</div>
						<div class="text-[10px] font-semibold opacity-80">
							{pm.count} transaksi selesai
						</div>
					</div>
				{/each}
			</div>

			{#if paymentMethodList.length > 3}
				<div class="flex flex-wrap gap-2">
					{#each paymentMethodList.slice(3) as extra (extra.method)}
						<div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px]">
							<span class="w-2 h-2 rounded-full" style="background-color: {extra.color}"></span>
							<span class="font-bold text-slate-700">{extra.label}:</span>
							<span class="font-mono font-bold text-slate-900">{formatCurrency(extra.amount)}</span>
							<span class="text-slate-500">({extra.count} trx • {extra.percent}%)</span>
						</div>
					{/each}
				</div>
			{/if}

			<div class="w-full flex-1 flex items-center justify-center overflow-hidden">
				<div bind:this={paymentChartContainer} class="w-full min-h-[250px] flex items-center justify-center"></div>
			</div>
		</div>
	</section>

	<!-- 5. Dua Kolom: Top 5 Produk & Stok yang Perlu Diperhatikan -->
	<section class="grid grid-cols-1 lg:grid-cols-2 gap-5">
		<!-- Top 5 Produk Terlaris -->
		<div class="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
			<div class="flex items-center justify-between pb-2 border-b border-slate-100">
				<div>
					<h3 class="text-sm sm:text-base font-black text-slate-900 flex items-center gap-1.5">
						<Award class="w-4 h-4 text-amber-500" />
						Top 5 Produk Terlaris
					</h3>
					<p class="text-xs text-slate-500">Produk yang paling banyak menghasilkan penjualan</p>
				</div>
				<span class="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
					Paling Dicari
				</span>
			</div>

			<div class="space-y-2.5">
				{#each (data.topProducts || []).slice(0, 5) as p, idx}
					<div class="p-3 rounded-lg bg-slate-50 hover:bg-slate-100/80 transition-colors border border-slate-100 flex items-center justify-between gap-3">
						<div class="flex items-center gap-3 min-w-0">
							<!-- Ranking badge besar -->
							<div class="w-7 h-7 rounded-lg flex items-center justify-center font-black text-xs shrink-0 {idx === 0 ? 'bg-amber-400 text-amber-950 shadow-xs' : idx === 1 ? 'bg-slate-300 text-slate-800' : idx === 2 ? 'bg-amber-700/20 text-amber-900' : 'bg-slate-200 text-slate-700'}">
								#{idx + 1}
							</div>
							<div class="min-w-0">
								<p class="text-xs sm:text-sm font-bold text-slate-900 truncate">{p.product_name || p.name || 'Produk'}</p>
								<p class="text-xs text-slate-500 mt-0.5">
									Terjual <strong>{p.qty_sold || 0} unit</strong> • Omzet {formatCurrency(p.total_sales)}
								</p>
							</div>
						</div>
						<div class="text-right shrink-0">
							<span class="text-xs font-bold font-mono text-emerald-700 bg-emerald-50 px-2 py-1 rounded">
								{formatCurrency(p.total_sales)}
							</span>
						</div>
					</div>
				{:else}
					<div class="py-8 text-center text-slate-400 text-xs">
						Belum ada transaksi penjualan pada periode ini.
					</div>
				{/each}
			</div>
		</div>

		<!-- Stok yang Perlu Diperhatikan (Slow Moving) -->
		<div class="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
			<div class="flex items-center justify-between pb-2 border-b border-slate-100">
				<div>
					<h3 class="text-sm sm:text-base font-black text-slate-900 flex items-center gap-1.5">
						<AlertTriangle class="w-4 h-4 text-amber-500" />
						Stok yang Perlu Diperhatikan
					</h3>
					<p class="text-xs text-slate-500">Stok banyak di gudang tapi belum laku di periode ini</p>
				</div>
				<span class="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
					Perlu Aksi
				</span>
			</div>

			<div class="space-y-2.5">
				{#each (data.slowMovingProducts || []).slice(0, 5) as p}
					<div class="p-3 rounded-lg bg-amber-50/50 hover:bg-amber-50 transition-colors border border-amber-200/60 flex items-center justify-between gap-3">
						<div class="min-w-0">
							<p class="text-xs sm:text-sm font-bold text-slate-900 truncate">{p.product_name || p.name || 'Produk'}</p>
							<div class="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
								<span>Harga: {formatCurrency(p.price || 0)}</span>
								<span>•</span>
								<span class="text-amber-800 font-semibold">Saran: Buat promo bundling</span>
							</div>
						</div>
						<div class="text-right shrink-0 flex flex-col items-end gap-1">
							<span class="px-2 py-0.5 rounded font-mono font-bold text-xs bg-amber-100 text-amber-900 border border-amber-300">
								{p.stock} pcs tertahan
							</span>
							<a
								href="/admin/inventory"
								class="text-[11px] text-blue-600 hover:text-blue-800 hover:underline font-bold flex items-center gap-0.5"
							>
								Lihat di Inventori &rarr;
							</a>
						</div>
					</div>
				{:else}
					<div class="py-8 text-center text-slate-400 text-xs">
						Semua stok produk bergerak aktif pada periode ini.
					</div>
				{/each}
			</div>
		</div>
	</section>

	<!-- 6. Tabel Transaksi Terkini & Riwayat Struk (Dengan Audit Detail Barang) -->
	<section class="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
		<div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
			<div>
				<h3 class="text-sm sm:text-base font-black text-slate-900 flex items-center gap-1.5">
					<FileText class="w-4 h-4 text-blue-600" />
					Transaksi Terkini & Riwayat Struk
				</h3>
				<p class="text-xs text-slate-500 mt-0.5">
					Klik nomor struk atau tombol <strong class="text-slate-700">Lihat Detail</strong> untuk audit rincian item, diskon, metode bayar, kembalian & modal barang
				</p>
			</div>

			<div class="flex flex-wrap items-center gap-2">
				<!-- Pencarian cepat struk -->
				<div class="relative flex-1 sm:flex-initial sm:w-64">
					<Search class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
					<input
						type="text"
						bind:value={txSearch}
						placeholder="Cari no. struk, kasir, metode..."
						class="w-full bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 text-xs outline-none focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 text-slate-900"
					/>
				</div>

				<!-- Filter Cepat Tab: Semua | Kasir Toko | Shopee -->
				<div class="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-bold gap-0.5">
					<button
						type="button"
						onclick={() => (txFilter = 'ALL')}
						class="px-2.5 py-1 rounded-md transition-all cursor-pointer {txFilter === 'ALL'
							? 'bg-white text-slate-900 shadow-xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						Semua
					</button>
					<button
						type="button"
						onclick={() => (txFilter = 'POS')}
						class="px-2.5 py-1 rounded-md transition-all cursor-pointer {txFilter === 'POS'
							? 'bg-white text-blue-700 shadow-xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						Kasir Fisik
					</button>
					<button
						type="button"
						onclick={() => (txFilter = 'SHOPEE')}
						class="px-2.5 py-1 rounded-md transition-all cursor-pointer {txFilter === 'SHOPEE'
							? 'bg-white text-orange-700 shadow-xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						Shopee
					</button>
				</div>

				<!-- Filter Cepat Metode Bayar: Semua | Tunai | Debit | QRIS -->
				<div class="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-bold gap-0.5">
					<button
						type="button"
						onclick={() => (txPaymentFilter = 'ALL')}
						class="px-2 py-1 rounded-md transition-all cursor-pointer {txPaymentFilter === 'ALL'
							? 'bg-white text-slate-900 shadow-xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						Semua Metode
					</button>
					<button
						type="button"
						onclick={() => (txPaymentFilter = 'CASH')}
						class="px-2 py-1 rounded-md transition-all cursor-pointer {txPaymentFilter === 'CASH'
							? 'bg-emerald-600 text-white shadow-xs'
							: 'text-emerald-700 hover:bg-emerald-50'}"
					>
						Tunai
					</button>
					<button
						type="button"
						onclick={() => (txPaymentFilter = 'DEBIT')}
						class="px-2 py-1 rounded-md transition-all cursor-pointer {txPaymentFilter === 'DEBIT'
							? 'bg-blue-600 text-white shadow-xs'
							: 'text-blue-700 hover:bg-blue-50'}"
					>
						Debit
					</button>
					<button
						type="button"
						onclick={() => (txPaymentFilter = 'QRIS')}
						class="px-2 py-1 rounded-md transition-all cursor-pointer {txPaymentFilter === 'QRIS'
							? 'bg-orange-500 text-white shadow-xs'
							: 'text-orange-700 hover:bg-orange-50'}"
					>
						QRIS
					</button>
				</div>

				<span class="px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 text-xs font-bold font-mono shrink-0">
					{filteredTransactions.length} Struk
				</span>
			</div>
		</div>

		<div class="overflow-x-auto">
			<table class="w-full text-left text-xs border-collapse">
				<thead>
					<tr class="text-slate-500 border-b border-slate-200 bg-slate-50/80 text-[10px] font-bold uppercase tracking-wider">
						<th class="py-2.5 px-2">WAKTU</th>
						<th class="py-2.5 px-2">NO. STRUK & ITEM</th>
						<th class="py-2.5 px-2 text-center">METODE & REF</th>
						<th class="py-2.5 px-2">KASIR</th>
						<th class="py-2.5 px-2 text-center">STATUS</th>
						<th class="py-2.5 px-2 text-right">TOTAL</th>
						<th class="py-2.5 px-2 text-right">MODAL HPP</th>
						<th class="py-2.5 px-2 text-right text-emerald-700">LABA</th>
						<th class="py-2.5 px-2 text-right">AKSI</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-100">
					{#each displayedTransactions as tx, txIdx (`${tx.channel || 'POS'}-${tx.id || tx.receipt_number}-${txIdx}`)}
						<tr class="even:bg-slate-50/40 hover:bg-blue-50/40 transition-colors {tx.status === 'VOID' ? 'opacity-65' : ''}">
							<td class="py-2.5 px-2 text-slate-600 text-[11px] font-mono whitespace-nowrap">
								{formatShortDateTime(tx.created_at)}
							</td>

							<td class="py-2.5 px-2 whitespace-nowrap">
								<button
									type="button"
									onclick={() => openTransactionDetail(tx)}
									class="font-bold font-mono text-[11px] text-blue-700 hover:text-blue-900 hover:underline text-left cursor-pointer block"
									title="Klik untuk membuka detail barang transaksi ini"
								>
									{tx.receipt_number}
								</button>
								<div class="flex items-center gap-1.5 mt-0.5">
									<span class="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
										{tx.item_types_count || 0} jenis • {tx.total_qty || 0} qty
									</span>
									{#if tx.channel === 'SHOPEE'}
										<span class="inline-block px-1.5 py-0.5 rounded bg-orange-100 text-orange-700 text-[10px] font-bold">
											Shopee
										</span>
									{/if}
								</div>
							</td>

							<td class="py-2.5 px-2 text-center whitespace-nowrap">
								<span class="inline-block px-2 py-0.5 rounded border text-[10px] font-black uppercase {getMethodPillClass(tx.payment_method)}">
									{tx.payment_method}
								</span>
								{#if tx.payment_reference}
									<div class="text-[10px] text-slate-500 mt-0.5 truncate max-w-[105px] mx-auto" title={tx.payment_reference}>
										{tx.payment_reference}
									</div>
								{/if}
							</td>

							<td class="py-2.5 px-2 text-slate-700 font-medium truncate max-w-[95px]" title={tx.cashier_name}>
								{tx.cashier_name}
							</td>

							<td class="py-2.5 px-2 text-center whitespace-nowrap">
								{#if tx.status === 'VOID'}
									<span class="inline-block px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-black uppercase">
										VOID
									</span>
								{:else}
									<span class="inline-block px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-black uppercase">
										SELESAI
									</span>
								{/if}
							</td>

							<td class="py-2.5 px-2 text-right font-bold font-mono text-[11px] whitespace-nowrap {tx.status === 'VOID' ? 'line-through text-slate-400' : 'text-slate-900'}">
								{formatCurrency(tx.total_amount)}
							</td>

							<td class="py-2.5 px-2 text-right text-slate-500 font-mono text-[11px] whitespace-nowrap">
								{formatCurrency(tx.cogs || 0)}
							</td>

							<td class="py-2.5 px-2 text-right font-bold font-mono text-[11px] whitespace-nowrap {tx.status === 'VOID' ? 'text-slate-400' : 'text-emerald-600'}">
								{tx.status === 'VOID' ? formatCurrency(0) : formatCurrency(tx.gross_profit || 0)}
							</td>

							<td class="py-2.5 px-2 text-right whitespace-nowrap">
								<button
									type="button"
									onclick={() => openTransactionDetail(tx)}
									class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-bold transition-colors cursor-pointer"
								>
									<Eye class="w-3.5 h-3.5" />
									<span>Lihat Detail</span>
								</button>
							</td>
						</tr>
					{:else}
						<tr>
							<td colspan="9" class="py-8 text-center text-slate-400">
								Tidak ada transaksi yang cocok pada filter atau pencarian ini.
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		{#if filteredTransactions.length > 10}
			<div class="text-center pt-2 border-t border-slate-100">
				<button
					type="button"
					onclick={() => (showAllTransactions = !showAllTransactions)}
					class="text-xs font-bold text-blue-600 hover:text-blue-800 hover:underline py-1 px-3 rounded cursor-pointer"
				>
					{showAllTransactions ? 'Tampilkan Lebih Sedikit' : `Lihat Semua (${filteredTransactions.length} Struk)`}
				</button>
			</div>
		{/if}
	</section>


	<!-- 7. Riwayat Pergantian Shift & Tutup Kasir (Z-Report — Sinkron Periode Atas + Anti Scroll Fatigue) -->
	<section class="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
		<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
			<div>
				<div class="flex items-center gap-2 flex-wrap">
					<h3 class="text-sm sm:text-base font-black text-slate-900 flex items-center gap-1.5">
						<Store class="w-4 h-4 text-emerald-600" />
						Riwayat Pergantian Shift & Tutup Kasir (Z-Report)
					</h3>
					<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
						Periode: {getPeriodLabel(data.period)}
					</span>
				</div>
				<p class="text-xs text-slate-500 mt-0.5">
					Otomatis mengikuti tanggal/periode di atas. Klik <strong class="text-slate-700">Lihat Detail</strong> untuk audit pengeluaran kasir, metode bayar & struk shift.
				</p>
			</div>

			<div class="flex items-center gap-2 flex-wrap self-start sm:self-auto">
				<div class="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-bold gap-0.5">
					<a
						href="?period=daily"
						class="px-2.5 py-1 rounded-md transition-all {data.period === 'daily'
							? 'bg-white text-blue-700 shadow-xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						Hari Ini
					</a>
					<a
						href="?period=weekly"
						class="px-2.5 py-1 rounded-md transition-all {data.period === 'weekly'
							? 'bg-white text-blue-700 shadow-xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						7 Hari
					</a>
					<a
						href="?period=all"
						class="px-2.5 py-1 rounded-md transition-all {data.period === 'all'
							? 'bg-white text-slate-900 shadow-xs'
							: 'text-slate-600 hover:text-slate-900'}"
					>
						Semua
					</a>
				</div>
				<span class="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold font-mono shrink-0">
					{periodShifts.length} Shift
				</span>
			</div>
		</div>

		{#if periodShifts.length > 0}
			<!-- Ringkasan Cepat Pergantian Shift -->
			<div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
				<div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
					<span class="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">Total Shift Tercatat</span>
					<span class="text-base font-black font-mono text-slate-900 block mt-0.5">{displayedShiftTotals.shiftCount} Shift</span>
					<span class="text-[10px] text-slate-500">
						{displayedShiftTotals.handoverCount} Ganti Shift &bull; {displayedShiftTotals.endOfDayCount} Tutup Toko
					</span>
				</div>
				<div class="p-3 rounded-xl bg-blue-50/70 border border-blue-200">
					<span class="text-[10px] font-bold uppercase tracking-wider text-blue-700 block">Total Tunai Masuk</span>
					<span class="text-base font-black font-mono text-slate-900 block mt-0.5">{formatCurrency(displayedShiftTotals.totalCashSales)}</span>
					<span class="text-[10px] text-blue-700">Kas Keluar: -{formatCurrency(displayedShiftTotals.totalExpenses)}</span>
				</div>
				<div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
					<span class="text-[10px] font-bold uppercase tracking-wider text-slate-600 block">Total Non-Tunai (Debit & QRIS)</span>
					<span class="text-base font-black font-mono text-slate-900 block mt-0.5">{formatCurrency(displayedShiftTotals.totalNonCashSales)}</span>
					<div class="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-bold">
						<span class="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">Debit: {formatCurrency(displayedShiftTotals.totalDebitSales)}</span>
						<span class="px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200">QRIS: {formatCurrency(displayedShiftTotals.totalQrisSales)}</span>
					</div>
				</div>
				<div class="p-3 rounded-xl bg-emerald-50/80 border border-emerald-200">
					<span class="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">Total Setoran ke Owner</span>
					<span class="text-base font-black font-mono text-emerald-800 block mt-0.5">{formatCurrency(displayedShiftTotals.totalOwnerDeposit)}</span>
					<span class="text-[10px] font-semibold {displayedShiftTotals.totalDifference < 0 ? 'text-rose-600' : displayedShiftTotals.totalDifference > 0 ? 'text-blue-700' : 'text-emerald-700'}">
						Selisih Gabungan: {displayedShiftTotals.totalDifference === 0 ? 'PAS (Rp 0)' : (displayedShiftTotals.totalDifference > 0 ? '+' : '') + formatCurrency(displayedShiftTotals.totalDifference)}
					</span>
				</div>
			</div>

			<div class="overflow-x-auto rounded-lg border border-slate-200">
				<table class="w-full text-left text-xs">
					<thead>
						<tr class="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold text-[10px] uppercase tracking-wider">
							<th class="py-2.5 px-2.5">Shift & Waktu</th>
							<th class="py-2.5 px-2">Petugas</th>
							<th class="py-2.5 px-2 text-right">Tunai & Modal</th>
							<th class="py-2.5 px-2 text-right text-sky-700">Non-Tunai</th>
							<th class="py-2.5 px-2 text-right text-rose-600">Kas Keluar</th>
							<th class="py-2.5 px-2 text-right">Laci & Selisih</th>
							<th class="py-2.5 px-2 text-right text-emerald-700">Setoran Owner</th>
							<th class="py-2.5 px-2.5 text-right">Aksi</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-100">
						{#each shiftVisibleState.items as shift, shiftIdx (`${shift.id || shift.closed_at || 'shift'}-${shiftIdx}`)}
							{@const closeType = normalizeShiftCloseType(shift.close_type)}
							{@const nonCash = (Number(shift.total_qris_sales) || 0) + (Number(shift.total_transfer_sales) || 0)}
							{@const depositAmt = getShiftRowDepositAmount(shift)}
							{@const isToday = isShiftTodayWib(shift.closed_at)}
							{@const expSummaryShort = formatShiftExpensesSummary(shift.expenses_detail, { maxItems: 2, includeAmount: false })}
							{@const expSummaryFull = formatShiftExpensesSummary(shift.expenses_detail, { maxItems: 10, includeAmount: true })}
							<tr class="hover:bg-blue-50/40 transition-colors">
								<td class="py-2.5 px-2.5 whitespace-nowrap">
									<div class="flex items-center gap-1.5 flex-wrap">
										<button
											type="button"
											onclick={() => openShiftDetail(shift)}
											class="px-2 py-0.5 rounded-md font-black text-[11px] bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 cursor-pointer transition-colors"
											title="Klik untuk melihat detail lengkap shift ini"
										>
											{shift.shift_label || formatShiftLabel(shift.shift_number)}
										</button>
										{#if isToday}
											<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-100 text-emerald-800">
												HARI INI
											</span>
										{/if}
										<span class="px-1.5 py-0.5 rounded text-[9px] font-bold {closeType === 'HANDOVER'
											? 'bg-sky-50 text-sky-800 border border-sky-200'
											: 'bg-slate-100 text-slate-700 border border-slate-200'}">
											{closeType === 'HANDOVER' ? 'Ganti Shift' : 'Tutup Toko'}
										</span>
									</div>
									<div class="text-[10px] text-slate-500 font-mono mt-1">
										<span class="font-sans font-semibold text-slate-700">{formatWibShortDate(shift.closed_at)}</span>
										<span> • {formatWibClock(shift.opened_at)}→{formatWibClock(shift.closed_at)}</span>
									</div>
								</td>
								<td class="py-2.5 px-2 font-bold text-slate-800 whitespace-nowrap">
									<div class="flex items-center gap-1.5">
										<div class="w-5 h-5 rounded-full bg-slate-200 flex items-center justify-center text-[10px] text-slate-600 uppercase shrink-0">
											{(shift.cashier_name || 'K').charAt(0)}
										</div>
										<span class="truncate max-w-[95px]" title={shift.cashier_name}>
											{shift.cashier_name || 'Kasir'}
										</span>
									</div>
								</td>
								<td class="py-2.5 px-2 text-right font-mono text-[11px] whitespace-nowrap">
									<span class="text-emerald-700 font-bold block">+{Number(shift.total_cash_sales || 0).toLocaleString('id-ID')}</span>
									<span class="text-[10px] text-slate-400 font-sans">
										{Number(shift.transactions_count || 0)} struk • Mdl {Math.round(Number(shift.starting_cash || 0) / 1000)}rb
									</span>
								</td>
								<td class="py-2.5 px-2 text-right font-mono text-[11px] text-slate-800 font-semibold whitespace-nowrap">
									{#if nonCash > 0}
										<span class="block font-bold">+{nonCash.toLocaleString('id-ID')}</span>
										<div class="flex justify-end gap-1 mt-0.5 text-[9px] font-sans font-bold">
											{#if Number(shift.total_transfer_sales || 0) > 0}
												<span class="px-1 py-0.2 rounded bg-blue-50 text-blue-700 border border-blue-200">Debit {Number(shift.total_transfer_sales).toLocaleString('id-ID')}</span>
											{/if}
											{#if Number(shift.total_qris_sales || 0) > 0}
												<span class="px-1 py-0.2 rounded bg-orange-50 text-orange-700 border border-orange-200">QRIS {Number(shift.total_qris_sales).toLocaleString('id-ID')}</span>
											{/if}
										</div>
									{:else}
										<span class="text-slate-400">-</span>
									{/if}
								</td>
								<td class="py-2.5 px-2 text-right font-mono text-[11px] text-rose-600 whitespace-nowrap" title={expSummaryFull || undefined}>
									{#if Number(shift.total_expenses || 0) > 0}
										<span class="font-bold block">-{Number(shift.total_expenses).toLocaleString('id-ID')}</span>
										{#if expSummaryShort}
											<span class="block text-[9px] font-sans text-amber-800 font-semibold truncate max-w-[130px] ml-auto">
												{expSummaryShort}
											</span>
										{:else if Number(shift.expenses_count || 0) > 0}
											<span class="text-[9px] font-sans text-amber-700 font-semibold">{shift.expenses_count} item</span>
										{/if}
									{:else}
										<span class="text-slate-400">0</span>
									{/if}
								</td>
								<td class="py-2.5 px-2 text-right font-mono text-[11px] bg-slate-50/70 whitespace-nowrap">
									<div class="flex items-center justify-end gap-1.5">
										<span class="font-black text-slate-900">{Number(shift.expected_drawer_cash || 0).toLocaleString('id-ID')}</span>
										{#if shift.cash_difference !== null && shift.cash_difference !== undefined}
											<span class="px-1.5 py-0.5 rounded text-[9px] font-black {Number(shift.cash_difference) < 0 ? 'bg-red-100 text-red-700' : (Number(shift.cash_difference) > 0 ? 'bg-blue-100 text-blue-700' : 'bg-emerald-100 text-emerald-700')}">
												{Number(shift.cash_difference) === 0 ? 'PAS' : `${Number(shift.cash_difference) > 0 ? '+' : ''}${Number(shift.cash_difference).toLocaleString('id-ID')}`}
											</span>
										{/if}
									</div>
									<span class="text-[10px] text-slate-500 block">
										Fisik: {shift.actual_physical_cash !== null && shift.actual_physical_cash !== undefined ? Number(shift.actual_physical_cash).toLocaleString('id-ID') : 'N/A'}
									</span>
								</td>
								<td class="py-2.5 px-2 text-right font-mono text-[11px] bg-emerald-50/40 whitespace-nowrap">
									<span class="font-black text-emerald-800 block">{depositAmt.toLocaleString('id-ID')}</span>
									<span class="text-[10px] font-sans text-slate-500">
										{closeType === 'HANDOVER' ? 'Reset 250rb' : 'Full Laci'}
									</span>
								</td>
								<td class="py-2.5 px-2.5 text-right whitespace-nowrap">
									<button
										type="button"
										onclick={() => openShiftDetail(shift)}
										class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-bold transition-colors cursor-pointer"
									>
										<Eye class="w-3.5 h-3.5" />
										<span>Lihat Detail</span>
									</button>
								</td>
							</tr>
						{/each}
					</tbody>
					<tfoot>
						<tr class="bg-slate-100 border-t-2 border-slate-300 font-black text-slate-900 text-xs">
							<td colspan="2" class="py-2.5 px-2.5 text-right uppercase tracking-wide text-[11px]">
								Total ({displayedShiftTotals.shiftCount} Shift):
							</td>
							<td class="py-2.5 px-2 text-right font-mono text-emerald-800 whitespace-nowrap">
								+{displayedShiftTotals.totalCashSales.toLocaleString('id-ID')}
							</td>
							<td class="py-2.5 px-2 text-right font-mono text-sky-800 whitespace-nowrap">
								+{displayedShiftTotals.totalNonCashSales.toLocaleString('id-ID')}
							</td>
							<td class="py-2.5 px-2 text-right font-mono text-rose-700 whitespace-nowrap">
								-{displayedShiftTotals.totalExpenses.toLocaleString('id-ID')}
							</td>
							<td class="py-2.5 px-2 text-right font-mono whitespace-nowrap {displayedShiftTotals.totalDifference < 0 ? 'text-rose-700' : 'text-emerald-700'}">
								{displayedShiftTotals.totalDifference === 0 ? 'PAS' : `${displayedShiftTotals.totalDifference > 0 ? '+' : ''}${displayedShiftTotals.totalDifference.toLocaleString('id-ID')}`}
							</td>
							<td class="py-2.5 px-2 text-right font-mono text-emerald-900 bg-emerald-100/70 whitespace-nowrap">
								{displayedShiftTotals.totalOwnerDeposit.toLocaleString('id-ID')}
							</td>
							<td class="py-2.5 px-2.5"></td>
						</tr>
					</tfoot>
				</table>
			</div>

			{#if periodShifts.length > BI_SHIFT_INITIAL_VISIBLE}
				<div class="text-center pt-2 border-t border-slate-100">
					<button
						type="button"
						onclick={() => (showAllShifts = !showAllShifts)}
						class="text-xs font-bold text-blue-600 hover:text-blue-800 hover:underline py-1 px-3 rounded cursor-pointer"
					>
						{showAllShifts
							? `Tampilkan Lebih Sedikit (${BI_SHIFT_INITIAL_VISIBLE} Terbaru)`
							: `Lihat Semua (${periodShifts.length} Shift)`}
					</button>
				</div>
			{/if}
		{:else}
			<div class="py-8 text-center text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-300 space-y-2">
				<Store class="w-8 h-8 mx-auto text-slate-300" />
				<p class="font-bold text-slate-700">
					Belum Ada Pergantian Shift pada Periode {getPeriodLabel(data.period)}
				</p>
				<p class="text-xs">
					Setiap kasir klik <strong>Ganti / Tutup Shift</strong> di POS, laporannya otomatis masuk ke sini.
				</p>
				{#if data.period === 'daily'}
					<div class="pt-1 flex items-center justify-center gap-2">
						<a
							href="?period=weekly"
							class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 text-xs font-bold transition-colors"
						>
							Lihat 7 Hari Terakhir
						</a>
						<a
							href="?period=all"
							class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold transition-colors"
						>
							Lihat Semua Riwayat
						</a>
					</div>
				{/if}
			</div>
		{/if}
	</section>

</div>

<!-- Modal Pratinjau Dokumen Laporan Resmi A4 (Siap Cetak / Simpan PDF) -->
{#if isPdfModalOpen}
	<div class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 overflow-y-auto flex items-start justify-center p-2 sm:p-6 print:p-0 print:bg-white print:static">
		<div class="bg-white rounded-2xl max-w-4xl w-full shadow-2xl overflow-hidden border border-slate-300 print:border-none print:shadow-none print:max-w-none print:w-full my-4 print:my-0">
			
			<!-- Modal Floating Control Toolbar (Sembunyi saat dicetak) -->
			<div class="p-3.5 sm:p-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 print:hidden sticky top-0 z-10 shadow-md">
				<div class="flex items-center gap-2.5">
					<div class="w-8 h-8 rounded-lg bg-red-500/20 text-red-400 flex items-center justify-center shrink-0">
						<FileText class="w-4 h-4" />
					</div>
					<div>
						<h3 class="font-bold text-xs sm:text-sm">Dokumen Laporan Rekapitulasi Resmi (A4)</h3>
						<p class="text-[10px] sm:text-[11px] text-slate-400 font-mono">Format rapi siap cetak langsung atau simpan sebagai PDF</p>
					</div>
				</div>

				<div class="flex items-center gap-2">
					<button
						onclick={exportToExcel}
						class="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
					>
						<FileSpreadsheet class="w-3.5 h-3.5" />
						<span class="hidden sm:inline">Unduh Excel</span>
					</button>

					<button
						onclick={printOfficialReport}
						class="px-4 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-black flex items-center gap-1.5 shadow-md transition-all active:scale-95 cursor-pointer"
					>
						<Printer class="w-3.5 h-3.5" />
						<span>Cetak / Simpan PDF</span>
					</button>

					<button
						onclick={() => (isPdfModalOpen = false)}
						class="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
						aria-label="Tutup"
					>
						<X class="w-5 h-5" />
					</button>
				</div>
			</div>

			<!-- Lembar Dokumen Resmi Cetak (Official Printable Sheet) -->
			<div id="official-printable-report" class="p-6 sm:p-10 bg-white text-slate-900 space-y-6 text-xs print:p-2">
				<!-- Kop Surat Toko Resmi -->
				<div class="border-b-4 border-double border-slate-900 pb-4 flex items-center justify-between gap-4">
					<div class="flex items-center gap-4">
						<img src={logoWebp} alt="Logo Toko Aneka Rasa 99" width="64" height="64" loading="lazy" decoding="async" class="w-16 h-16 rounded-full object-cover border-2 border-slate-300 shrink-0" />
						<div>
							<h1 class="text-xl sm:text-2xl font-black tracking-tight text-slate-950 uppercase">Toko Aneka Rasa 99</h1>
							<p class="text-xs font-bold text-slate-700">Agen Kerupuk Mentah & Pusat Oleh-Oleh Khas Bangka</p>
							<p class="text-[11px] text-slate-500 font-sans mt-0.5">
								Perumahan Poris Indah Blok B 11 No. 1, Kota Tangerang &bull; Telp: 0813-8710-9586
							</p>
						</div>
					</div>
					<div class="text-right font-mono text-[10px] text-slate-500 hidden sm:block">
						<span class="block font-bold text-slate-800 text-xs">DOKUMEN RESMI</span>
						<span>No: RPT-AR99-{new Date().toISOString().slice(0, 10).replace(/-/g, '')}</span>
					</div>
				</div>

				<!-- Judul & Metadata Laporan -->
				<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 p-3 rounded-lg border border-slate-200">
					<div>
						<h2 class="text-sm font-black text-slate-900 uppercase tracking-wide">
							LAPORAN REKAPITULASI PENJUALAN & LABA BERSIH
						</h2>
						<p class="text-xs text-slate-600 mt-0.5">
							Periode Laporan: <strong class="text-blue-800 font-bold">{getPeriodLabel(data.period)}</strong>
						</p>
					</div>
					<div class="text-left sm:text-right font-mono text-[11px] text-slate-600">
						<div>Waktu Cetak: <strong>{new Date().toLocaleString('id-ID')} WIB</strong></div>
						<div>Penanggung Jawab: <strong>{data.user?.full_name || 'Hendra Wijaya (Owner)'}</strong></div>
					</div>
				</div>

				<!-- 1. Ringkasan Eksekutif KPI Finansial -->
				<div>
					<h3 class="text-xs font-black uppercase tracking-wider text-slate-700 mb-2">
						1. RINGKASAN FINANSIAL & KEUNTUNGAN TOKO
					</h3>
					<div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
						<div class="p-3 bg-slate-50 border border-slate-300 rounded-lg">
							<span class="text-[10px] font-bold text-slate-500 uppercase block">Total Omset Kotor</span>
							<span class="text-base font-black font-mono text-slate-900">{formatCurrency(m?.revenue || 0)}</span>
							<span class="text-[10px] text-slate-500 block mt-0.5">{m?.count || 0} Total Transaksi</span>
						</div>

						<div class="p-3 bg-slate-50 border border-slate-300 rounded-lg">
							<span class="text-[10px] font-bold text-slate-500 uppercase block">Total Modal Pokok (HPP)</span>
							<span class="text-base font-black font-mono text-slate-800">{formatCurrency(m?.cogs || 0)}</span>
							<span class="text-[10px] text-slate-500 block mt-0.5">Modal Belanja Supplier</span>
						</div>

						<div class="p-3 bg-emerald-50 border border-emerald-300 rounded-lg">
							<span class="text-[10px] font-bold text-emerald-800 uppercase block">Laba Bersih Kotor</span>
							<span class="text-base font-black font-mono text-emerald-700">{formatCurrency(m?.profit || 0)}</span>
							<span class="text-[10px] font-bold text-emerald-800 block mt-0.5">Cuan Bersih Penjualan</span>
						</div>

						<div class="p-3 bg-blue-50 border border-blue-300 rounded-lg">
							<span class="text-[10px] font-bold text-blue-800 uppercase block">Gross Profit Margin (GPM)</span>
							<span class="text-base font-black font-mono text-blue-700">{m?.margin || 0}%</span>
							<span class="text-[10px] text-blue-800 block mt-0.5">Basket: {formatCurrency(m?.avg || 0)}</span>
						</div>
					</div>
				</div>

				<!-- 2. Komparasi Saluran Penjualan Omnichannel -->
				<div>
					<h3 class="text-xs font-black uppercase tracking-wider text-slate-700 mb-2">
						2. KONTRIBUSI SALURAN PENJUALAN (OMNICHANNEL)
					</h3>
					<table class="w-full border-collapse border border-slate-300 text-xs">
						<thead>
							<tr class="bg-slate-100 text-slate-700 font-bold border-b border-slate-300">
								<th class="p-2 text-left border-r border-slate-300">Saluran Penjualan</th>
								<th class="p-2 text-center border-r border-slate-300">Jumlah Transaksi</th>
								<th class="p-2 text-right border-r border-slate-300">Total Omset (Rp)</th>
								<th class="p-2 text-center">Persentase Kontribusi</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-200">
							<tr>
								<td class="p-2 font-bold text-slate-900 border-r border-slate-300">Toko Fisik Offline (Kasir POS)</td>
								<td class="p-2 text-center border-r border-slate-300">{data.posCount} Struk</td>
								<td class="p-2 text-right font-mono font-bold text-slate-900 border-r border-slate-300">{formatCurrency(data.posRevenue)}</td>
								<td class="p-2 text-center font-bold text-blue-700">{data.channelBreakdown.posPercent}%</td>
							</tr>
							<tr>
								<td class="p-2 font-bold text-orange-800 border-r border-slate-300">Marketplace Online (Shopee)</td>
								<td class="p-2 text-center border-r border-slate-300">{data.shopeeCount} Pesanan</td>
								<td class="p-2 text-right font-mono font-bold text-orange-700 border-r border-slate-300">{formatCurrency(data.shopeeRevenue)}</td>
								<td class="p-2 text-center font-bold text-orange-700">{data.channelBreakdown.shopeePercent}%</td>
							</tr>
							<tr class="bg-slate-100 font-black">
								<td class="p-2 border-r border-slate-300">TOTAL GABUNGAN</td>
								<td class="p-2 text-center border-r border-slate-300">{m?.count || 0} Transaksi</td>
								<td class="p-2 text-right font-mono border-r border-slate-300">{formatCurrency(m?.revenue || 0)}</td>
								<td class="p-2 text-center">100%</td>
							</tr>
						</tbody>
					</table>
				</div>

				<!-- 2b. Rekapitulasi Metode Pembayaran Kasir (Tunai, Debit, QRIS) -->
				<div>
					<h3 class="text-xs font-black uppercase tracking-wider text-slate-700 mb-2">
						2B. REKAPITULASI METODE PEMBAYARAN (TUNAI, DEBIT & QRIS)
					</h3>
					<table class="w-full border-collapse border border-slate-300 text-xs">
						<thead>
							<tr class="bg-slate-100 text-slate-700 font-bold border-b border-slate-300">
								<th class="p-2 text-left border-r border-slate-300">Metode Pembayaran</th>
								<th class="p-2 text-center border-r border-slate-300">Jumlah Transaksi</th>
								<th class="p-2 text-right border-r border-slate-300">Total Pemasukan (Rp)</th>
								<th class="p-2 text-center">Porsi (%)</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-200">
							{#each paymentMethodList as pm (pm.method)}
								<tr>
									<td class="p-2 font-bold border-r border-slate-300" style="color: {pm.color};">{pm.label}</td>
									<td class="p-2 text-center border-r border-slate-300">{pm.count} Transaksi</td>
									<td class="p-2 text-right font-mono font-bold text-slate-900 border-r border-slate-300">{formatCurrency(pm.amount)}</td>
									<td class="p-2 text-center font-bold text-slate-700">{pm.percent}%</td>
								</tr>
							{/each}
							<tr class="bg-slate-100 font-black">
								<td class="p-2 border-r border-slate-300">TOTAL KAS MASUK PEMBAYARAN</td>
								<td class="p-2 text-center border-r border-slate-300">
									{paymentMethodList.reduce((acc: number, p: any) => acc + Number(p.count || 0), 0)} Transaksi
								</td>
								<td class="p-2 text-right font-mono border-r border-slate-300">{formatCurrency(totalPaymentCollected)}</td>
								<td class="p-2 text-center">100%</td>
							</tr>
						</tbody>
					</table>
				</div>

				<!-- 3. Rincian Daftar Transaksi -->
				<div>
					<h3 class="text-xs font-black uppercase tracking-wider text-slate-700 mb-2">
						3. RINCIAN DAFTAR TRANSAKSI
					</h3>
					<div class="overflow-x-auto">
						<table class="w-full border-collapse border border-slate-300 text-[11px]">
							<thead>
								<tr class="bg-slate-100 text-slate-700 font-bold border-b border-slate-300">
									<th class="p-1.5 text-center border-r border-slate-300 w-8">No</th>
									<th class="p-1.5 text-left border-r border-slate-300">Waktu</th>
									<th class="p-1.5 text-left border-r border-slate-300">No. Struk / Ref</th>
									<th class="p-1.5 text-center border-r border-slate-300">Saluran</th>
									<th class="p-1.5 text-center border-r border-slate-300">Metode</th>
									<th class="p-1.5 text-center border-r border-slate-300">Kasir</th>
									<th class="p-1.5 text-right border-r border-slate-300">Omset (Rp)</th>
									<th class="p-1.5 text-right border-r border-slate-300">HPP (Rp)</th>
									<th class="p-1.5 text-right">Laba (Rp)</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-slate-200 font-mono">
								{#each completedTransactions as tx, idx}
									<tr class="hover:bg-slate-50">
										<td class="p-1.5 text-center text-slate-500 border-r border-slate-200">{idx + 1}</td>
										<td class="p-1.5 text-slate-700 font-sans border-r border-slate-200">
											{new Date(tx.created_at).toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit' })} {new Date(tx.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
										</td>
										<td class="p-1.5 font-bold text-slate-900 border-r border-slate-200">{tx.receipt_number}</td>
										<td class="p-1.5 text-center font-sans text-[10px] border-r border-slate-200">
											<span class="px-1.5 py-0.2 rounded font-bold {tx.channel === 'SHOPEE' ? 'bg-orange-100 text-orange-800' : 'bg-blue-100 text-blue-800'}">
												{tx.channel === 'SHOPEE' ? 'Shopee' : 'POS'}
											</span>
										</td>
										<td class="p-1.5 text-center font-sans text-slate-600 border-r border-slate-200">{tx.payment_method}</td>
										<td class="p-1.5 text-center font-sans text-slate-600 border-r border-slate-200 truncate max-w-[90px]">{tx.cashier_name.split(' ')[0]}</td>
										<td class="p-1.5 text-right text-slate-900 font-bold border-r border-slate-200">{Number(tx.total_amount).toLocaleString('id-ID')}</td>
										<td class="p-1.5 text-right text-slate-500 border-r border-slate-200">{Number(tx.cogs || 0).toLocaleString('id-ID')}</td>
										<td class="p-1.5 text-right text-emerald-700 font-bold">{Number(tx.gross_profit || 0).toLocaleString('id-ID')}</td>
									</tr>
								{/each}
								<tr class="bg-slate-100 font-black border-t-2 border-slate-400 text-xs">
									<td colspan="6" class="p-2 text-right font-sans border-r border-slate-300">TOTAL KESELURUHAN:</td>
									<td class="p-2 text-right text-slate-950 border-r border-slate-300">{Number(data.totalRevenue).toLocaleString('id-ID')}</td>
									<td class="p-2 text-right text-slate-700 border-r border-slate-300">{Number(data.totalCogs).toLocaleString('id-ID')}</td>
									<td class="p-2 text-right text-emerald-700">{Number(data.grossProfit).toLocaleString('id-ID')}</td>
								</tr>
							</tbody>
						</table>
					</div>
				</div>

				<!-- 4. Riwayat Pergantian Shift & Tutup Kasir (Z-Report) -->
				<div class="mt-6 mb-8">
					<h3 class="text-xs font-black uppercase tracking-wider text-slate-700 mb-2">
						4. RIWAYAT PERGANTIAN SHIFT & TUTUP KASIR ({getPeriodLabel(data.period).toUpperCase()})
					</h3>
					{#if periodShifts.length > 0}
						<div class="overflow-x-auto">
							<table class="w-full border-collapse border border-slate-300 text-[10px]">
								<thead>
									<tr class="bg-slate-100 text-slate-700 font-bold border-b border-slate-300">
										<th class="p-1.5 text-left border-r border-slate-300">Shift</th>
										<th class="p-1.5 text-left border-r border-slate-300">Jam Shift</th>
										<th class="p-1.5 text-left border-r border-slate-300">Petugas</th>
										<th class="p-1.5 text-right border-r border-slate-300">Modal</th>
										<th class="p-1.5 text-right border-r border-slate-300">Tunai</th>
										<th class="p-1.5 text-right border-r border-slate-300">Non-Tunai</th>
										<th class="p-1.5 text-right border-r border-slate-300">Kas Keluar</th>
										<th class="p-1.5 text-right border-r border-slate-300">Wajib Laci</th>
										<th class="p-1.5 text-right border-r border-slate-300">Fisik</th>
										<th class="p-1.5 text-right border-r border-slate-300">Selisih</th>
										<th class="p-1.5 text-right">Setoran Owner</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-slate-200 font-mono">
									{#each periodShifts as shift, pdfShiftIdx (`${shift.id || shift.closed_at || 'shift'}-${pdfShiftIdx}`)}
										{@const closeType = normalizeShiftCloseType(shift.close_type)}
										{@const nonCash = (Number(shift.total_qris_sales) || 0) + (Number(shift.total_transfer_sales) || 0)}
										{@const depositAmt = getShiftRowDepositAmount(shift)}
										{@const pdfExpSummary = formatShiftExpensesSummary(shift.expenses_detail, { maxItems: 4, includeAmount: true })}
										<tr class="hover:bg-slate-50">
											<td class="p-1.5 font-sans font-bold text-slate-900 border-r border-slate-200">
												{shift.shift_label || formatShiftLabel(shift.shift_number)}
												<span class="block text-[9px] font-normal text-slate-500">
													{closeType === 'HANDOVER' ? 'Ganti Shift' : 'Tutup Toko'}
												</span>
											</td>
											<td class="p-1.5 text-slate-700 font-sans border-r border-slate-200">
												{formatWibShortDate(shift.closed_at)}<br />
												<span class="font-mono text-[9px] text-slate-500">{formatWibClock(shift.opened_at)}→{formatWibClock(shift.closed_at)}</span>
											</td>
											<td class="p-1.5 text-left font-sans text-slate-700 font-semibold border-r border-slate-200 truncate max-w-[110px]">{shift.cashier_name || 'Kasir'}</td>
											<td class="p-1.5 text-right text-slate-600 border-r border-slate-200">{Number(shift.starting_cash || 0).toLocaleString('id-ID')}</td>
											<td class="p-1.5 text-right text-slate-900 border-r border-slate-200">{Number(shift.total_cash_sales || 0).toLocaleString('id-ID')}</td>
											<td class="p-1.5 text-right text-sky-700 border-r border-slate-200">{nonCash.toLocaleString('id-ID')}</td>
											<td class="p-1.5 text-right text-red-700 border-r border-slate-200">
												<span>{Number(shift.total_expenses || 0).toLocaleString('id-ID')}</span>
												{#if pdfExpSummary}
													<span class="block font-sans text-[8.5px] text-amber-800 font-normal leading-tight mt-0.5 max-w-[130px] ml-auto">
														{pdfExpSummary}
													</span>
												{/if}
											</td>
											<td class="p-1.5 text-right text-blue-800 font-bold border-r border-slate-200">{Number(shift.expected_drawer_cash || 0).toLocaleString('id-ID')}</td>
											<td class="p-1.5 text-right text-slate-900 font-bold border-r border-slate-200">
												{#if shift.actual_physical_cash !== null && shift.actual_physical_cash !== undefined}
													{Number(shift.actual_physical_cash).toLocaleString('id-ID')}
												{:else}
													<span class="text-slate-400 italic text-[9px]">N/A</span>
												{/if}
											</td>
											<td class="p-1.5 text-right font-bold border-r border-slate-200 {Number(shift.cash_difference) < 0 ? 'text-red-600' : (Number(shift.cash_difference) > 0 ? 'text-blue-700' : 'text-emerald-700')}">
												{#if shift.cash_difference !== null && shift.cash_difference !== undefined}
													{Number(shift.cash_difference) === 0 ? 'PAS' : `${Number(shift.cash_difference) > 0 ? '+' : ''}${Number(shift.cash_difference).toLocaleString('id-ID')}`}
												{:else}
													-
												{/if}
											</td>
											<td class="p-1.5 text-right font-black text-emerald-800">{depositAmt.toLocaleString('id-ID')}</td>
										</tr>
									{/each}
									<tr class="bg-slate-100 font-black border-t-2 border-slate-400">
										<td colspan="4" class="p-1.5 text-right font-sans border-r border-slate-300">TOTAL ({displayedShiftTotals.shiftCount} SHIFT):</td>
										<td class="p-1.5 text-right text-slate-900 border-r border-slate-300">{displayedShiftTotals.totalCashSales.toLocaleString('id-ID')}</td>
										<td class="p-1.5 text-right text-sky-800 border-r border-slate-300">{displayedShiftTotals.totalNonCashSales.toLocaleString('id-ID')}</td>
										<td class="p-1.5 text-right text-red-700 border-r border-slate-300">{displayedShiftTotals.totalExpenses.toLocaleString('id-ID')}</td>
										<td colspan="2" class="p-1.5 border-r border-slate-300"></td>
										<td class="p-1.5 text-right border-r border-slate-300 {displayedShiftTotals.totalDifference < 0 ? 'text-red-700' : 'text-emerald-700'}">
											{displayedShiftTotals.totalDifference === 0 ? 'PAS' : `${displayedShiftTotals.totalDifference > 0 ? '+' : ''}${displayedShiftTotals.totalDifference.toLocaleString('id-ID')}`}
										</td>
										<td class="p-1.5 text-right text-emerald-900">{displayedShiftTotals.totalOwnerDeposit.toLocaleString('id-ID')}</td>
									</tr>
								</tbody>
							</table>
						</div>
					{:else}
						<div class="p-4 text-center border border-slate-300 bg-slate-50 rounded-lg text-slate-500 italic text-xs">
							Belum ada riwayat pergantian shift yang diarsipkan.
						</div>
					{/if}
				</div>

				<!-- Lembar Pengesahan Resmi -->
				<div class="pt-6 border-t border-slate-200 flex justify-end">
					<div class="text-center font-sans w-56 space-y-1">
						<p class="text-[11px] text-slate-500">Kota Tangerang, {new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
						<p class="text-xs font-bold text-slate-800">Mengetahui & Menyetujui,</p>
						<p class="text-[11px] text-slate-600 font-semibold">Pemilik Toko (Owner)</p>
						<div class="h-14 flex items-center justify-center">
							<span class="text-[10px] text-slate-300 italic border border-dashed border-slate-300 px-3 py-1 rounded">
								(Tanda Tangan & Cap Toko)
							</span>
						</div>
						<p class="text-xs font-black text-slate-900 border-t border-slate-900 pt-1">
							{data.user?.full_name || 'Hendra Wijaya (Owner)'}
						</p>
					</div>
				</div>
			</div>
		</div>
	</div>
{/if}

<!-- Modal Audit Detail Tutup Shift (Lazy-Load On Demand) -->
<ShiftDetailModal
	open={isShiftDetailOpen}
	loading={isShiftDetailLoading}
	errorMessage={shiftDetailError}
	detail={selectedShiftDetail}
	onClose={() => {
		isShiftDetailOpen = false;
		shiftDetailError = '';
	}}
	onRetry={() => {
		if (lastRequestedShift) {
			shiftDetailCache.delete(String(lastRequestedShift.id));
			openShiftDetail(lastRequestedShift);
		}
	}}
	onInspectTransaction={(tx) => {
		isShiftDetailOpen = false;
		openTransactionDetail({ ...tx, channel: 'POS' });
	}}
/>

<!-- Modal Audit Detail Struk & Cetak Struk / A4 -->
<TransactionDetailModal
	open={isTxDetailOpen}
	loading={isTxDetailLoading}
	errorMessage={txDetailError}
	detail={selectedTxDetail}
	onClose={() => {
		isTxDetailOpen = false;
		txDetailError = '';
	}}
	onVoided={handleTransactionVoided}
	onPrintModeChange={(mode) => {
		activePrintMode = mode;
	}}
/>

<style>
	@media print {
		:global(html),
		:global(body),
		:global(main),
		:global(.min-h-screen),
		:global(.lg\:h-screen) {
			height: auto !important;
			min-height: 0 !important;
			max-height: none !important;
			overflow: visible !important;
			background: white !important;
			color: black !important;
		}
		:global(header), :global(aside), :global(nav), :global(.print\:hidden) {
			display: none !important;
		}
		#official-printable-report {
			padding: 0 !important;
			margin: 0 !important;
			width: 100% !important;
			max-width: 100% !important;
		}
	}
</style>
