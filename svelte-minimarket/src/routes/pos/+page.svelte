<script lang="ts">
	import { onMount, onDestroy, tick } from 'svelte';
	import logoWebp from '$lib/assets/logo.webp';
	import ThermalReceipt80mm from '$lib/components/ThermalReceipt80mm.svelte';
	import PosTodayReceiptsModal from '$lib/components/PosTodayReceiptsModal.svelte';
	import PosPettyCashModal from '$lib/components/PosPettyCashModal.svelte';
	import {
		DEFAULT_RECEIPT_STORE,
		isSameWibDay,
		type ReceiptStoreMeta,
		type ThermalReceiptData
	} from '$lib/services/receipt-print';
	import {
		DEFAULT_SHIFT_STARTING_CASH,
		OPENING_CASH_PRESETS,
		PETTY_CASH_CATEGORIES,
		PETTY_CASH_QUICK_AMOUNTS,
		calculateShiftDepositBreakdown,
		calculateShiftExpectedCash,
		formatExpenseItemLabel,
		formatShiftLabel,
		getWibDateKey,
		resolveNextShiftNumber,
		summarizeShiftExpenses,
		validateShiftCloseInput
	} from '$lib/services/drawer-cash';
	import {
		cart,
		paymentMethod,
		amountPaid,
		paymentRef,
		memberId,
		isProcessing,
		lastReceiptNumber,
		subtotal,
		discount,
		total,
		totalDPP,
		totalPPN,
		change,
		addItem,
		updateQty,
		updateUnit,
		removeItem,
		resetCart,
		getOrCreateSessionIdempotencyKey
	} from '$lib/stores/cart';
	import {
		isOnline,
		findLocalProduct,
		cacheProductItem,
		enqueueOfflineTransaction,
		deductLocalStock,
		updateLocalStockBalance
	} from '$lib/stores/local-catalog.svelte';
	import { BarcodeScannerListener } from '$lib/scanner/usb-hid';
	import { calculatePointDiscount } from '$lib/services/points';
	import {
		POS_CATALOG_INITIAL_VISIBLE,
		POS_CATALOG_LOAD_STEP,
		POS_CATALOG_STALE_MS,
		applyStockPatchesToCatalog,
		deductCatalogStockInMemory,
		filterQuickCatalogProducts,
		readCatalogSnapshot,
		shouldBackgroundRefreshCatalog,
		sliceVisibleCatalogProducts,
		writeCatalogSnapshot,
		type QuickCatalogProduct
	} from '$lib/services/pos-catalog-state';
	import type { Product, ProductUnit } from '$lib/types';
	import {
		ShoppingCart,
		Barcode,
		Trash2,
		Printer,
		CreditCard,
		Banknote,
		QrCode,
		ArrowLeft,
		User,
		Clock,
		HelpCircle,
		Wifi,
		WifiOff,
		CheckCircle2,
		Layers,
		Award,
		Zap,
		AlertTriangle,
		XCircle,
		Package,
		Camera,
		Search,
		Video,
		VideoOff,
		RefreshCw,
		Wallet,
		FileSpreadsheet,
		Plus,
		MessageCircle,
		Coins,
		Calendar,
		AlertCircle,
		Store,
		Bell,
		BellRing,
		BellOff,
		Volume2,
		VolumeX,
		ShoppingBag,
		Settings,
		ExternalLink,
		Sparkles,
		Calculator,
		Check,
		Info,
		RotateCcw,
		Receipt,
		CheckCheck,
		ChevronDown,
		ChevronUp,
		Pen,
		ArrowRightLeft
	} from 'lucide-svelte';
	import type { PettyCashExpense, ShiftCloseType } from '$lib/types';


	let { data } = $props();

	let barcodeInput: HTMLInputElement;
	let debitRefInput = $state<HTMLInputElement | null>(null);
	let barcode = $state('');
	let cashierName = $derived(
		data?.user?.full_name || data?.user?.username || 'Kasir Toko'
	);
	let isOwner = $derived(
		data?.user?.role_id === 1 || data?.user?.username?.toLowerCase().includes('owner')
	);
	let storeName = $state('Toko Aneka Rasa 99');
	let storeAddress = $state('Poris Indah Blok B 11 No.1');
	let storePhone = $state('0813-8710-9586');
	let receiptItems = $state<{ name: string; qty: number; price: number }[]>([]);

	// Modals & Actionable Error Dialog
	let showHelpModal = $state(false);
	let showMemberModal = $state(false);
	let showSplitModal = $state(false);
	let showQRISModal = $state(false);
	let errorMessage = $state('');
	let errorAdvice = $state('');
	let showErrorModal = $state(false);

	// Success / Post-Checkout & Thermal Receipt 80x80mm Print State
	let showSuccessModal = $state(false);
	let completedTxData = $state<any>(null);
	let receiptStoreMeta = $state<ReceiptStoreMeta>({ ...DEFAULT_RECEIPT_STORE });
	let activeReceiptData = $state<ThermalReceiptData | null>(null);
	let isReceiptCopy = $state(false);
	let receiptCopyPrintedAt = $state('');
	let isPrintingReceipt = $state(false);

	// Modal Riwayat Struk Hari Ini (Reset Otomatis 00:00 WIB)
	let showTodayReceiptsModal = $state(false);
	let isLoadingTodayReceipts = $state(false);
	let todayReceiptsError = $state('');
	let todayReceiptsList = $state<ThermalReceiptData[]>([]);
	let localSessionReceipts = $state<ThermalReceiptData[]>([]);

	async function fetchTodayReceipts() {
		isLoadingTodayReceipts = true;
		todayReceiptsError = '';
		try {
			const res = await fetch('/api/pos/receipts/today', { cache: 'no-store' });
			const payload = await res.json().catch(() => ({}));
			if (!res.ok) {
				throw new Error(payload?.message || 'Gagal mengambil riwayat struk hari ini.');
			}
			if (payload?.store) {
				receiptStoreMeta = payload.store;
			}
			const serverList: ThermalReceiptData[] = Array.isArray(payload?.receipts) ? payload.receipts : [];
			const seen = new Set(serverList.map((r) => r.receipt_number));
			const extraLocal = localSessionReceipts.filter(
				(r) => isSameWibDay(r.created_at) && !seen.has(r.receipt_number)
			);
			todayReceiptsList = [...extraLocal, ...serverList].sort(
				(a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
			);
		} catch (err: any) {
			todayReceiptsError = err?.message || 'Gagal memuat riwayat struk hari ini.';
			todayReceiptsList = localSessionReceipts.filter((r) => isSameWibDay(r.created_at));
		} finally {
			isLoadingTodayReceipts = false;
		}
	}

	function openTodayReceiptsModal() {
		showTodayReceiptsModal = true;
		fetchTodayReceipts();
	}

	async function triggerReceiptPrint(receipt: ThermalReceiptData | null, copy: boolean) {
		if (!receipt) return;
		isPrintingClosing = false;
		activeReceiptData = receipt;
		isReceiptCopy = copy;
		receiptCopyPrintedAt = copy ? new Date().toISOString() : '';
		isPrintingReceipt = true;
		await tick();
		setTimeout(() => {
			try {
				window.print();
			} catch {}
			setTimeout(() => {
				isPrintingReceipt = false;
			}, 900);
		}, 120);
	}

	// Member State
	let memberPhoneInput = $state('');
	let currentMember = $state<any>(null);
	let pointsToRedeem = $state(0);
	let pointDiscountAmount = $state(0);

	// Split Payment State
	let splitCashAmount = $state<number>(0);
	let splitNonCashAmount = $state<number>(0);
	let splitNonCashMethod = $state<'DEBIT' | 'QRIS'>('QRIS');
	let splitNonCashRef = $state('');

	// QRIS Dynamic State
	let qrisRefId = $state('');
	let qrisQRString = $state('');
	let isQrisSettled = $state(false);

	// Kas Keluar Shift Ini (Operasional Laci: Plastik, Parkir, Galon, Ongkir)
	let showExpenseModal = $state(false);
	let isSubmittingExpense = $state(false);
	let dailyExpenses = $state<PettyCashExpense[]>([]);

	// Ganti Shift & Tutup Kasir (Z-Report Multi-Shift • Reset Modal Rp 250.000)
	let showClosingModal = $state(false);
	let activeShiftNumber = $state(1);
	let activeShiftLabel = $derived(formatShiftLabel(activeShiftNumber));
	let shiftOpenedAt = $state(new Date().toISOString());
	let shiftDateKey = $state(getWibDateKey());
	let startingCash = $state(DEFAULT_SHIFT_STARTING_CASH); // Standar Reset Modal Awal Laci Rp 250.000
	let isShiftOpen = $state(false);
	let showOpeningModal = $state(false);
	let countedPhysicalCash = $state<number | null>(null);
	let todayTransactions = $state<any[]>([]);
	let ownerWhatsApp = $state('081387109586');
	let isPrintingClosing = $state(false);
	let isClosingShift = $state(false);
	let closingActionMode = $state<ShiftCloseType>('HANDOVER');
	let closingPersonName = $state(''); // Selalu mulai kosong setiap ganti/tutup shift
	let shiftNotes = $state('');

	let shiftCloseValidation = $derived(
		validateShiftCloseInput({
			countedPhysicalCash,
			closingPersonName
		})
	);
	let trimmedClosingPersonName = $derived(shiftCloseValidation.normalizedName);

	function formatWibClock(iso: string): string {
		try {
			return new Date(iso).toLocaleTimeString('id-ID', {
				hour: '2-digit',
				minute: '2-digit',
				hour12: false,
				timeZone: 'Asia/Jakarta'
			}).replace(/:/g, '.');
		} catch {
			return '--.--';
		}
	}

	function persistActiveShiftMeta(params: {
		open: boolean;
		shiftNumber: number;
		startingCashAmount: number;
		openedAtIso: string;
		dateKey: string;
	}) {
		if (typeof window === 'undefined') return;
		localStorage.setItem('aneka_pos_shift_schema_v2', 'true');
		localStorage.setItem('aneka_pos_shift_open', params.open ? 'true' : 'false');
		localStorage.setItem('aneka_pos_shift_number', String(params.shiftNumber));
		localStorage.setItem('aneka_pos_starting_cash', String(params.startingCashAmount));
		localStorage.setItem('aneka_pos_shift_opened_at', params.openedAtIso);
		localStorage.setItem('aneka_pos_shift_date', params.dateKey);
	}

	// Kalkulator Hitung Uang Pecahan Laci (Denomination Counter)
	let showDenomCalc = $state(false);
	let denom100k = $state<number>(0);
	let denom50k = $state<number>(0);
	let denom20k = $state<number>(0);
	let denom10k = $state<number>(0);
	let denom5k = $state<number>(0);
	let denom2k = $state<number>(0);
	let denom1k = $state<number>(0);
	let denomCoins = $state<number>(0);

	let calculatedDenomTotal = $derived(
		(Number(denom100k) || 0) * 100000 +
		(Number(denom50k) || 0) * 50000 +
		(Number(denom20k) || 0) * 20000 +
		(Number(denom10k) || 0) * 10000 +
		(Number(denom5k) || 0) * 5000 +
		(Number(denom2k) || 0) * 2000 +
		(Number(denom1k) || 0) * 1000 +
		(Number(denomCoins) || 0)
	);

	function applyDenomTotal() {
		countedPhysicalCash = calculatedDenomTotal;
	}

	function resetDenomCalc() {
		denom100k = 0;
		denom50k = 0;
		denom20k = 0;
		denom10k = 0;
		denom5k = 0;
		denom2k = 0;
		denom1k = 0;
		denomCoins = 0;
	}

	// Rekapitulasi Keuangan Shift Ini (Hanya Kas Keluar, Tanpa Refill/Tukar)
	let expenseSummary = $derived(summarizeShiftExpenses(dailyExpenses));
	let cashOutEntries = $derived(expenseSummary.entries);
	let totalExpenses = $derived(expenseSummary.totalExpenses);

	let totalCashSales = $derived(
		todayTransactions.reduce((sum, t) => {
			const amt = Number(t.cash_amount ?? t.cashAmount);
			if (!isNaN(amt) && amt > 0) return sum + amt;
			if (t.payment_method === 'CASH' || t.paymentMethod === 'CASH') return sum + (Number(t.total_amount ?? t.total) || 0);
			return sum;
		}, 0)
	);

	let totalQrisSales = $derived(
		todayTransactions.reduce((sum, t) => {
			const amt = Number(t.qris_amount ?? t.qrisAmount);
			if (!isNaN(amt) && amt > 0) return sum + amt;
			if (t.payment_method === 'QRIS' || t.paymentMethod === 'QRIS') return sum + (Number(t.total_amount ?? t.total) || 0);
			return sum;
		}, 0)
	);

	let totalTransferSales = $derived(
		todayTransactions.reduce((sum, t) => {
			const amt = Number(t.transfer_amount ?? t.transferAmount);
			if (!isNaN(amt) && amt > 0) return sum + amt;
			if (t.payment_method === 'DEBIT' || t.paymentMethod === 'DEBIT') return sum + (Number(t.total_amount ?? t.total) || 0);
			return sum;
		}, 0)
	);

	let totalGrossSales = $derived(
		todayTransactions.reduce((sum, t) => sum + (Number(t.total_amount ?? t.total) || 0), 0)
	);

	// Rumus Sederhana Wajib di Laci: Modal Awal (Rp 250.000) + Penjualan Tunai Shift Ini - Kas Keluar Shift Ini
	let expectedDrawerCash = $derived(
		calculateShiftExpectedCash({
			startingCash,
			totalCashSales,
			totalExpenses
		})
	);

	let cashDifference = $derived(
		countedPhysicalCash !== null ? countedPhysicalCash - expectedDrawerCash : null
	);

	let handoverDeposit = $derived(
		calculateShiftDepositBreakdown({
			countedPhysicalCash,
			expectedDrawerCash,
			closeType: 'HANDOVER',
			nextStartingCash: DEFAULT_SHIFT_STARTING_CASH
		})
	);

	let endOfDayDeposit = $derived(
		calculateShiftDepositBreakdown({
			countedPhysicalCash,
			expectedDrawerCash,
			closeType: 'END_OF_DAY'
		})
	);

	let showClosingInlineExpense = $state(false);
	let inlineExpCategory = $state<string>(PETTY_CASH_CATEGORIES[0]);
	let inlineExpAmount = $state<number>(0);
	let inlineExpNotes = $state('');

	async function handleAddExpense(payload: { category: string; amount: number; notes: string; cashier?: string }) {
		if (!payload.amount || payload.amount <= 0) {
			displayActionableError('Nominal Tidak Valid', 'Silakan masukkan nominal kas keluar di atas Rp 0.');
			return;
		}

		isSubmittingExpense = true;
		const newEntry: PettyCashExpense = {
			id: `exp-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`,
			movement_type: 'CASH_OUT',
			category: payload.category,
			amount: Math.round(payload.amount),
			notes: payload.notes.trim() || payload.category,
			cashier: (payload.cashier || trimmedClosingPersonName || cashierName || 'Kasir').trim(),
			created_at: new Date().toISOString()
		};

		dailyExpenses = [newEntry, ...cashOutEntries];
		if (typeof window !== 'undefined') {
			localStorage.setItem('aneka_pos_expenses', JSON.stringify(dailyExpenses));
		}

		try {
			await fetch('/api/pos/expenses', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(newEntry)
			});
		} catch (e) {
			console.warn('Petty cash entry saved locally', e);
		} finally {
			isSubmittingExpense = false;
		}
	}

	async function handleDeleteExpense(id: string) {
		if (!confirm('Hapus catatan kas keluar ini?')) return;
		dailyExpenses = cashOutEntries.filter(e => e.id !== id);
		if (typeof window !== 'undefined') {
			localStorage.setItem('aneka_pos_expenses', JSON.stringify(dailyExpenses));
		}
		try {
			await fetch(`/api/pos/expenses?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
		} catch {}
	}

	function recordCompletedTransaction(tx: {
		receiptNumber: string;
		total: number;
		paymentMethod: string;
		cashAmount?: number;
		qrisAmount?: number;
		transferAmount?: number;
		itemsCount: number;
	}) {
		const newTx = {
			receipt_number: tx.receiptNumber,
			total_amount: tx.total,
			payment_method: tx.paymentMethod,
			cash_amount: tx.cashAmount ?? (tx.paymentMethod === 'CASH' ? tx.total : 0),
			qris_amount: tx.qrisAmount ?? (tx.paymentMethod === 'QRIS' ? tx.total : 0),
			transfer_amount: tx.transferAmount ?? (tx.paymentMethod === 'DEBIT' ? tx.total : 0),
			items_count: tx.itemsCount,
			created_at: new Date().toISOString()
		};
		todayTransactions = [newTx, ...todayTransactions];
		if (typeof window !== 'undefined') {
			localStorage.setItem('aneka_pos_today_tx', JSON.stringify(todayTransactions));
		}
	}

	function printShiftReport() {
		isPrintingClosing = true;
		tick().then(() => {
			setTimeout(() => {
				window.print();
				setTimeout(() => {
					isPrintingClosing = false;
				}, 1000);
			}, 150);
		});
	}

	function sendWhatsAppReport() {
		const now = new Date();
		const dateStr = now.toLocaleDateString('id-ID', {
			weekday: 'long',
			year: 'numeric',
			month: 'short',
			day: 'numeric'
		});
		const timeStr = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

		const diffText = cashDifference === null
			? 'Belum dihitung fisik'
			: cashDifference === 0
				? '✅ PAS (Rp 0)'
				: cashDifference > 0
					? `🔵 SURPLUS (+${formatCurrency(cashDifference)})`
					: `⚠️ TEKOR (-${formatCurrency(Math.abs(cashDifference))})`;

		const text = 
`*LAPORAN ${activeShiftLabel.toUpperCase()} — TUTUP KASIR (Z-REPORT)*
🏪 *${storeName.toUpperCase()}*
📅 ${dateStr} • ${formatWibClock(shiftOpenedAt)} → ${timeStr} WIB
👤 Petugas Shift: *${trimmedClosingPersonName || '....................'}*
----------------------------------------
*1. RINGKASAN OMZET ${activeShiftLabel.toUpperCase()}:*
• Total Omzet Shift: *${formatCurrency(totalGrossSales)}* (${todayTransactions.length} Struk)
• Penjualan Tunai Laci: ${formatCurrency(totalCashSales)}
• Penjualan QRIS: ${formatCurrency(totalQrisSales)}
• Penjualan Transfer/Debit: ${formatCurrency(totalTransferSales)}
ℹ️ _Catatan: Uang QRIS & Transfer langsung masuk ke rekening bank toko._

*2. KAS KELUAR (${cashOutEntries.length} catatan):*
${cashOutEntries.length === 0 ? '  (Tidak ada kas keluar di shift ini)' : cashOutEntries.map(e => `  - ${formatExpenseItemLabel(e)}: -${formatCurrency(e.amount)}${e.cashier ? ` [${e.cashier}]` : ''}`).join('\n')}

*3. HITUNGAN UANG LACI & SETORAN:*
• Modal Awal ${activeShiftLabel}: ${formatCurrency(startingCash)}
• (+) Penjualan Tunai: +${formatCurrency(totalCashSales)}
• (-) Kas Keluar: -${formatCurrency(totalExpenses)}
========================================
*WAJIB ADA DI LACI: ${formatCurrency(expectedDrawerCash)}*
*UANG FISIK DIHITUNG: ${countedPhysicalCash !== null ? formatCurrency(countedPhysicalCash) : 'Belum Dihitung'}*
*STATUS SELISIH: ${diffText}*
*SETORAN BERSIH GANTI SHIFT (RESET Rp 250.000): ${formatCurrency(handoverDeposit.ownerDepositAmount)}*
========================================
${shiftNotes.trim() ? `📝 *Catatan Kasir:* ${shiftNotes.trim()}\n----------------------------------------\n` : ''}_Laporan otomatis sistem POS Toko Aneka Rasa 99._`;

		const cleanPhone = ownerWhatsApp.replace(/\D/g, '').replace(/^0/, '62');
		const url = `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(text)}`;
		window.open(url, '_blank');
	}

	async function handleCloseShift(closeType: ShiftCloseType) {
		if (!shiftCloseValidation.valid || countedPhysicalCash === null) return;

		const officerName = shiftCloseValidation.normalizedName;
		const isHandover = closeType === 'HANDOVER';
		const nextShiftNum = activeShiftNumber + 1;
		const deposit = isHandover ? handoverDeposit : endOfDayDeposit;

		const confirmMsg = isHandover
			? `GANTI SHIFT (${activeShiftLabel} → Shift ${nextShiftNum})?\n\n• Petugas: ${officerName}\n• Laporan ${activeShiftLabel} akan disimpan ke BI Dashboard.\n• Setoran bersih ke Owner: ${formatCurrency(deposit.ownerDepositAmount)} (atau serahkan fisik ${formatCurrency(deposit.fullDrawerCash)} lalu terima receh baru Rp 250.000).\n• Laci otomatis di-reset ke Rp 250.000 dan langsung masuk Shift ${nextShiftNum}.`
			: `TUTUP TOKO & SELESAIKAN ${activeShiftLabel.toUpperCase()}?\n\n• Petugas: ${officerName}\n• Laporan ${activeShiftLabel} akan disimpan permanen ke BI Dashboard.\n• Total uang fisik laci diamankan: ${formatCurrency(deposit.fullDrawerCash)}.\n• Layar kasir ditutup sampai toko dibuka kembali.`;

		if (!confirm(confirmMsg)) {
			return;
		}

		isClosingShift = true;
		closingActionMode = closeType;
		const closedShiftLabel = activeShiftLabel;
		const closedShiftNum = activeShiftNumber;

		try {
			const payload = {
				shift_number: closedShiftNum,
				shift_label: closedShiftLabel,
				close_type: closeType,
				transactions_count: todayTransactions.length,
				opened_at: shiftOpenedAt,
				cashier_name: officerName,
				starting_cash: startingCash,
				total_cash_sales: totalCashSales,
				total_qris_sales: totalQrisSales,
				total_transfer_sales: totalTransferSales,
				total_expenses: totalExpenses,
				expenses_detail: cashOutEntries,
				expected_drawer_cash: expectedDrawerCash,
				actual_physical_cash: countedPhysicalCash,
				cash_difference: cashDifference,
				owner_deposit_amount: deposit.ownerDepositAmount,
				next_starting_cash: isHandover ? DEFAULT_SHIFT_STARTING_CASH : 0,
				notes: shiftNotes.trim()
			};

			const res = await fetch('/api/pos/shifts', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload)
			});

			if (!res.ok) {
				const errBody = await res.json().catch(() => ({}));
				throw new Error(errBody?.message || 'Gagal mengarsipkan laporan shift ke server.');
			}

			// Reset seluruh hitungan transaksi, kas keluar, & nama petugas untuk shift berikutnya
			dailyExpenses = [];
			todayTransactions = [];
			countedPhysicalCash = null;
			closingPersonName = '';
			shiftNotes = '';
			showClosingInlineExpense = false;
			inlineExpAmount = 0;
			inlineExpNotes = '';
			resetDenomCalc();
			if (typeof window !== 'undefined') {
				localStorage.removeItem('aneka_pos_expenses');
				localStorage.removeItem('aneka_pos_today_tx');
			}

			const nowIso = new Date().toISOString();
			const todayKey = getWibDateKey();

			if (isHandover) {
				// Langsung lanjut ke Shift berikutnya dengan Modal Awal di-reset ke Rp 250.000
				activeShiftNumber = nextShiftNum;
				startingCash = DEFAULT_SHIFT_STARTING_CASH;
				shiftOpenedAt = nowIso;
				shiftDateKey = todayKey;
				isShiftOpen = true;
				showClosingModal = false;
				showOpeningModal = false;

				persistActiveShiftMeta({
					open: true,
					shiftNumber: nextShiftNum,
					startingCashAmount: DEFAULT_SHIFT_STARTING_CASH,
					openedAtIso: nowIso,
					dateKey: todayKey
				});

				addAppNotification({
					type: 'INFO',
					title: `${closedShiftLabel} Diarsipkan → Shift ${nextShiftNum} Aktif`,
					message: `Modal awal laci otomatis di-reset ke Rp 250.000. Seluruh catatan ${closedShiftLabel} sudah masuk BI Dashboard.`
				});

				alert(`✅ ${closedShiftLabel} berhasil diarsipkan ke BI Dashboard!\n\nShift ${nextShiftNum} langsung aktif dengan Modal Awal di-reset ke Rp 250.000.`);
				barcodeInput?.focus();
			} else {
				// Tutup Toko: arsipkan shift terakhir dan siapkan kasir untuk buka shift baru
				activeShiftNumber = nextShiftNum;
				startingCash = DEFAULT_SHIFT_STARTING_CASH;
				shiftDateKey = todayKey;
				showClosingModal = false;
				isShiftOpen = false;
				showOpeningModal = true;

				persistActiveShiftMeta({
					open: false,
					shiftNumber: nextShiftNum,
					startingCashAmount: DEFAULT_SHIFT_STARTING_CASH,
					openedAtIso: nowIso,
					dateKey: todayKey
				});

				alert(`✅ ${closedShiftLabel} berhasil ditutup & diarsipkan ke BI Dashboard!\nLayar kasir sudah bersih dan siap dibuka kembali esok hari (default Rp 250.000).`);
			}
		} catch (err: any) {
			console.error('Error saat menyimpan shift:', err);
			displayActionableError(
				'Gagal Mengarsipkan Shift',
				err?.message || 'Periksa koneksi server lalu coba simpan shift kembali.'
			);
		} finally {
			isClosingShift = false;
		}
	}

	function handleOpenNewShift() {
		const cleanStart = Math.max(0, Math.round(Number(startingCash) || 0));
		const nowIso = new Date().toISOString();
		const todayKey = getWibDateKey();
		startingCash = cleanStart;
		shiftOpenedAt = nowIso;
		shiftDateKey = todayKey;
		isShiftOpen = true;
		showOpeningModal = false;

		persistActiveShiftMeta({
			open: true,
			shiftNumber: activeShiftNumber,
			startingCashAmount: cleanStart,
			openedAtIso: nowIso,
			dateKey: todayKey
		});

		barcodeInput?.focus();
	}

	// ==========================================
	// 🔔 NOTIFIKASI POS & SHOPEE REAL-TIME ENGINE
	// ==========================================
	interface PosNotificationSettings {
		soundEnabled: boolean;
		volume: number; // 10 - 100
		notifyTransaction: boolean;
		notifyShopee: boolean;
		autoDismissSeconds: number; // 3, 6, 10, or 0 (manual)
	}

	interface PosAppNotification {
		id: string;
		type: 'TRANSACTION' | 'SHOPEE' | 'INFO';
		title: string;
		message: string;
		orderSn?: string;
		receiptNumber?: string;
		amount?: number;
		shippingCarrier?: string;
		buyerUsername?: string;
		time: string;
		read: boolean;
	}

	let showNotificationModal = $state(false);
	let notificationSettings = $state<PosNotificationSettings>({
		soundEnabled: true,
		volume: 80,
		notifyTransaction: true,
		notifyShopee: true,
		autoDismissSeconds: 6
	});

	let activeToasts = $state<PosAppNotification[]>([]);
	let notificationHistory = $state<PosAppNotification[]>([
		{
			id: 'notif-initial-shopee',
			type: 'SHOPEE',
			title: '🛒 Pesanan Shopee Masuk!',
			message: 'Pesanan #240914SP99281 oleh budi_hartono',
			orderSn: '240914SP99281',
			buyerUsername: 'budi_hartono',
			shippingCarrier: 'SPX Express',
			amount: 85000,
			time: '10:30',
			read: true
		}
	]);

	let unreadNotifCount = $derived(
		notificationHistory.filter(n => !n.read).length
	);

	let shopeePollingInterval: any = null;
	let audioCtx: AudioContext | null = null;

	function getAudioContext(): AudioContext | null {
		if (typeof window === 'undefined') return null;
		if (!audioCtx) {
			const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
			if (AudioContextClass) {
				audioCtx = new AudioContextClass();
			}
		}
		if (audioCtx && audioCtx.state === 'suspended') {
			audioCtx.resume();
		}
		return audioCtx;
	}

	function playTransactionSuccessSound() {
		if (!notificationSettings.soundEnabled) return;
		try {
			const ctx = getAudioContext();
			if (!ctx) return;
			const now = ctx.currentTime;
			const masterGain = ctx.createGain();
			masterGain.gain.setValueAtTime((notificationSettings.volume / 100) * 0.25, now);
			masterGain.connect(ctx.destination);

			// Note 1: E5 (659.25 Hz)
			const osc1 = ctx.createOscillator();
			osc1.type = 'sine';
			osc1.frequency.setValueAtTime(659.25, now);
			osc1.connect(masterGain);
			osc1.start(now);
			osc1.stop(now + 0.12);

			// Note 2: G5 (783.99 Hz)
			const osc2 = ctx.createOscillator();
			osc2.type = 'sine';
			osc2.frequency.setValueAtTime(783.99, now + 0.1);
			osc2.connect(masterGain);
			osc2.start(now + 0.1);
			osc2.stop(now + 0.22);

			// Note 3: C6 (1046.50 Hz) - Crisp finish
			const osc3 = ctx.createOscillator();
			osc3.type = 'triangle';
			osc3.frequency.setValueAtTime(1046.5, now + 0.2);
			osc3.connect(masterGain);
			osc3.start(now + 0.2);
			osc3.stop(now + 0.45);
		} catch (e) {
			console.warn('Audio playback error', e);
		}
	}

	function playShopeeOrderSound() {
		if (!notificationSettings.soundEnabled) return;
		try {
			const ctx = getAudioContext();
			if (!ctx) return;
			const now = ctx.currentTime;
			const masterGain = ctx.createGain();
			masterGain.gain.setValueAtTime((notificationSettings.volume / 100) * 0.35, now);
			masterGain.connect(ctx.destination);

			// Shopee Alert Chime: Double frequency tone
			// Tone 1: 880 Hz (A5)
			const osc1 = ctx.createOscillator();
			osc1.type = 'sine';
			osc1.frequency.setValueAtTime(880, now);
			osc1.connect(masterGain);
			osc1.start(now);
			osc1.stop(now + 0.16);

			// Tone 2: 1318.51 Hz (E6)
			const osc2 = ctx.createOscillator();
			osc2.type = 'sine';
			osc2.frequency.setValueAtTime(1318.51, now + 0.16);
			osc2.connect(masterGain);
			osc2.start(now + 0.16);
			osc2.stop(now + 0.45);

			masterGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
		} catch (e) {
			console.warn('Shopee audio error', e);
		}
	}

	function addAppNotification(notif: {
		type: 'TRANSACTION' | 'SHOPEE' | 'INFO';
		title: string;
		message: string;
		orderSn?: string;
		receiptNumber?: string;
		amount?: number;
		shippingCarrier?: string;
		buyerUsername?: string;
	}) {
		const newNotif: PosAppNotification = {
			...notif,
			id: `notif-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
			time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
			read: false
		};

		notificationHistory = [newNotif, ...notificationHistory.slice(0, 49)];
		if (typeof window !== 'undefined') {
			try {
				localStorage.setItem('aneka_pos_notifications', JSON.stringify(notificationHistory));
			} catch {}
		}

		if (
			(notif.type === 'TRANSACTION' && notificationSettings.notifyTransaction) ||
			(notif.type === 'SHOPEE' && notificationSettings.notifyShopee)
		) {
			activeToasts = [newNotif, ...activeToasts.slice(0, 2)];

			if (notif.type === 'TRANSACTION') {
				playTransactionSuccessSound();
			} else if (notif.type === 'SHOPEE') {
				playShopeeOrderSound();
			}

			if (notificationSettings.autoDismissSeconds > 0) {
				const autoId = newNotif.id;
				setTimeout(() => {
					dismissToast(autoId);
				}, notificationSettings.autoDismissSeconds * 1000);
			}
		}
	}

	function dismissToast(id: string) {
		activeToasts = activeToasts.filter(t => t.id !== id);
	}

	function markAllNotificationsRead() {
		notificationHistory = notificationHistory.map(n => ({ ...n, read: true }));
		if (typeof window !== 'undefined') {
			try {
				localStorage.setItem('aneka_pos_notifications', JSON.stringify(notificationHistory));
			} catch {}
		}
	}

	function clearNotificationHistory() {
		notificationHistory = [];
		if (typeof window !== 'undefined') {
			localStorage.removeItem('aneka_pos_notifications');
		}
	}

	function saveNotificationSettings() {
		if (typeof window !== 'undefined') {
			try {
				localStorage.setItem('aneka_pos_notification_settings', JSON.stringify(notificationSettings));
			} catch {}
		}
	}

	let isSimulatingShopee = $state(false);
	async function simulateShopeeOrderDirectly() {
		isSimulatingShopee = true;
		try {
			const res = await fetch('/api/shopee/orders', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'simulate' })
			});
			const data = await res.json();
			if (data.success && data.order) {
				addAppNotification({
					type: 'SHOPEE',
					title: '🛒 Pesanan Shopee Masuk!',
					message: `Pesanan #${data.order.order_sn} oleh ${data.order.buyer_username}`,
					orderSn: data.order.order_sn,
					buyerUsername: data.order.buyer_username,
					shippingCarrier: data.order.shipping_carrier,
					amount: data.order.total_amount
				});
			} else {
				const mockSn = `240914SP${Math.floor(100000 + Math.random() * 900000)}`;
				addAppNotification({
					type: 'SHOPEE',
					title: '🛒 Pesanan Shopee Masuk!',
					message: `Pesanan #${mockSn} oleh aneka_lover_bangka`,
					orderSn: mockSn,
					buyerUsername: 'aneka_lover_bangka',
					shippingCarrier: 'SPX Express',
					amount: 112500
				});
			}
		} catch {
			const mockSn = `240914SP${Math.floor(100000 + Math.random() * 900000)}`;
			addAppNotification({
				type: 'SHOPEE',
				title: '🛒 Pesanan Shopee Masuk!',
				message: `Pesanan #${mockSn} oleh aneka_lover_bangka`,
				orderSn: mockSn,
				buyerUsername: 'aneka_lover_bangka',
				shippingCarrier: 'SPX Express',
				amount: 112500
			});
		} finally {
			isSimulatingShopee = false;
		}
	}

	let scannerDriver: BarcodeScannerListener | null = null;
	let qrisPollInterval: any = null;

	function closeQRISModal() {
		showQRISModal = false;
		if (qrisPollInterval) {
			clearInterval(qrisPollInterval);
			qrisPollInterval = null;
		}
	}


	// Quick Pick Catalog State (Instan 0ms dari SSR + localStorage Persisten + Sinkronisasi Latar Belakang)
	let showCatalogModal = $state(false);
	let catalogSearch = $state('');
	let catalogSearchInput = $state<HTMLInputElement | null>(null);
	let catalogOverride = $state<QuickCatalogProduct[] | null>(null);
	let catalogProducts = $derived<QuickCatalogProduct[]>(
		catalogOverride ?? ((data?.initialCatalog as QuickCatalogProduct[]) || [])
	);
	let isLoadingCatalog = $state(false);
	let isRefreshingCatalog = $state(false);
	let catalogLastFetchedAt = $state(0);
	let catalogDirty = $state(false);
	let catalogVisibleLimit = $state(POS_CATALOG_INITIAL_VISIBLE);
	let catalogFetchInflight: Promise<void> | null = null;
	let catalogSseRefreshTimer: ReturnType<typeof setTimeout> | null = null;
	let startupShiftsTimer: ReturnType<typeof setTimeout> | null = null;
	let startupReceiptsTimer: ReturnType<typeof setTimeout> | null = null;
	let startupSseTimer: ReturnType<typeof setTimeout> | null = null;
	let posSseSource: EventSource | null = null;
	let isPosSseConnected = $state(false);

	function persistCatalogSnapshot(items: QuickCatalogProduct[], updatedAt = Date.now()) {
		if (typeof window === 'undefined') return;
		writeCatalogSnapshot(items, window.localStorage, updatedAt);
	}

	async function fetchCatalog(options?: { silent?: boolean; force?: boolean }) {
		const silent = options?.silent ?? catalogProducts.length > 0;
		const force = options?.force ?? false;

		if (catalogFetchInflight && !force) {
			return catalogFetchInflight;
		}

		if (!silent && catalogProducts.length === 0) {
			isLoadingCatalog = true;
		}
		isRefreshingCatalog = true;

		const run = (async () => {
			try {
				const url = force ? '/api/pos/products?fresh=1' : '/api/pos/products';
				const res = await fetch(url, { cache: 'no-store' });
				if (!res.ok) return;
				const data = await res.json();
				if (Array.isArray(data.products)) {
					catalogOverride = data.products;
					catalogLastFetchedAt = Date.now();
					catalogDirty = false;
					persistCatalogSnapshot(data.products, catalogLastFetchedAt);
				}
			} catch (e) {
				console.error(e);
			} finally {
				isLoadingCatalog = false;
				isRefreshingCatalog = false;
			}
		})();

		catalogFetchInflight = run;
		try {
			await run;
		} finally {
			if (catalogFetchInflight === run) {
				catalogFetchInflight = null;
			}
		}
	}

	function scheduleSilentCatalogRefresh(delayMs = 450) {
		if (catalogSseRefreshTimer) clearTimeout(catalogSseRefreshTimer);
		catalogSseRefreshTimer = setTimeout(() => {
			catalogSseRefreshTimer = null;
			void fetchCatalog({ silent: true });
		}, delayMs);
	}

	function openCatalog() {
		catalogSearch = '';
		catalogVisibleLimit = POS_CATALOG_INITIAL_VISIBLE;
		showCatalogModal = true;
		tick().then(() => catalogSearchInput?.focus());

		if (
			shouldBackgroundRefreshCatalog({
				productCount: catalogProducts.length,
				lastFetchedAt: catalogLastFetchedAt,
				dirty: catalogDirty,
				staleMs: POS_CATALOG_STALE_MS
			})
		) {
			void fetchCatalog({ silent: catalogProducts.length > 0 });
		}
	}

	let filteredCatalog = $derived(filterQuickCatalogProducts(catalogProducts, catalogSearch));
	let visibleCatalogState = $derived(
		sliceVisibleCatalogProducts(filteredCatalog, catalogSearch, catalogVisibleLimit)
	);

	function pickCatalogItem(item: any) {
		const productObj: Product = {
			id: item.id,
			sku: item.sku,
			name: item.name,
			category_id: item.category_id,
			category_name: item.category_name,
			base_unit: item.base_unit || 'PCS',
			base_hpp: 0,
			stock: Number(item.stock || 0),
			price: Number(item.price || 0),
			barcode: item.barcode || item.sku
		};

		const unitObj: ProductUnit = {
			id: item.unit_id || item.id,
			product_id: item.id,
			unit_name: item.unit_name || item.base_unit || 'Pcs',
			conversion_factor: 1,
			price: Number(item.price || 0),
			barcode: item.barcode || item.sku
		};

		addItem(productObj, unitObj, [unitObj]);
		addAppNotification({
			type: 'INFO',
			title: 'Produk Ditambahkan',
			message: `${item.name} (${formatCurrency(item.price)}) berhasil dimasukkan ke keranjang.`
		});
	}

	// HP Camera Barcode Scanner State (Universal Scanner Menggunakan html5-qrcode)
	let showCameraModal = $state(false);
	let html5QrCode: any = null;
	let cameraError = $state('');

	async function startCameraScan() {
		showCameraModal = true;
		cameraError = '';

		// Cek keamanan protokol (Kamera browser WAJIB HTTPS jika diakses via IP jaringan/HP)
		const isSecure = typeof window !== 'undefined' && (
			window.location.protocol === 'https:' ||
			window.location.hostname === 'localhost' ||
			window.location.hostname === '127.0.0.1'
		);

		if (!isSecure) {
			cameraError = 'Aturan Keamanan Browser: Akses kamera pada perangkat HP diblokir oleh Google Chrome & Safari pada koneksi HTTP biasa tanpa sertifikat SSL (http://' + window.location.host + '). Kamera akan otomatis aktif 100% setelah aplikasi di-hosting menggunakan domain HTTPS di Cloudflare. Saat ini, silakan gunakan tombol "Buka Katalog Cepat" untuk simulasi demo kasir!';
			return;
		}

		await tick();

		try {
			const { Html5Qrcode } = await import('html5-qrcode');
			if (html5QrCode) {
				try { await html5QrCode.stop(); } catch {}
			}
			html5QrCode = new Html5Qrcode('camera-reader-box');

			await html5QrCode.start(
				{ facingMode: 'environment' },
				{
					fps: 10,
					qrbox: { width: 250, height: 160 }
				},
				(decodedText: string) => {
					stopCameraScan();
					if (navigator.vibrate) navigator.vibrate(200);
					handleScan(decodedText);
				},
				() => {
					// frame scan loop (ignore empty frames)
				}
			);
		} catch (err: any) {
			console.error('Camera scan error:', err);
			cameraError = 'Gagal mengakses kamera: ' + (err.message || 'Izin kamera ditolak pada perangkat Anda.');
		}
	}

	async function stopCameraScan() {
		if (html5QrCode) {
			try {
				await html5QrCode.stop();
				html5QrCode.clear();
			} catch {}
			html5QrCode = null;
		}
		showCameraModal = false;
		cameraError = '';
	}

	// Diskon Manual (Edit Total) & Diskon Cepat
	let isEditingTotal = $state(false);
	let customTotalOverride = $state<number | null>(null);
	let quickDiscountAmount = $state<number>(0);

	let manualDiscountAmount = $derived(
		customTotalOverride !== null 
			? Math.max(0, $total - pointDiscountAmount - customTotalOverride)
			: quickDiscountAmount
	);

	// Nominal tagihan final
	let finalPayTotal = $derived(
		customTotalOverride !== null 
			? customTotalOverride
			: Math.max(0, $total - pointDiscountAmount - quickDiscountAmount)
	);

	function applyQuickDiscount(amount: number) {
		const baseTotal = Math.max(0, $total - pointDiscountAmount);
		if (baseTotal <= 0) return;

		// Toggle off jika nominal yang sama ditekan kembali
		if (quickDiscountAmount === amount && customTotalOverride === null) {
			quickDiscountAmount = 0;
		} else {
			quickDiscountAmount = Math.min(amount, baseTotal);
			customTotalOverride = null;
		}
	}

	$effect(() => {
		if ($cart.length === 0) {
			quickDiscountAmount = 0;
			customTotalOverride = null;
		}
	});

	function formatCurrency(val: number): string {
		return new Intl.NumberFormat('id-ID', {
			style: 'currency',
			currency: 'IDR',
			maximumFractionDigits: 0
		}).format(val || 0);
	}

	function displayActionableError(msg: string, advice: string = 'Periksa kembali data atau panggil supervisor jika kendala berlanjut.') {
		errorMessage = msg;
		errorAdvice = advice;
		showErrorModal = true;
	}

	// State & Handler Format Otomatis Rp dan Titik untuk Nominal Uang Kasir
	let cashInputElement: HTMLInputElement | undefined = $state();
	let cashInputDisplay = $state('');

	// Sinkronisasi otomatis tampilan nominal uang saat $amountPaid berubah (misal dari Pecahan Cepat / Uang Pas)
	$effect(() => {
		if ($amountPaid !== null && $amountPaid !== undefined && $amountPaid > 0) {
			const expected = 'Rp ' + new Intl.NumberFormat('id-ID').format($amountPaid);
			if (cashInputDisplay !== expected) {
				cashInputDisplay = expected;
			}
		} else if (cashInputDisplay !== '') {
			cashInputDisplay = '';
		}
	});

	function handleCashInput(e: Event) {
		const input = e.target as HTMLInputElement;
		const raw = input.value;
		const digits = raw.replace(/\D/g, '');

		if (!digits || digits === '0') {
			$amountPaid = null;
			cashInputDisplay = '';
			input.value = '';
			return;
		}

		const num = parseInt(digits, 10);
		if (num > 999999999) return; // Batasi maksimal 999 juta untuk keamanan

		$amountPaid = num;
		const formatted = 'Rp ' + new Intl.NumberFormat('id-ID').format(num);
		cashInputDisplay = formatted;
		input.value = formatted;
	}

	function handleCashKeyDown(e: KeyboardEvent) {
		if (e.key === 'Backspace') {
			const input = e.target as HTMLInputElement;
			const selStart = input.selectionStart;
			const selEnd = input.selectionEnd;

			// Jika kursor tepat setelah titik/spasi/karakter format, hapus angka sebelum pemisah
			if (selStart !== null && selStart === selEnd && selStart > 0) {
				const charBefore = input.value[selStart - 1];
				if (charBefore === '.' || charBefore === ' ' || charBefore === 'p' || charBefore === 'R') {
					e.preventDefault();
					let targetIdx = selStart - 1;
					while (targetIdx >= 0 && /\D/.test(input.value[targetIdx])) {
						targetIdx--;
					}
					if (targetIdx >= 0) {
						const nextVal = input.value.slice(0, targetIdx) + input.value.slice(targetIdx + 1);
						const digits = nextVal.replace(/\D/g, '');
						if (!digits || digits === '0') {
							$amountPaid = null;
							cashInputDisplay = '';
							input.value = '';
						} else {
							const num = parseInt(digits, 10);
							$amountPaid = num;
							const formatted = 'Rp ' + new Intl.NumberFormat('id-ID').format(num);
							cashInputDisplay = formatted;
							input.value = formatted;
						}
					} else {
						$amountPaid = null;
						cashInputDisplay = '';
						input.value = '';
					}
				}
			}
		}
	}

	function clearCashInput() {
		$amountPaid = null;
		cashInputDisplay = '';
		cashInputElement?.focus();
	}

	// State & Handler Format Otomatis untuk Split Payment Modal
	let splitCashDisplay = $state('');
	let splitNonCashDisplay = $state('');

	$effect(() => {
		if (splitCashAmount > 0) {
			const exp = 'Rp ' + new Intl.NumberFormat('id-ID').format(splitCashAmount);
			if (splitCashDisplay !== exp) splitCashDisplay = exp;
		} else if (splitCashDisplay !== '') {
			splitCashDisplay = '';
		}
	});

	$effect(() => {
		if (splitNonCashAmount > 0) {
			const exp = 'Rp ' + new Intl.NumberFormat('id-ID').format(splitNonCashAmount);
			if (splitNonCashDisplay !== exp) splitNonCashDisplay = exp;
		} else if (splitNonCashDisplay !== '') {
			splitNonCashDisplay = '';
		}
	});

	function handleSplitCashInput(e: Event) {
		const digits = (e.target as HTMLInputElement).value.replace(/\D/g, '');
		splitCashAmount = digits ? parseInt(digits, 10) : 0;
	}

	function handleSplitNonCashInput(e: Event) {
		const digits = (e.target as HTMLInputElement).value.replace(/\D/g, '');
		splitNonCashAmount = digits ? parseInt(digits, 10) : 0;
	}

	// Preset Uang Tunai Cepat
	function setCashAmount(val: number) {
		$paymentMethod = 'CASH';
		$amountPaid = val;
	}

	function setExactCash() {
		$paymentMethod = 'CASH';
		$amountPaid = finalPayTotal;
	}

	let lastScannedBarcode = '';
	let lastScanTime = 0;

	// 1. Pindai Barcode (Online-First dengan Local Fallback)
	async function handleScan(codeToScan?: string) {
		const raw = (codeToScan || barcode).trim();
		if (!raw) return;

		// Bersihkan AIM identifier (misal "]C1", "]e0") & karakter kontrol jika dikirim via input
		const code = raw.replace(/^\][A-Za-z0-9]{2}/i, '').replace(/[\x00-\x1F\x7F-\x9F]/g, '').trim();
		if (!code) return;

		const now = Date.now();
		// De-duplication: Mencegah tabrakan race-condition antara scanner hardware driver dan event onkeydown input
		if (code === lastScannedBarcode && now - lastScanTime < 450) {
			barcode = '';
			return;
		}
		lastScannedBarcode = code;
		lastScanTime = now;
		barcode = '';

		// Ambil data terbaru langsung dari database VPS (< 0.5ms) agar update harga & nama dari Inventori langsung aktif
		try {
			const res = await fetch(`/api/pos/scan?barcode=${encodeURIComponent(code)}`, { cache: 'no-store' });
			if (res.ok) {
				const data = await res.json();
				addItem(data.product, data.scanned_unit, data.all_units);
				cacheProductItem(code, data);
				if (data.product?.barcode && data.product.barcode !== code) {
					cacheProductItem(data.product.barcode, data);
				}
				return;
			}
			if (res.status === 404) {
				const errData = await res.json().catch(() => ({}));
				displayActionableError(`Produk Tidak Ditemukan: "${code}"`, errData.message || 'Pastikan barcode atau nama produk sudah terdaftar di Inventori.');
				return;
			}
			throw new Error('Gagal memproses pemindaian di server.');
		} catch (err: any) {
			// HANYA gunakan fallback offline jika browser terputus dari jaringan!
			if (typeof navigator !== 'undefined' && !navigator.onLine) {
				const cached = findLocalProduct(code);
				if (cached) {
					addItem(cached.product, cached.scanned_unit, cached.all_units);
					return;
				}
			}
			displayActionableError(`Gagal Memindai: "${code}"`, err.message || 'Periksa koneksi jaringan atau data produk.');
		}
	}

	// 3. Lookup Member
	async function lookupMember() {
		if (!memberPhoneInput.trim()) return;
		try {
			const res = await fetch(`/api/pos/members?phone=${encodeURIComponent(memberPhoneInput.trim())}`);
			if (!res.ok) {
				const err = await res.json().catch(() => ({}));
				displayActionableError('Member Tidak Ditemukan', 'Nomor HP belum terdaftar sebagai member toko.');
				return;
			}
			const data = await res.json();
			currentMember = data.member;
			$memberId = data.member.id;
			pointsToRedeem = 0;
			pointDiscountAmount = 0;
		} catch (e: any) {
			displayActionableError('Gagal Mencari Member', e.message);
		}
	}

	function applyPointRedemption() {
		if (!currentMember) return;
		const { pointsUsed, discountAmount } = calculatePointDiscount(pointsToRedeem, $subtotal);
		pointsToRedeem = Math.min(pointsUsed, currentMember.points_balance);
		pointDiscountAmount = discountAmount;
		showMemberModal = false;
	}

	// 4. Generate QRIS Dinamis
	async function openQRIS() {
		$paymentMethod = 'QRIS';
		if ($cart.length === 0 || finalPayTotal <= 0) {
			return;
		}

		showQRISModal = true;
		isQrisSettled = false;

		try {
			const res = await fetch('/api/pos/payment/qris', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ amount: finalPayTotal })
			});

			if (res.ok) {
				const data = await res.json();
				qrisRefId = data.referenceId;
				qrisQRString = data.qrString;
				$paymentRef = data.referenceId;

				// Mulai polling otomatis ke gateway Midtrans setiap 2 detik
				if (qrisPollInterval) clearInterval(qrisPollInterval);
				qrisPollInterval = setInterval(async () => {
					if (!showQRISModal || isQrisSettled || !qrisRefId) {
						if (qrisPollInterval) clearInterval(qrisPollInterval);
						return;
					}
					try {
						const checkRes = await fetch(`/api/pos/payment/qris?reference_id=${encodeURIComponent(qrisRefId)}`);
						if (checkRes.ok) {
							const statusData = await checkRes.json();
							if (statusData.status === 'SETTLED') {
								if (qrisPollInterval) clearInterval(qrisPollInterval);
								isQrisSettled = true;
								playTransactionSuccessSound();
								setTimeout(() => {
									closeQRISModal();
									handleCheckout();
								}, 700);
							}
						}
					} catch {}
				}, 2000);
			}
		} catch (e: any) {
			displayActionableError('Gagal Generate QRIS Dinamis', 'Gunakan metode pembayaran Tunai atau Debit jika gateway sedang offline.');
		}
	}

	async function confirmManualQRISPayment() {
		isQrisSettled = true;
		setTimeout(() => {
			showQRISModal = false;
			handleCheckout();
		}, 400);
	}

	async function simulateQRISPayment() {
		try {
			const res = await fetch('/api/pos/payment/qris', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'simulate_payment', reference_id: qrisRefId })
			});

			if (res.ok) {
				isQrisSettled = true;
				setTimeout(() => {
					showQRISModal = false;
					handleCheckout();
				}, 500);
			}
		} catch (e: any) {
			displayActionableError('Simulasi QRIS Gagal', e.message);
		}
	}

	// 5. Eksekusi Checkout Idempotent & Atomik
	async function handleCheckout() {
		if ($cart.length === 0) return;

		// Validasi Nominal Tunai
		if ($paymentMethod === 'CASH' && ($amountPaid || 0) < finalPayTotal) {
			displayActionableError(
				'Nominal Uang Tunai Kurang',
				`Total tagihan adalah ${formatCurrency(finalPayTotal)}. Uang yang dimasukkan (${formatCurrency($amountPaid || 0)}) belum mencukupi.`
			);
			return;
		}

		$isProcessing = true;
		// Selalu buat ID transaksi unik baru untuk setiap checkout agar tidak tertolak sebagai duplikat
		const idempotencyKey = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 9)}-${Math.floor(1000 + Math.random() * 9000)}`;

		// Susun Payload Pembayaran
		let paymentsList = [];
		if (showSplitModal && splitCashAmount + splitNonCashAmount >= finalPayTotal) {
			if (splitCashAmount > 0) {
				paymentsList.push({
					payment_method: 'CASH',
					amount: splitCashAmount,
					change_given: Math.max(0, splitCashAmount + splitNonCashAmount - finalPayTotal)
				});
			}
			if (splitNonCashAmount > 0) {
				paymentsList.push({
					payment_method: splitNonCashMethod,
					amount: splitNonCashAmount,
					payment_reference: splitNonCashRef || `REF-${Date.now()}`
				});
			}
		} else {
			paymentsList.push({
				payment_method: $paymentMethod,
				amount: $paymentMethod === 'CASH' ? $amountPaid || finalPayTotal : finalPayTotal,
				payment_reference: $paymentRef || null,
				change_given: $paymentMethod === 'CASH' ? Math.max(0, ($amountPaid || 0) - finalPayTotal) : 0
			});
		}

		const payload = {
			idempotency_key: idempotencyKey,
			member_id: currentMember?.id || null,
			points_redeemed: pointsToRedeem,
			points_discount: pointDiscountAmount,
			manual_discount: manualDiscountAmount,
			total_amount: finalPayTotal,
			items: $cart.map((i) => ({ unit_id: i.unit_id, qty: i.qty, price_snapshot: i.price })),
			payments: paymentsList,
			client_timestamp: new Date().toISOString(),
			is_offline_sync: !$isOnline
		};

		const txCreatedAt = payload.client_timestamp;
		const txTotalDiscount = pointDiscountAmount + $discount + manualDiscountAmount;
		const txPaidTotal = paymentsList.reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0);
		const txChangeTotal = paymentsList.reduce((sum: number, p: any) => sum + Number(p.change_given || 0), 0);
		const recordedCashAmount = paymentsList
			.filter((p: any) => String(p.payment_method || '').toUpperCase() === 'CASH')
			.reduce((sum: number, p: any) => sum + Math.max(0, Number(p.amount || 0) - Number(p.change_given || 0)), 0);
		const recordedQrisAmount = paymentsList
			.filter((p: any) => String(p.payment_method || '').toUpperCase() === 'QRIS')
			.reduce((sum: number, p: any) => sum + Math.max(0, Number(p.amount || 0)), 0);
		const recordedDebitAmount = paymentsList
			.filter((p: any) => {
				const m = String(p.payment_method || '').toUpperCase();
				return m === 'DEBIT' || m === 'TRANSFER';
			})
			.reduce((sum: number, p: any) => sum + Math.max(0, Number(p.amount || 0)), 0);
		const txMethodLabel = paymentsList.length > 1 ? 'SPLIT' : String(paymentsList[0]?.payment_method || $paymentMethod || 'CASH').toUpperCase();
		const txRefSummary = paymentsList
			.map((p: any) => String(p.payment_reference || '').trim())
			.filter(Boolean)
			.join(', ');

		receiptItems = $cart.map((item) => ({
			name: item.name,
			qty: item.qty,
			price: item.price
		}));

		const buildReceiptSnapshot = (receiptNo: string): ThermalReceiptData => ({
			receipt_number: receiptNo,
			created_at: txCreatedAt,
			cashier_name: cashierName,
			payment_method: txMethodLabel,
			payment_reference: txRefSummary,
			items: receiptItems.map((i) => ({
				name: i.name,
				qty: i.qty,
				unit_name: 'Pcs',
				price: i.price,
				subtotal: i.qty * i.price
			})),
			subtotal: $subtotal,
			discount: txTotalDiscount,
			total: finalPayTotal,
			paid_amount: txPaidTotal,
			change_amount: txChangeTotal,
			payments: paymentsList.map((p: any) => ({
				payment_method: String(p.payment_method || 'CASH').toUpperCase(),
				amount: Number(p.amount || 0),
				payment_reference: String(p.payment_reference || '').trim(),
				change_given: Number(p.change_given || 0)
			})),
			status: 'COMPLETED'
		});

		try {
			if (!$isOnline) {
				const offlineReceipt = `OFFLINE-${Date.now().toString().slice(-6)}`;
				$lastReceiptNumber = offlineReceipt;
				enqueueOfflineTransaction(payload, offlineReceipt);

				// Kurangi stok di katalog lokal & siarkan event ke tab lain
				const soldOfflineItems = $cart.map((i) => ({ productId: i.id, baseQty: i.qty }));
				deductLocalStock(soldOfflineItems, offlineReceipt);
				const nextOfflineCatalog = deductCatalogStockInMemory(catalogProducts, soldOfflineItems);
				catalogOverride = nextOfflineCatalog;
				persistCatalogSnapshot(nextOfflineCatalog, catalogLastFetchedAt || Date.now());

				const offlineSnapshot = buildReceiptSnapshot(offlineReceipt);
				localSessionReceipts = [offlineSnapshot, ...localSessionReceipts];
				completedTxData = {
					receiptNumber: offlineReceipt,
					paymentMethod: txMethodLabel,
					items: receiptItems,
					subtotal: $subtotal,
					discount: txTotalDiscount,
					total: finalPayTotal,
					ppn: $totalPPN,
					paidAmount: txPaidTotal,
					changeAmount: txChangeTotal,
					receipt: offlineSnapshot
				};
				recordCompletedTransaction({
					receiptNumber: offlineReceipt,
					total: finalPayTotal,
					paymentMethod: txMethodLabel,
					cashAmount: recordedCashAmount,
					qrisAmount: recordedQrisAmount,
					transferAmount: recordedDebitAmount,
					itemsCount: $cart.reduce((sum, item) => sum + item.qty, 0)
				});
				addAppNotification({
					type: 'TRANSACTION',
					title: 'Transaksi Kasir Berhasil',
					message: `No: ${offlineReceipt} sebesar ${formatCurrency(finalPayTotal)} (${txMethodLabel})`,
					receiptNumber: offlineReceipt,
					amount: finalPayTotal
				});
				resetCart();
				showSuccessModal = true;
				triggerReceiptPrint(offlineSnapshot, false);
				return;
			}

			const res = await fetch('/api/pos/transactions', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload)
			});

			if (!res.ok) {
				const errData = await res.json().catch(() => ({}));
				throw new Error(errData.message || 'Gagal memproses transaksi pada database.');
			}

			const data = await res.json();
			if (data.is_duplicate) {
				displayActionableError(
					'Transaksi Sudah Diproses',
					`Transaksi dengan nomor ${data.receipt_number} sudah tercatat sebelumnya. Sistem mencegah pencatatan transaksi ganda.`
				);
				return;
			}

			$lastReceiptNumber = data.receipt_number;

			// Kurangi stok di katalog lokal kasir & broadcast ke tab admin
			const soldOnlineItems = $cart.map((i) => ({ productId: i.id, baseQty: i.qty }));
			deductLocalStock(soldOnlineItems, data.receipt_number);
			const nextOnlineCatalog = deductCatalogStockInMemory(catalogProducts, soldOnlineItems);
			catalogOverride = nextOnlineCatalog;
			persistCatalogSnapshot(nextOnlineCatalog, catalogLastFetchedAt || Date.now());

			// Siapkan snapshot struk lengkap SEBELUM resetCart agar metode/pembayaran tetap akurat
			const receiptSnapshot = buildReceiptSnapshot(data.receipt_number);
			localSessionReceipts = [receiptSnapshot, ...localSessionReceipts];
			completedTxData = {
				receiptNumber: data.receipt_number,
				paymentMethod: txMethodLabel,
				items: receiptItems,
				subtotal: $subtotal,
				discount: txTotalDiscount,
				total: finalPayTotal,
				ppn: $totalPPN,
				paidAmount: txPaidTotal,
				changeAmount: txChangeTotal,
				receipt: receiptSnapshot
			};
			recordCompletedTransaction({
				receiptNumber: data.receipt_number,
				total: finalPayTotal,
				paymentMethod: txMethodLabel,
				cashAmount: recordedCashAmount,
				qrisAmount: recordedQrisAmount,
				transferAmount: recordedDebitAmount,
				itemsCount: $cart.reduce((sum, item) => sum + item.qty, 0)
			});
			addAppNotification({
				type: 'TRANSACTION',
				title: 'Transaksi Kasir Berhasil',
				message: `No: ${data.receipt_number} sebesar ${formatCurrency(finalPayTotal)} (${txMethodLabel})`,
				receiptNumber: data.receipt_number,
				amount: finalPayTotal
			});
			
			// Bersihkan keranjang otomatis agar transaksi berikutnya selalu dimulai dengan keranjang baru
			resetCart();

			showSuccessModal = true;
			triggerReceiptPrint(receiptSnapshot, false);
		} catch (err: any) {
			displayActionableError(
				'Transaksi Ditolak Server',
				err.message.includes('Stok') 
					? `${err.message} Harap kurangi quantity atau ambil stok fisik lain.`
					: err.message
			);
		} finally {
			$isProcessing = false;
			showSplitModal = false;
		}
	}

	function startNewTransaction() {
		showSuccessModal = false;
		resetCart();
		currentMember = null;
		pointDiscountAmount = 0;
		customTotalOverride = null;
		quickDiscountAmount = 0;
		isEditingTotal = false;
		barcodeInput?.focus();
	}

	// Keyboard Shortcuts
	function handleGlobalKeys(e: KeyboardEvent) {
		if (showExpenseModal) {
			if (e.key === 'Escape') {
				e.preventDefault();
				showExpenseModal = false;
				barcodeInput?.focus();
			}
			return;
		}
		if (showTodayReceiptsModal) {
			if (e.key === 'Escape') {
				e.preventDefault();
				showTodayReceiptsModal = false;
			}
			return;
		}
		if (showCatalogModal) {
			if (e.key === 'Escape') {
				e.preventDefault();
				showCatalogModal = false;
				barcodeInput?.focus();
			}
			return;
		}
		if (showSuccessModal) {
			if (e.key === 'Enter' || e.key === 'Escape') {
				e.preventDefault();
				startNewTransaction();
				return;
			}
		}
		if (e.key === 'F1') {
			e.preventDefault();
			showHelpModal = !showHelpModal;
		} else if (e.key === 'F2') {
			e.preventDefault();
			barcodeInput?.focus();
		} else if (e.key === 'F4') {
			e.preventDefault();
			showSplitModal = true;
			splitCashAmount = Math.round(finalPayTotal / 2);
			splitNonCashAmount = finalPayTotal - splitCashAmount;
		} else if (e.key === 'F6') {
			e.preventDefault();
			if ($paymentRef.startsWith('QRIS-')) $paymentRef = '';
			$paymentMethod = 'DEBIT';
			setTimeout(() => debitRefInput?.focus(), 50);
		} else if (e.key === 'F7') {
			e.preventDefault();
			openCatalog();
		} else if (e.key === 'F8') {
			e.preventDefault();
			if ($paymentRef.startsWith('QRIS-')) $paymentRef = '';
			$paymentMethod = 'CASH';
			setTimeout(() => cashInputElement?.focus(), 50);
		} else if (e.key === 'F9') {
			e.preventDefault();
			showExpenseModal = !showExpenseModal;
		} else if (e.key === 'F10') {
			e.preventDefault();
			openQRIS();
		} else if (e.key === 'F11') {
			e.preventDefault();
			showClosingModal = !showClosingModal;
		} else if (e.key === 'F12') {
			e.preventDefault();
			if ($cart.length > 0) handleCheckout();
		}
	}

	// Sprint 3: Auto-logout (AFK Timer 15 menit) - DINONAKTIFKAN
	function resetIdleTimer() {
		// timer dinonaktifkan
	}

	function handleActivity() {
		resetIdleTimer();
	}

	onMount(() => {
		barcodeInput?.focus();

		const handleAfterPrint = () => {
			isPrintingReceipt = false;
			isPrintingClosing = false;
		};
		window.addEventListener('afterprint', handleAfterPrint);

		// Muat data shift & pengeluaran dari localStorage kasir
		if (typeof window !== 'undefined') {
			const todayWibKey = getWibDateKey();
			try {
				const savedExpenses = localStorage.getItem('aneka_pos_expenses');
				if (savedExpenses) {
					const parsed = JSON.parse(savedExpenses);
					dailyExpenses = summarizeShiftExpenses(parsed).entries;
				}
				const savedTodayTx = localStorage.getItem('aneka_pos_today_tx');
				if (savedTodayTx) {
					todayTransactions = JSON.parse(savedTodayTx);
				}

				const savedShiftSchemaV2 = localStorage.getItem('aneka_pos_shift_schema_v2') === 'true';
				const savedShiftDate = localStorage.getItem('aneka_pos_shift_date');
				const savedShiftNum = Number(localStorage.getItem('aneka_pos_shift_number') || '1');
				const savedOpenedAt = localStorage.getItem('aneka_pos_shift_opened_at');
				const savedShiftStatus = localStorage.getItem('aneka_pos_shift_open');
				const isSameDayActiveShift = savedShiftSchemaV2 && savedShiftStatus === 'true' && savedShiftDate === todayWibKey;

				activeShiftNumber = resolveNextShiftNumber({
					savedDateKey: savedShiftSchemaV2 ? savedShiftDate : null,
					savedShiftNumber: savedShiftSchemaV2 ? savedShiftNum : 1
				});
				shiftDateKey = todayWibKey;

				if (isSameDayActiveShift) {
					isShiftOpen = true;
					showOpeningModal = false;
					if (savedOpenedAt) {
						shiftOpenedAt = savedOpenedAt;
					}
					const savedStartingCash = localStorage.getItem('aneka_pos_starting_cash');
					startingCash = savedStartingCash ? Number(savedStartingCash) || DEFAULT_SHIFT_STARTING_CASH : DEFAULT_SHIFT_STARTING_CASH;
				} else {
					// Hari baru atau baru upgrade dari versi lama -> mulai bersih dengan modal standar Rp 250.000
					isShiftOpen = false;
					showOpeningModal = true;
					startingCash = DEFAULT_SHIFT_STARTING_CASH;
					dailyExpenses = [];
					todayTransactions = [];
					localStorage.removeItem('aneka_pos_expenses');
					localStorage.removeItem('aneka_pos_today_tx');
					localStorage.setItem('aneka_pos_shift_open', 'false');
					localStorage.setItem('aneka_pos_starting_cash', String(DEFAULT_SHIFT_STARTING_CASH));
					localStorage.setItem('aneka_pos_shift_date', todayWibKey);
				}
				const savedOwnerWa = localStorage.getItem('aneka_pos_owner_wa');
				if (savedOwnerWa) {
					ownerWhatsApp = savedOwnerWa;
				}
				const savedSettings = localStorage.getItem('aneka_pos_notification_settings');
				if (savedSettings) {
					try { notificationSettings = { ...notificationSettings, ...JSON.parse(savedSettings) }; } catch {}
				}
				const savedNotifs = localStorage.getItem('aneka_pos_notifications');
				if (savedNotifs) {
					try { notificationHistory = JSON.parse(savedNotifs); } catch {}
				}
			} catch (e) {
				console.error('Error reading localStorage shift data', e);
			}

			// Katalog Cepat 0ms: jika SSR sudah membawa katalog segar dari RAM VPS, simpan langsung ke localStorage
			// tanpa menembak request /api/pos/products lagi saat startup!
			const ssrCatalog = Array.isArray(data?.initialCatalog) ? (data.initialCatalog as QuickCatalogProduct[]) : [];
			if (ssrCatalog.length > 0) {
				const syncedAt = Number(data?.initialCatalogFetchedAt) || Date.now();
				catalogLastFetchedAt = syncedAt;
				catalogDirty = false;
				persistCatalogSnapshot(ssrCatalog, syncedAt);
			} else {
				// Fallback jika SSR kosong: hydrate instan dari localStorage persisten (atau sessionStorage lama)
				const cachedSnap =
					readCatalogSnapshot(window.localStorage) || readCatalogSnapshot(window.sessionStorage);
				if (cachedSnap && cachedSnap.products.length > 0) {
					catalogOverride = cachedSnap.products;
					catalogLastFetchedAt = cachedSnap.updatedAt;
				}
				void fetchCatalog({ silent: catalogProducts.length > 0 });
			}

			// Tunda ringan request sekunder agar tidak berebut jalur HTTP/1.1 saat halaman kasir baru dibuka
			startupShiftsTimer = setTimeout(() => {
				startupShiftsTimer = null;
				fetch('/api/pos/shifts', { cache: 'no-store' })
					.then((r) => (r.ok ? r.json() : null))
					.then((payload) => {
						if (payload && typeof payload.today_closed_count === 'number') {
							const savedShiftDate = localStorage.getItem('aneka_pos_shift_date');
							const savedShiftNum = Number(localStorage.getItem('aneka_pos_shift_number') || '1');
							activeShiftNumber = resolveNextShiftNumber({
								savedDateKey: savedShiftDate,
								savedShiftNumber: savedShiftNum,
								todayClosedShiftCount: payload.today_closed_count
							});
						}
					})
					.catch(() => {});
			}, 250);

			startupReceiptsTimer = setTimeout(() => {
				startupReceiptsTimer = null;
				fetch('/api/pos/receipts/today', { cache: 'no-store' })
					.then((r) => (r.ok ? r.json() : null))
					.then((payload) => {
						if (payload?.store) receiptStoreMeta = payload.store;
						if (Array.isArray(payload?.receipts)) todayReceiptsList = payload.receipts;
					})
					.catch(() => {});
			}, 600);
		}

		// Bersihkan keranjang otomatis jika ada sisa data dummy / non-UUID dari sesi lama
		const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
		cart.update((items) => items.filter((item) => UUID_REGEX.test(item.unit_id)));

		scannerDriver = new BarcodeScannerListener({
			minChars: 3,
			maxIntervalMs: 150,
			onScan: (code) => {
				handleScan(code);
			}
		});
		scannerDriver.attach();
		
		// Initialize idle timer
		resetIdleTimer();

		// Sinkronisasi Real-Time SSE (dibuka setelah jeda ringan 800ms agar tidak memblokir startup awal)
		if (typeof window !== 'undefined' && 'EventSource' in window) {
			startupSseTimer = setTimeout(() => {
				startupSseTimer = null;
				try {
					posSseSource = new EventSource('/api/realtime/events');
					posSseSource.onopen = () => {
						isPosSseConnected = true;
					};
					posSseSource.onerror = () => {
						isPosSseConnected = false;
					};
					posSseSource.addEventListener('STOCK_CHANGED', (event: MessageEvent) => {
						try {
							const payload = JSON.parse(event.data || '{}');
							if (Array.isArray(payload?.items) && payload.items.length > 0) {
								updateLocalStockBalance(payload.items);
								// Perbarui stok dan harga di katalog cepat seketika di RAM tanpa memunculkan loading
								const patchResult = applyStockPatchesToCatalog(catalogProducts, payload.items);
								if (patchResult.changed) {
									catalogOverride = patchResult.products;
									persistCatalogSnapshot(patchResult.products, catalogLastFetchedAt || Date.now());
								}
								if (patchResult.hasUnknownProduct || catalogProducts.length === 0) {
									catalogDirty = true;
									scheduleSilentCatalogRefresh(450);
								}
							} else {
								catalogDirty = true;
								scheduleSilentCatalogRefresh(450);
							}
						} catch {
							catalogDirty = true;
							scheduleSilentCatalogRefresh(450);
						}
					});

					// Transaksi Berhasil dari SSE (Terminal lain atau background sync)
					posSseSource.addEventListener('TRANSACTION_COMPLETED', (event: MessageEvent) => {
						try {
							const payload = JSON.parse(event.data);
							if (completedTxData?.receiptNumber === payload.receiptNumber) return;
							addAppNotification({
								type: 'TRANSACTION',
								title: 'Transaksi Kasir Berhasil',
								message: payload.message || `No: ${payload.receiptNumber} sebesar ${formatCurrency(payload.totalAmount)}`,
								receiptNumber: payload.receiptNumber,
								amount: payload.totalAmount
							});
						} catch {}
					});

					// Pesanan Shopee Masuk dari SSE
					posSseSource.addEventListener('SHOPEE_ORDER_RECEIVED', (event: MessageEvent) => {
						try {
							const payload = JSON.parse(event.data);
							addAppNotification({
								type: 'SHOPEE',
								title: '🛒 Pesanan Shopee Masuk!',
								message: payload.message || `Pesanan #${payload.orderSn} oleh ${payload.buyerUsername}`,
								orderSn: payload.orderSn,
								buyerUsername: payload.buyerUsername,
								shippingCarrier: payload.shippingCarrier,
								amount: payload.totalAmount
							});
						} catch {}
					});
				} catch {}
			}, 800);
		}

		// Fallback Poller ringan untuk mendeteksi pesanan Shopee baru (hemat bandwidth: limit=1, skip saat tab tidak aktif)
		let lastKnownShopeeSn = '';
		shopeePollingInterval = setInterval(async () => {
			if (typeof document !== 'undefined' && document.hidden) return;
			try {
				const res = await fetch('/api/shopee/orders?status=READY_TO_SHIP&limit=1');
				if (!res.ok) return;
				const data = await res.json();
				if (data.success && data.orders && data.orders.length > 0) {
					const latest = data.orders[0];
					if (lastKnownShopeeSn && latest.order_sn !== lastKnownShopeeSn) {
						addAppNotification({
							type: 'SHOPEE',
							title: '🛒 Pesanan Shopee Masuk!',
							message: `Pesanan #${latest.order_sn} (${latest.buyer_username}) • ${latest.shippingCarrier || latest.shipping_carrier || 'SPX'}`,
							orderSn: latest.order_sn,
							buyerUsername: latest.buyer_username,
							shippingCarrier: latest.shipping_carrier,
							amount: latest.total_amount
						});
					}
					lastKnownShopeeSn = latest.order_sn;
				}
			} catch {}
		}, isPosSseConnected ? 45000 : 30000);

		return () => {
			window.removeEventListener('afterprint', handleAfterPrint);
		};
	});

	onDestroy(() => {
		scannerDriver?.detach();
		stopCameraScan();
		if (posSseSource) posSseSource.close();
		if (shopeePollingInterval) clearInterval(shopeePollingInterval);
		if (catalogSseRefreshTimer) clearTimeout(catalogSseRefreshTimer);
		if (startupShiftsTimer) clearTimeout(startupShiftsTimer);
		if (startupReceiptsTimer) clearTimeout(startupReceiptsTimer);
		if (startupSseTimer) clearTimeout(startupSseTimer);
	});
</script>

<svelte:window 
	onkeydown={(e) => { handleGlobalKeys(e); handleActivity(); }} 
	onmousemove={handleActivity}
	onclick={handleActivity}
/>

<div class="pos-screen-shell min-h-screen lg:h-screen w-full max-w-full overflow-x-hidden flex flex-col p-2 sm:p-3 gap-2 sm:gap-2.5 bg-slate-100 text-slate-900 selection:bg-blue-600 print:hidden">
	<!-- Top Bar -->
	<header class="pos-panel bg-white px-3 sm:px-4 py-2 flex justify-between items-center z-10 shrink-0 border border-slate-200 shadow-xs gap-2">
		<div class="flex items-center gap-2 sm:gap-3 min-w-0">
			<a href="/portal" class="p-1.5 bg-slate-100 hover:bg-slate-200 rounded border border-slate-300 text-slate-600 hover:text-slate-900 transition-colors shrink-0" title="Kembali ke Pusat Kendali (Pilih Modul)">
				<ArrowLeft class="w-4 h-4" />
			</a>
			<img src={logoWebp} alt="Toko Aneka Rasa 99" width="36" height="36" decoding="async" class="w-8 h-8 sm:w-9 sm:h-9 rounded-full object-cover border border-slate-300 shadow-xs shrink-0" />
			<div class="min-w-0">
				<h1 class="text-xs sm:text-sm font-black tracking-tight text-slate-900 flex items-center gap-1.5 truncate">
					<span class="truncate">{storeName}</span>
					{#if $isOnline}
						<span class="inline-flex items-center gap-1 text-[9px] sm:text-[10px] text-emerald-800 bg-emerald-100 border border-emerald-300 px-1.5 py-0.2 rounded font-bold shrink-0">
							<Wifi class="w-2.5 h-2.5 text-emerald-600" /> <span class="hidden sm:inline">Online (VPS Lokal)</span>
						</span>
					{:else}
						<span class="inline-flex items-center gap-1 text-[9px] sm:text-[10px] text-amber-800 bg-amber-100 border border-amber-300 px-1.5 py-0.2 rounded font-bold shrink-0">
							<WifiOff class="w-2.5 h-2.5 text-amber-600" /> <span class="hidden sm:inline">Offline Mode</span>
						</span>
					{/if}
				</h1>
				<p class="text-[9px] sm:text-[10px] text-slate-500 font-mono hidden sm:block">Terminal POS Kasir • Local-First Engine</p>
			</div>
		</div>

		<!-- Right Shortcuts & Profile -->
		<div class="flex items-center gap-1.5 sm:gap-2.5 text-xs shrink-0">
			<!-- Tombol 1: Kas Keluar (Belanja Kresek / Parkir / Galon Shift Ini) -->
			<button
				type="button"
				onclick={() => (showExpenseModal = true)}
				class="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 transition-all font-semibold shadow-xs cursor-pointer active:scale-95 group"
				title="Catat Kas Keluar Laci Shift Ini (F9)"
			>
				<div class="p-1 bg-amber-100 border border-amber-200 rounded-md text-amber-700 group-hover:bg-amber-200/70 transition-colors">
					<Wallet class="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-700 shrink-0" />
				</div>
				<div class="text-left">
					<span class="text-[8px] sm:text-[9px] text-amber-700 font-bold block leading-none tracking-wide">OPERASIONAL</span>
					<span class="text-[11px] sm:text-xs font-black leading-tight block text-slate-900">Kas Keluar</span>
				</div>
				{#if cashOutEntries.length > 0}
					<span class="ml-0.5 px-1.5 py-0.5 text-[9px] sm:text-[10px] bg-amber-600 text-white rounded-full font-bold shadow-2xs">
						{cashOutEntries.length}
					</span>
				{/if}
			</button>

			<!-- Tombol Struk: Riwayat Struk Hari Ini (Reset Otomatis Setiap Hari 00:00 WIB) -->
			<button
				type="button"
				onclick={openTodayReceiptsModal}
				class="flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 hover:border-slate-400 text-slate-900 transition-all font-bold shadow-xs cursor-pointer active:scale-95"
				title="Riwayat Struk Hari Ini & Cetak Ulang (Copy)"
			>
				<Receipt class="w-4 h-4 text-blue-600 shrink-0" />
				<span class="text-[11px] sm:text-xs font-black leading-tight text-slate-900">Struk</span>
			</button>

			<!-- Tombol 2: Ganti / Tutup Shift (Reset Modal Rp 250.000 & Z-Report) -->
			<button
				type="button"
				onclick={() => (showClosingModal = true)}
				class="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-lg border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-950 transition-all font-semibold shadow-xs cursor-pointer active:scale-95 group"
				title="Ganti Shift (Reset Rp 250.000) atau Tutup Toko (F11)"
			>
				<div class="p-1 bg-blue-100 border border-blue-200 rounded-md text-blue-700 group-hover:bg-blue-200 transition-colors">
					<ArrowRightLeft class="w-3.5 h-3.5 sm:w-4 sm:h-4 text-blue-700 shrink-0" />
				</div>
				<div class="text-left">
					<span class="text-[8px] sm:text-[9px] text-blue-700 font-bold block leading-none tracking-wide uppercase">{activeShiftLabel} AKTIF</span>
					<span class="text-[11px] sm:text-xs font-black leading-tight block text-slate-900">Ganti / Tutup Shift</span>
				</div>
			</button>

			<!-- Tombol 3: Pengaturan Notifikasi & Suara Bel (Shopee & POS) -->
			<button
				onclick={() => {
					showNotificationModal = true;
					markAllNotificationsRead();
				}}
				class="relative flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded border transition-all font-semibold shadow-xs cursor-pointer active:scale-95 {unreadNotifCount > 0
					? 'border-orange-400 bg-orange-50 hover:bg-orange-100 text-orange-900 ring-2 ring-orange-300'
					: 'border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700'}"
				title="Pengaturan Notifikasi Suara Bel & Pop-up POS & Shopee"
			>
				{#if notificationSettings.soundEnabled}
					<BellRing class="w-3.5 h-3.5 sm:w-4 sm:h-4 {unreadNotifCount > 0 ? 'text-orange-600 animate-bounce' : 'text-blue-600'} shrink-0" />
				{:else}
					<BellOff class="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 shrink-0" />
				{/if}
				<div class="text-left hidden sm:block">
					<span class="text-[8px] text-slate-500 font-mono block leading-none">SUARA & BEL</span>
					<span class="text-[10px] sm:text-xs font-bold leading-tight block">Notifikasi</span>
				</div>
				{#if unreadNotifCount > 0}
					<span class="ml-0.5 px-1.5 py-0.2 text-[9px] sm:text-[10px] bg-red-600 text-white rounded-full font-bold animate-pulse">
						{unreadNotifCount}
					</span>
				{/if}
			</button>


			<div class="flex items-center gap-1.5 sm:gap-2 border-l border-slate-300 pl-2 sm:pl-3">
				<div class="w-7 h-7 rounded-lg {isOwner ? 'bg-blue-100 text-blue-700 border border-blue-300' : 'bg-slate-100 text-slate-700 border border-slate-300'} flex items-center justify-center font-bold text-xs shrink-0">
					{(cashierName || 'U').charAt(0).toUpperCase()}
				</div>
				<div class="text-left min-w-0">
					<span class="text-[8px] sm:text-[9px] font-mono font-bold block leading-none {isOwner ? 'text-blue-700' : 'text-slate-500'}">
						{isOwner ? 'PEMILIK (OWNER)' : 'KASIR'}
					</span>
					<span class="font-bold text-[11px] sm:text-xs text-slate-900 max-w-[90px] sm:max-w-[150px] truncate block leading-tight mt-0.5" title={cashierName}>
						{cashierName}
					</span>
				</div>
			</div>

			<button
				onclick={() => (showHelpModal = true)}
				class="hidden xl:flex items-center gap-1.5 px-2.5 py-1 bg-slate-50 border border-slate-300 hover:bg-slate-100 rounded text-slate-700 transition-colors font-medium cursor-pointer"
				title="Bantuan POS (F1)"
			>
				<HelpCircle class="w-3.5 h-3.5 text-blue-600" />
				<span class="kbd-badge">F1</span>
			</button>
		</div>
	</header>

	<!-- Main Cashier Workspace -->
	<main class="flex-1 flex flex-col lg:flex-row gap-2.5 overflow-y-auto lg:overflow-hidden min-h-0">
		<!-- Left: Barcode Scanner & Cart Ticket Tape -->
		<section class="flex-1 flex flex-col gap-2 min-w-0">
			<!-- Scanner Bar -->
			<div class="pos-panel p-2 sm:p-2.5 flex items-center gap-2 sm:gap-2.5 shrink-0 bg-white border-slate-200">
				<div class="bg-blue-50 p-2 rounded border border-blue-200 text-blue-600 shrink-0">
					<Barcode class="w-5 h-5" />
				</div>
				<div class="flex-1 min-w-0">
					<div class="flex items-center gap-1.5 mb-0.5">
						<label for="pos-barcode" class="text-[9px] sm:text-[10px] text-slate-500 font-bold uppercase tracking-wider font-mono">PINDAI BARCODE</label>
						<span class="kbd-badge hidden sm:inline-block">F2</span>
					</div>
					<input
						id="pos-barcode"
						bind:this={barcodeInput}
						bind:value={barcode}
						onkeydown={(e) => e.key === 'Enter' && handleScan()}
						type="text"
						placeholder="Arahkan scanner / ketik barcode..."
						class="w-full bg-transparent text-base sm:text-lg font-bold outline-none text-slate-900 placeholder-slate-400 font-mono tracking-wide"
					/>
				</div>
				<div class="flex items-center gap-1.5 shrink-0">
					<button
						onclick={() => handleScan()}
						class="bg-blue-600 hover:bg-blue-500 text-white px-3 sm:px-4 py-2 rounded-lg font-bold text-xs transition-all shadow-xs active:scale-95 shrink-0 cursor-pointer"
						title="Tambah manual via input"
					>
						+ TAMBAH
					</button>

					<button
						onclick={openCatalog}
						class="bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-300 px-2.5 sm:px-3 py-2 rounded-lg font-bold text-xs transition-all shadow-xs active:scale-95 shrink-0 flex items-center gap-1 cursor-pointer"
						title="Buka Katalog Cepat (F7)"
					>
						<Package class="w-4 h-4 text-purple-600" />
						<span class="hidden sm:inline">Katalog</span>
						<span class="kbd-badge hidden sm:inline-block">F7</span>
					</button>

					<button
						onclick={startCameraScan}
						class="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 px-2.5 py-2 rounded-lg font-bold text-xs transition-all shadow-xs active:scale-95 shrink-0 flex items-center gap-1 cursor-pointer"
						title="Pindai barcode langsung via kamera HP"
					>
						<Camera class="w-4 h-4 text-emerald-600" />
						<span class="hidden sm:inline">Kamera</span>
					</button>
				</div>
			</div>

			<!-- Cart Tape Table -->
			<div class="pos-panel flex-1 flex flex-col overflow-hidden bg-white border-slate-200 min-h-[260px] lg:min-h-0">
				<div class="flex-1 overflow-x-auto overflow-y-auto p-2 sm:p-3 custom-scrollbar">
					<table class="w-full min-w-[480px] sm:min-w-full text-left text-xs border-collapse">
						<thead>
							<tr class="text-slate-500 uppercase tracking-wider border-b border-slate-200 bg-slate-50 text-[10px] font-mono">
								<th class="py-2.5 px-3 font-bold">NAMA PRODUK</th>
								<th class="py-2.5 px-3 font-bold text-center w-20">QTY</th>
								<th class="py-2.5 px-3 font-bold text-center w-28">SATUAN</th>
								<th class="py-2.5 px-3 font-bold text-right w-28">HARGA</th>
								<th class="py-2.5 px-3 font-bold text-right w-32">SUBTOTAL</th>
								<th class="py-2.5 px-3 font-bold text-center w-8"></th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-100">
							{#each $cart as item, index (item.id)}
								<tr class="hover:bg-slate-50 transition-colors">
									<td class="py-2 px-3 font-bold text-slate-900 text-xs">{item.name}</td>
									<td class="py-2 px-3 text-center">
										<input
											type="number"
											min="1"
											value={item.qty}
											oninput={(e) => updateQty(index, Number(e.currentTarget.value))}
											class="w-14 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5 text-center font-mono font-bold outline-none focus:border-blue-600 text-xs text-slate-900"
										/>
									</td>
									<td class="py-2 px-3 text-center">
										<select
											value={item.unit_id}
											onchange={(e) => updateUnit(index, e.currentTarget.value)}
											class="bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5 text-xs outline-none focus:border-blue-600 text-slate-800"
										>
											{#each item.available_units as unit}
												<option value={unit.id}>{unit.unit_name} (x{unit.conversion_factor})</option>
											{/each}
										</select>
									</td>
									<td class="py-2 px-3 text-right font-mono text-slate-600 text-xs">{formatCurrency(item.price)}</td>
									<td class="py-2 px-3 text-right font-mono font-black text-blue-700 text-xs">
										{formatCurrency(item.qty * item.price)}
									</td>
									<td class="py-2 px-3 text-center">
										<button
											onclick={() => removeItem(index)}
											class="text-red-500 hover:text-red-700 transition-colors p-1"
											title="Hapus Baris"
										>
											<Trash2 class="w-3.5 h-3.5" />
										</button>
									</td>
								</tr>
							{:else}
								<tr>
									<td colspan="6" class="py-16 sm:py-20 text-center text-slate-400">
										<ShoppingCart class="w-10 h-10 mx-auto mb-2 text-slate-300" />
										Keranjang belanja masih kosong.<br />
										<span class="text-[11px] text-slate-500">Pindai barcode atau tekan F2 untuk memasukkan item.</span>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>

				<div class="p-2.5 border-t border-slate-200 bg-slate-50 flex justify-between items-center text-xs text-slate-600">
					<span>Total Item: <b class="text-slate-900">{$cart.reduce((s, i) => s + i.qty, 0)} Pcs</b> ({$cart.length} Jenis)</span>
					{#if $cart.length > 0}
						<button onclick={resetCart} class="text-red-600 hover:text-red-800 text-[11px] flex items-center gap-1 font-bold">
							<Trash2 class="w-3 h-3" /> Kosongkan Keranjang
						</button>
					{/if}
				</div>
			</div>
		</section>

		<!-- Right: Payment & Summary -->
		<aside class="w-full lg:w-96 flex flex-col shrink-0">
			<div class="pos-panel p-3.5 sm:p-4 flex flex-col gap-3 flex-1 bg-white border-slate-200">
				<!-- Total Bill Screen Header -->
				<div class="bg-slate-50 p-3.5 rounded-lg border border-slate-200 space-y-1">
					<div class="flex justify-between items-center text-xs text-slate-600">
						<span>Subtotal ({$cart.reduce((s, i) => s + i.qty, 0)} item):</span>
						<span class="font-mono text-sm font-bold text-slate-900">{formatCurrency($subtotal)}</span>
					</div>

					{#if pointDiscountAmount > 0}
						<div class="flex justify-between items-center text-xs text-purple-700">
							<span>Potongan Poin Member:</span>
							<span class="font-mono font-bold">- {formatCurrency(pointDiscountAmount)}</span>
						</div>
					{/if}

					{#if $discount > 0}
						<div class="flex justify-between items-center text-xs text-emerald-700">
							<span>Diskon Member Toko:</span>
							<span class="font-mono font-bold">- {formatCurrency($discount)}</span>
						</div>
					{/if}

					<div class="border-t border-slate-200 pt-2 flex justify-between items-baseline group">
						<div class="flex items-center gap-1.5">
							<span class="text-xs font-bold text-slate-700 uppercase font-mono">TOTAL TAGIHAN</span>
							{#if !isEditingTotal}
								<button type="button" onclick={() => { isEditingTotal = true; customTotalOverride = customTotalOverride || finalPayTotal; quickDiscountAmount = 0; }} class="text-slate-300 hover:text-blue-600 transition-colors p-1" title="Diskon Manual (Edit Total)">
									<Pen class="w-3.5 h-3.5" />
								</button>
							{/if}
						</div>
						{#if isEditingTotal}
							<div class="flex items-center gap-1.5 animate-in fade-in slide-in-from-right-2">
								<span class="text-sm font-bold text-slate-600">Rp</span>
								<input type="number" min="0" bind:value={customTotalOverride} class="w-32 px-2 py-1 bg-blue-50 border border-blue-300 rounded-lg text-right font-mono text-xl font-black text-blue-800 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 outline-none" placeholder={finalPayTotal.toString()} />
								<button type="button" onclick={() => isEditingTotal = false} class="bg-blue-600 text-white p-1.5 rounded-lg hover:bg-blue-700 transition-colors shadow-sm cursor-pointer" title="Simpan Harga"><CheckCircle2 class="w-4 h-4" /></button>
							</div>
						{:else}
							<div class="flex flex-col items-end">
								<span class="font-mono text-3xl font-black text-slate-900 tracking-tight cursor-pointer hover:text-blue-700 transition-colors" onclick={() => { isEditingTotal = true; customTotalOverride = customTotalOverride || finalPayTotal; quickDiscountAmount = 0; }} title="Klik untuk mengedit total (Diskon Manual)">
									{formatCurrency(finalPayTotal)}
								</span>
								{#if manualDiscountAmount > 0}
									<span class="text-[10px] text-orange-600 font-bold bg-orange-100 border border-orange-200 px-1.5 py-0.5 rounded-md mt-1 animate-in fade-in zoom-in-95">Diskon: -{formatCurrency(manualDiscountAmount)}</span>
								{/if}
							</div>
						{/if}
					</div>

					<!-- Diskon Cepat 4 Kotak (-1k, -2k, -3k, -5k) -->
					<div class="pt-2 border-t border-slate-200 space-y-1">
						<div class="flex items-center justify-between text-[10px] text-slate-600 font-mono">
							<span class="font-bold">DISKON CEPAT:</span>
							{#if manualDiscountAmount > 0}
								<button
									type="button"
									onclick={() => { quickDiscountAmount = 0; customTotalOverride = null; }}
									class="text-red-600 hover:text-red-700 font-bold hover:underline cursor-pointer text-[10px] flex items-center gap-0.5"
								>
									✕ Reset Diskon
								</button>
							{/if}
						</div>
						<div class="grid grid-cols-4 gap-1">
							<button
								type="button"
								onclick={() => applyQuickDiscount(1000)}
								disabled={$cart.length === 0}
								class="py-1.5 border rounded text-[11px] font-mono font-bold transition-all {$cart.length === 0 ? 'opacity-40 cursor-not-allowed bg-slate-100 border-slate-200 text-slate-400' : (quickDiscountAmount === 1000 && customTotalOverride === null) ? 'bg-amber-500 text-white border-amber-600 shadow-xs' : 'bg-slate-100 border-slate-300 text-slate-800 hover:bg-slate-200 cursor-pointer'}"
								title="Diskon Rp 1.000"
							>
								-1k
							</button>
							<button
								type="button"
								onclick={() => applyQuickDiscount(2000)}
								disabled={$cart.length === 0}
								class="py-1.5 border rounded text-[11px] font-mono font-bold transition-all {$cart.length === 0 ? 'opacity-40 cursor-not-allowed bg-slate-100 border-slate-200 text-slate-400' : (quickDiscountAmount === 2000 && customTotalOverride === null) ? 'bg-amber-500 text-white border-amber-600 shadow-xs' : 'bg-slate-100 border-slate-300 text-slate-800 hover:bg-slate-200 cursor-pointer'}"
								title="Diskon Rp 2.000"
							>
								-2k
							</button>
							<button
								type="button"
								onclick={() => applyQuickDiscount(3000)}
								disabled={$cart.length === 0}
								class="py-1.5 border rounded text-[11px] font-mono font-bold transition-all {$cart.length === 0 ? 'opacity-40 cursor-not-allowed bg-slate-100 border-slate-200 text-slate-400' : (quickDiscountAmount === 3000 && customTotalOverride === null) ? 'bg-amber-500 text-white border-amber-600 shadow-xs' : 'bg-slate-100 border-slate-300 text-slate-800 hover:bg-slate-200 cursor-pointer'}"
								title="Diskon Rp 3.000"
							>
								-3k
							</button>
							<button
								type="button"
								onclick={() => applyQuickDiscount(5000)}
								disabled={$cart.length === 0}
								class="py-1.5 border rounded text-[11px] font-mono font-bold transition-all {$cart.length === 0 ? 'opacity-40 cursor-not-allowed bg-slate-100 border-slate-200 text-slate-400' : (quickDiscountAmount === 5000 && customTotalOverride === null) ? 'bg-amber-500 text-white border-amber-600 shadow-xs' : 'bg-slate-100 border-slate-300 text-slate-800 hover:bg-slate-200 cursor-pointer'}"
								title="Diskon Rp 5.000"
							>
								-5k
							</button>
						</div>
					</div>

					<!-- Transparansi Pajak (Include PPN) -->
					{#if $totalPPN > 0}
						<div class="border-t border-slate-200 pt-1.5 flex flex-col gap-0.5 mt-1">
							<div class="flex justify-between items-center text-[10px] text-slate-400 font-mono">
								<span>DPP (Dasar Pengenaan Pajak):</span>
								<span>{formatCurrency($totalDPP)}</span>
							</div>
							<div class="flex justify-between items-center text-[10px] text-slate-400 font-mono">
								<span>PPN 11% (Termasuk dalam harga):</span>
								<span>{formatCurrency($totalPPN)}</span>
							</div>
						</div>
					{/if}
				</div>

				<!-- Payment Selection -->
				<div class="space-y-2">
					<div class="flex justify-between items-center">
						<span class="text-[10px] text-slate-500 uppercase font-bold tracking-wider font-mono">METODE PEMBAYARAN</span>
						<button
							onclick={() => {
								showSplitModal = true;
								splitCashAmount = Math.round(finalPayTotal / 2);
								splitNonCashAmount = finalPayTotal - splitCashAmount;
							}}
							class="text-[10px] text-blue-600 hover:text-blue-800 flex items-center gap-1 font-bold"
						>
							<Layers class="w-3 h-3" /> <span class="kbd-badge">F4</span> Split Pay
						</button>
					</div>

					<div class="grid grid-cols-3 gap-2">
						<button
							type="button"
							onclick={() => {
								if ($paymentRef.startsWith('QRIS-')) $paymentRef = '';
								$paymentMethod = 'CASH';
								setTimeout(() => cashInputElement?.focus(), 50);
							}}
							class="border rounded-lg py-2.5 px-1.5 flex flex-col items-center gap-1 transition-all cursor-pointer {$paymentMethod === 'CASH'
								? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
								: 'bg-emerald-50/50 border-emerald-200 text-emerald-800 hover:bg-emerald-100/70'}"
						>
							<Banknote class="w-5 h-5" />
							<span class="text-xs font-bold">TUNAI</span>
							<span class="kbd-badge">F8</span>
						</button>

						<button
							type="button"
							onclick={() => {
								if ($paymentRef.startsWith('QRIS-')) $paymentRef = '';
								$paymentMethod = 'DEBIT';
								setTimeout(() => debitRefInput?.focus(), 50);
							}}
							class="border rounded-lg py-2.5 px-1.5 flex flex-col items-center gap-1 transition-all cursor-pointer {$paymentMethod === 'DEBIT'
								? 'bg-blue-600 text-white border-blue-600 shadow-sm'
								: 'bg-blue-50/60 border-blue-200 text-blue-800 hover:bg-blue-100/70'}"
						>
							<CreditCard class="w-5 h-5" />
							<span class="text-xs font-bold">DEBIT</span>
							<span class="kbd-badge">F6</span>
						</button>

						<button
							type="button"
							onclick={openQRIS}
							class="border rounded-lg py-2.5 px-1.5 flex flex-col items-center gap-1 transition-all cursor-pointer {$paymentMethod === 'QRIS'
								? 'bg-orange-500 text-white border-orange-600 shadow-sm'
								: 'bg-orange-50/60 border-orange-200 text-orange-800 hover:bg-orange-100/70'}"
						>
							<QrCode class="w-5 h-5" />
							<span class="text-xs font-bold">QRIS</span>
							<span class="kbd-badge">F10</span>
						</button>
					</div>

					<!-- Tunai Quick Presets -->
					{#if $paymentMethod === 'CASH'}
						<div class="space-y-1.5 pt-1">
							<div class="flex items-center justify-between text-[10px] text-slate-600 font-mono">
								<span>PECAHAN CEPAT:</span>
								<button onclick={setExactCash} class="text-emerald-700 font-bold hover:underline">
									Uang Pas ({formatCurrency(finalPayTotal)})
								</button>
							</div>

							<div class="grid grid-cols-4 gap-1">
								<button onclick={() => setCashAmount(20000)} class="py-1.5 bg-slate-100 border border-slate-300 hover:bg-slate-200 rounded text-[11px] font-mono text-slate-800 font-bold">20k</button>
								<button onclick={() => setCashAmount(50000)} class="py-1.5 bg-slate-100 border border-slate-300 hover:bg-slate-200 rounded text-[11px] font-mono text-slate-800 font-bold">50k</button>
								<button onclick={() => setCashAmount(100000)} class="py-1.5 bg-slate-100 border border-slate-300 hover:bg-slate-200 rounded text-[11px] font-mono text-slate-800 font-bold">100k</button>
								<button onclick={() => setCashAmount(200000)} class="py-1.5 bg-slate-100 border border-slate-300 hover:bg-slate-200 rounded text-[11px] font-mono text-slate-800 font-bold">200k</button>
							</div>

							<div class="relative">
								<input
									bind:this={cashInputElement}
									type="text"
									inputmode="numeric"
									value={cashInputDisplay}
									oninput={handleCashInput}
									onkeydown={handleCashKeyDown}
									placeholder="Ketik nominal uang..."
									class="w-full bg-slate-50 border border-slate-300 rounded-lg py-2.5 pl-3 pr-9 text-lg font-mono font-bold outline-none focus:border-emerald-600 focus:bg-white text-slate-900 transition-colors"
								/>
								{#if cashInputDisplay}
									<button
										type="button"
										onclick={clearCashInput}
										class="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200 text-xs transition-colors"
										title="Hapus nominal"
									>
										✕
									</button>
								{/if}
							</div>

							<div class="flex justify-between items-center p-2.5 bg-emerald-50 rounded-lg border border-emerald-200">
								<span class="text-xs text-emerald-800 font-bold">UANG KEMBALIAN:</span>
								<span class="font-mono text-emerald-700 font-black text-lg">
									{formatCurrency(Math.max(0, ($amountPaid || 0) - finalPayTotal))}
								</span>
							</div>
						</div>
					{:else if $paymentMethod === 'DEBIT'}
						<div class="pt-1">
							<div class="p-2.5 rounded-lg bg-blue-50/80 border border-blue-200 space-y-2">
								<div class="flex items-center justify-between text-[10px] font-mono">
									<span class="font-black text-blue-800 uppercase tracking-wide flex items-center gap-1">
										<CreditCard class="w-3.5 h-3.5 text-blue-600" />
										DEBIT / EDC (PAS)
									</span>
									<span class="font-black text-blue-700">{formatCurrency(finalPayTotal)}</span>
								</div>
								<div>
									<label for="pos-debit-ref" class="text-[10px] text-blue-900/80 font-mono font-semibold block mb-1">
										NO. STRUK EDC / BANK (OPSIONAL)
									</label>
									<input
										bind:this={debitRefInput}
										id="pos-debit-ref"
										type="text"
										bind:value={$paymentRef}
										placeholder="Contoh: EDC BCA / BRI / Mandiri..."
										class="w-full bg-white border border-blue-300 rounded-lg px-2.5 py-2 text-xs font-mono outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15 text-slate-900"
									/>
								</div>
								<p class="text-[10px] text-blue-700/90 leading-snug">
									Setelah gesek kartu berhasil, klik <strong>BAYAR & CETAK STRUK (F12)</strong>.
								</p>
							</div>
						</div>
					{:else if $paymentMethod === 'QRIS'}
						<div class="pt-1">
							<div class="p-2.5 rounded-lg bg-orange-50/80 border border-orange-200 space-y-2">
								<div class="flex items-center justify-between text-[10px] font-mono">
									<span class="font-black text-orange-800 uppercase tracking-wide flex items-center gap-1">
										<QrCode class="w-3.5 h-3.5 text-orange-600" />
										PEMBAYARAN QRIS (PAS)
									</span>
									<span class="font-black text-orange-700">{formatCurrency(finalPayTotal)}</span>
								</div>
								<button
									type="button"
									onclick={openQRIS}
									disabled={$cart.length === 0 || finalPayTotal <= 0}
									class="w-full py-2 px-3 rounded-lg bg-orange-500 hover:bg-orange-600 disabled:opacity-45 disabled:cursor-not-allowed text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
								>
									<QrCode class="w-3.5 h-3.5" />
									<span>Tampilkan Kode QRIS (F10)</span>
								</button>
								<p class="text-[10px] text-orange-800/85 leading-snug">
									{$cart.length === 0
										? 'Tambahkan produk terlebih dahulu, lalu tampilkan QRIS atau klik Bayar (F12).'
										: 'Setelah pembeli selesai scan & transfer masuk, klik Konfirmasi atau F12.'}
								</p>
							</div>
						</div>
					{/if}
				</div>

				<!-- Checkout Button (F12) -->
				<button
					onclick={handleCheckout}
					disabled={$isProcessing || $cart.length === 0}
					class="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold py-3.5 rounded-lg shadow-sm transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 text-sm mt-auto"
				>
					<Printer class="w-4 h-4" />
					<span>{$isProcessing ? 'MEMPROSES...' : 'BAYAR & CETAK STRUK'}</span>
					<span class="bg-black/20 text-[10px] px-1.5 py-0.5 rounded font-mono ml-1">F12</span>
				</button>
			</div>
		</aside>
	</main>
</div>

<!-- Actionable Error Modal Dialog (Menggantikan Alert Browser) -->
{#if showErrorModal}
	<div class="fixed inset-0 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
		<div class="pos-panel bg-white border-red-300 w-full max-w-md p-6 space-y-4 shadow-2xl">
			<div class="flex items-start gap-3">
				<div class="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center text-red-600 shrink-0">
					<AlertTriangle class="w-6 h-6" />
				</div>
				<div class="space-y-1">
					<h3 class="font-bold text-slate-900 text-base">{errorMessage}</h3>
					<p class="text-xs text-slate-600 leading-relaxed">{errorAdvice}</p>
				</div>
			</div>

			<div class="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
				{#if errorAdvice.includes('Produk tidak ditemukan') || errorMessage.includes('Produk tidak ditemukan')}
					<button
						onclick={() => {
							resetCart();
							void fetchCatalog({ silent: false, force: true });
							showErrorModal = false;
							barcodeInput?.focus();
						}}
						class="bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 px-4 py-2 rounded-lg font-bold text-xs transition-colors"
					>
						Bersihkan Keranjang & Muat Ulang
					</button>
				{/if}
				<button
					onclick={() => {
						showErrorModal = false;
						barcodeInput?.focus();
					}}
					class="bg-slate-900 hover:bg-slate-800 text-white px-5 py-2 rounded-lg font-bold text-xs transition-colors"
				>
					Saya Mengerti & Lanjutkan
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Modal Transaksi Berhasil & Ringkasan Kembalian Kasir -->
{#if showSuccessModal && completedTxData}
	<div class="fixed inset-0 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
		<div class="pos-panel bg-white border-emerald-300 w-full max-w-md max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-2xl">
			<div class="flex flex-col items-center justify-center text-center space-y-1">
				<div class="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-600 mb-1">
					<CheckCircle2 class="w-8 h-8" />
				</div>
				<h3 class="font-black text-slate-900 text-xl">Transaksi Berhasil!</h3>
				<p class="text-xs text-slate-500 font-mono">No. Struk: {completedTxData.receiptNumber}</p>
				<p class="text-[11px] text-emerald-700 font-medium">🖨️ Struk sedang dicetak ke printer thermal...</p>
			</div>

			<div class="bg-slate-50 border border-slate-200 p-4 rounded-lg space-y-2.5 font-mono">
				<div class="flex justify-between items-center text-xs">
					<span class="text-slate-600">Metode Pembayaran:</span>
					<span class="font-bold text-slate-900 uppercase">{completedTxData.paymentMethod || $paymentMethod}</span>
				</div>
				<div class="flex justify-between items-center text-xs">
					<span class="text-slate-600">Total Tagihan:</span>
					<span class="font-bold text-slate-900">{formatCurrency(completedTxData.total)}</span>
				</div>
				<div class="flex justify-between items-center text-xs">
					<span class="text-slate-600">Uang Diterima:</span>
					<span class="font-bold text-slate-900">{formatCurrency(completedTxData.paidAmount)}</span>
				</div>
				<div class="flex justify-between items-center pt-2 border-t border-slate-300">
					<span class="text-xs font-bold text-emerald-800">UANG KEMBALIAN:</span>
					<span class="text-2xl font-black text-emerald-600">{formatCurrency(completedTxData.changeAmount)}</span>
				</div>
			</div>

			<div class="flex gap-2 pt-1">
				<button
					type="button"
					onclick={() => triggerReceiptPrint(completedTxData?.receipt || activeReceiptData, true)}
					class="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-800 py-3 rounded-lg font-bold text-xs transition-colors flex items-center justify-center gap-2 border border-slate-300 cursor-pointer"
				>
					<Printer class="w-4 h-4 text-slate-600" /> Cetak Ulang Struk (Copy)
				</button>
				<button
					onclick={startNewTransaction}
					class="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white py-3 rounded-lg font-bold text-xs transition-colors flex items-center justify-center gap-2 shadow-sm cursor-pointer"
				>
					Transaksi Baru (Enter)
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Modal Member (F3) -->
{#if showMemberModal}
	<div class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
		<div class="pos-panel bg-white border-slate-300 w-full max-w-md max-h-[90vh] overflow-y-auto p-5 space-y-4 shadow-2xl">
			<div class="flex justify-between items-center pb-2 border-b border-slate-200">
				<h3 class="font-bold text-slate-900 text-sm flex items-center gap-2">
					<Award class="w-4 h-4 text-purple-600" />
					Member & Akumulasi Poin
				</h3>
				<button onclick={() => (showMemberModal = false)} class="text-slate-400 hover:text-slate-700">✕</button>
			</div>

			<div class="space-y-3 text-xs">
				<div>
					<label for="modal-member-phone" class="block text-slate-600 mb-1 font-mono text-[11px]">NOMOR HP MEMBER</label>
					<div class="flex gap-2">
						<input
							id="modal-member-phone"
							type="text"
							bind:value={memberPhoneInput}
							placeholder="Contoh: 081299887766"
							class="flex-1 bg-slate-50 border border-slate-300 rounded-lg p-2 outline-none focus:border-purple-600 text-slate-900 font-mono"
						/>
						<button onclick={lookupMember} class="bg-purple-600 hover:bg-purple-500 text-white px-4 rounded-lg font-bold">
							Cari
						</button>
					</div>
				</div>

				{#if currentMember}
					<div class="p-3 bg-purple-50 border border-purple-200 rounded-lg space-y-1 font-mono text-[11px]">
						<div class="flex justify-between"><span class="text-slate-600">Nama:</span><b class="text-slate-900">{currentMember.name}</b></div>
						<div class="flex justify-between"><span class="text-slate-600">Poin Aktif:</span><b class="text-emerald-700">{currentMember.points_balance} Poin</b></div>
					</div>

					<div class="space-y-1.5 pt-2 border-t border-slate-200">
						<label for="modal-points-redeem" class="block text-slate-600 text-[11px]">Tukar Poin Jadi Potongan Belanja (10 Poin = Rp 100):</label>
						<input
							id="modal-points-redeem"
							type="number"
							min="0"
							max={currentMember.points_balance}
							step="10"
							bind:value={pointsToRedeem}
							class="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-slate-900 font-mono font-bold"
						/>
						<p class="text-[11px] text-purple-800 font-mono">
							Potongan: <b>{formatCurrency(pointsToRedeem * 10)}</b>
						</p>
					</div>
				{/if}

				<div class="pt-2 flex justify-end gap-2">
					<button onclick={() => (showMemberModal = false)} class="px-3 py-1.5 border border-slate-300 rounded-lg text-slate-600 hover:bg-slate-100">
						Tutup
					</button>
					{#if currentMember}
						<button onclick={applyPointRedemption} class="bg-purple-600 hover:bg-purple-500 text-white px-4 py-1.5 rounded-lg font-bold">
							Gunakan Poin
						</button>
					{/if}
				</div>
			</div>
		</div>
	</div>
{/if}

<!-- Modal Split Payment (F4) -->
{#if showSplitModal}
	<div class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
		<div class="pos-panel bg-white border-slate-300 w-full max-w-md max-h-[90vh] overflow-y-auto p-5 space-y-4 shadow-2xl">
			<div class="flex justify-between items-center pb-2 border-b border-slate-200">
				<h3 class="font-bold text-slate-900 text-sm flex items-center gap-2">
					<Layers class="w-4 h-4 text-blue-600" />
					Split Payment (Bagi Pembayaran)
				</h3>
				<button onclick={() => (showSplitModal = false)} class="text-slate-400 hover:text-slate-700">✕</button>
			</div>

			<div class="space-y-3 text-xs">
				<div class="p-2.5 bg-slate-50 rounded-lg flex justify-between items-center border border-slate-200">
					<span class="text-slate-600 font-mono">TOTAL TAGIHAN:</span>
					<span class="text-base font-black text-slate-900 font-mono">{formatCurrency(finalPayTotal)}</span>
				</div>

				<div class="space-y-1">
					<label for="split-modal-cash" class="block text-slate-600 text-[11px] font-mono">NOMINAL TUNAI (CASH):</label>
					<input id="split-modal-cash" type="text" inputmode="numeric" value={splitCashDisplay} oninput={handleSplitCashInput} placeholder="Rp 0" class="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-slate-900 font-mono font-bold" />
				</div>

				<div class="space-y-1">
					<label for="split-modal-noncash" class="block text-slate-600 text-[11px] font-mono">NOMINAL NON-TUNAI:</label>
					<div class="flex gap-2">
						<select bind:value={splitNonCashMethod} class="bg-slate-50 border border-slate-300 rounded-lg p-2 text-slate-900 text-xs">
							<option value="QRIS">QRIS</option>
							<option value="DEBIT">Debit EDC</option>
						</select>
						<input id="split-modal-noncash" type="text" inputmode="numeric" value={splitNonCashDisplay} oninput={handleSplitNonCashInput} placeholder="Rp 0" class="flex-1 bg-slate-50 border border-slate-300 rounded-lg p-2 text-slate-900 font-mono font-bold" />
					</div>
				</div>

				<div class="pt-2 flex justify-end gap-2">
					<button onclick={() => (showSplitModal = false)} class="px-3 py-1.5 border border-slate-300 rounded-lg text-slate-600 hover:bg-slate-100">
						Batal
					</button>
					<button onclick={handleCheckout} class="bg-blue-600 hover:bg-blue-500 text-white px-4 py-1.5 rounded-lg font-bold">
						Bayar Split & Cetak
					</button>
				</div>
			</div>
		</div>
	</div>
{/if}

<!-- Modal QRIS (F10) -->
{#if showQRISModal}
	<div class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
		<div class="pos-panel bg-white border-slate-300 w-full max-w-sm max-h-[92vh] overflow-y-auto p-5 text-center space-y-3.5 shadow-2xl">
			<div class="flex justify-between items-center pb-2 border-b border-slate-200">
				<h3 class="font-bold text-slate-900 text-xs flex items-center gap-1.5">
					<QrCode class="w-4 h-4 text-orange-600" />
					Pembayaran QRIS
				</h3>
				<button onclick={closeQRISModal} class="text-slate-400 hover:text-slate-700 text-base cursor-pointer">✕</button>
			</div>

			<!-- Kartu Standar QRIS Indonesia -->
			<div class="p-4 bg-orange-50/40 border-2 border-dashed border-orange-300 rounded-xl shadow-xs mx-auto w-[280px] sm:w-[320px]">
				<div class="flex items-center justify-between pb-2 border-b border-orange-200 mb-3">
					<span class="text-[11px] font-black tracking-wider text-orange-600 font-mono">QRIS</span>
					<span class="text-[10px] font-bold text-slate-700 truncate max-w-[150px]">{storeName}</span>
				</div>
				<div class="w-full aspect-square bg-white border border-slate-300 rounded-xl flex flex-col items-center justify-center mx-auto p-1.5 shadow-inner relative overflow-hidden">
					{#if qrisQRString}
						<img
							src="https://api.qrserver.com/v1/create-qr-code/?size=400x400&data={encodeURIComponent(qrisQRString)}"
							alt="Barcode QRIS {formatCurrency(finalPayTotal)}"
							class="w-full h-full object-contain"
						/>
						<div class="absolute inset-0 flex items-center justify-center pointer-events-none">
							<div class="w-7 h-7 bg-white rounded shadow-xs border border-orange-300 flex items-center justify-center">
								<span class="text-[9px] font-black text-orange-600 font-mono">99</span>
							</div>
						</div>
					{:else}
						<QrCode class="w-24 h-24 text-slate-900 animate-pulse" />
					{/if}
				</div>
				<p class="text-[9px] font-mono font-bold text-slate-600 mt-1.5">NMID: ID1020039201920</p>
				<p class="text-[8px] font-mono text-slate-400 truncate">{qrisRefId}</p>
			</div>

			<div>
				<p class="text-[10px] text-slate-500 font-mono font-semibold">TOTAL TAGIHAN</p>
				<p class="text-2xl font-black font-mono text-emerald-700">{formatCurrency(finalPayTotal)}</p>
			</div>

			{#if isQrisSettled}
				<div class="p-2.5 bg-emerald-100 border border-emerald-300 text-emerald-800 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 animate-pulse">
					<CheckCircle2 class="w-4 h-4 text-emerald-600" /> Pembayaran Berhasil Dikonfirmasi!
				</div>
			{:else}
				<div class="space-y-2 pt-1">
					<!-- Tombol Konfirmasi Kasir (Untuk QRIS BCA / Merchant Bank / Stiker Meja) -->
					<button
						onclick={confirmManualQRISPayment}
						class="w-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold py-2.5 rounded-lg transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
					>
						<CheckCircle2 class="w-4 h-4" /> Konfirmasi Bayar & Cetak Struk
					</button>

					<!-- Tombol Konfirmasi Manual Saja -->
				</div>
			{/if}
		</div>
	</div>
{/if}

<!-- Modal Bantuan Shortcut Keyboard (F1) -->
{#if showHelpModal}
	<div class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
		<div class="pos-panel bg-white border-slate-300 w-full max-w-md max-h-[90vh] overflow-y-auto p-5 space-y-3 shadow-2xl">
			<div class="flex justify-between items-center pb-2 border-b border-slate-200">
				<h3 class="font-bold text-slate-900 text-sm flex items-center gap-2">
					<HelpCircle class="w-4 h-4 text-blue-600" />
					Daftar Shortcut Keyboard Kasir
				</h3>
				<button onclick={() => (showHelpModal = false)} class="text-slate-400 hover:text-slate-700">✕</button>
			</div>

			<div class="space-y-1.5 text-xs font-mono">
				<div class="flex justify-between py-1 border-b border-slate-100"><span class="text-slate-600">Bantuan Shortcut:</span><span class="kbd-badge">F1</span></div>
				<div class="flex justify-between py-1 border-b border-slate-100"><span class="text-slate-600">Pindai / Ketik Barcode:</span><span class="kbd-badge">F2</span></div>
				<div class="flex justify-between py-1 border-b border-slate-100"><span class="text-slate-600">Split Payment (Tunai+Non-Tunai):</span><span class="kbd-badge">F4</span></div>
				<div class="flex justify-between py-1 border-b border-slate-100"><span class="text-slate-600">Pilih Pembayaran Debit (EDC):</span><span class="kbd-badge text-blue-800 border-blue-300 bg-blue-50">F6</span></div>
				<div class="flex justify-between py-1 border-b border-slate-100"><span class="text-slate-600">Buka Katalog Cepat (Pilih Barang):</span><span class="kbd-badge text-purple-800 border-purple-300 bg-purple-50">F7</span></div>
				<div class="flex justify-between py-1 border-b border-slate-100"><span class="text-slate-600">Pilih Pembayaran Tunai:</span><span class="kbd-badge text-emerald-800 border-emerald-300 bg-emerald-50">F8</span></div>
				<div class="flex justify-between py-1 border-b border-slate-100"><span class="text-slate-600">Catat Kas Keluar Laci:</span><span class="kbd-badge">F9</span></div>
				<div class="flex justify-between py-1 border-b border-slate-100"><span class="text-slate-600">Pilih Pembayaran QRIS:</span><span class="kbd-badge text-orange-800 border-orange-300 bg-orange-50">F10</span></div>
				<div class="flex justify-between py-1 border-b border-slate-100"><span class="text-slate-600">Ganti / Tutup Shift (Z-Report):</span><span class="kbd-badge">F11</span></div>
				<div class="flex justify-between py-1"><span class="text-slate-600">Cetak Struk & Selesai:</span><span class="kbd-badge text-emerald-800 border-emerald-300 bg-emerald-50">F12</span></div>
			</div>

			<div class="pt-2 flex justify-end">
				<button onclick={() => (showHelpModal = false)} class="bg-blue-600 hover:bg-blue-500 text-white px-4 py-1.5 rounded-lg font-bold text-xs">
					Tutup
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Modal Katalog Cepat Produk (F7) -->
{#if showCatalogModal}
	<div class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-3 sm:p-4">
		<div class="pos-panel bg-white border-slate-300 w-full max-w-2xl max-h-[90vh] flex flex-col p-4 sm:p-6 space-y-3 shadow-2xl overflow-hidden">
			<div class="flex justify-between items-center pb-2 border-b border-slate-200 shrink-0 gap-2">
				<div class="flex items-center gap-2 min-w-0">
					<Package class="w-5 h-5 text-purple-600 shrink-0" />
					<h3 class="font-bold text-slate-900 text-sm sm:text-base truncate">Katalog Cepat Toko Aneka Rasa 99</h3>
					{#if isRefreshingCatalog && catalogProducts.length > 0}
						<span class="text-[10px] font-mono text-slate-500 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded shrink-0">
							Sinkron...
						</span>
					{/if}
				</div>
				<div class="flex items-center gap-2 shrink-0">
					<button
						type="button"
						onclick={() => fetchCatalog({ silent: catalogProducts.length > 0, force: true })}
						class="text-xs text-purple-700 hover:text-purple-900 bg-purple-50 hover:bg-purple-100 px-2 py-1 rounded flex items-center gap-1 font-bold cursor-pointer transition-colors"
						title="Segarkan Katalog Produk Terbaru dari Server"
					>
						<RefreshCw class="w-3.5 h-3.5 {isLoadingCatalog || isRefreshingCatalog ? 'animate-spin' : ''}" />
						<span class="hidden sm:inline">Segarkan</span>
					</button>
					<button type="button" onclick={() => { showCatalogModal = false; barcodeInput?.focus(); }} class="text-slate-400 hover:text-slate-700 text-base cursor-pointer px-1">✕</button>
				</div>
			</div>

			<!-- Search Bar -->
			<div class="relative shrink-0">
				<Search class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
				<input
					bind:this={catalogSearchInput}
					type="text"
					bind:value={catalogSearch}
					placeholder="Ketik nama makanan, kemplang, getas, atau barcode..."
					class="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs outline-none focus:border-purple-600 text-slate-900"
				/>
			</div>

			<!-- Products Grid -->
			<div class="flex-1 overflow-y-auto custom-scrollbar space-y-2 pr-1 min-h-[250px]">
				{#if isLoadingCatalog && catalogProducts.length === 0}
					<div class="py-16 text-center text-slate-400 text-xs">Memuat daftar produk...</div>
				{:else if filteredCatalog.length === 0}
					<div class="py-16 text-center text-slate-400 text-xs">Tidak ada produk yang cocok dengan kata kunci.</div>
				{:else}
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
						{#each visibleCatalogState.items as item (item.id)}
							<button
								type="button"
								onclick={() => pickCatalogItem(item)}
								class="text-left p-2.5 rounded-lg border border-slate-200 hover:border-purple-400 hover:bg-purple-50/50 transition-colors flex justify-between items-center group cursor-pointer"
							>
								<div class="min-w-0 pr-2">
									<p class="font-bold text-slate-900 text-xs group-hover:text-purple-700 truncate">{item.name}</p>
									<div class="flex items-center gap-1.5 mt-0.5 text-[10px] text-slate-500 font-mono">
										<span>{item.category_name || 'Umum'}</span>
										<span>•</span>
										<span>Stok: {item.stock}</span>
									</div>
								</div>
								<div class="text-right shrink-0">
									<p class="font-bold font-mono text-xs text-purple-700">{formatCurrency(item.price)}</p>
									<span class="text-[9px] bg-purple-100 text-purple-800 font-bold px-1.5 py-0.5 rounded font-mono mt-0.5 inline-block">+ Tambah</span>
								</div>
							</button>
						{/each}
					</div>

					{#if visibleCatalogState.hasMore}
						<div class="pt-2 pb-1 flex flex-wrap items-center justify-center gap-2">
							<button
								type="button"
								onclick={() => (catalogVisibleLimit += POS_CATALOG_LOAD_STEP)}
								class="px-3.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer transition-colors"
							>
								Muat {Math.min(POS_CATALOG_LOAD_STEP, visibleCatalogState.remainingCount)} produk lagi ({visibleCatalogState.remainingCount} tersisa)
							</button>
							<button
								type="button"
								onclick={() => (catalogVisibleLimit = filteredCatalog.length)}
								class="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 text-xs font-semibold cursor-pointer transition-colors"
							>
								Tampilkan Semua ({filteredCatalog.length})
							</button>
						</div>
					{/if}
				{/if}
			</div>

			<div class="pt-2 border-t border-slate-200 flex justify-between items-center text-xs shrink-0 gap-2">
				<span class="text-slate-500 text-[11px]">
					Menampilkan {visibleCatalogState.items.length} dari {filteredCatalog.length} produk • Klik untuk tambah ke keranjang.
				</span>
				<button type="button" onclick={() => { showCatalogModal = false; barcodeInput?.focus(); }} class="bg-slate-800 hover:bg-slate-700 text-white px-4 py-1.5 rounded-lg font-bold text-xs cursor-pointer shrink-0">
					Selesai
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Modal Scanner Kamera HP -->
{#if showCameraModal}
	<div class="fixed inset-0 bg-slate-900/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
		<div class="pos-panel bg-white border-slate-300 w-full max-w-sm p-4 space-y-3 shadow-2xl">
			<div class="flex justify-between items-center pb-2 border-b border-slate-200">
				<div class="flex items-center gap-2">
					<Camera class="w-4 h-4 text-emerald-600" />
					<h3 class="font-bold text-slate-900 text-xs">Scan Barcode Kamera HP</h3>
				</div>
				<button onclick={stopCameraScan} class="text-slate-400 hover:text-slate-700 cursor-pointer">✕</button>
			</div>

			<div class="relative bg-slate-950 rounded-lg overflow-hidden min-h-[220px] flex items-center justify-center border border-slate-700">
				<div id="camera-reader-box" class="w-full h-full"></div>
			</div>

			{#if cameraError}
				<div class="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-[11px] leading-relaxed space-y-1.5">
					<div class="font-bold flex items-center gap-1.5 text-amber-800">
						<AlertTriangle class="w-3.5 h-3.5 shrink-0" />
						<span>Akses Kamera Dibatasi Browser</span>
					</div>
					<p>{cameraError}</p>
				</div>
			{:else}
				<p class="text-[11px] text-slate-500 text-center font-mono">Arahkan kamera ke garis barcode pada kemasan barang.</p>
			{/if}

			<div class="pt-1 flex gap-2">
				<button onclick={stopCameraScan} class="flex-1 py-2 bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-700 font-bold text-xs cursor-pointer">
					Tutup
				</button>
				<button
					onclick={() => {
						stopCameraScan();
						openCatalog();
					}}
					class="flex-1 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
				>
					<Package class="w-3.5 h-3.5" /> Buka Katalog Cepat
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Modal Kas Keluar Sederhana (Kresek, Parkir, Galon, Ongkir) -->
<PosPettyCashModal
	open={showExpenseModal}
	shiftLabel={activeShiftLabel}
	entries={cashOutEntries}
	{expectedDrawerCash}
	{totalExpenses}
	isSubmitting={isSubmittingExpense}
	onClose={() => {
		showExpenseModal = false;
		barcodeInput?.focus();
	}}
	onSubmit={handleAddExpense}
	onDelete={handleDeleteExpense}
/>


<!-- Modal Buka Shift Kasir (Standar Modal Awal Rp 250.000) -->
{#if showOpeningModal}
	<div class="pos-modal-overlay fixed inset-0 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center z-[100] p-4 print:hidden">
		<div class="bg-white border border-slate-200 rounded-2xl w-full max-w-md shadow-xl flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
			<div class="p-5 border-b border-slate-200 bg-slate-50">
				<h3 class="font-black text-slate-900 text-lg flex items-center gap-2">
					<Store class="w-5 h-5 text-blue-600" />
					<span>Buka {activeShiftLabel} Kasir</span>
					<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
						{activeShiftLabel}
					</span>
				</h3>
				<p class="text-slate-500 text-xs mt-1 font-medium">Siapkan uang modal kembalian di laci (standar Rp 250.000) sebelum melayani transaksi.</p>
			</div>
			
			<div class="p-5 space-y-4">
				<div>
					<label for="pos-opening-cash" class="block text-slate-700 font-bold mb-1.5 text-xs">Modal Awal Laci ({activeShiftLabel})</label>
					<div class="relative">
						<span class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 font-bold">Rp</span>
						<input id="pos-opening-cash" type="number" bind:value={startingCash} class="w-full pl-9 pr-4 py-3 bg-slate-50 border border-slate-300 focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 rounded-xl font-mono font-bold text-lg outline-none transition-all text-slate-900" />
					</div>

					<!-- Preset Modal Awal Cepat -->
					<div class="grid grid-cols-3 gap-1.5 mt-2">
						{#each OPENING_CASH_PRESETS as opt}
							<button
								type="button"
								onclick={() => (startingCash = opt.amount)}
								class="px-2 py-1.5 rounded-lg border text-center transition-colors cursor-pointer {startingCash === opt.amount
									? 'bg-blue-50 border-blue-400 text-blue-800 font-bold'
									: 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}"
							>
								<span class="block text-[11px] font-mono font-bold">{opt.label}</span>
								<span class="block text-[9px] text-slate-500">{opt.hint}</span>
							</button>
						{/each}
					</div>
					<p class="text-[11px] text-slate-500 mt-2.5 flex items-start gap-1.5 leading-relaxed">
						<AlertCircle class="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5"/>
						<span>Jika uang receh habis di siang hari, cukup klik <strong>Ganti / Tutup Shift</strong> untuk setor laci ke owner dan reset otomatis ke <strong>Rp 250.000</strong>.</span>
					</p>
				</div>
				
				<button 
					type="button"
					onclick={handleOpenNewShift}
					class="w-full bg-blue-600 hover:bg-blue-700 text-white font-black text-sm py-3 rounded-xl transition-colors shadow-xs flex items-center justify-center gap-2 cursor-pointer active:scale-95">
					<CheckCircle2 class="w-5 h-5" /> BUKA {activeShiftLabel.toUpperCase()} SEKARANG
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Modal Ganti Shift & Tutup Kasir (Z-Report Multi-Shift • Reset Rp 250.000) -->
{#if showClosingModal}
	<div class="pos-modal-overlay fixed inset-0 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center z-50 p-3 sm:p-4 print:hidden">
		<div class="pos-panel bg-white border-slate-200 w-full max-w-2xl max-h-[92vh] overflow-y-auto p-4 sm:p-6 space-y-5 shadow-xl">
			
			<!-- Modal Header Terang -->
			<div class="flex justify-between items-center pb-3 border-b border-slate-200">
				<div class="flex items-center gap-3">
					<div class="p-2.5 bg-blue-50 text-blue-700 rounded-xl border border-blue-200">
						<ArrowRightLeft class="w-5 h-5 text-blue-600" />
					</div>
					<div>
						<h3 class="font-black text-slate-900 text-base sm:text-lg flex flex-wrap items-center gap-2">
							<span>Ganti / Tutup Shift</span>
							<span class="text-[11px] font-bold text-blue-800 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-full">
								{activeShiftLabel}
							</span>
						</h3>
						<p class="text-[11px] text-slate-500 font-mono mt-0.5">
							Akun Login: <strong class="text-slate-700">{cashierName}</strong> &bull; Dibuka {formatWibClock(shiftOpenedAt)} WIB &bull; {new Date().toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
						</p>
					</div>
				</div>
				<button type="button" onclick={() => (showClosingModal = false)} class="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl text-xl cursor-pointer transition-colors">✕</button>
			</div>

			<!-- BAGIAN UTAMA: RUMUS SEDERHANA WAJIB DI LACI (Tema Terang & Kontras Tinggi) -->
			<div class="p-4 sm:p-5 bg-slate-50 border border-slate-200 rounded-2xl space-y-4">
				
				<div class="bg-white border-2 border-slate-200 p-4 sm:p-5 rounded-xl shadow-2xs">
					<div class="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
						<div>
							<span class="text-[11px] text-slate-500 font-black block tracking-wider uppercase mb-2">
								TARGET UANG TUNAI WAJIB DI LACI ({activeShiftLabel.toUpperCase()})
							</span>
							<div class="text-xs text-slate-600 space-y-1.5 font-medium">
								<div class="flex items-center gap-2">
									<span class="w-40 text-slate-500">Modal Awal {activeShiftLabel}</span>
									<strong class="font-mono text-slate-900">{formatCurrency(startingCash)}</strong>
								</div>
								<div class="flex items-center gap-2">
									<span class="w-40 text-blue-700">(+) Penjualan Tunai</span>
									<strong class="font-mono text-blue-700">+{formatCurrency(totalCashSales)}</strong>
								</div>
								<div class="flex items-center gap-2">
									<span class="w-40 text-rose-600">(-) Kas Keluar</span>
									<strong class="font-mono text-rose-600">-{formatCurrency(totalExpenses)}</strong>
								</div>
							</div>
						</div>

						<div class="text-left sm:text-right bg-emerald-50/70 border border-emerald-200 px-4 py-3 rounded-xl shrink-0">
							<span class="block text-[10px] font-bold uppercase tracking-wider text-emerald-700">Wajib Ada di Laci</span>
							<span class="text-2xl sm:text-3xl font-black text-slate-900 font-mono tracking-tight">
								{formatCurrency(expectedDrawerCash)}
							</span>
						</div>
					</div>
				</div>

				<!-- Pengeluaran Kasir (Kas Keluar) Langsung di Modal Tutup Shift -->
				<div class="border border-amber-200 rounded-xl overflow-hidden bg-white shadow-2xs">
					<div class="p-3.5 bg-amber-50/50 flex flex-wrap items-center justify-between gap-2">
						<div class="flex items-center gap-2.5 min-w-0">
							<div class="p-1.5 bg-amber-100 text-amber-800 rounded-lg shrink-0">
								<Wallet class="w-4 h-4" />
							</div>
							<div class="min-w-0">
								<span class="text-[13px] font-bold text-slate-900 block leading-tight">
									Pengeluaran Kasir ({cashOutEntries.length} catatan)
								</span>
								<span class="text-[11px] text-slate-500 block">
									{totalExpenses > 0 ? `Total dipotong dari laci: -${formatCurrency(totalExpenses)}` : 'Belum ada pengeluaran kasir di shift ini'}
								</span>
							</div>
						</div>
						<button
							type="button"
							onclick={() => (showClosingInlineExpense = !showClosingInlineExpense)}
							class="px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer flex items-center gap-1 {showClosingInlineExpense
								? 'bg-slate-200 text-slate-800 border-slate-300 hover:bg-slate-300'
								: 'bg-amber-600 text-white border-amber-600 hover:bg-amber-700'}"
						>
							<Plus class="w-3.5 h-3.5" />
							<span>{showClosingInlineExpense ? 'Tutup Form' : 'Catat Pengeluaran'}</span>
						</button>
					</div>

					{#if showClosingInlineExpense}
						<div class="p-3.5 border-t border-amber-200/70 bg-amber-50/20 space-y-2.5">
							<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
								<div>
									<label for="closing-inline-exp-cat" class="block text-[10px] font-bold text-slate-600 mb-1 uppercase">Kategori Pengeluaran</label>
									<select
										id="closing-inline-exp-cat"
										bind:value={inlineExpCategory}
										class="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-900 outline-none focus:border-amber-500"
									>
										{#each PETTY_CASH_CATEGORIES as cat}
											<option value={cat}>{cat}</option>
										{/each}
									</select>
								</div>
								<div>
									<label for="closing-inline-exp-amt" class="block text-[10px] font-bold text-slate-600 mb-1 uppercase">Nominal (Rp)</label>
									<input
										id="closing-inline-exp-amt"
										type="number"
										min="1"
										step="100"
										bind:value={inlineExpAmount}
										placeholder="0"
										class="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg font-mono font-bold text-xs text-slate-900 outline-none focus:border-amber-500"
									/>
								</div>
							</div>
							<div class="flex flex-wrap gap-1.5">
								{#each PETTY_CASH_QUICK_AMOUNTS as quickAmt}
									<button
										type="button"
										onclick={() => (inlineExpAmount = quickAmt)}
										class="px-2 py-0.5 rounded border text-[10px] font-mono font-bold cursor-pointer transition-colors {inlineExpAmount === quickAmt
											? 'bg-amber-600 text-white border-amber-600'
											: 'bg-white border-slate-200 text-slate-700 hover:bg-amber-50'}"
									>
										{formatCurrency(quickAmt)}
									</button>
								{/each}
							</div>
							<div class="space-y-1.5">
								<label for="closing-inline-exp-notes" class="block text-[10px] font-bold text-slate-700 uppercase">
									Keterangan Pengeluaran (Untuk Apa) <span class="text-rose-600">*</span>
								</label>
								<div class="flex flex-col sm:flex-row gap-2">
									<input
										id="closing-inline-exp-notes"
										type="text"
										bind:value={inlineExpNotes}
										placeholder="Tulis bebas: beli kresek 2 pack, galon, bensin, parkir, lakban, dll..."
										class="flex-1 px-2.5 py-2 bg-white border border-amber-300 rounded-lg text-xs font-medium text-slate-900 outline-none focus:border-amber-500"
									/>
									<button
										type="button"
										disabled={isSubmittingExpense || !inlineExpAmount || inlineExpAmount <= 0 || !inlineExpNotes.trim()}
										onclick={async () => {
											if (!inlineExpAmount || inlineExpAmount <= 0 || !inlineExpNotes.trim()) return;
											await handleAddExpense({
												category: inlineExpCategory,
												amount: inlineExpAmount,
												notes: inlineExpNotes.trim(),
												cashier: trimmedClosingPersonName || undefined
											});
											inlineExpAmount = 0;
											inlineExpNotes = '';
										}}
										class="px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-45 disabled:cursor-not-allowed text-white rounded-lg font-bold text-xs shrink-0 cursor-pointer transition-colors"
									>
										Simpan (-{formatCurrency(inlineExpAmount || 0)})
									</button>
								</div>
								{#if inlineExpAmount > 0 && !inlineExpNotes.trim()}
									<p class="text-[10px] font-semibold text-amber-800">
										Isi keterangan pengeluaran (untuk apa) lalu klik tombol <strong>Simpan</strong> agar otomatis memotong laci & masuk ke BI Dashboard.
									</p>
								{:else if inlineExpAmount > 0 && inlineExpNotes.trim()}
									<p class="text-[10px] font-semibold text-amber-800">
										Klik <strong>Simpan (-{formatCurrency(inlineExpAmount)})</strong> di sebelah kanan sebelum tutup shift.
									</p>
								{/if}
							</div>
						</div>
					{/if}

					{#if cashOutEntries.length > 0}
						<div class="divide-y divide-slate-100 border-t border-slate-100 max-h-40 overflow-y-auto">
							{#each cashOutEntries as exp (exp.id)}
								<div class="px-3.5 py-2 flex items-center justify-between gap-2 text-xs bg-white">
									<div class="min-w-0">
										<span class="font-bold text-slate-900">{exp.notes || exp.category}</span>
										<span class="block text-[10px] text-slate-500">
											{exp.category} • {formatWibClock(exp.created_at)} WIB{exp.cashier ? ` • ${exp.cashier}` : ''}
										</span>
									</div>
									<div class="flex items-center gap-2 shrink-0">
										<span class="font-mono font-bold text-rose-600">-{formatCurrency(exp.amount)}</span>
										<button
											type="button"
											onclick={() => handleDeleteExpense(exp.id)}
											class="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
											title="Hapus pengeluaran"
										>
											<Trash2 class="w-3.5 h-3.5" />
										</button>
									</div>
								</div>
							{/each}
						</div>
					{/if}
				</div>

				<!-- Kalkulator Hitung Pecahan (Opsional) -->
				<div class="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-2xs">
					<button
						type="button"
						onclick={() => (showDenomCalc = !showDenomCalc)}
						class="w-full p-3.5 hover:bg-slate-50 flex items-center justify-between transition-colors cursor-pointer"
					>
						<div class="flex items-center gap-2.5">
							<div class="p-1.5 bg-emerald-100 text-emerald-800 rounded-lg">
								<Calculator class="w-4 h-4" />
							</div>
							<span class="text-[13px] font-bold text-slate-800">Kalkulator Uang Pecahan (Bantu Hitung)</span>
						</div>
						<div class="flex items-center gap-3">
							{#if calculatedDenomTotal > 0}
								<span class="px-2.5 py-0.5 bg-emerald-600 text-white rounded-md font-mono text-[11px] font-bold">
									{formatCurrency(calculatedDenomTotal)}
								</span>
							{/if}
							{#if showDenomCalc}<ChevronUp class="w-5 h-5 text-slate-400" />{:else}<ChevronDown class="w-5 h-5 text-slate-400" />{/if}
						</div>
					</button>

					{#if showDenomCalc}
						<div class="p-3.5 bg-slate-50/80 border-t border-slate-200">
							<div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
								<div class="p-2 bg-white rounded-lg border border-slate-200 space-y-1.5 shadow-2xs"><div class="flex justify-between text-[11px] font-bold"><span class="text-red-700">100.000</span><span class="text-slate-400">lbr</span></div><input type="number" min="0" bind:value={denom100k} class="w-full p-1.5 bg-slate-50 border border-slate-300 rounded focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 text-center text-sm font-mono font-bold outline-none" /></div>
								<div class="p-2 bg-white rounded-lg border border-slate-200 space-y-1.5 shadow-2xs"><div class="flex justify-between text-[11px] font-bold"><span class="text-blue-700">50.000</span><span class="text-slate-400">lbr</span></div><input type="number" min="0" bind:value={denom50k} class="w-full p-1.5 bg-slate-50 border border-slate-300 rounded focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 text-center text-sm font-mono font-bold outline-none" /></div>
								<div class="p-2 bg-white rounded-lg border border-slate-200 space-y-1.5 shadow-2xs"><div class="flex justify-between text-[11px] font-bold"><span class="text-emerald-700">20.000</span><span class="text-slate-400">lbr</span></div><input type="number" min="0" bind:value={denom20k} class="w-full p-1.5 bg-slate-50 border border-slate-300 rounded focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 text-center text-sm font-mono font-bold outline-none" /></div>
								<div class="p-2 bg-white rounded-lg border border-slate-200 space-y-1.5 shadow-2xs"><div class="flex justify-between text-[11px] font-bold"><span class="text-sky-700">10.000</span><span class="text-slate-400">lbr</span></div><input type="number" min="0" bind:value={denom10k} class="w-full p-1.5 bg-slate-50 border border-slate-300 rounded focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 text-center text-sm font-mono font-bold outline-none" /></div>
								<div class="p-2 bg-white rounded-lg border border-slate-200 space-y-1.5 shadow-2xs"><div class="flex justify-between text-[11px] font-bold"><span class="text-amber-700">5.000</span><span class="text-slate-400">lbr</span></div><input type="number" min="0" bind:value={denom5k} class="w-full p-1.5 bg-slate-50 border border-slate-300 rounded focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 text-center text-sm font-mono font-bold outline-none" /></div>
								<div class="p-2 bg-white rounded-lg border border-slate-200 space-y-1.5 shadow-2xs"><div class="flex justify-between text-[11px] font-bold"><span class="text-slate-700">2.000</span><span class="text-slate-400">lbr</span></div><input type="number" min="0" bind:value={denom2k} class="w-full p-1.5 bg-slate-50 border border-slate-300 rounded focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 text-center text-sm font-mono font-bold outline-none" /></div>
								<div class="p-2 bg-white rounded-lg border border-slate-200 space-y-1.5 shadow-2xs"><div class="flex justify-between text-[11px] font-bold"><span class="text-slate-700">1.000</span><span class="text-slate-400">lbr</span></div><input type="number" min="0" bind:value={denom1k} class="w-full p-1.5 bg-slate-50 border border-slate-300 rounded focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 text-center text-sm font-mono font-bold outline-none" /></div>
								<div class="p-2 bg-white rounded-lg border border-slate-200 space-y-1.5 shadow-2xs"><div class="flex justify-between text-[11px] font-bold"><span class="text-slate-700">Koin</span><span class="text-slate-400">Total</span></div><input type="number" min="0" step="100" bind:value={denomCoins} class="w-full p-1.5 bg-slate-50 border border-slate-300 rounded focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 text-center text-sm font-mono font-bold outline-none" /></div>
							</div>
							<div class="mt-3 pt-3 border-t border-slate-200 flex justify-end gap-2.5">
								<button type="button" onclick={resetDenomCalc} class="px-4 py-1.5 bg-slate-200 text-slate-700 rounded-lg text-xs font-bold hover:bg-slate-300 transition-colors cursor-pointer">Reset</button>
								<button type="button" onclick={() => { countedPhysicalCash = calculatedDenomTotal; showDenomCalc = false; }} class="px-4 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-500 flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"><Check class="w-3.5 h-3.5" /> Salin Hasil Hitungan</button>
							</div>
						</div>
					{/if}
				</div>

				<!-- Input Utama: Total Uang Fisik Aktual -->
				<div class="pt-1">
					<label for="pos-physical-cash" class="text-[11px] font-black tracking-wider text-slate-700 flex items-center gap-2 mb-2">
						<Coins class="w-4 h-4 text-emerald-600" /> TOTAL UANG FISIK YANG ADA DI LACI SEKARANG:
					</label>
					
					<div class="flex flex-col sm:flex-row gap-2.5 items-stretch">
						<div class="relative flex-1">
							<span class="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-mono font-bold text-xl">Rp</span>
							<input
								id="pos-physical-cash"
								type="number"
								min="0"
								step="100"
								bind:value={countedPhysicalCash}
								placeholder="0"
								class="w-full pl-12 pr-4 py-3 sm:py-4 bg-white border-2 border-emerald-400 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100 rounded-xl outline-none text-slate-900 font-mono font-black text-2xl sm:text-3xl shadow-inner transition-all placeholder:text-slate-300"
							/>
						</div>
						<div class="flex gap-2 shrink-0">
							{#if countedPhysicalCash === null}
								<button type="button" onclick={() => (countedPhysicalCash = expectedDrawerCash)} class="px-5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-bold rounded-xl transition-colors shadow-sm cursor-pointer" title="Isi dengan nominal yang seharusnya">Isi Pas</button>
							{:else}
								<button type="button" onclick={() => (countedPhysicalCash = null)} class="px-5 bg-red-50 hover:bg-red-100 border border-red-200 text-red-600 text-xs font-bold rounded-xl transition-colors shadow-sm cursor-pointer">Ulang</button>
							{/if}
						</div>
					</div>

					<!-- Status Selisih Kas -->
					{#if countedPhysicalCash !== null}
						<div class="mt-3 space-y-2.5 animate-in fade-in slide-in-from-top-2 duration-200">
							{#if cashDifference === 0}
								<div class="p-3.5 bg-emerald-100 border border-emerald-400 rounded-xl text-emerald-950 flex items-center gap-3 shadow-xs">
									<CheckCircle2 class="w-7 h-7 text-emerald-600 shrink-0" />
									<div><span class="font-black text-sm block text-emerald-900 tracking-tight">STATUS: PAS (TIDAK ADA SELISIH)</span><span class="text-[11px] text-emerald-700 font-medium">Hitungan akurat 100%. Pilih Ganti Shift atau Tutup Toko di bawah.</span></div>
								</div>
							{:else if cashDifference && cashDifference > 0}
								<div class="p-3.5 bg-blue-100 border border-blue-400 rounded-xl text-blue-950 flex items-center gap-3 shadow-xs">
									<AlertCircle class="w-7 h-7 text-blue-600 shrink-0" />
									<div><span class="font-black text-sm block text-blue-900 tracking-tight">STATUS: UANG LEBIH (+{formatCurrency(cashDifference)})</span><span class="text-[11px] text-blue-800 font-medium">Uang fisik lebih banyak dari catatan. Tulis catatan singkat jika perlu.</span></div>
								</div>
							{:else if cashDifference && cashDifference < 0}
								<div class="p-3.5 bg-red-100 border border-red-400 rounded-xl text-red-950 flex items-center gap-3 shadow-xs">
									<AlertTriangle class="w-7 h-7 text-red-600 shrink-0" />
									<div><span class="font-black text-sm block text-red-900 tracking-tight">STATUS: UANG TEKOR (-{formatCurrency(Math.abs(cashDifference))})</span><span class="text-[11px] text-red-800 font-medium">Uang fisik kurang. Cek kembalian atau kas keluar yang belum dicatat.</span></div>
								</div>
							{/if}

							<!-- Panduan Setoran & Reset Laci Rp 250.000 -->
							<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
								<div class="p-3 bg-white border border-emerald-200 rounded-xl space-y-1">
									<span class="text-[10px] font-extrabold uppercase tracking-wide text-emerald-700 block">
										Panduan Ganti Shift (Reset Rp 250.000)
									</span>
									{#if handoverDeposit.ownerTopupNeeded > 0}
										<p class="font-mono font-black text-base text-amber-700">Setor Rp 0</p>
										<p class="text-[11px] text-slate-600 leading-snug">
											Fisik laci di bawah Rp 250.000. Owner tambah <strong>{formatCurrency(handoverDeposit.ownerTopupNeeded)}</strong> agar modal Shift {activeShiftNumber + 1} kembali Rp 250.000.
										</p>
									{:else}
										<p class="font-mono font-black text-base text-emerald-800">
											Setoran Bersih: {formatCurrency(handoverDeposit.ownerDepositAmount)}
										</p>
										<p class="text-[11px] text-slate-600 leading-snug">
											Serahkan semua <strong>{formatCurrency(handoverDeposit.fullDrawerCash)}</strong> ke owner lalu terima bundel receh baru <strong>Rp 250.000</strong> (atau sisakan Rp 250.000 di laci).
										</p>
									{/if}
								</div>

								<div class="p-3 bg-white border border-slate-200 rounded-xl space-y-1">
									<span class="text-[10px] font-extrabold uppercase tracking-wide text-slate-600 block">
										Panduan Tutup Toko (Malam)
									</span>
									<p class="font-mono font-black text-base text-slate-900">
										Total Laci: {formatCurrency(endOfDayDeposit.fullDrawerCash)}
									</p>
									<p class="text-[11px] text-slate-500 leading-snug">
										Seluruh uang fisik laci diamankan ke owner/brankas. Kasir siap dibuka besok pagi dengan Rp 250.000.
									</p>
								</div>
							</div>
						</div>
					{/if}
				</div>
			</div>

			<!-- Input Ringkas: Nama Petugas yang Tutup Kasir (Selalu mulai kosong setiap ganti/tutup shift) -->
			<div class="p-4 rounded-xl bg-white border-2 transition-colors shadow-2xs space-y-2 {trimmedClosingPersonName ? 'border-emerald-300' : 'border-amber-300'}">
				<div class="flex items-center justify-between gap-2">
					<label for="pos-closing-person-name" class="text-[11px] font-black tracking-wider text-slate-800 flex items-center gap-1.5 uppercase">
						<User class="w-4 h-4 text-blue-600 shrink-0" />
						<span>Nama Petugas yang Tutup Kasir / Ganti Shift</span>
					</label>
					{#if trimmedClosingPersonName}
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
							✓ Siap
						</span>
					{:else}
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
							Wajib Diisi
						</span>
					{/if}
				</div>
				<input
					id="pos-closing-person-name"
					type="text"
					bind:value={closingPersonName}
					autocomplete="off"
					placeholder="Ketik nama petugas (mis. Tetik, Nur, Revaldo)..."
					class="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 rounded-xl outline-none text-slate-900 font-bold text-sm transition-all placeholder:font-normal placeholder:text-slate-400"
				/>
			</div>

			<!-- Rincian Penjualan Shift Ini (Accordion) -->
			<details class="border border-slate-200 rounded-xl bg-slate-50 group shadow-2xs">
				<summary class="p-3.5 text-xs font-bold text-slate-700 cursor-pointer flex items-center justify-between outline-none hover:bg-slate-100 transition-colors rounded-xl">
					<span class="flex items-center gap-2.5"><FileSpreadsheet class="w-4 h-4 text-blue-600"/> Lihat Detail Omzet {activeShiftLabel} (Termasuk Non-Tunai)</span>
					<ChevronDown class="w-4 h-4 text-slate-400 group-open:rotate-180 transition-transform" />
				</summary>
				<div class="p-4 border-t border-slate-200 space-y-3 bg-white rounded-b-xl">
					<div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
						<div class="p-3 bg-slate-50 border border-slate-200 rounded-lg">
							<span class="text-[10px] text-slate-500 font-bold block uppercase tracking-wide">Total Omzet Shift</span>
							<span class="text-sm font-black text-slate-900 font-mono block mt-0.5">{formatCurrency(totalGrossSales)}</span>
							<span class="text-[10px] text-slate-500 mt-1 block">Dari {todayTransactions.length} Struk Selesai</span>
						</div>
						<div class="p-3 bg-emerald-50/70 border border-emerald-200 rounded-lg">
							<span class="text-[10px] text-emerald-700 font-bold block uppercase tracking-wide">Tunai Laci</span>
							<span class="text-sm font-black text-slate-900 font-mono block mt-0.5">{formatCurrency(totalCashSales)}</span>
							<span class="text-[10px] text-emerald-700 leading-tight block mt-1 font-medium">Masuk langsung ke laci kasir.</span>
						</div>
						<div class="p-3 bg-blue-50/80 border border-blue-200 rounded-lg">
							<span class="text-[10px] text-blue-700 font-bold block uppercase tracking-wide">Debit (EDC)</span>
							<span class="text-sm font-black text-slate-900 font-mono block mt-0.5">{formatCurrency(totalTransferSales)}</span>
							<span class="text-[10px] text-blue-700 leading-tight block mt-1 font-medium">Masuk rekening bank toko.</span>
						</div>
						<div class="p-3 bg-orange-50/80 border border-orange-200 rounded-lg">
							<span class="text-[10px] text-orange-700 font-bold block uppercase tracking-wide">QRIS</span>
							<span class="text-sm font-black text-slate-900 font-mono block mt-0.5">{formatCurrency(totalQrisSales)}</span>
							<span class="text-[10px] text-orange-700 leading-tight block mt-1 font-medium">Masuk rekening QRIS toko.</span>
						</div>
					</div>
				</div>
			</details>

			<!-- Catatan & Info Laporan WA -->
			<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<div class="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
					<label for="pos-shift-notes" class="block text-slate-700 font-bold mb-1.5 text-[11px] tracking-wide">CATATAN SHIFT (OPSIONAL):</label>
					<input id="pos-shift-notes" type="text" bind:value={shiftNotes} placeholder="Misal: Ganti shift siang, receh sudah diisi baru..." class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:border-blue-600 text-slate-900 text-xs" />
				</div>
				<div class="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
					<label for="pos-owner-wa" class="text-slate-700 font-bold mb-1.5 text-[11px] tracking-wide flex items-center gap-1.5"><MessageCircle class="w-3.5 h-3.5 text-emerald-600"/> NO. WA OWNER (LAPORAN):</label>
					<input id="pos-owner-wa" type="text" bind:value={ownerWhatsApp} oninput={(e) => { const val = (e.target as HTMLInputElement).value; if (typeof window !== 'undefined') localStorage.setItem('aneka_pos_owner_wa', val); }} placeholder="08138..." class="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 outline-none focus:border-emerald-600 text-slate-900 text-xs font-mono font-bold" />
				</div>
			</div>

			<!-- Utilitas Cetak & WA -->
			<div class="flex gap-2.5">
				<button type="button" onclick={printShiftReport} class="flex-1 py-2.5 px-3 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-colors shadow-2xs cursor-pointer">
					<Printer class="w-4 h-4" /> Cetak Rekap {activeShiftLabel} (80mm)
				</button>
				<button type="button" onclick={sendWhatsAppReport} class="flex-1 py-2.5 px-3 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-colors shadow-2xs cursor-pointer">
					<MessageCircle class="w-4 h-4" /> Kirim WA Owner
				</button>
			</div>

			<!-- Petunjuk Ringkas Jika Nama Petugas atau Fisik Laci Belum Diisi -->
			{#if !shiftCloseValidation.valid}
				<div class="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center gap-2">
					<AlertCircle class="w-4 h-4 text-amber-600 shrink-0" />
					<span>{shiftCloseValidation.helperText}</span>
				</div>
			{/if}

			<!-- 2 Pilihan Aksi Utama yang Jelas: Ganti Shift (Reset Rp 250.000) vs Tutup Toko -->
			<div class="pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
				<button
					type="button"
					disabled={isClosingShift || !shiftCloseValidation.valid}
					onclick={() => handleCloseShift('HANDOVER')}
					class="py-3.5 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl font-black text-xs sm:text-sm flex flex-col items-center justify-center gap-0.5 shadow-sm transition-all active:scale-[0.98] cursor-pointer"
				>
					<span class="flex items-center gap-1.5">
						{#if isClosingShift && closingActionMode === 'HANDOVER'}
							<RefreshCw class="w-4 h-4 animate-spin" /> MENYIMPAN {activeShiftLabel.toUpperCase()}...
						{:else}
							<ArrowRightLeft class="w-4 h-4" /> Tutup & Lanjut Shift {activeShiftNumber + 1}
						{/if}
					</span>
					<span class="text-[10px] font-semibold text-emerald-100">Arsipkan ke BI + Reset Modal Rp 250.000</span>
				</button>

				<button
					type="button"
					disabled={isClosingShift || !shiftCloseValidation.valid}
					onclick={() => handleCloseShift('END_OF_DAY')}
					class="py-3.5 px-4 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl font-black text-xs sm:text-sm flex flex-col items-center justify-center gap-0.5 shadow-sm transition-all active:scale-[0.98] cursor-pointer"
				>
					<span class="flex items-center gap-1.5">
						{#if isClosingShift && closingActionMode === 'END_OF_DAY'}
							<RefreshCw class="w-4 h-4 animate-spin" /> MENUTUP TOKO...
						{:else}
							<CheckCheck class="w-4 h-4" /> Tutup Toko (Selesai Hari Ini)
						{/if}
					</span>
					<span class="text-[10px] font-semibold text-rose-100">Khusus penutupan malam setelah toko tutup</span>
				</button>
			</div>

		</div>
	</div>
{/if}


<!-- Thermal Shift Closing Report 80mm Print Component (Hidden from screen view) -->
<div id="closing-print-area" class="{isPrintingClosing ? 'is-printing' : 'hidden'} text-black font-mono text-xs max-w-[80mm] w-[76mm] mx-auto p-1">
	<div class="text-center mb-2">
		<h2 class="font-bold text-sm uppercase">{storeName}</h2>
		<p class="text-[10px]">{storeAddress}</p>
		<p class="text-[10px]">Telp: {storePhone}</p>
		<div class="border-b border-black border-dashed my-1 pb-1 text-[10px]">
			=== REKAP {activeShiftLabel.toUpperCase()} (Z-REPORT) ===<br />
			Jam Shift: {formatWibClock(shiftOpenedAt)} → {formatWibClock(new Date().toISOString())} WIB<br />
			Tanggal: {new Date().toLocaleDateString('id-ID')}<br />
			Petugas: {trimmedClosingPersonName || '....................'}
		</div>
	</div>

	<div class="text-[10px] space-y-0.5 border-b border-black border-dashed pb-1">
		<div class="flex justify-between font-bold"><span>RINGKASAN PENJUALAN</span></div>
		<div class="flex justify-between"><span>Jumlah Transaksi:</span><span>{todayTransactions.length} struk</span></div>
		<div class="flex justify-between font-bold"><span>Total Omzet Shift:</span><span>{formatCurrency(totalGrossSales)}</span></div>
		<div class="flex justify-between"><span>• Penjualan Tunai Laci:</span><span>{formatCurrency(totalCashSales)}</span></div>
		<div class="flex justify-between"><span>• Penjualan QRIS (Bank):</span><span>{formatCurrency(totalQrisSales)}</span></div>
		<div class="flex justify-between"><span>• Penjualan Debit/Trf:</span><span>{formatCurrency(totalTransferSales)}</span></div>
	</div>

	{#if cashOutEntries.length > 0}
		<div class="text-[10px] space-y-0.5 border-b border-black border-dashed py-1">
			<div class="flex justify-between font-bold"><span>KAS KELUAR ({cashOutEntries.length})</span></div>
			{#each cashOutEntries as exp}
				<div class="flex justify-between text-[9px] gap-1">
					<span class="truncate max-w-[145px]">{formatExpenseItemLabel(exp)}</span>
					<span class="shrink-0">-{formatCurrency(exp.amount)}</span>
				</div>
			{/each}
			<div class="flex justify-between font-bold pt-0.5">
				<span>Total Kas Keluar:</span>
				<span>-{formatCurrency(totalExpenses)}</span>
			</div>
		</div>
	{/if}

	<div class="text-[10px] space-y-0.5 border-b border-black border-dashed py-1">
		<div class="flex justify-between font-bold"><span>REKONSILIASI KAS LACI</span></div>
		<div class="flex justify-between"><span>Modal Awal {activeShiftLabel}:</span><span>{formatCurrency(startingCash)}</span></div>
		<div class="flex justify-between"><span>(+) Tunai Masuk:</span><span>+{formatCurrency(totalCashSales)}</span></div>
		<div class="flex justify-between"><span>(-) Kas Keluar:</span><span>-{formatCurrency(totalExpenses)}</span></div>
		<div class="flex justify-between font-bold text-xs pt-0.5 border-t border-black border-dotted">
			<span>WAJIB DI LACI:</span>
			<span>{formatCurrency(expectedDrawerCash)}</span>
		</div>
		<div class="flex justify-between pt-0.5">
			<span>FISIK DIHITUNG:</span>
			<span>{countedPhysicalCash !== null ? formatCurrency(countedPhysicalCash) : '-'}</span>
		</div>
		<div class="flex justify-between font-bold pt-0.5">
			<span>STATUS SELISIH:</span>
			<span>
				{#if cashDifference === null}
					Belum dihitung
				{:else if cashDifference === 0}
					PAS (Rp 0)
				{:else if cashDifference > 0}
					LEBIH (+{formatCurrency(cashDifference)})
				{:else}
					TEKOR (-{formatCurrency(Math.abs(cashDifference))})
				{/if}
			</span>
		</div>
		<div class="flex justify-between pt-0.5 border-t border-black border-dotted">
			<span>Setor Bersih (Reset 250rb):</span>
			<span>{formatCurrency(handoverDeposit.ownerDepositAmount)}</span>
		</div>
	</div>

	{#if shiftNotes.trim()}
		<div class="text-[9px] border-b border-black border-dashed py-1">
			<span class="font-bold block">Catatan Kasir:</span>
			<p>{shiftNotes.trim()}</p>
		</div>
	{/if}

	<div class="text-center mt-3 text-[9px] space-y-6">
		<div class="flex justify-between text-[9px] pt-2">
			<div>
				<p>Petugas Shift,</p>
				<div class="h-8"></div>
				<p>({trimmedClosingPersonName || '....................'})</p>
			</div>
			<div>
				<p>Owner / Supervisor,</p>
				<div class="h-8"></div>
				<p>(....................)</p>
			</div>
		</div>
		<p class="text-[8px] text-slate-600">Dicetak dari POS Toko Aneka Rasa 99</p>
	</div>
</div>

<!-- Modal Pengaturan Notifikasi & Riwayat (Shopee & POS) -->
{#if showNotificationModal}
	<div class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-3 sm:p-4">
		<div class="pos-panel bg-white border-slate-300 w-full max-w-lg max-h-[92vh] overflow-y-auto p-4 sm:p-5 space-y-4 shadow-2xl">
			<!-- Header -->
			<div class="flex justify-between items-center pb-2.5 border-b border-slate-200">
				<div class="flex items-center gap-2">
					<div class="p-2 bg-blue-100 text-blue-800 rounded-lg border border-blue-300">
						<BellRing class="w-5 h-5 text-blue-600" />
					</div>
					<div>
						<h3 class="font-bold text-slate-900 text-sm sm:text-base">Pengaturan Notifikasi POS & Shopee</h3>
						<p class="text-[11px] text-slate-500 font-mono">Suara bel & pop-up transaksi serta orderan online masuk</p>
					</div>
				</div>
				<button onclick={() => (showNotificationModal = false)} class="p-1 text-slate-400 hover:text-slate-700 rounded text-base cursor-pointer">✕</button>
			</div>

			<!-- Section 1: Pengaturan Suara Bel Audio -->
			<div class="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-3 text-xs">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2">
						{#if notificationSettings.soundEnabled}
							<Volume2 class="w-4 h-4 text-emerald-600" />
						{:else}
							<VolumeX class="w-4 h-4 text-slate-400" />
						{/if}
						<div>
							<span class="font-bold text-slate-800 block">Suara Bel Alarm (Audio Chimes)</span>
							<span class="text-[11px] text-slate-500">Bunyikan nada instan saat ada transaksi atau order Shopee</span>
						</div>
					</div>
					<label class="relative inline-flex items-center cursor-pointer">
						<input
							type="checkbox"
							bind:checked={notificationSettings.soundEnabled}
							onchange={saveNotificationSettings}
							class="sr-only peer"
						/>
						<div class="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
					</label>
				</div>

				{#if notificationSettings.soundEnabled}
					<div class="space-y-1.5 pt-2 border-t border-slate-200">
						<div class="flex justify-between items-center text-[11px]">
							<span class="text-slate-600 font-medium">Volume Suara Bel:</span>
							<span class="font-bold font-mono text-slate-800">{notificationSettings.volume}%</span>
						</div>
						<input
							type="range"
							min="10"
							max="100"
							step="5"
							bind:value={notificationSettings.volume}
							onchange={saveNotificationSettings}
							class="w-full accent-emerald-600 cursor-pointer h-1.5 bg-slate-200 rounded-lg"
						/>
					</div>

					<!-- Tombol Tes Suara -->
					<div class="flex gap-2 pt-1">
						<button
							type="button"
							onclick={playTransactionSuccessSound}
							class="flex-1 py-1.5 px-2 bg-white hover:bg-emerald-50 border border-slate-300 hover:border-emerald-400 text-slate-700 hover:text-emerald-800 rounded-lg font-semibold text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
						>
							<Bell class="w-3.5 h-3.5 text-emerald-600" /> Tes Bel Kasir
						</button>
						<button
							type="button"
							onclick={playShopeeOrderSound}
							class="flex-1 py-1.5 px-2 bg-white hover:bg-orange-50 border border-slate-300 hover:border-orange-400 text-slate-700 hover:text-orange-800 rounded-lg font-semibold text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
						>
							<ShoppingBag class="w-3.5 h-3.5 text-orange-600" /> Tes Bel Shopee
						</button>
					</div>
				{/if}
			</div>

			<!-- Section 2: Pengaturan Pop-up Layar Kasir -->
			<div class="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-3 text-xs">
				<h4 class="font-bold text-slate-800 text-xs">Tampilan Pop-up di Layar Kasir:</h4>

				<!-- Toggle Transaksi Kasir -->
				<div class="flex items-center justify-between pt-1">
					<div>
						<span class="font-bold text-slate-800 block">Pop-up Transaksi Berhasil</span>
						<span class="text-[11px] text-slate-500">Munculkan kartu notifikasi saat pembayaran kasir sukses</span>
					</div>
					<label class="relative inline-flex items-center cursor-pointer">
						<input
							type="checkbox"
							bind:checked={notificationSettings.notifyTransaction}
							onchange={saveNotificationSettings}
							class="sr-only peer"
						/>
						<div class="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600"></div>
					</label>
				</div>

				<!-- Toggle Orderan Shopee -->
				<div class="flex items-center justify-between pt-2 border-t border-slate-200">
					<div>
						<span class="font-bold text-slate-800 block">Pop-up Pesanan Shopee Masuk</span>
						<span class="text-[11px] text-slate-500">Munculkan banner oranye Shopee saat ada orderan baru</span>
					</div>
					<label class="relative inline-flex items-center cursor-pointer">
						<input
							type="checkbox"
							bind:checked={notificationSettings.notifyShopee}
							onchange={saveNotificationSettings}
							class="sr-only peer"
						/>
						<div class="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-orange-500"></div>
					</label>
				</div>

				<!-- Durasi Tampil Pop-up -->
				<div class="pt-2 border-t border-slate-200 space-y-1.5">
					<span class="block text-slate-600 font-medium text-[11px]">Durasi Pop-up Tampil Otomatis:</span>
					<div class="grid grid-cols-4 gap-1.5">
						{#each [
							{ sec: 3, label: '3 Detik' },
							{ sec: 6, label: '6 Detik' },
							{ sec: 10, label: '10 Detik' },
							{ sec: 0, label: 'Manual' }
						] as dur}
							<button
								type="button"
								onclick={() => {
									notificationSettings.autoDismissSeconds = dur.sec;
									saveNotificationSettings();
								}}
								class="py-1 px-2 rounded-lg border text-center font-bold text-[11px] transition-colors cursor-pointer {notificationSettings.autoDismissSeconds === dur.sec
									? 'bg-blue-600 text-white border-blue-700'
									: 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'}"
							>
								{dur.label}
							</button>
						{/each}
					</div>
				</div>
			</div>

			<!-- Section 3: Uji Coba Simulasi Order Shopee -->
			<div class="p-3.5 bg-orange-50 border border-orange-200 rounded-xl text-xs space-y-2">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-1.5 font-bold text-orange-900">
						<Sparkles class="w-4 h-4 text-orange-600" />
						<span>Uji Coba Langsung Notifikasi Shopee</span>
					</div>
					<span class="text-[10px] bg-orange-200 text-orange-900 px-2 py-0.5 rounded font-mono font-bold">Simulasi Live</span>
				</div>
				<p class="text-[11px] text-orange-800">
					Klik tombol di bawah ini untuk mensimulasikan orderan Shopee masuk secara nyata: nada bel Shopee akan berbunyi dan pop-up banner otomatis tampil di layar kasir.
				</p>
				<button
					type="button"
					onclick={simulateShopeeOrderDirectly}
					disabled={isSimulatingShopee}
					class="w-full py-2 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer"
				>
					<ShoppingBag class="w-3.5 h-3.5" />
					{isSimulatingShopee ? 'Memproses Simulasi...' : '⚡ Kirim Simulasi Pesanan Shopee Masuk Sekarang'}
				</button>
			</div>

			<!-- Section 4: Riwayat Notifikasi Hari Ini -->
			<div class="space-y-2 text-xs pt-1">
				<div class="flex justify-between items-center">
					<span class="font-bold text-slate-800">Riwayat Notifikasi Hari Ini ({notificationHistory.length})</span>
					{#if notificationHistory.length > 0}
						<button
							type="button"
							onclick={clearNotificationHistory}
							class="text-[11px] text-red-600 hover:underline cursor-pointer"
						>
							Hapus Riwayat
						</button>
					{/if}
				</div>

				{#if notificationHistory.length === 0}
					<div class="p-4 bg-slate-50 border border-slate-200 rounded-lg text-center text-slate-500 text-xs">
						Belum ada notifikasi baru hari ini.
					</div>
				{:else}
					<div class="max-h-40 overflow-y-auto space-y-1.5 custom-scrollbar pr-1">
						{#each notificationHistory as item}
							<div class="p-2.5 rounded-lg border flex items-center justify-between text-xs {item.type === 'SHOPEE' ? 'bg-orange-50/60 border-orange-200' : 'bg-slate-50 border-slate-200'}">
								<div class="min-w-0 flex-1 pr-2">
									<div class="flex items-center gap-1.5">
										{#if item.type === 'SHOPEE'}
											<span class="px-1.5 py-0.2 bg-orange-500 text-white text-[9px] font-bold rounded">SHOPEE</span>
										{:else}
											<span class="px-1.5 py-0.2 bg-emerald-600 text-white text-[9px] font-bold rounded">KASIR</span>
										{/if}
										<span class="font-bold text-slate-900 truncate">{item.title}</span>
										<span class="text-[10px] text-slate-400 font-mono shrink-0">{item.time}</span>
									</div>
									<p class="text-[11px] text-slate-600 truncate mt-0.5">{item.message}</p>
								</div>
								{#if item.amount}
									<span class="font-mono font-bold text-slate-800 shrink-0">{formatCurrency(item.amount)}</span>
								{/if}
							</div>
						{/each}
					</div>
				{/if}
			</div>

			<!-- Footer -->
			<div class="pt-2 border-t border-slate-200 flex justify-end">
				<button
					onclick={() => (showNotificationModal = false)}
					class="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-lg transition-colors cursor-pointer"
				>
					Selesai
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Floating Real-Time Notifications (Toasts) Pojok Kanan Layar Kasir -->
<aside class="fixed bottom-4 right-4 z-50 flex flex-col gap-2.5 max-w-sm w-[92vw] sm:w-[380px] pointer-events-none" aria-live="polite" aria-atomic="true">
	{#each activeToasts as toast (toast.id)}
		<div
			class="pointer-events-auto shadow-2xl rounded-xl border p-3.5 transition-all duration-300 transform animate-in slide-in-from-bottom-5 {toast.type === 'SHOPEE'
				? 'bg-gradient-to-r from-orange-500 to-amber-500 text-white border-orange-300'
				: 'bg-white border-emerald-500 border-l-4 text-slate-900'}"
		>
			<div class="flex items-start justify-between gap-2">
				<div class="flex items-center gap-2">
					{#if toast.type === 'SHOPEE'}
						<div class="p-1.5 bg-white/20 rounded-lg text-white shrink-0">
							<ShoppingBag class="w-4 h-4 text-white" />
						</div>
					{:else}
						<div class="p-1.5 bg-emerald-100 rounded-lg text-emerald-700 shrink-0">
							<CheckCircle2 class="w-4 h-4 text-emerald-600" />
						</div>
					{/if}
					<div>
						<h4 class="font-black text-xs tracking-wide uppercase {toast.type === 'SHOPEE' ? 'text-white' : 'text-slate-900'}">
							{toast.title}
						</h4>
						<span class="text-[10px] font-mono {toast.type === 'SHOPEE' ? 'text-orange-100' : 'text-slate-500'}">
							Waktu: {toast.time} WIB
						</span>
					</div>
				</div>
				<button
					onclick={() => dismissToast(toast.id)}
					class="p-1 rounded hover:bg-black/10 text-xs {toast.type === 'SHOPEE' ? 'text-white' : 'text-slate-400 hover:text-slate-700'} cursor-pointer"
					title="Tutup notifikasi"
				>
					✕
				</button>
			</div>

			<div class="mt-2 text-xs space-y-1">
				{#if toast.type === 'SHOPEE'}
					<div class="p-2 bg-black/15 rounded-lg space-y-0.5 font-mono text-[11px]">
						<div class="flex justify-between">
							<span class="text-orange-100">No. Order:</span>
							<span class="font-bold">#{toast.orderSn}</span>
						</div>
						{#if toast.buyerUsername}
							<div class="flex justify-between">
								<span class="text-orange-100">Pembeli:</span>
								<span class="font-bold">{toast.buyerUsername}</span>
							</div>
						{/if}
						{#if toast.shippingCarrier}
							<div class="flex justify-between">
								<span class="text-orange-100">Kurir:</span>
								<span>{toast.shippingCarrier}</span>
							</div>
						{/if}
						{#if toast.amount}
							<div class="flex justify-between pt-1 border-t border-white/20 font-bold text-xs text-amber-200">
								<span>Total Pesanan:</span>
								<span>{formatCurrency(toast.amount)}</span>
							</div>
						{/if}
					</div>
					<div class="flex gap-2 pt-1">
						<a
							href="/admin/shopee"
							class="flex-1 py-1.5 bg-white text-orange-600 hover:bg-orange-50 rounded font-bold text-center text-xs shadow-xs transition-colors flex items-center justify-center gap-1 cursor-pointer"
						>
							<ExternalLink class="w-3 h-3" /> Buka Tab Shopee
						</a>
						<button
							onclick={() => dismissToast(toast.id)}
							class="px-3 py-1.5 bg-black/20 hover:bg-black/30 text-white rounded font-bold text-xs transition-colors cursor-pointer"
						>
							Tutup
						</button>
					</div>
				{:else}
					<p class="text-slate-600 text-xs">{toast.message}</p>
					{#if toast.amount}
						<div class="flex justify-between items-center pt-1 font-mono font-bold text-slate-800 text-xs">
							<span class="text-slate-500 font-sans text-[11px]">Total Transaksi:</span>
							<span class="text-emerald-700">{formatCurrency(toast.amount)}</span>
						</div>
					{/if}
				{/if}
			</div>
		</div>
	{/each}
</aside>

<!-- Modal Riwayat Struk Hari Ini (Cetak Ulang Salinan) -->
<PosTodayReceiptsModal
	open={showTodayReceiptsModal}
	loading={isLoadingTodayReceipts}
	errorMessage={todayReceiptsError}
	receipts={todayReceiptsList}
	onClose={() => {
		showTodayReceiptsModal = false;
		barcodeInput?.focus();
	}}
	onRefresh={fetchTodayReceipts}
	onPrintCopy={(rec) => triggerReceiptPrint(rec, true)}
/>

<!-- Thermal Receipt Print Component 80x80mm (Full-Width 72mm Printable Head, 1:1 Scale) -->
<div id="receipt-print-area" class="{isPrintingReceipt || (showSuccessModal && !isPrintingClosing) ? 'is-printing' : ''} hidden">
	{#if activeReceiptData || completedTxData?.receipt}
		<ThermalReceipt80mm
			receipt={(activeReceiptData || completedTxData?.receipt)!}
			store={receiptStoreMeta}
			isCopy={isReceiptCopy}
			copyPrintedAt={receiptCopyPrintedAt}
		/>
	{/if}
</div>
