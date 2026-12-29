import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, FileText, Loader2, Package, Printer, X } from 'lucide-react';
import {
  ActiveSession,
  AppNotification,
  CashTransaction,
  Customer,
  DashboardMetricOverrides,
  Expense,
  Language,
  NavTab,
  Product,
  SaleInvoice,
  SaleItem,
  Salesman,
  ShopSettings,
  StockChangeColorEntry,
  StockChangeDetail,
  StockInvoice,
  SupabaseConfig,
} from './types';
import {
  formatCount,
  formatMoney,
  formatQtyWithUnit,
  getInvoiceProductSummary,
  getTodayISO,
  roundMoney,
  roundStockQty,
  toLocalISODate,
} from './data/translations';
import {
  DEFAULT_SHOP_SETTINGS,
  SEED_CUSTOMERS,
  SEED_EXPENSES,
  SEED_INVOICES,
  SEED_PRODUCTS,
  SEED_SALESMEN,
  SEED_STOCK_INVOICES,
} from './data/seedData';
import {
  broadcastInvoiceEvent,
  clearAllSupabaseAuthStorage,
  clearSupabaseTenantCache,
  completeSaleInSupabase,
  DEFAULT_TABLE_MAPPING,
  ensureUuid,
  fastUpdateStockQty,
  fetchAllSupabaseData,
  generateUuid,
  getEnvSupabaseConfig,
  getSupabaseClient,
  hasActiveSalesmanRpcToken,
  hasPersistedSupabaseAuthToken,
  hydrateProfileAfterAuth,
  isUuid,
  loginWithSupabase,
  normalizeCashTransactionRow,
  normalizeExpenseRow,
  normalizePhoneVariants,
  normalizeProductRow,
  normalizeSaleRow,
  normalizeStockInvoiceRow,
  setResolvedBusinessId,
  signOutSupabase,
  smartDeleteProduct,
  smartUpsertRow,
  syncProductColorVariantsToSupabase,
  syncShopLogoAndSettings,
  toCustomerRow,
  toExpenseRow,
  toProductRow,
  toSaleRow,
  toSalesmanRow,
  toStockInvoiceRow,
  resetAllAccountDataInSupabase,
  updateDbCashBalanceInSupabase,
  updateSaleInSupabase,
  verifyCurrentUserPasswordOrPin,
  waitForPendingSignOut,
} from './services/supabaseService';
import { AuthView } from './components/AuthView';
import { Sidebar } from './components/Sidebar';
import { BottomNav } from './components/BottomNav';
import { TopBar } from './components/TopBar';
import { DailyReportView } from './components/DailyReportView';
import { DashboardView } from './components/DashboardView';
import { StockView } from './components/StockView';
import { PosSellView } from './components/PosSellView';
import { SalesReportView } from './components/SalesReportView';
import { MonthlySalesView } from './components/MonthlySalesView';
import { MonthlyProfitView } from './components/MonthlyProfitView';
import { MonthlyExpensesView } from './components/MonthlyExpensesView';
import { InvoicesListView } from './components/InvoicesListView';
import { StockInvoicesView } from './components/StockInvoicesView';
import { CustomersView } from './components/CustomersView';
import {
  DueListView,
  CollectDuePayload,
  PaySupplierDuePayload,
} from './components/DueListView';
import {
  SupplierDuesView,
  buildVoucherDescription,
  ParsedCashVoucher,
} from './components/SupplierDuesView';
import {
  buildCashTxExpenseDescription,
  computeCashBreakdown,
  formatExpenseDescription,
  formatExpenseTitle,
  getEffectiveSaleProfit,
  getSaleCashPaid,
  mergeCashTransactions,
  parseCashTxFromExpense,
  parseCashVoucherFromExpense,
} from './utils/cashVoucher';
import { CashAccountView } from './components/CashAccountView';
import { SalesmenView } from './components/SalesmenView';
import { NotificationsView } from './components/NotificationsView';
import { NotificationDetailModal } from './components/NotificationDetailModal';
import {
  computeFullReportSummary,
  downloadFullBusinessReportPdf,
} from './services/fullReportPdfService';
import {
  AutoReportConfig,
  DEFAULT_AUTO_REPORT_CONFIG,
  getBangladeshNowParts,
  loadAutoReportConfig,
  saveAutoReportConfig,
  shouldTriggerAutoReportNow,
  triggerBrowserNotification,
} from './utils/reportSchedule';
import { SettingsView } from './components/SettingsView';
import { AutoInstallPromptBar } from './components/DesktopInstallCard';
import { BarcodeQrView } from './components/BarcodeQrView';
import { QrScanSaleModal } from './components/QrScanSaleModal';
import { AddProductModal, ProductPaymentInfo } from './components/AddProductModal';
import { StockPurchaseModal } from './components/StockPurchaseModal';
import { InvoiceModal } from './components/InvoiceModal';
import { StockInvoiceModal } from './components/StockInvoiceModal';
import { RoleSwitchModal } from './components/RoleSwitchModal';
import { PrintFallbackModal } from './components/PrintFallbackModal';
import { ManualSaleModal } from './components/ManualSaleModal';
import { AddDueModal, NewDueInput } from './components/AddDueModal';
import { EditInvoiceModal } from './components/EditInvoiceModal';
import {
  InvoicePrintFormat,
  printSaleInvoice,
  printStockInvoice,
} from './services/printInvoiceService';
import { applyTheme, getSavedTheme, ThemeId } from './utils/theme';
import {
  canAccessTab,
  getSessionPermissions,
  resolvePermissions,
} from './utils/permissions';
import {
  adjustProductColorStocks,
  mergeProductColorImeis,
  mergeProductColorStocks,
  mergeProductSupplierMeta,
  removeProductColorImeis,
  removeProductColorStocks,
  removeProductSupplierMeta,
  saveProductColorImeis,
  saveProductColorStocks,
  saveProductSupplierMeta,
} from './utils/productDisplay';

const sortNotificationsNewestFirst = (list: AppNotification[]): AppNotification[] =>
  [...list].sort((a, b) => {
    const tb = new Date(b.timestamp).getTime();
    const ta = new Date(a.timestamp).getTime();
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });

const pickNotificationTimestamp = (sourceIso: string | undefined, nowIso: string): string => {
  if (!sourceIso) return nowIso;
  const srcMs = new Date(sourceIso).getTime();
  const nowMs = new Date(nowIso).getTime();
  if (!Number.isFinite(srcMs)) return nowIso;
  // Stamp arrival time when a newly synced notification comes from an older record (>2 min ago)
  // so newest notifications always stay at the very top and older ones at the bottom.
  if (nowMs - srcMs > 2 * 60 * 1000) return nowIso;
  return sourceIso;
};

const STORAGE_KEYS = {
  lang: 'hisabnexa_lang',
  supabase: 'hisabnexa_supabase_config',
  products: 'hisabnexa_demo_products',
  invoices: 'hisabnexa_demo_invoices',
  expenses: 'hisabnexa_demo_expenses',
  stockInvoices: 'hisabnexa_demo_stock_invoices',
  customers: 'hisabnexa_demo_customers',
  salesmen: 'hisabnexa_demo_salesmen',
  cashTx: 'hisabnexa_demo_cash_tx',
  shop: 'hisabnexa_shop_settings',
  session: 'hisabnexa_active_session',
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

interface SalesmanMetaEntry {
  active?: boolean;
  hidePhone?: boolean;
  permissions?: Salesman['permissions'];
}

function getSalesmanMetaKey(ownerUid?: string): string {
  return `hn_salesmen_meta_${(ownerUid || 'local').trim().toLowerCase()}`;
}

function readSalesmanMetaMap(ownerUid?: string): Record<string, SalesmanMetaEntry> {
  return readStorage<Record<string, SalesmanMetaEntry>>(getSalesmanMetaKey(ownerUid), {});
}

function saveSalesmanMetaEntry(ownerUid: string | undefined, sm: Salesman) {
  try {
    const map = readSalesmanMetaMap(ownerUid);
    map[sm.id] = {
      active: sm.active,
      hidePhone: Boolean(sm.hidePhone),
      permissions: sm.permissions,
    };
    localStorage.setItem(getSalesmanMetaKey(ownerUid), JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function removeSalesmanMetaEntry(ownerUid: string | undefined, id: string) {
  try {
    const map = readSalesmanMetaMap(ownerUid);
    if (id in map) {
      delete map[id];
      localStorage.setItem(getSalesmanMetaKey(ownerUid), JSON.stringify(map));
    }
  } catch {
    // ignore storage errors
  }
}

function buildProductStockChange(
  prev: Product,
  next: Product,
  currentCash?: number
): StockChangeDetail {
  const prevQty = roundStockQty(Number(prev.stockQty) || 0);
  const newQty = roundStockQty(Number(next.stockQty) || 0);
  const delta = roundStockQty(newQty - prevQty);

  const prevColors = prev.colorStocks || {};
  const nextColors = next.colorStocks || {};
  const colorKeyMap = new Map<string, string>();
  Object.keys(prevColors).forEach((k) => {
    const trimmed = k.trim();
    if (trimmed) colorKeyMap.set(trimmed.toLowerCase(), trimmed);
  });
  Object.keys(nextColors).forEach((k) => {
    const trimmed = k.trim();
    if (trimmed && !colorKeyMap.has(trimmed.toLowerCase())) {
      colorKeyMap.set(trimmed.toLowerCase(), trimmed);
    }
  });

  const colorChanges: StockChangeColorEntry[] = [];
  colorKeyMap.forEach((displayColor, lowKey) => {
    const pKey = Object.keys(prevColors).find((k) => k.trim().toLowerCase() === lowKey);
    const nKey = Object.keys(nextColors).find((k) => k.trim().toLowerCase() === lowKey);
    const pVal = roundStockQty(Math.max(0, Number(pKey ? prevColors[pKey] : 0) || 0));
    const nVal = roundStockQty(Math.max(0, Number(nKey ? nextColors[nKey] : 0) || 0));
    const cDelta = roundStockQty(nVal - pVal);
    if (cDelta !== 0) {
      colorChanges.push({
        color: displayColor,
        prevQty: pVal,
        newQty: nVal,
        delta: cDelta,
      });
    }
  });

  return {
    productId: next.id,
    productName: next.name,
    prevQty,
    newQty,
    delta,
    unit: next.unit || prev.unit || 'piece',
    colorChanges,
    ...(typeof currentCash === 'number' && Number.isFinite(currentCash)
      ? { currentCash: roundMoney(currentCash) }
      : {}),
  };
}

function formatStockChangeMessage(
  sc: StockChangeDetail,
  lang: Language
): string {
  const isDown = sc.delta < 0;
  const parts: string[] = [];
  if (lang === 'bn') {
    parts.push(`মোট ছিল ${formatQtyWithUnit(sc.prevQty, sc.unit, lang)}`);
    parts.push(
      isDown
        ? `কমেছে ${formatQtyWithUnit(Math.abs(sc.delta), sc.unit, lang)}`
        : `বেড়েছে ${formatQtyWithUnit(Math.abs(sc.delta), sc.unit, lang)}`
    );
    parts.push(`এখন আছে ${formatQtyWithUnit(sc.newQty, sc.unit, lang)}`);
    sc.colorChanges.forEach((cc) => {
      const cDown = cc.delta < 0;
      parts.push(
        `কালার ${cc.color}: ${formatCount(Math.abs(cc.delta), lang)} পিস ${
          cDown ? 'কমেছে' : 'বেড়েছে'
        } (${formatCount(cc.prevQty, lang)} → ${formatCount(cc.newQty, lang)})`
      );
    });
    if (typeof sc.currentCash === 'number' && Number.isFinite(sc.currentCash)) {
      parts.push(`বর্তমান ক্যাশ: ${formatMoney(sc.currentCash, lang)}`);
    }
  } else {
    parts.push(`Was ${formatQtyWithUnit(sc.prevQty, sc.unit, lang)}`);
    parts.push(
      isDown
        ? `Reduced ${formatQtyWithUnit(Math.abs(sc.delta), sc.unit, lang)}`
        : `Added ${formatQtyWithUnit(Math.abs(sc.delta), sc.unit, lang)}`
    );
    parts.push(`Left ${formatQtyWithUnit(sc.newQty, sc.unit, lang)}`);
    sc.colorChanges.forEach((cc) => {
      parts.push(
        `${cc.color}: ${cc.prevQty} → ${cc.newQty} (${cc.delta < 0 ? '-' : '+'}${Math.abs(cc.delta)})`
      );
    });
    if (typeof sc.currentCash === 'number' && Number.isFinite(sc.currentCash)) {
      parts.push(`Cash: ${formatMoney(sc.currentCash, lang)}`);
    }
  }
  return parts.join(' · ');
}

function mergeSalesmanMetaList(list: Salesman[], ownerUid?: string): Salesman[] {
  const map = readSalesmanMetaMap(ownerUid);
  return list.map((sm) => {
    const meta = map[sm.id];
    if (!meta) return sm;
    return {
      ...sm,
      active: typeof sm.active === 'boolean' ? sm.active : meta.active ?? true,
      hidePhone: typeof sm.hidePhone === 'boolean' ? sm.hidePhone : Boolean(meta.hidePhone),
      permissions:
        sm.permissions && Object.keys(sm.permissions).length > 0
          ? { ...(meta.permissions || {}), ...sm.permissions }
          : meta.permissions,
    };
  });
}

export default function App() {
  const [lang, setLang] = useState<Language>(() => readStorage<Language>(STORAGE_KEYS.lang, 'bn'));
  const [themeId, setThemeId] = useState<ThemeId>(() => getSavedTheme());
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [profitViewMode, setProfitViewMode] = useState<'profit' | 'loss'>('profit');
  const [selectedDate, setSelectedDate] = useState<string>(getTodayISO());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    applyTheme(themeId);
  }, [themeId]);

  const [supabaseConfig] = useState<SupabaseConfig>(() => getEnvSupabaseConfig());

  const [products, setProducts] = useState<Product[]>(() =>
    supabaseConfig.enabled ? [] : readStorage<Product[]>(STORAGE_KEYS.products, SEED_PRODUCTS)
  );
  const [invoices, setInvoices] = useState<SaleInvoice[]>(() =>
    supabaseConfig.enabled ? [] : readStorage<SaleInvoice[]>(STORAGE_KEYS.invoices, SEED_INVOICES)
  );
  const [expenses, setExpenses] = useState<Expense[]>(() =>
    supabaseConfig.enabled ? [] : readStorage<Expense[]>(STORAGE_KEYS.expenses, SEED_EXPENSES)
  );
  const [stockInvoices, setStockInvoices] = useState<StockInvoice[]>(() =>
    supabaseConfig.enabled
      ? []
      : readStorage<StockInvoice[]>(STORAGE_KEYS.stockInvoices, SEED_STOCK_INVOICES)
  );
  const [customers, setCustomers] = useState<Customer[]>(() =>
    supabaseConfig.enabled ? [] : readStorage<Customer[]>(STORAGE_KEYS.customers, SEED_CUSTOMERS)
  );
  const [salesmen, setSalesmen] = useState<Salesman[]>(() =>
    supabaseConfig.enabled ? [] : readStorage<Salesman[]>(STORAGE_KEYS.salesmen, SEED_SALESMEN)
  );
  const [cashTransactions, setCashTransactions] = useState<CashTransaction[]>(() =>
    supabaseConfig.enabled ? [] : readStorage<CashTransaction[]>(STORAGE_KEYS.cashTx, [])
  );
  const [dbCashBalance, setDbCashBalance] = useState<number | null>(null);
  const [metricOverrides, setMetricOverrides] = useState<DashboardMetricOverrides>({});
  const [shopSettings, setShopSettings] = useState<ShopSettings>(() =>
    supabaseConfig.enabled
      ? DEFAULT_SHOP_SETTINGS
      : readStorage<ShopSettings>(STORAGE_KEYS.shop, DEFAULT_SHOP_SETTINGS)
  );

  // Keep browser tab icon (favicon) set to the main web icon
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const appIconUrl = '/assets/aistudio/Dark_Red_Smartphone_Orbit_Icon_11ca62de.png';
    const rels = ['icon', 'shortcut icon', 'apple-touch-icon'];
    for (const rel of rels) {
      let iconLink = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
      if (!iconLink) {
        iconLink = document.createElement('link');
        iconLink.rel = rel;
        if (rel !== 'apple-touch-icon') iconLink.type = 'image/png';
        document.head.appendChild(iconLink);
      }
      iconLink.href = appIconUrl;
    }
  }, []);

  const [session, setSession] = useState<ActiveSession | null>(() => {
    const saved = readStorage<ActiveSession | null>(STORAGE_KEYS.session, null);
    if (!supabaseConfig.enabled) return saved;
    return hasPersistedSupabaseAuthToken() ? saved : null;
  });
  const [authChecking, setAuthChecking] = useState<boolean>(() => {
    if (!supabaseConfig.enabled) return false;
    const saved = readStorage<ActiveSession | null>(STORAGE_KEYS.session, null);
    if (saved && hasPersistedSupabaseAuthToken()) return false;
    return hasPersistedSupabaseAuthToken();
  });
  const sessionPermissions = useMemo(() => getSessionPermissions(session), [session]);

  useEffect(() => {
    if (!session || session.role !== 'salesman') return;
    if (!canAccessTab(activeTab, session.role, sessionPermissions)) {
      setActiveTab('dashboard');
    }
  }, [session, sessionPermissions, activeTab]);

  const isPlaceholderShopName = (raw?: string): boolean => {
    const s = (raw || '').trim().toLowerCase();
    return (
      !s ||
      s === 'shop' ||
      s === 'my shop' ||
      s === 'owner' ||
      s === 'hisabnexa' ||
      s === 'hisabnexa shop' ||
      s === 'হিসাব নেক্সা' ||
      s === 'দোকান'
    );
  };

  const effectiveShopSettings = useMemo<ShopSettings>(() => {
    const realShopName = !isPlaceholderShopName(shopSettings.shopName)
      ? shopSettings.shopName.trim()
      : !isPlaceholderShopName(session?.shopName)
      ? session!.shopName!.trim()
      : (lang === 'bn' ? 'দোকান' : 'Shop');

    const rawShopPhone = (shopSettings.phone || '').trim();
    const rawSessionShopPhone = (session?.shopPhone || '').trim();
    const rawSessionOwnerPhone = (session?.ownerPhone || '').trim();
    const rawSessionPhone = (session?.phone || '').trim();
    const realPhone =
      rawShopPhone && rawShopPhone !== '+8801634301325'
        ? rawShopPhone
        : session?.role === 'salesman'
        ? rawSessionShopPhone || rawSessionOwnerPhone || rawShopPhone
        : rawSessionPhone || rawShopPhone;

    const rawLogo = (shopSettings.logoText || '').trim();
    const realLogoText =
      !rawLogo || rawLogo.toUpperCase() === 'H' || rawLogo.toUpperCase() === 'B'
        ? (realShopName || 'S').charAt(0).toUpperCase()
        : rawLogo;

    return {
      ...shopSettings,
      shopName: realShopName,
      phone: realPhone,
      brandAppName: '',
      logoText: realLogoText,
    };
  }, [shopSettings, session, lang]);

  // Shared POS Cart & Print State
  const [posCart, setPosCart] = useState<SaleItem[]>([]);
  const [autoPrintInvoice, setAutoPrintInvoice] = useState(false);
  const [activeInvoiceFormat, setActiveInvoiceFormat] = useState<InvoicePrintFormat>('80mm');
  const [autoPrintStockInvoice, setAutoPrintStockInvoice] = useState(false);
  const [openExpenseAddOnMount, setOpenExpenseAddOnMount] = useState(false);

  // Modals
  const [addProductOpen, setAddProductOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [prefillProductCode, setPrefillProductCode] = useState<{
    code: string;
    codeType: 'barcode' | 'qr';
  } | null>(null);
  const [hubScanSaleOpen, setHubScanSaleOpen] = useState(false);
  const [stockPurchaseOpen, setStockPurchaseOpen] = useState(false);
  const [activeInvoice, setActiveInvoice] = useState<SaleInvoice | null>(null);
  const [editingInvoice, setEditingInvoice] = useState<SaleInvoice | null>(null);
  const [activeStockInvoice, setActiveStockInvoice] = useState<StockInvoice | null>(null);
  const [roleModalOpen, setRoleModalOpen] = useState(false);

  const activeInvoicePreviousDue = useMemo(() => {
    if (!activeInvoice) return 0;
    const normPhone = String(activeInvoice.customerPhone || '').replace(/\D/g, '');
    const normName = String(activeInvoice.customerName || '').trim().toLowerCase();
    const isGenericWalkIn =
      !normName || normName === 'নগদ কাস্টমার' || normName === 'walk-in customer' || normName === '-';

    const matchedCustomer = customers.find((c) => {
      if (activeInvoice.customerId && c.id === activeInvoice.customerId) return true;
      const cPhone = String(c.phone || '').replace(/\D/g, '');
      if (normPhone && normPhone.length >= 6 && cPhone === normPhone) return true;
      if (!isGenericWalkIn && !normPhone && String(c.name || '').trim().toLowerCase() === normName)
        return true;
      return false;
    });

    if (matchedCustomer) {
      return Math.max(
        0,
        roundMoney((Number(matchedCustomer.totalDue) || 0) - Math.max(0, Number(activeInvoice.dueAmount) || 0))
      );
    }

    const otherInvoicesDue = invoices.reduce((sum, inv) => {
      if (inv.id === activeInvoice.id) return sum;
      if ((Number(inv.dueAmount) || 0) <= 0) return sum;
      const sameCustId = activeInvoice.customerId && inv.customerId === activeInvoice.customerId;
      const iPhone = String(inv.customerPhone || '').replace(/\D/g, '');
      const samePhone = normPhone && normPhone.length >= 6 && iPhone === normPhone;
      const sameName =
        !isGenericWalkIn && !normPhone && String(inv.customerName || '').trim().toLowerCase() === normName;
      return sameCustId || samePhone || sameName ? sum + Math.max(0, Number(inv.dueAmount) || 0) : sum;
    }, 0);
    return roundMoney(otherInvoicesDue);
  }, [activeInvoice, customers, invoices]);
  const [manualSaleOpen, setManualSaleOpen] = useState(false);
  const [addDueOpen, setAddDueOpen] = useState(false);

  // Sync & Notification state
  const [isSyncing, setIsSyncing] = useState(false);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [topUpdateToast, setTopUpdateToast] = useState<{
    id: number;
    title: string;
    message?: string;
    tone: 'success' | 'info' | 'error';
    leaving: boolean;
  } | null>(null);
  const topToastHoldTimerRef = useRef<number | null>(null);
  const topToastExitTimerRef = useRef<number | null>(null);

  const dismissTopUpdateToast = useCallback(() => {
    if (topToastHoldTimerRef.current !== null) {
      window.clearTimeout(topToastHoldTimerRef.current);
      topToastHoldTimerRef.current = null;
    }
    if (topToastExitTimerRef.current !== null) {
      window.clearTimeout(topToastExitTimerRef.current);
      topToastExitTimerRef.current = null;
    }
    setTopUpdateToast((prev) => (prev ? { ...prev, leaving: true } : null));
    topToastExitTimerRef.current = window.setTimeout(() => {
      setTopUpdateToast(null);
      topToastExitTimerRef.current = null;
    }, 320);
  }, []);

  const triggerUpdateToast = useCallback(
    (title: string, opts?: { message?: string; tone?: 'success' | 'info' | 'error' }) => {
      if (topToastHoldTimerRef.current !== null) {
        window.clearTimeout(topToastHoldTimerRef.current);
        topToastHoldTimerRef.current = null;
      }
      if (topToastExitTimerRef.current !== null) {
        window.clearTimeout(topToastExitTimerRef.current);
        topToastExitTimerRef.current = null;
      }
      const nextId = Date.now() + Math.floor(Math.random() * 1000);
      setTopUpdateToast({
        id: nextId,
        title,
        message: opts?.message,
        tone: opts?.tone || 'success',
        leaving: false,
      });
      topToastHoldTimerRef.current = window.setTimeout(() => {
        topToastHoldTimerRef.current = null;
        setTopUpdateToast((prev) => (prev && prev.id === nextId ? { ...prev, leaving: true } : prev));
        topToastExitTimerRef.current = window.setTimeout(() => {
          setTopUpdateToast((prev) => (prev && prev.id === nextId ? null : prev));
          topToastExitTimerRef.current = null;
        }, 320);
      }, 3000);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (topToastHoldTimerRef.current !== null) window.clearTimeout(topToastHoldTimerRef.current);
      if (topToastExitTimerRef.current !== null) window.clearTimeout(topToastExitTimerRef.current);
    };
  }, []);

  const [saleToast, setSaleToast] = useState<{
    invoice: SaleInvoice;
    remainingSummary: string;
  } | null>(null);
  const [stockToast, setStockToast] = useState<{
    invoice: StockInvoice;
    summaryText: string;
  } | null>(null);
  const [stockChangeToast, setStockChangeToast] = useState<AppNotification | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notifPopup, setNotifPopup] = useState<{
    expense: Expense | null;
    notification: AppNotification | null;
    detailsLabel?: string;
    detailsTab?: NavTab;
  } | null>(null);

  const lastLocalWriteRef = useRef<number>(0);
  const seenInvoiceIdsRef = useRef<Set<string>>(new Set());
  const hasSeededInvoiceIdsRef = useRef<string | null>(null);
  const hasSeededProductsRef = useRef<string | null>(null);
  const hasSeededExpensesRef = useRef<string | null>(null);
  const hasSeededCashTxRef = useRef<string | null>(null);
  const prevProductsMapRef = useRef<Map<string, Product>>(new Map());
  const prevExpensesIdsRef = useRef<Set<string>>(new Set());
  const prevCashTxIdsRef = useRef<Set<string>>(new Set());
  const prevCashBalanceRef = useRef<number | null>(null);
  const discoveredCashTablesRef = useRef<string[]>([]);
  const latestCashStateRef = useRef<{
    invoices: SaleInvoice[];
    expenses: Expense[];
    cashTransactions: CashTransaction[];
    dbCashBalance: number | null;
  }>({ invoices: [], expenses: [], cashTransactions: [], dbCashBalance: null });
  const notificationsKeyRef = useRef<string | null>(null);
  const activeTabRef = useRef<NavTab>(activeTab);
  const activeSyncUserIdRef = useRef<string | null>(session?.userId || null);
  const liveRecordCountRef = useRef<number>(0);
  const silentTimeoutRetryUidRef = useRef<string | null>(null);
  const silentRetryTimerRef = useRef<number | null>(null);
  const syncTimerRef = useRef<number | null>(null);
  const hydratedCacheUidRef = useRef<string | null>(null);
  const authTransitionRef = useRef(false);
  const justLoggedInRef = useRef(false);
  const authRetryUidRef = useRef<string | null>(null);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);
  useEffect(() => {
    activeSyncUserIdRef.current = session?.userId || null;
  }, [session?.userId]);
  useEffect(() => {
    liveRecordCountRef.current =
      products.length +
      invoices.length +
      customers.length +
      stockInvoices.length +
      expenses.length;
  }, [products.length, invoices.length, customers.length, stockInvoices.length, expenses.length]);
  useEffect(() => {
    latestCashStateRef.current = { invoices, expenses, cashTransactions, dbCashBalance };
  }, [invoices, expenses, cashTransactions, dbCashBalance]);

  const makeStockInvoiceNo = () => {
    const d = new Date();
    const yy = String(d.getFullYear()).slice(-2);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
    return `PUR-${yy}${mm}${dd}-${rand}`;
  };

  // Persist language, config & session
  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.lang, JSON.stringify(lang));
  }, [lang]);

  useEffect(() => {
    try {
      if (session) {
        localStorage.setItem(STORAGE_KEYS.session, JSON.stringify(session));
      } else {
        localStorage.removeItem(STORAGE_KEYS.session);
      }
    } catch {
      // ignore storage errors
    }
  }, [session]);

  // Persist local state when in local demo mode
  useEffect(() => {
    if (!supabaseConfig.enabled) {
      localStorage.setItem(STORAGE_KEYS.products, JSON.stringify(products));
      localStorage.setItem(STORAGE_KEYS.invoices, JSON.stringify(invoices));
      localStorage.setItem(STORAGE_KEYS.expenses, JSON.stringify(expenses));
      localStorage.setItem(STORAGE_KEYS.stockInvoices, JSON.stringify(stockInvoices));
      localStorage.setItem(STORAGE_KEYS.customers, JSON.stringify(customers));
      localStorage.setItem(STORAGE_KEYS.salesmen, JSON.stringify(salesmen));
      localStorage.setItem(STORAGE_KEYS.cashTx, JSON.stringify(cashTransactions));
      localStorage.setItem(STORAGE_KEYS.shop, JSON.stringify(shopSettings));
    }
  }, [
    products,
    invoices,
    expenses,
    stockInvoices,
    customers,
    salesmen,
    cashTransactions,
    shopSettings,
    supabaseConfig.enabled,
  ]);

  // Per-account cash ledger persistence (isolated strictly by session.userId)
  const cashTxStorageKey = session?.userId ? `hn_cash_tx_${session.userId}` : null;
  const loadedCashKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!supabaseConfig.enabled) return;
    if (!cashTxStorageKey) {
      loadedCashKeyRef.current = null;
      return;
    }
    if (loadedCashKeyRef.current === cashTxStorageKey) return;
    loadedCashKeyRef.current = cashTxStorageKey;
    setCashTransactions(readStorage<CashTransaction[]>(cashTxStorageKey, []));
  }, [supabaseConfig.enabled, cashTxStorageKey]);

  // Per-account notifications persistence (capped at 100 entries)
  const notificationsStorageKey = `hisabnexa_notifications_${session?.userId || 'default'}`;

  useEffect(() => {
    if (notificationsKeyRef.current === notificationsStorageKey) return;
    notificationsKeyRef.current = notificationsStorageKey;
    const saved = readStorage<AppNotification[]>(notificationsStorageKey, []);
    setNotifications(
      Array.isArray(saved) ? sortNotificationsNewestFirst(saved).slice(0, 100) : []
    );
  }, [notificationsStorageKey]);

  const pushNotifications = useCallback(
    (items: AppNotification[]) => {
      if (!items.length) return;
      const autoMarkRead = activeTabRef.current === 'notifications';
      setNotifications((prev) => {
        const existingIds = new Set(prev.map((n) => n.id));
        const fresh = items
          .filter((item) => item.id && !existingIds.has(item.id))
          .map((item) => (autoMarkRead ? { ...item, read: true } : item));
        if (!fresh.length) return prev;
        const merged = sortNotificationsNewestFirst([...fresh, ...prev]).slice(0, 100);
        try {
          localStorage.setItem(notificationsStorageKey, JSON.stringify(merged));
        } catch {
          // ignore storage errors
        }
        return merged;
      });
    },
    [notificationsStorageKey]
  );

  // Daily 24-hour Full Report PDF auto-download config (per account)
  const [autoReportConfig, setAutoReportConfig] = useState<AutoReportConfig>(
    DEFAULT_AUTO_REPORT_CONFIG
  );
  const autoReportRunningRef = useRef(false);
  const autoReportRetryAfterRef = useRef(0);
  const autoReportGraceUntilRef = useRef(0);

  useEffect(() => {
    setAutoReportConfig(loadAutoReportConfig(session?.userId));
    autoReportRetryAfterRef.current = 0;
    autoReportGraceUntilRef.current = 0;
  }, [session?.userId]);

  const handleUpdateAutoReportConfig = useCallback(
    (nextCfg: AutoReportConfig) => {
      setAutoReportConfig((prev) => {
        const enabledTurnedOn = !prev.enabled && nextCfg.enabled;
        const timeChanged =
          prev.hour12 !== nextCfg.hour12 ||
          prev.minute !== nextCfg.minute ||
          prev.ampm !== nextCfg.ampm;
        const shouldRearm = enabledTurnedOn || timeChanged;
        const normalized: AutoReportConfig = shouldRearm
          ? { ...nextCfg, lastRunDateBD: '' }
          : nextCfg;
        if (shouldRearm) {
          autoReportRetryAfterRef.current = 0;
          // Give the user time to finish selecting hour/minute/AM-PM dropdowns before triggering
          autoReportGraceUntilRef.current = Date.now() + (timeChanged && !enabledTurnedOn ? 8000 : 1500);
        }
        saveAutoReportConfig(normalized, session?.userId);
        return normalized;
      });
    },
    [session?.userId]
  );

  const fullReportSummary = useMemo(
    () =>
      computeFullReportSummary({
        products,
        invoices,
        stockInvoices,
        customers,
        expenses,
        cashTransactions,
        dbCashBalance,
      }).summary,
    [products, invoices, stockInvoices, customers, expenses, cashTransactions, dbCashBalance]
  );

  const handleDownloadFullReport = useCallback(
    async (source: 'manual' | 'auto' = 'manual') => {
      if (autoReportRunningRef.current) return null;
      autoReportRunningRef.current = true;
      try {
        const res = await downloadFullBusinessReportPdf({
          lang,
          shopSettings: effectiveShopSettings,
          products,
          invoices,
          stockInvoices,
          customers,
          expenses,
          cashTransactions,
          dbCashBalance,
        });

        const bdNow = getBangladeshNowParts();
        const nowIso = new Date().toISOString();
        autoReportRetryAfterRef.current = 0;
        setAutoReportConfig((prev) => {
          const updated: AutoReportConfig = {
            ...prev,
            lastRunDateBD: source === 'auto' ? bdNow.dateStr : prev.lastRunDateBD || bdNow.dateStr,
            lastRunAt: nowIso,
            lastPageCount: res.pageCount,
          };
          saveAutoReportConfig(updated, session?.userId);
          latestReportTriggerRef.current = {
            ...latestReportTriggerRef.current,
            cfg: updated,
          };
          return updated;
        });

        const title =
          lang === 'bn'
            ? source === 'auto'
              ? 'অটো পূর্ণাঙ্গ রিপোর্ট PDF ডাউনলোড হয়েছে'
              : 'পূর্ণাঙ্গ রিপোর্ট PDF ডাউনলোড হয়েছে'
            : source === 'auto'
            ? 'Auto Full Report PDF Downloaded'
            : 'Full Report PDF Downloaded';
        const message =
          lang === 'bn'
            ? `${effectiveShopSettings.shopName} · ${formatCount(res.pageCount, lang)} পৃষ্ঠা · স্টক মূল্য: ${formatMoney(res.summary.totalStockValue, lang)} · আজকের বিক্রি: ${formatMoney(res.summary.todaySales, lang)} · খরচ: ${formatMoney(res.summary.todayExpenses, lang)}`
            : `${effectiveShopSettings.shopName} · ${res.pageCount} pages · Stock: ${formatMoney(res.summary.totalStockValue, lang)} · Today's Sales: ${formatMoney(res.summary.todaySales, lang)} · Expense: ${formatMoney(res.summary.todayExpenses, lang)}`;

        const reportNotif: AppNotification = {
          id: `daily_report:${Date.now()}`,
          type: 'daily_report',
          title,
          message,
          timestamp: nowIso,
          read: false,
          source: 'web',
        };
        pushNotifications([reportNotif]);
        setActionNotice(`${title} (${res.fileName})`);
        window.setTimeout(() => {
          setActionNotice((prev) => (prev === `${title} (${res.fileName})` ? null : prev));
        }, 5000);

        void triggerBrowserNotification(title, message);

        if (supabaseConfig.enabled && session?.userId) {
          const client = getSupabaseClient(supabaseConfig);
          if (client) {
            void broadcastInvoiceEvent(
              client,
              'daily_report_downloaded',
              {
                title,
                message,
                fileName: res.fileName,
                pageCount: res.pageCount,
                reportDate: bdNow.dateStr,
                auto: source === 'auto',
                summary: res.summary,
              },
              session.userId,
              session.businessId
            );
          }
        }

        return { pageCount: res.pageCount, fileName: res.fileName };
      } catch {
        // Retry after 60s on failure instead of locking out auto-download for the whole day
        if (source === 'auto') {
          autoReportRetryAfterRef.current = Date.now() + 60000;
        }
        setActionNotice(
          lang === 'bn'
            ? 'রিপোর্ট PDF তৈরি করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।'
            : 'Failed to generate report PDF. Please try again.'
        );
        return null;
      } finally {
        autoReportRunningRef.current = false;
      }
    },
    [
      lang,
      effectiveShopSettings,
      products,
      invoices,
      stockInvoices,
      customers,
      expenses,
      cashTransactions,
      dbCashBalance,
      session?.userId,
      session?.businessId,
      supabaseConfig,
      pushNotifications,
    ]
  );

  // Check every 5 seconds (and on tab focus/visibility) while logged in whether Bangladesh scheduled time arrived
  const latestReportTriggerRef = useRef<{
    cfg: AutoReportConfig;
    isLoading: boolean;
    download: (source?: 'manual' | 'auto') => Promise<{ pageCount: number; fileName: string } | null>;
  }>({
    cfg: DEFAULT_AUTO_REPORT_CONFIG,
    isLoading: false,
    download: handleDownloadFullReport,
  });
  useEffect(() => {
    latestReportTriggerRef.current = {
      cfg: autoReportConfig,
      isLoading: isLoadingData,
      download: handleDownloadFullReport,
    };
  }, [autoReportConfig, isLoadingData, handleDownloadFullReport]);

  useEffect(() => {
    if (!session?.userId) return;
    const checkSchedule = () => {
      const { cfg: current, isLoading, download } = latestReportTriggerRef.current;
      if (!shouldTriggerAutoReportNow(current)) return;
      if (autoReportRunningRef.current) return;
      if (Date.now() < autoReportGraceUntilRef.current) return;
      if (Date.now() < autoReportRetryAfterRef.current) return;
      if (isLoading && liveRecordCountRef.current === 0) return;
      void download('auto');
    };
    const handleVisibilityOrFocus = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        checkSchedule();
      }
    };
    const initTimer = window.setTimeout(checkSchedule, 2000);
    const intervalId = window.setInterval(checkSchedule, 5000);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [session?.userId]);

  const handleOpenNotifications = useCallback(() => {
    setNotifications((prev) => {
      if (!prev.some((n) => !n.read)) return prev;
      const next = prev.map((n) => (n.read ? n : { ...n, read: true }));
      try {
        localStorage.setItem(notificationsStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
    setActiveTab('notifications');
  }, [notificationsStorageKey]);

  const handleClearNotifications = useCallback(() => {
    setNotifications([]);
    try {
      localStorage.removeItem(notificationsStorageKey);
    } catch {
      // ignore storage errors
    }
  }, [notificationsStorageKey]);

  const unreadNotificationCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  useEffect(() => {
    if (!supabaseConfig.enabled || !cashTxStorageKey) return;
    if (loadedCashKeyRef.current !== cashTxStorageKey) return;
    try {
      localStorage.setItem(cashTxStorageKey, JSON.stringify(cashTransactions));
    } catch {
      // ignore quota error
    }
  }, [supabaseConfig.enabled, cashTxStorageKey, cashTransactions]);

  // Per-account snapshot cache (isolated strictly by session.userId, wiped on sign-out)
  // Lets returning users see their last synced data immediately while live Supabase sync completes.
  const acctCacheKey = session?.userId ? `hn_acct_cache_${session.userId}` : null;
  const hydrateAccountCache = useCallback(
    (uid: string): boolean => {
      if (!supabaseConfig.enabled || !uid) return false;
      const key = `hn_acct_cache_${uid}`;
      if (hydratedCacheUidRef.current === key && liveRecordCountRef.current > 0) return true;
      hydratedCacheUidRef.current = key;
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return false;
        const snap = JSON.parse(raw);
        if (!snap || snap.uid !== uid) return false;
        if (liveRecordCountRef.current > 0) return true;
        const pLen = Array.isArray(snap.products) ? snap.products.length : 0;
        const iLen = Array.isArray(snap.invoices) ? snap.invoices.length : 0;
        const cLen = Array.isArray(snap.customers) ? snap.customers.length : 0;
        const sLen = Array.isArray(snap.stockInvoices) ? snap.stockInvoices.length : 0;
        const eLen = Array.isArray(snap.expenses) ? snap.expenses.length : 0;
        const txLen = Array.isArray(snap.cashTransactions) ? snap.cashTransactions.length : 0;
        const total = pLen + iLen + cLen + sLen + eLen + txLen;
        if (total === 0) return false;
        // Mark cache records immediately so initial background sync doesn't blank out numbers with loading dots
        liveRecordCountRef.current = total;
        if (Array.isArray(snap.products)) {
          setProducts(
            mergeProductSupplierMeta(
              mergeProductColorImeis(mergeProductColorStocks(snap.products, uid), uid),
              uid
            )
          );
        }
        if (Array.isArray(snap.invoices)) setInvoices(snap.invoices);
        if (Array.isArray(snap.customers)) setCustomers(snap.customers);
        if (Array.isArray(snap.salesmen)) setSalesmen(mergeSalesmanMetaList(snap.salesmen, uid));
        if (Array.isArray(snap.expenses)) setExpenses(snap.expenses);
        if (Array.isArray(snap.stockInvoices)) setStockInvoices(snap.stockInvoices);
        if (Array.isArray(snap.cashTransactions)) setCashTransactions(snap.cashTransactions);
        if (typeof snap.dbCashBalance === 'number' && Number.isFinite(snap.dbCashBalance)) {
          setDbCashBalance(snap.dbCashBalance);
        }
        if (snap.shopSettings && typeof snap.shopSettings === 'object') {
          setShopSettings((prev) => ({ ...prev, ...snap.shopSettings, brandAppName: '' }));
        }
        return true;
      } catch {
        return false;
      }
    },
    [supabaseConfig.enabled]
  );

  useEffect(() => {
    if (!supabaseConfig.enabled || !acctCacheKey || !session?.userId) {
      hydratedCacheUidRef.current = null;
      return;
    }
    hydrateAccountCache(session.userId);
  }, [supabaseConfig.enabled, acctCacheKey, session?.userId, hydrateAccountCache]);

  const clearAllUserData = useCallback(() => {
    setProducts([]);
    setInvoices([]);
    setExpenses([]);
    setStockInvoices([]);
    setCustomers([]);
    setSalesmen([]);
    setCashTransactions([]);
    setDbCashBalance(null);
    setMetricOverrides({});
    hasSeededCashTxRef.current = null;
    prevCashTxIdsRef.current = new Set();
    prevCashBalanceRef.current = null;
    discoveredCashTablesRef.current = [];
    loadedCashKeyRef.current = null;
    hydratedCacheUidRef.current = null;
    silentTimeoutRetryUidRef.current = null;
    authRetryUidRef.current = null;
    liveRecordCountRef.current = 0;
    if (syncTimerRef.current) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    if (silentRetryTimerRef.current) {
      window.clearTimeout(silentRetryTimerRef.current);
      silentRetryTimerRef.current = null;
    }
    setShopSettings(DEFAULT_SHOP_SETTINGS);
    setPosCart([]);
    setActiveInvoice(null);
    setEditingInvoice(null);
    setActiveStockInvoice(null);
    setSaleToast(null);
    setStockToast(null);
    setStockChangeToast(null);
    setActionNotice(null);
    setSyncNotice(null);
    setMobileMenuOpen(false);
    setRoleModalOpen(false);
    setAddProductOpen(false);
    setEditingProduct(null);
    setStockPurchaseOpen(false);
    setManualSaleOpen(false);
    setAddDueOpen(false);
    activeSyncUserIdRef.current = null;
    seenInvoiceIdsRef.current.clear();
    hasSeededInvoiceIdsRef.current = null;
    hasSeededProductsRef.current = null;
    hasSeededExpensesRef.current = null;
    prevProductsMapRef.current.clear();
    prevExpensesIdsRef.current.clear();
    notificationsKeyRef.current = null;
    setNotifications([]);
    clearSupabaseTenantCache();
    [
      STORAGE_KEYS.products,
      STORAGE_KEYS.invoices,
      STORAGE_KEYS.expenses,
      STORAGE_KEYS.stockInvoices,
      STORAGE_KEYS.customers,
      STORAGE_KEYS.salesmen,
      STORAGE_KEYS.shop,
      STORAGE_KEYS.session,
    ].forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch {
        // ignore storage error
      }
    });
    try {
      const cacheKeys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('hn_acct_cache_')) cacheKeys.push(k);
      }
      cacheKeys.forEach((k) => localStorage.removeItem(k));
    } catch {
      // ignore storage error
    }
  }, []);

  // Verify real Supabase Auth session on mount and listen to auth state changes
  useEffect(() => {
    if (!supabaseConfig.enabled) {
      setAuthChecking(false);
      return;
    }

    const client = getSupabaseClient(supabaseConfig);
    if (!client) {
      setAuthChecking(false);
      return;
    }

    let cancelled = false;
    const m = { ...DEFAULT_TABLE_MAPPING, ...(supabaseConfig.tableMapping || {}) };

    const restoreSession = async () => {
      // Fast path: check localStorage (plus migrate any legacy sessionStorage auth token)
      const hasToken = hasPersistedSupabaseAuthToken();
      const savedSession = readStorage<ActiveSession | null>(STORAGE_KEYS.session, null);

      if (!hasToken) {
        if (!cancelled) {
          clearAllUserData();
          setSession(null);
          setAuthChecking(false);
        }
        return;
      }

      // Immediately keep the user signed in with their saved session & cached data
      // so slow internet or closing/reopening the tab never kicks them back to login.
      if (savedSession?.userId && !cancelled) {
        activeSyncUserIdRef.current = savedSession.userId;
        hydrateAccountCache(savedSession.userId);
        setSession(savedSession);
        setAuthChecking(false);
      }

      // Salesman RPC-token session stays active across tab closes without a Supabase Auth JWT
      if (savedSession?.role === 'salesman' && hasActiveSalesmanRpcToken()) {
        if (!cancelled) {
          activeSyncUserIdRef.current = savedSession.userId || null;
          if (savedSession.userId) hydrateAccountCache(savedSession.userId);
          setSession(savedSession);
          setAuthChecking(false);
        }
        return;
      }

      try {
        let timedOut = false;
        const sessionResult = await Promise.race([
          client.auth.getSession().then((res) => ({ kind: 'ok' as const, res })),
          new Promise<{ kind: 'timeout' }>((resolve) =>
            setTimeout(() => {
              timedOut = true;
              resolve({ kind: 'timeout' });
            }, 12000)
          ),
        ]);

        // Never destroy session or local data on slow network / timeout!
        if (timedOut || sessionResult.kind === 'timeout') {
          if (!cancelled) {
            if (savedSession?.userId) {
              activeSyncUserIdRef.current = savedSession.userId;
              hydrateAccountCache(savedSession.userId);
              setSession(savedSession);
            }
            setAuthChecking(false);
          }
          return;
        }

        const user = sessionResult.res?.data?.session?.user;
        if (!user) {
          // Only keep saved session if there was a transient offline/network error
          const errMsg = String(sessionResult.res?.error?.message || '').toLowerCase();
          const isNetworkErr =
            !navigator.onLine ||
            /fetch|network|timeout|aborted|load failed/.test(errMsg);
          if (savedSession && isNetworkErr) {
            if (!cancelled) {
              setSession(savedSession);
              setAuthChecking(false);
            }
            return;
          }
          if (!cancelled) {
            // Do not aggressively wipe account cache on passive restore; clear only invalid session state
            setSession(null);
            localStorage.removeItem(STORAGE_KEYS.session);
            setAuthChecking(false);
          }
          return;
        }

        const meta = user.user_metadata || {};
        const quickSession: ActiveSession =
          savedSession && savedSession.userId === user.id
            ? savedSession
            : {
                role: String(meta.role || '').toLowerCase() === 'salesman' ? 'salesman' : 'owner',
                userId: user.id,
                businessId: typeof meta.business_id === 'string' ? meta.business_id : undefined,
                displayName: String(meta.owner_name || meta.name || meta.full_name || 'Owner'),
                shopName: typeof meta.shop_name === 'string' ? meta.shop_name : undefined,
                phone: String(user.phone || meta.phone || meta.mobile || ''),
              };
        if (!cancelled) {
          activeSyncUserIdRef.current = user.id;
          const hadInstantCache = hydrateAccountCache(user.id);
          if (!hadInstantCache) {
            setIsLoadingData(true);
          }
          setSession(quickSession);
          setAuthChecking(false);
        }
        // Hydrate full profile details in the background without blocking startup
        try {
          const hydrated = await hydrateProfileAfterAuth(client, user, m, user.phone || '');
          if (!cancelled && activeSyncUserIdRef.current === user.id) {
            setSession(hydrated.session);
            if (hydrated.shopSettings) {
              setShopSettings((prev) => ({ ...prev, ...hydrated.shopSettings }));
            }
          }
        } catch {
          // keep quickSession if profile lookup fails due to slow internet
        }
      } catch {
        // Never wipe saved session or data on transient runtime/network errors
        if (!cancelled) {
          if (savedSession) {
            setSession(savedSession);
          }
          setAuthChecking(false);
        }
      }
    };

    restoreSession();

    const { data: authListener } = client.auth.onAuthStateChange((event) => {
      if (cancelled) return;
      // Ignore transient SIGNED_OUT events emitted during slow/offline token refreshes;
      // explicit user logout always runs through handleLogout().
      if (event === 'SIGNED_OUT' && authTransitionRef.current) {
        clearAllUserData();
        setSession(null);
      }
    });

    return () => {
      cancelled = true;
      authListener?.subscription?.unsubscribe();
    };
  }, [supabaseConfig, clearAllUserData, hydrateAccountCache]);

  useEffect(() => {
    if (session?.businessId) {
      setResolvedBusinessId(session.businessId);
    }
  }, [session?.businessId]);

  const syncFromSupabase = useCallback(
    async (
      cfg: SupabaseConfig = supabaseConfig,
      userIdOverride?: string,
      businessIdOverride?: string,
      options?: {
        silent?: boolean;
        showLoading?: boolean;
        notifySuccess?: boolean;
        forceRefresh?: boolean;
      }
    ) => {
      if (!cfg.enabled || !cfg.projectUrl || !cfg.publishableKey) return;
      const isSilent = Boolean(options?.silent);
      const shouldShowLoading = options?.showLoading ?? !isSilent;
      if (!isSilent) {
        setIsSyncing(true);
      }
      if (shouldShowLoading) {
        setIsLoadingData(true);
      }
      try {
        const uid = userIdOverride ?? session?.userId;
        const bizId = businessIdOverride ?? session?.businessId;
        if (!uid) {
          return;
        }
        const requestUid = uid.trim().toLowerCase();
        const data = await Promise.race([
          fetchAllSupabaseData(cfg, uid, bizId, Boolean(options?.forceRefresh)),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error(lang === 'bn' ? 'নেট ধীরগতির কারণে সিঙ্ক হতে সময় লাগছে — একটু পর আবার চেষ্টা করুন।' : 'Sync timed out. Please try again.')),
              40000
            )
          ),
        ]);
        // Discard stale response if the user logged out or switched accounts while fetching
        if (
          !activeSyncUserIdRef.current ||
          activeSyncUserIdRef.current.trim().toLowerCase() !== requestUid
        ) {
          return;
        }
        if (data.authFailed) {
          // Keep the user signed in with cached data; retry cleanly once on transient token/network hiccup
          if (authRetryUidRef.current !== requestUid) {
            authRetryUidRef.current = requestUid;
            if (silentRetryTimerRef.current) window.clearTimeout(silentRetryTimerRef.current);
            silentRetryTimerRef.current = window.setTimeout(() => {
              if (activeSyncUserIdRef.current?.trim().toLowerCase() === requestUid) {
                void syncFromSupabase(cfg, uid, bizId, {
                  silent: isSilent,
                  showLoading: liveRecordCountRef.current === 0,
                  forceRefresh: true,
                });
              }
            }, 800);
            return;
          }
          setSyncNotice(
            lang === 'bn'
              ? 'নেটওয়ার্ক ধীরগতির কারণে সাময়িকভাবে সিঙ্ক হয়নি। আপনার লগইন নিরাপদ আছে — একটু পর আবার সিঙ্ক বাটনে ক্লিক করুন।'
              : 'Sync paused due to slow network or session refresh. You are still signed in — try Sync again shortly.'
          );
          return;
        }
        authRetryUidRef.current = null;
        const failed = data.failedTables || {};
        const nextProducts = !failed.products
          ? mergeProductSupplierMeta(
              mergeProductColorImeis(mergeProductColorStocks(data.products, uid), uid),
              uid
            )
          : null;
        if (nextProducts !== null) {
          setProducts(nextProducts);
        }
        if (!failed.sales) {
          setInvoices(data.invoices);
        }
        if (!failed.customers) {
          setCustomers(data.customers);
        }
        const nextSalesmen = !failed.salesmen ? mergeSalesmanMetaList(data.salesmen, uid) : null;
        if (nextSalesmen !== null) {
          setSalesmen(nextSalesmen);
        }
        const isOutsideLocalWrite = Date.now() - lastLocalWriteRef.current > 8000;
        if (Array.isArray(data.cashTables) && data.cashTables.length > 0) {
          discoveredCashTablesRef.current = Array.from(
            new Set([...discoveredCashTablesRef.current, ...data.cashTables])
          );
        }
        const nextDbCashBal =
          typeof data.cashBalanceFromDb === 'number' && Number.isFinite(data.cashBalanceFromDb)
            ? roundMoney(data.cashBalanceFromDb)
            : null;
        if (nextDbCashBal !== null && (isOutsideLocalWrite || dbCashBalance === null)) {
          setDbCashBalance(nextDbCashBal);
        }

        let nextExpenses: Expense[] | null = null;
        const syncedCashDepositsFromExpenses: CashTransaction[] = [];
        if (!failed.expenses) {
          const rawFetchedExpenses =
            !data.missingOptionalTables.includes(cfg.tableMapping?.expenses || 'expenses') ||
            data.expenses.length > 0
              ? data.expenses
              : [];
          const regularExpenses: Expense[] = [];
          rawFetchedExpenses.forEach((ex) => {
            const parsedTx = parseCashTxFromExpense(ex);
            if (parsedTx) {
              syncedCashDepositsFromExpenses.push(parsedTx);
            } else {
              regularExpenses.push(ex);
            }
          });
          nextExpenses = regularExpenses;
          setExpenses(nextExpenses);
        }

        const remoteCashTxs = mergeCashTransactions(
          Array.isArray(data.cashTransactions) ? data.cashTransactions : [],
          syncedCashDepositsFromExpenses
        );
        if (!failed.expenses || (Array.isArray(data.cashTransactions) && data.cashTransactions.length > 0)) {
          setCashTransactions((prev) => {
            const remoteIds = new Set(remoteCashTxs.map((t) => t.id));
            // Keep local-only entries (manual cash_in, web due_collected, or very recent offline deposits)
            const localOnly = prev.filter((t) => {
              if (remoteIds.has(t.id)) return false;
              if (t.type !== 'deposit') return true;
              return Date.now() - lastLocalWriteRef.current < 5000;
            });
            return mergeCashTransactions(remoteCashTxs, localOnly);
          });
        }
        let nextStockInvoices: StockInvoice[] | null = null;
        if (!failed.stockInvoices) {
          if (
            !data.missingOptionalTables.includes(
              cfg.tableMapping?.stockInvoices || 'stock_invoices'
            ) ||
            data.stockInvoices.length > 0
          ) {
            nextStockInvoices = data.stockInvoices;
          } else {
            nextStockInvoices = [];
          }
          setStockInvoices(nextStockInvoices);
        }

        // Seed seen invoice IDs, products, and expenses on first successful sync for this user;
        // on subsequent silent/realtime polls, slide in a bottom-right toast and record notifications.
        const batchNowIso = new Date().toISOString();
        const incomingNotifications: AppNotification[] = [];

        if (hasSeededInvoiceIdsRef.current !== requestUid) {
          if (!failed.sales) {
            data.invoices.forEach((inv) => {
              if (inv.id) seenInvoiceIdsRef.current.add(`sale:${inv.id}`);
            });
          }
          if (!failed.stockInvoices && nextStockInvoices) {
            nextStockInvoices.forEach((inv) => {
              if (inv.id) seenInvoiceIdsRef.current.add(`stock:${inv.id}`);
            });
          }
          if (!failed.sales && !failed.stockInvoices) {
            hasSeededInvoiceIdsRef.current = requestUid;
          }
        } else {
          if (!failed.sales && data.invoices.length > 0) {
            const unseenSales = data.invoices.filter(
              (inv) => inv.id && !seenInvoiceIdsRef.current.has(`sale:${inv.id}`)
            );
            if (unseenSales.length > 0) {
              unseenSales.forEach((inv) => {
                seenInvoiceIdsRef.current.add(`sale:${inv.id}`);
                const s = getInvoiceProductSummary(inv, lang);
                incomingNotifications.push({
                  id: `sale:${inv.id}`,
                  type: 'sale',
                  title:
                    lang === 'bn'
                      ? `নতুন বিক্রি (${inv.invoiceNo})`
                      : `New Sale (${inv.invoiceNo})`,
                  message: `${s.title}${s.extraCount > 0 ? ` +${formatCount(s.extraCount, lang)}` : ''} · ${formatMoney(inv.grandTotal, lang)} · ${inv.customerName}`,
                  timestamp: pickNotificationTimestamp(inv.createdAt, batchNowIso),
                  read: false,
                  source: 'mobile',
                  invoiceId: inv.id,
                });
              });
              const latestSale = unseenSales[0];
              const summary = getInvoiceProductSummary(latestSale, lang);
              setSaleToast({
                invoice: latestSale,
                remainingSummary: `${summary.title}${summary.extraCount > 0 ? ` +${formatCount(summary.extraCount, lang)}` : ''} · ${latestSale.customerName}`,
              });
            }
          }
          if (!failed.stockInvoices && nextStockInvoices && nextStockInvoices.length > 0) {
            const unseenStocks = nextStockInvoices.filter(
              (inv) => inv.id && !seenInvoiceIdsRef.current.has(`stock:${inv.id}`)
            );
            if (unseenStocks.length > 0) {
              unseenStocks.forEach((inv) => {
                seenInvoiceIdsRef.current.add(`stock:${inv.id}`);
                const firstItem = inv.items[0];
                const stockMsg = firstItem
                  ? [
                      firstItem.productName,
                      formatQtyWithUnit(firstItem.qty, firstItem.unit, lang),
                      formatMoney(inv.totalAmount, lang),
                      inv.supplierName || '',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : `${formatMoney(inv.totalAmount, lang)}${inv.supplierName ? ` · ${inv.supplierName}` : ''}`;
                incomingNotifications.push({
                  id: `stock:${inv.id}`,
                  type: 'stock_invoice',
                  title:
                    lang === 'bn'
                      ? `নতুন স্টক ইনভয়েস (${inv.invoiceNo})`
                      : `New Stock Invoice (${inv.invoiceNo})`,
                  message: stockMsg,
                  timestamp: pickNotificationTimestamp(inv.createdAt, batchNowIso),
                  read: false,
                  source: 'mobile',
                  invoiceId: inv.id,
                });
              });
              const latestStock = unseenStocks[0];
              const first = latestStock.items[0];
              const summaryText = first
                ? [
                    first.productName,
                    formatQtyWithUnit(first.qty, first.unit, lang),
                    first.color ? `${lang === 'bn' ? 'কালার' : 'Color'}: ${first.color}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : latestStock.supplierName;
              setStockToast({
                invoice: latestStock,
                summaryText,
              });
            }
          }
        }

        // Pre-compute live remaining cash so stock-change notifications can include it
        const normDateEarly = (p?: string, f?: string) => {
          const raw = (p || f || '').trim();
          if (!raw) return '';
          return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : toLocalISODate(raw);
        };
        const liveCashNowForNotif =
          nextDbCashBal !== null
            ? nextDbCashBal
            : computeCashBreakdown({
                invoices: !failed.sales ? data.invoices : invoices,
                expenses: nextExpenses ?? expenses,
                cashTransactions: remoteCashTxs,
                normalizeDate: normDateEarly,
              }).net;

        // Track added/updated products from mobile app
        if (!failed.products && nextProducts !== null) {
          if (hasSeededProductsRef.current !== requestUid) {
            const seeded = new Map<string, Product>();
            nextProducts.forEach((p) => {
              if (p.id) seeded.set(p.id, p);
            });
            prevProductsMapRef.current = seeded;
            hasSeededProductsRef.current = requestUid;
          } else {
            if (isOutsideLocalWrite) {
              const prevMap = prevProductsMapRef.current;
              const nowIso = new Date().toISOString();
              nextProducts.forEach((p) => {
                if (!p.id) return;
                const prev = prevMap.get(p.id);
                if (!prev) {
                  incomingNotifications.push({
                    id: `prod_add:${p.id}:${nowIso}`,
                    type: 'product_added',
                    title:
                      lang === 'bn'
                        ? `নতুন পণ্য যোগ: ${p.name}`
                        : `Product Added: ${p.name}`,
                    message: [
                      formatQtyWithUnit(p.stockQty, p.unit, lang),
                      p.sellingPrice > 0 ? formatMoney(p.sellingPrice, lang) : '',
                      [p.ram, p.rom].filter(Boolean).join('/'),
                    ]
                      .filter(Boolean)
                      .join(' · '),
                    timestamp: pickNotificationTimestamp(p.createdAt, batchNowIso),
                    read: false,
                    source: 'mobile',
                    productId: p.id,
                  });
                } else {
                  const changes: string[] = [];
                  const qtyChanged = roundStockQty(prev.stockQty) !== roundStockQty(p.stockQty);
                  let stockChangeDetail: StockChangeDetail | undefined;
                  if (qtyChanged) {
                    stockChangeDetail = buildProductStockChange(prev, p, liveCashNowForNotif);
                    changes.push(formatStockChangeMessage(stockChangeDetail, lang));
                  }
                  if (roundMoney(prev.purchasePrice) !== roundMoney(p.purchasePrice)) {
                    changes.push(
                      lang === 'bn'
                        ? `ক্রয়: ${formatMoney(prev.purchasePrice, lang)} → ${formatMoney(p.purchasePrice, lang)}`
                        : `Buy: ${formatMoney(prev.purchasePrice, lang)} → ${formatMoney(p.purchasePrice, lang)}`
                    );
                  }
                  if (roundMoney(prev.sellingPrice) !== roundMoney(p.sellingPrice)) {
                    changes.push(
                      lang === 'bn'
                        ? `বিক্রয়: ${formatMoney(prev.sellingPrice, lang)} → ${formatMoney(p.sellingPrice, lang)}`
                        : `Sell: ${formatMoney(prev.sellingPrice, lang)} → ${formatMoney(p.sellingPrice, lang)}`
                    );
                  }
                  if ((prev.ram || '') !== (p.ram || '') || (prev.rom || '') !== (p.rom || '')) {
                    const spec = [p.ram, p.rom].filter(Boolean).join('/');
                    changes.push(spec ? `${spec}` : lang === 'bn' ? 'র‍্যাম/রোম আপডেট' : 'RAM/ROM updated');
                  }
                  if ((prev.colors || []).join(',') !== (p.colors || []).join(',')) {
                    changes.push(
                      lang === 'bn'
                        ? `কালার আপডেট (${(p.colors || []).join(', ') || '-'})`
                        : `Colors updated (${(p.colors || []).join(', ') || '-'})`
                    );
                  }
                  if (prev.name !== p.name) {
                    changes.push(lang === 'bn' ? `নাম: ${p.name}` : `Name: ${p.name}`);
                  }
                  if (changes.length > 0) {
                    const isDown = Boolean(stockChangeDetail && stockChangeDetail.delta < 0);
                    const notifObj: AppNotification = {
                      id: `prod_upd:${p.id}:${p.updatedAt || nowIso}:${prev.stockQty}->${p.stockQty}`,
                      type: qtyChanged ? 'stock_update' : 'product_updated',
                      title: qtyChanged
                        ? isDown
                          ? lang === 'bn'
                            ? `স্টক কমেছে: ${p.name}`
                            : `Stock Reduced: ${p.name}`
                          : lang === 'bn'
                          ? `স্টক বেড়েছে: ${p.name}`
                          : `Stock Added: ${p.name}`
                        : lang === 'bn'
                        ? `পণ্য পরিবর্তন: ${p.name}`
                        : `Product Updated: ${p.name}`,
                      message: changes.join(' · '),
                      timestamp: batchNowIso,
                      read: false,
                      source: 'mobile',
                      productId: p.id,
                      ...(stockChangeDetail ? { stockChange: stockChangeDetail } : {}),
                    };
                    incomingNotifications.push(notifObj);
                    if (qtyChanged && stockChangeDetail) {
                      setStockChangeToast(notifObj);
                    }
                  }
                }
              });
            }
            const nextMap = new Map<string, Product>();
            nextProducts.forEach((p) => {
              if (p.id) nextMap.set(p.id, p);
            });
            prevProductsMapRef.current = nextMap;
          }
        }

        // Track new expenses from mobile app
        if (!failed.expenses && nextExpenses !== null) {
          if (hasSeededExpensesRef.current !== requestUid) {
            const seededExp = new Set<string>();
            nextExpenses.forEach((ex) => {
              if (ex.id) seededExp.add(ex.id);
            });
            prevExpensesIdsRef.current = seededExp;
            hasSeededExpensesRef.current = requestUid;
          } else {
            if (isOutsideLocalWrite) {
              const prevExp = prevExpensesIdsRef.current;
              nextExpenses.forEach((ex) => {
                if (!ex.id || prevExp.has(ex.id)) return;
                const voucherMeta = parseCashVoucherFromExpense(ex);
                const cleanTitle = formatExpenseTitle(ex, lang);
                const cleanDesc = formatExpenseDescription(ex, lang);
                const matchedInvId = voucherMeta?.invoiceNo
                  ? nextStockInvoices?.find(
                      (si) =>
                        si.invoiceNo &&
                        si.invoiceNo.trim().toLowerCase() ===
                          voucherMeta.invoiceNo.trim().toLowerCase()
                    )?.id
                  : undefined;
                incomingNotifications.push({
                  id: `expense:${ex.id}`,
                  type: 'expense',
                  title: voucherMeta
                    ? cleanTitle
                    : lang === 'bn'
                    ? `নতুন খরচ: ${cleanTitle}`
                    : `New Expense: ${cleanTitle}`,
                  message: [
                    formatMoney(ex.amount, lang),
                    ex.expenseDate || '',
                    cleanDesc,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                  timestamp: pickNotificationTimestamp(ex.createdAt, batchNowIso),
                  read: false,
                  source: 'mobile',
                  expenseId: ex.id,
                  ...(matchedInvId ? { invoiceId: matchedInvId } : {}),
                });
              });
            }
            const nextExp = new Set<string>();
            nextExpenses.forEach((ex) => {
              if (ex.id) nextExp.add(ex.id);
            });
            prevExpensesIdsRef.current = nextExp;
          }
        }

        // Track mobile-app bank deposits / cash deductions & updated cash balance
        const normDateSafe = (p?: string, f?: string) => {
          const raw = (p || f || '').trim();
          if (!raw) return '';
          return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : toLocalISODate(raw);
        };
        const latestCashBreakdown = computeCashBreakdown({
          invoices: !failed.sales ? data.invoices : invoices,
          expenses: nextExpenses ?? expenses,
          cashTransactions: remoteCashTxs,
          normalizeDate: normDateSafe,
        });
        const effectiveLatestCash =
          nextDbCashBal !== null ? nextDbCashBal : latestCashBreakdown.net;

        if (hasSeededCashTxRef.current !== requestUid) {
          const seededTx = new Set<string>();
          remoteCashTxs.forEach((tx) => {
            if (tx.id) seededTx.add(tx.id);
          });
          prevCashTxIdsRef.current = seededTx;
          prevCashBalanceRef.current = effectiveLatestCash;
          hasSeededCashTxRef.current = requestUid;
        } else {
          const prevTxSet = prevCashTxIdsRef.current;
          const prevBal = prevCashBalanceRef.current;
          let notifiedDeposit = false;

          remoteCashTxs.forEach((tx) => {
            if (!tx.id || prevTxSet.has(tx.id)) return;
            if (seenInvoiceIdsRef.current.has(`cashtx_notif:${tx.id}`)) return;
            seenInvoiceIdsRef.current.add(`cashtx_notif:${tx.id}`);
            if (tx.type === 'deposit') {
              notifiedDeposit = true;
              incomingNotifications.push({
                id: `cashtx:${tx.id}`,
                type: 'expense',
                title:
                  lang === 'bn'
                    ? `ক্যাশ কাটা হয়েছে (${tx.method})${tx.accountName ? ` — ${tx.accountName}` : ''}`
                    : `Cash Deducted (${tx.method})${tx.accountName ? ` — ${tx.accountName}` : ''}`,
                message: [
                  lang === 'bn'
                    ? `${formatMoney(tx.amount, lang)} ক্যাশ থেকে কাটা হয়েছে`
                    : `${formatMoney(tx.amount, lang)} deducted from cash`,
                  tx.txId ? `${lang === 'bn' ? 'রসিদ' : 'Ref'}: ${tx.txId}` : '',
                  tx.note || '',
                  `${lang === 'bn' ? 'বর্তমান ক্যাশ' : 'Remaining Cash'}: ${formatMoney(effectiveLatestCash, lang)}`,
                ]
                  .filter(Boolean)
                  .join(' · '),
                timestamp: pickNotificationTimestamp(tx.createdAt, batchNowIso),
                read: false,
                source: 'mobile',
              });
            } else if (tx.type === 'cash_in') {
              incomingNotifications.push({
                id: `cashtx:${tx.id}`,
                type: 'expense',
                title:
                  lang === 'bn'
                    ? `ক্যাশ যোগ হয়েছে: ${formatMoney(tx.amount, lang)}`
                    : `Cash Added: ${formatMoney(tx.amount, lang)}`,
                message: [
                  tx.note || '',
                  `${lang === 'bn' ? 'বর্তমান ক্যাশ' : 'Current Cash'}: ${formatMoney(effectiveLatestCash, lang)}`,
                ]
                  .filter(Boolean)
                  .join(' · '),
                timestamp: pickNotificationTimestamp(tx.createdAt, batchNowIso),
                read: false,
                source: 'mobile',
              });
            }
          });

          // Also notify if DB cash balance itself dropped directly from the mobile app
          if (
            !notifiedDeposit &&
            isOutsideLocalWrite &&
            nextDbCashBal !== null &&
            prevBal !== null &&
            nextDbCashBal < prevBal - 0.01
          ) {
            const deductedAmt = roundMoney(prevBal - nextDbCashBal);
            incomingNotifications.push({
              id: `cash_drop:${Date.now()}`,
              type: 'expense',
              title:
                lang === 'bn'
                  ? `ক্যাশ আপডেট: ${formatMoney(deductedAmt, lang)} কাটা হয়েছে`
                  : `Cash Updated: ${formatMoney(deductedAmt, lang)} Deducted`,
              message:
                lang === 'bn'
                  ? `অ্যাপ থেকে ${formatMoney(deductedAmt, lang)} কাটা হয়েছে · বর্তমান ক্যাশ: ${formatMoney(nextDbCashBal, lang)}`
                  : `${formatMoney(deductedAmt, lang)} deducted from app · Current cash: ${formatMoney(nextDbCashBal, lang)}`,
              timestamp: batchNowIso,
              read: false,
              source: 'mobile',
            });
          }

          const nextTxSet = new Set<string>();
          remoteCashTxs.forEach((tx) => {
            if (tx.id) nextTxSet.add(tx.id);
          });
          prevCashTxIdsRef.current = nextTxSet;
          prevCashBalanceRef.current = effectiveLatestCash;
        }

        if (incomingNotifications.length > 0) {
          pushNotifications(incomingNotifications);
        }
        let cachedLogo = '';
        try {
          if (uid) cachedLogo = localStorage.getItem(`hn_shop_logo_${uid}`) || '';
        } catch {
          // ignore storage errors
        }
        let nextShopSnapshot: ShopSettings | null = null;
        if (data.shopSettings) {
          const syncedShopName = !isPlaceholderShopName(data.shopSettings?.shopName)
            ? data.shopSettings.shopName.trim()
            : '';
          const syncedLogo = data.shopSettings.logoUrl || cachedLogo || '';
          if (uid && data.shopSettings.logoUrl) {
            try {
              localStorage.setItem(`hn_shop_logo_${uid}`, data.shopSettings.logoUrl);
            } catch {
              // ignore storage errors
            }
          }
          setShopSettings((prev) => {
            nextShopSnapshot = {
              ...prev,
              ...data.shopSettings,
              shopName: syncedShopName || prev.shopName,
              address: data.shopSettings?.address || prev.address,
              phone: data.shopSettings?.phone || prev.phone,
              logoUrl: syncedLogo || prev.logoUrl || '',
              brandAppName: '',
            };
            return nextShopSnapshot;
          });
          const syncedShopPhone = String(data.shopSettings?.phone || '').trim();
          if (syncedShopName || syncedShopPhone) {
            setSession((prev) => {
              if (!prev) return prev;
              const nextName = syncedShopName || prev.shopName;
              const nextShopPhone = syncedShopPhone || prev.shopPhone;
              const nextOwnerPhone = prev.ownerPhone || syncedShopPhone || undefined;
              if (
                nextName === prev.shopName &&
                nextShopPhone === prev.shopPhone &&
                nextOwnerPhone === prev.ownerPhone
              ) {
                return prev;
              }
              return {
                ...prev,
                shopName: nextName,
                shopPhone: nextShopPhone,
                ownerPhone: nextOwnerPhone,
              };
            });
          }
        } else if (cachedLogo) {
          setShopSettings((prev) => (prev.logoUrl ? prev : { ...prev, logoUrl: cachedLogo }));
        }
        if (data.businessId || data.salesmanPermissions) {
          setSession((prev) => {
            if (!prev) return prev;
            const nextBiz = data.businessId || prev.businessId;
            const nextPerms =
              prev.role === 'salesman' && data.salesmanPermissions
                ? resolvePermissions('salesman', data.salesmanPermissions)
                : prev.permissions;
            if (nextBiz === prev.businessId && nextPerms === prev.permissions) return prev;
            return { ...prev, businessId: nextBiz, permissions: nextPerms };
          });
        }

        // Persist lightweight per-account snapshot strictly keyed by uid when core tables loaded cleanly
        if (uid && !failed.products && !failed.sales) {
          try {
            const payload = {
              uid,
              ts: Date.now(),
              products: nextProducts ?? [],
              invoices: data.invoices,
              customers: !failed.customers ? data.customers : undefined,
              salesmen: nextSalesmen ?? undefined,
              expenses: nextExpenses ?? undefined,
              stockInvoices: nextStockInvoices ?? undefined,
              cashTransactions: remoteCashTxs.length > 0 ? remoteCashTxs : undefined,
              dbCashBalance: nextDbCashBal ?? undefined,
              shopSettings: nextShopSnapshot ?? data.shopSettings ?? undefined,
            };
            const serialized = JSON.stringify(payload);
            if (serialized.length < 3_500_000) {
              localStorage.setItem(`hn_acct_cache_${uid}`, serialized);
            }
          } catch {
            // ignore quota errors
          }
        }

        const realWarnings = data.warnings.filter(
          (w) => !/failed to fetch|networkerror|load failed|table missing \(cached\)/i.test(w)
        );
        const totalRecords =
          data.products.length +
          data.invoices.length +
          data.customers.length +
          data.expenses.length +
          data.stockInvoices.length;
        if (totalRecords > 0 || (!failed.products && !failed.sales)) {
          liveRecordCountRef.current = totalRecords;
        }
        if (totalRecords > 0) {
          silentTimeoutRetryUidRef.current = null;
          setSyncNotice(null);
        } else if (data.needsSalesmanSqlSetup && session?.role === 'salesman') {
          setSyncNotice(
            lang === 'bn'
              ? 'সেলসম্যানের লাইভ ডাটা দেখতে ওনার অ্যাকাউন্ট থেকে "সেলসম্যান" পেজে গিয়ে এককালীন SQL সেটআপটি Supabase SQL Editor-এ রান করুন এবং আবার লগইন করুন।'
              : 'To load live shop data for salesmen, run the one-time SQL setup from the Owner account’s Salesmen page in Supabase SQL Editor, then sign in again.'
          );
        } else if (data.noAuthSession && session?.role === 'owner') {
          setSyncNotice(
            lang === 'bn'
              ? 'লগইন সেশনটি সম্পূর্ণ যাচাই হয়নি, তাই ডাটা লোড করা যায়নি। দয়া করে আবার লগইন করুন।'
              : 'Your login session could not be verified with Supabase Auth. Please sign in again.'
          );
        }
        if (!isSilent) {
          if (realWarnings.length > 0) {
            const firstWarn = realWarnings[0];
            if (/\btimeout\b/i.test(firstWarn)) {
              setSyncNotice(
                lang === 'bn'
                  ? 'নেট ধীরগতির কারণে সিঙ্ক হতে সময় লাগছে — আগের ডাটা নিরাপদ আছে। একটু পর আবার সিঙ্ক করুন।'
                  : 'Sync is taking longer due to slow network — your existing data is safe. Please try again.'
              );
            } else {
              setSyncNotice(firstWarn);
            }
          } else if (totalRecords === 0 && options?.notifySuccess) {
            const uidTag = uid.slice(0, 8);
            const bizTag = (data.businessId || bizId || '').slice(0, 8) || 'none';
            setSyncNotice(
              lang === 'bn'
                ? `এই আইডিতে কোনো ডাটা পাওয়া যায়নি (ID: ${uidTag} · Biz: ${bizTag})। আপনার টেবিল/RLS অথবা Business ID সংযোগ যাচাই করুন।`
                : `No records found for this account (ID: ${uidTag} · Biz: ${bizTag}).`
            );
          } else {
            setSyncNotice(null);
            if (options?.notifySuccess) {
              setActionNotice(
                lang === 'bn'
                  ? `সিঙ্ক সম্পন্ন! পণ্য: ${data.products.length}, বিক্রি: ${data.invoices.length}, স্টক: ${data.stockInvoices.length}, কাস্টমার: ${data.customers.length}`
                  : `Synced! Products: ${data.products.length}, Sales: ${data.invoices.length}, Stock: ${data.stockInvoices.length}, Customers: ${data.customers.length}`
              );
            }
          }
        } else if (realWarnings.length > 0 && totalRecords === 0) {
          // Surface real permission/RLS/column errors when no data could load after login
          const firstWarn = realWarnings[0];
          if (/\btimeout\b/i.test(firstWarn)) {
            if (liveRecordCountRef.current === 0) {
              if (silentTimeoutRetryUidRef.current !== requestUid) {
                silentTimeoutRetryUidRef.current = requestUid;
                if (silentRetryTimerRef.current) window.clearTimeout(silentRetryTimerRef.current);
                silentRetryTimerRef.current = window.setTimeout(() => {
                  if (activeSyncUserIdRef.current?.trim().toLowerCase() === requestUid) {
                    void syncFromSupabase(cfg, uid, bizId, { silent: true });
                  }
                }, 2000);
              } else {
                setSyncNotice(
                  lang === 'bn'
                    ? 'নেট ধীরগতির কারণে ডাটা লোড হতে সময় লাগছে। একটু পর সিঙ্ক বাটনে ক্লিক করুন।'
                    : 'Data is taking longer to load due to slow network. Please click Sync to retry.'
                );
              }
            }
          } else {
            setSyncNotice(firstWarn);
          }
        } else if (realWarnings.length === 0) {
          setSyncNotice(null);
        }
      } catch (err: any) {
        const msg = String(err?.message || '');
        if (!isSilent && !/failed to fetch|networkerror|load failed/i.test(msg)) {
          setSyncNotice(msg || 'Supabase sync error');
        }
      } finally {
        if (!isSilent) {
          setIsSyncing(false);
        }
        if (shouldShowLoading) {
          setIsLoadingData(false);
        }
      }
    },
    [supabaseConfig, session?.userId, session?.businessId, session?.role, lang, pushNotifications]
  );

  const isLoggedIn = Boolean(session);
  const sessionUserId = session?.userId;
  const sessionBusinessId = session?.businessId;

  // Auto-sync & Debounced Realtime listener when connected to Supabase
  useEffect(() => {
    if (!supabaseConfig.enabled || !isLoggedIn) return;
    const isFreshLogin = justLoggedInRef.current;
    justLoggedInRef.current = false;
    void syncFromSupabase(supabaseConfig, sessionUserId, sessionBusinessId, {
      silent: !isFreshLogin,
      showLoading: isFreshLogin || liveRecordCountRef.current === 0,
      forceRefresh: isFreshLogin,
    });

    const client = getSupabaseClient(supabaseConfig);
    if (!client) return;

    const scheduleSync = () => {
      // Avoid overwriting immediate optimistic state during an active local mutation window
      const elapsed = Date.now() - lastLocalWriteRef.current;
      const delay = elapsed < 600 ? 600 - elapsed : 120;
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = window.setTimeout(() => {
        void syncFromSupabase(supabaseConfig, sessionUserId, sessionBusinessId, { silent: true });
      }, delay);
    };

    const m = { ...DEFAULT_TABLE_MAPPING, ...(supabaseConfig.tableMapping || {}) };
    const uidFilter =
      sessionUserId && isUuid(sessionUserId) ? `user_id=eq.${sessionUserId}` : undefined;
    const bizFilter =
      sessionBusinessId && isUuid(sessionBusinessId) && sessionBusinessId !== sessionUserId
        ? `business_id=eq.${sessionBusinessId}`
        : undefined;
    const watchedTables = Array.from(
      new Set([
        m.products,
        m.sales,
        m.customers,
        m.shopSettings,
        m.expenses || 'expenses',
        m.stockInvoices || 'stock_invoices',
        'purchases',
        'stock_purchases',
        'stock_in',
        'cash_transactions',
        'cash_deposits',
        'bank_deposits',
        'cash_withdrawals',
        'cash_accounts',
        ...discoveredCashTablesRef.current,
      ])
    );
    const stockInvTableName = m.stockInvoices || 'stock_invoices';
    let channel = client.channel(`hisabnexa-live-sync-${sessionUserId || sessionBusinessId || 'anon'}`);

    const isRowForCurrentAccount = (rawRow: any): boolean => {
      if (!rawRow || typeof rawRow !== 'object' || !sessionUserId) return false;
      const targetUid = sessionUserId.trim().toLowerCase();
      const targetBiz = sessionBusinessId ? sessionBusinessId.trim().toLowerCase() : '';
      const ownerVals = [
        rawRow.user_id,
        rawRow.owner_id,
        rawRow.uid,
        rawRow.created_by,
        rawRow.merchant_id,
        rawRow.auth_id,
        rawRow.auth_user_id,
      ]
        .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
        .map((v) => String(v).trim().toLowerCase());
      if (ownerVals.length > 0) {
        return ownerVals.includes(targetUid);
      }
      if (targetBiz) {
        const tenantVals = [
          rawRow.business_id,
          rawRow.businessId,
          rawRow.shop_id,
          rawRow.shopId,
          rawRow.store_id,
          rawRow.storeId,
        ]
          .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
          .map((v) => String(v).trim().toLowerCase());
        return tenantVals.includes(targetBiz);
      }
      return false;
    };

    const handleIncomingSaleRow = (rawRow: any) => {
      if (!isRowForCurrentAccount(rawRow)) return;
      const normalized = normalizeSaleRow(rawRow);
      if (!normalized.id || seenInvoiceIdsRef.current.has(`sale:${normalized.id}`)) return;
      seenInvoiceIdsRef.current.add(`sale:${normalized.id}`);
      const summary = getInvoiceProductSummary(normalized, lang);
      // Mobile-app sale: ONLY show bottom-right toast + record in notifications (do NOT open InvoiceModal)
      setSaleToast({
        invoice: normalized,
        remainingSummary: `${summary.title} · ${normalized.customerName}`,
      });
      pushNotifications([
        {
          id: `sale:${normalized.id}`,
          type: 'sale',
          title:
            lang === 'bn'
              ? `নতুন বিক্রি (${normalized.invoiceNo})`
              : `New Sale (${normalized.invoiceNo})`,
          message: `${summary.title}${summary.extraCount > 0 ? ` +${formatCount(summary.extraCount, lang)}` : ''} · ${formatMoney(normalized.grandTotal, lang)} · ${normalized.customerName}`,
          timestamp: pickNotificationTimestamp(normalized.createdAt, new Date().toISOString()),
          read: false,
          source: 'mobile',
          invoiceId: normalized.id,
        },
      ]);
    };

    const handleIncomingStockRow = (rawRow: any) => {
      if (!isRowForCurrentAccount(rawRow)) return;
      const normalized = normalizeStockInvoiceRow(rawRow);
      if (!normalized.id || seenInvoiceIdsRef.current.has(`stock:${normalized.id}`)) return;
      seenInvoiceIdsRef.current.add(`stock:${normalized.id}`);
      const first = normalized.items[0];
      const summaryText = first
        ? [
            first.productName,
            `${formatQtyWithUnit(first.qty, first.unit, lang)}`,
            first.color ? `${lang === 'bn' ? 'কালার' : 'Color'}: ${first.color}` : '',
          ]
            .filter(Boolean)
            .join(' · ')
        : normalized.supplierName;
      setStockToast({ invoice: normalized, summaryText });
      pushNotifications([
        {
          id: `stock:${normalized.id}`,
          type: 'stock_invoice',
          title:
            lang === 'bn'
              ? `নতুন স্টক ইনভয়েস (${normalized.invoiceNo})`
              : `New Stock Invoice (${normalized.invoiceNo})`,
          message: first
            ? [
                first.productName,
                formatQtyWithUnit(first.qty, first.unit, lang),
                formatMoney(normalized.totalAmount, lang),
                normalized.supplierName || '',
              ]
                .filter(Boolean)
                .join(' · ')
            : `${formatMoney(normalized.totalAmount, lang)}${normalized.supplierName ? ` · ${normalized.supplierName}` : ''}`,
          timestamp: pickNotificationTimestamp(normalized.createdAt, new Date().toISOString()),
          read: false,
          source: 'mobile',
          invoiceId: normalized.id,
        },
      ]);
    };

    const handleIncomingExpenseRow = (rawRow: any) => {
      if (!isRowForCurrentAccount(rawRow)) return;
      const normalized = normalizeExpenseRow(rawRow);
      if (!normalized.id || seenInvoiceIdsRef.current.has(`expense:${normalized.id}`)) return;
      seenInvoiceIdsRef.current.add(`expense:${normalized.id}`);
      const parsedCashTx = parseCashTxFromExpense(normalized);
      if (parsedCashTx) {
        const snap = latestCashStateRef.current;
        const nextCashList = mergeCashTransactions([parsedCashTx], snap.cashTransactions);
        setCashTransactions((prev) => mergeCashTransactions([parsedCashTx], prev));
        seenInvoiceIdsRef.current.add(`cashtx_notif:${parsedCashTx.id}`);
        const remainingCashNow = computeCashBreakdown({
          invoices: snap.invoices,
          expenses: snap.expenses,
          cashTransactions: nextCashList,
          normalizeDate: (p, f) => {
            const raw = (p || f || '').trim();
            if (!raw) return '';
            return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : toLocalISODate(raw);
          },
        }).net;
        const cleanTitle = formatExpenseTitle(normalized, lang);
        pushNotifications([
          {
            id: `cashtx:${parsedCashTx.id}`,
            type: 'expense',
            title:
              lang === 'bn'
                ? `ক্যাশ কাটা হয়েছে (${parsedCashTx.method})${parsedCashTx.accountName ? ` — ${parsedCashTx.accountName}` : ''}`
                : cleanTitle,
            message: [
              lang === 'bn'
                ? `${formatMoney(parsedCashTx.amount, lang)} ক্যাশ থেকে কাটা হয়েছে`
                : `${formatMoney(parsedCashTx.amount, lang)} deducted from cash`,
              parsedCashTx.txId ? `${lang === 'bn' ? 'রসিদ' : 'Ref'}: ${parsedCashTx.txId}` : '',
              parsedCashTx.note || '',
              `${lang === 'bn' ? 'বর্তমান ক্যাশ' : 'Remaining Cash'}: ${formatMoney(remainingCashNow, lang)}`,
            ]
              .filter(Boolean)
              .join(' · '),
            timestamp: pickNotificationTimestamp(normalized.createdAt, new Date().toISOString()),
            read: false,
            source: 'mobile',
            expenseId: normalized.id,
          },
        ]);
        return;
      }
      const voucherMeta = parseCashVoucherFromExpense(normalized);
      const cleanTitle = formatExpenseTitle(normalized, lang);
      const cleanDesc = formatExpenseDescription(normalized, lang);
      pushNotifications([
        {
          id: `expense:${normalized.id}`,
          type: 'expense',
          title: voucherMeta
            ? cleanTitle
            : lang === 'bn'
            ? `নতুন খরচ: ${cleanTitle}`
            : `New Expense: ${cleanTitle}`,
          message: [
            formatMoney(normalized.amount, lang),
            normalized.expenseDate || '',
            cleanDesc,
          ]
            .filter(Boolean)
            .join(' · '),
          timestamp: pickNotificationTimestamp(normalized.createdAt, new Date().toISOString()),
          read: false,
          source: 'mobile',
          expenseId: normalized.id,
        },
      ]);
    };

    const isStockTable = (tbl: string) =>
      tbl === stockInvTableName ||
      tbl === 'purchases' ||
      tbl === 'stock_purchases' ||
      tbl === 'stock_in';

    const expTableName = m.expenses || 'expenses';
    const isCashTable = (tbl: string) =>
      /(cash|deposit|withdraw|bank_transfer|money_transfer|cashbook|cash_book)/.test(
        tbl.toLowerCase()
      ) && !isStockTable(tbl);

    const handleIncomingCashRow = (tbl: string, rawRow: any) => {
      if (!isRowForCurrentAccount(rawRow)) return;
      const tx = normalizeCashTransactionRow(rawRow, tbl);
      if (!tx || !tx.id) return;
      if (seenInvoiceIdsRef.current.has(`cashtx_notif:${tx.id}`)) return;
      seenInvoiceIdsRef.current.add(`cashtx_notif:${tx.id}`);
      const snap = latestCashStateRef.current;
      const nextList = mergeCashTransactions([tx], snap.cashTransactions);
      setCashTransactions((prev) => mergeCashTransactions([tx], prev));
      if (tx.type === 'deposit') {
        const bal = computeCashBreakdown({
          invoices: snap.invoices,
          expenses: snap.expenses,
          cashTransactions: nextList,
          normalizeDate: (p, f) => {
            const raw = (p || f || '').trim();
            if (!raw) return '';
            return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : toLocalISODate(raw);
          },
        }).net;
        pushNotifications([
          {
            id: `cashtx:${tx.id}`,
            type: 'expense',
            title:
              lang === 'bn'
                ? `ক্যাশ কাটা হয়েছে (${tx.method})${tx.accountName ? ` — ${tx.accountName}` : ''}`
                : `Cash Deducted (${tx.method})${tx.accountName ? ` — ${tx.accountName}` : ''}`,
            message: [
              lang === 'bn'
                ? `${formatMoney(tx.amount, lang)} ক্যাশ থেকে কাটা হয়েছে`
                : `${formatMoney(tx.amount, lang)} deducted from cash`,
              tx.txId ? `${lang === 'bn' ? 'রসিদ' : 'Ref'}: ${tx.txId}` : '',
              tx.note || '',
              `${lang === 'bn' ? 'বর্তমান ক্যাশ' : 'Remaining Cash'}: ${formatMoney(bal, lang)}`,
            ]
              .filter(Boolean)
              .join(' · '),
            timestamp: pickNotificationTimestamp(tx.createdAt, new Date().toISOString()),
            read: false,
            source: 'mobile',
          },
        ]);
      }
    };

    const handleIncomingUpdateRow = (tbl: string, rawRow: any) => {
      if (!isRowForCurrentAccount(rawRow)) return;
      if (Date.now() - lastLocalWriteRef.current < 2500) return;
      const nowIso = new Date().toISOString();
      if (tbl === m.products) {
        const prod = normalizeProductRow(rawRow);
        if (!prod.id) return;
        pushNotifications([
          {
            id: `prod_upd:${prod.id}:${Math.floor(Date.now() / 3000)}`,
            type: 'product_updated',
            title:
              lang === 'bn'
                ? `পণ্য / স্টক আপডেট: ${prod.name}`
                : `Product Updated: ${prod.name}`,
            message: `${formatQtyWithUnit(prod.stockQty, prod.unit, lang)} · ${formatMoney(prod.sellingPrice, lang)}`,
            timestamp: pickNotificationTimestamp(prod.updatedAt || prod.createdAt, nowIso),
            read: false,
            source: 'mobile',
            productId: prod.id,
          },
        ]);
      } else if (tbl === expTableName) {
        const ex = normalizeExpenseRow(rawRow);
        if (!ex.id) return;
        pushNotifications([
          {
            id: `exp_upd:${ex.id}:${Math.floor(Date.now() / 3000)}`,
            type: 'expense',
            title:
              lang === 'bn'
                ? `খরচ আপডেট: ${formatExpenseTitle(ex, lang)}`
                : `Expense Updated: ${formatExpenseTitle(ex, lang)}`,
            message: [formatMoney(ex.amount, lang), ex.expenseDate, formatExpenseDescription(ex, lang)]
              .filter(Boolean)
              .join(' · '),
            timestamp: pickNotificationTimestamp(ex.updatedAt || ex.createdAt, nowIso),
            read: false,
            source: 'mobile',
            expenseId: ex.id,
          },
        ]);
      } else if (tbl === m.sales) {
        const sale = normalizeSaleRow(rawRow);
        if (!sale.id) return;
        pushNotifications([
          {
            id: `sale_upd:${sale.id}:${Math.floor(Date.now() / 3000)}`,
            type: 'sale',
            title:
              lang === 'bn'
                ? `বিক্রয় ইনভয়েস আপডেট (${sale.invoiceNo})`
                : `Sale Updated (${sale.invoiceNo})`,
            message: `${formatMoney(sale.grandTotal, lang)} · ${sale.customerName}`,
            timestamp: nowIso,
            read: false,
            source: 'mobile',
            invoiceId: sale.id,
          },
        ]);
      } else if (isStockTable(tbl)) {
        const inv = normalizeStockInvoiceRow(rawRow);
        if (!inv.id) return;
        pushNotifications([
          {
            id: `stock_upd:${inv.id}:${Math.floor(Date.now() / 3000)}`,
            type: 'stock_invoice',
            title:
              lang === 'bn'
                ? `স্টক ইনভয়েস আপডেট (${inv.invoiceNo})`
                : `Stock Invoice Updated (${inv.invoiceNo})`,
            message: `${formatMoney(inv.totalAmount, lang)} · ${inv.supplierName}`,
            timestamp: nowIso,
            read: false,
            source: 'mobile',
            invoiceId: inv.id,
          },
        ]);
      }
    };

    if (uidFilter || bizFilter) {
      for (const tbl of watchedTables) {
        if (uidFilter) {
          channel = channel.on(
            'postgres_changes',
            { event: '*', schema: 'public', table: tbl, filter: uidFilter },
            (payload: any) => {
              if (payload?.eventType === 'INSERT') {
                if (tbl === m.sales) handleIncomingSaleRow(payload.new);
                if (isStockTable(tbl)) handleIncomingStockRow(payload.new);
                if (tbl === expTableName) handleIncomingExpenseRow(payload.new);
                if (isCashTable(tbl)) handleIncomingCashRow(tbl, payload.new);
              } else if (payload?.eventType === 'UPDATE') {
                if (isCashTable(tbl)) handleIncomingCashRow(tbl, payload.new);
                else handleIncomingUpdateRow(tbl, payload.new);
              }
              scheduleSync();
            }
          );
        }
        if (bizFilter) {
          channel = channel.on(
            'postgres_changes',
            { event: '*', schema: 'public', table: tbl, filter: bizFilter },
            (payload: any) => {
              if (payload?.eventType === 'INSERT') {
                if (tbl === m.sales) handleIncomingSaleRow(payload.new);
                if (isStockTable(tbl)) handleIncomingStockRow(payload.new);
                if (tbl === expTableName) handleIncomingExpenseRow(payload.new);
                if (isCashTable(tbl)) handleIncomingCashRow(tbl, payload.new);
              } else if (payload?.eventType === 'UPDATE') {
                if (isCashTable(tbl)) handleIncomingCashRow(tbl, payload.new);
                else handleIncomingUpdateRow(tbl, payload.new);
              }
              scheduleSync();
            }
          );
        }
      }
    }

    const isBroadcastForCurrentAccount = (payload: any): boolean => {
      if (!sessionUserId) return false;
      const pUid = payload?.userId ? String(payload.userId).trim().toLowerCase() : '';
      const pBiz = payload?.businessId ? String(payload.businessId).trim().toLowerCase() : '';
      if (pUid) return pUid === sessionUserId.trim().toLowerCase();
      if (pBiz && sessionBusinessId) return pBiz === sessionBusinessId.trim().toLowerCase();
      return false;
    };

    channel = channel
      .on('broadcast', { event: 'sale_invoice_created' }, ({ payload }: any) => {
        if (payload?.source === 'web' || !isBroadcastForCurrentAccount(payload)) return;
        if (payload?.invoice) {
          handleIncomingSaleRow(payload.invoice);
        }
        if (typeof payload?.currentCash === 'number' && Number.isFinite(payload.currentCash)) {
          setDbCashBalance(roundMoney(payload.currentCash));
        }
        scheduleSync();
      })
      .on('broadcast', { event: 'stock_invoice_created' }, ({ payload }: any) => {
        if (payload?.source === 'web' || !isBroadcastForCurrentAccount(payload)) return;
        if (payload?.invoice) {
          handleIncomingStockRow(payload.invoice);
        }
        scheduleSync();
      })
      .on('broadcast', { event: 'expense_created' }, ({ payload }: any) => {
        if (payload?.source === 'web' || !isBroadcastForCurrentAccount(payload)) return;
        if (payload?.cashTransaction) {
          handleIncomingCashRow('cash_transactions', {
            ...payload.cashTransaction,
            user_id: payload.userId,
            business_id: payload.businessId,
          });
        } else if (payload?.expense) {
          handleIncomingExpenseRow(payload.expense);
        }
        if (typeof payload?.currentCash === 'number' && Number.isFinite(payload.currentCash)) {
          setDbCashBalance(roundMoney(payload.currentCash));
        }
        scheduleSync();
      })
      .on('broadcast', { event: 'product_updated' }, ({ payload }: any) => {
        if (payload?.source === 'web' || !isBroadcastForCurrentAccount(payload)) return;
        scheduleSync();
      })
      .on('broadcast', { event: 'shop_settings_updated' }, ({ payload }: any) => {
        if (payload?.source === 'web' || !isBroadcastForCurrentAccount(payload)) return;
        scheduleSync();
      })
      .on('broadcast', { event: 'full_account_reset' }, ({ payload }: any) => {
        if (payload?.source === 'web' || !isBroadcastForCurrentAccount(payload)) return;
        setProducts([]);
        setInvoices([]);
        setStockInvoices([]);
        setExpenses([]);
        setCustomers([]);
        setCashTransactions([]);
        setDbCashBalance(0);
        setMetricOverrides({});
        scheduleSync();
      })
      .on('broadcast', { event: 'daily_report_downloaded' }, ({ payload }: any) => {
        if (payload?.source === 'web' || !isBroadcastForCurrentAccount(payload)) return;
        const notifTitle =
          payload?.title ||
          (lang === 'bn' ? 'দৈনিক রিপোর্ট PDF ডাউনলোড হয়েছে' : 'Daily Report PDF Downloaded');
        const notifMsg =
          payload?.message ||
          (lang === 'bn'
            ? 'মোবাইল অ্যাপে দৈনিক পূর্ণাঙ্গ রিপোর্ট ডাউনলোড সম্পন্ন হয়েছে।'
            : 'Daily full business report has been downloaded on mobile app.');
        pushNotifications([
          {
            id: `daily_report_remote:${Date.now()}`,
            type: 'daily_report',
            title: notifTitle,
            message: notifMsg,
            timestamp: payload?.sentAt || new Date().toISOString(),
            read: false,
            source: 'mobile',
          },
        ]);
        void triggerBrowserNotification(notifTitle, notifMsg);
      });

    channel.subscribe();

    // Silent background auto-pull on focus, visibility, reconnect, or fast 10s interval (zero spinner/notice)
    let lastAutoPullAt = Date.now();
    const triggerAutoPull = (force = false) => {
      if (document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const now = Date.now();
      if (!force && now - lastAutoPullAt < 2500) return;
      if (now - lastLocalWriteRef.current < 800) return;
      lastAutoPullAt = now;
      void syncFromSupabase(supabaseConfig, sessionUserId, sessionBusinessId, { silent: true });
    };

    const handleFocus = () => triggerAutoPull();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') triggerAutoPull();
    };
    const handleOnline = () => triggerAutoPull(true);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    const pollInterval = window.setInterval(() => triggerAutoPull(), 10000);

    return () => {
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(pollInterval);
      client.removeChannel(channel);
    };
  }, [supabaseConfig, isLoggedIn, sessionUserId, sessionBusinessId, syncFromSupabase, lang, pushNotifications]);



  // --- Auth Handlers ---

  const handleLogin = async (phone: string, password: string) => {
    const variants = normalizePhoneVariants(phone);

    if (supabaseConfig.enabled) {
      authTransitionRef.current = true;
      try {
        // Wait for any previous sign-out to finish cleanly before starting a new login
        await waitForPendingSignOut();
        // Clear any previous account's data & auth tokens immediately before authenticating
        clearAllSupabaseAuthStorage();
        clearAllUserData();
        const res = await loginWithSupabase(supabaseConfig, phone, password);
        if (res.ok && res.session) {
          activeSyncUserIdRef.current = res.session.userId || null;
          justLoggedInRef.current = true;
          setIsLoadingData(true);
          // Replace shop settings cleanly so previous account details never bleed over
          setShopSettings({
            ...DEFAULT_SHOP_SETTINGS,
            ...(res.shopSettings || {}),
          });
          setSession(res.session);
          setActiveTab('dashboard');
          // Single initial sync is triggered automatically by the session useEffect above.
          return { ok: true };
        }
        return {
          ok: false,
          error: res.error,
          needsLoginFixSql: res.needsLoginFixSql,
          diagnostics: res.diagnostics,
        };
      } finally {
        authTransitionRef.current = false;
      }
    }

    const localSm = salesmen.find(
      (s) => variants.includes(s.phone.trim()) && s.password === password
    );
    if (localSm) {
      if (!localSm.active) {
        return {
          ok: false,
          error:
            lang === 'bn'
              ? 'এই সেলসম্যান অ্যাকাউন্টটি ব্লক করা আছে।'
              : 'This salesman account is blocked.',
        };
      }
      setSession({
        role: 'salesman',
        salesmanId: localSm.id,
        displayName: localSm.name,
        shopName: effectiveShopSettings.shopName || undefined,
        shopPhone: effectiveShopSettings.phone || undefined,
        ownerPhone: effectiveShopSettings.phone || undefined,
        phone: localSm.phone,
        permissions: resolvePermissions('salesman', localSm.permissions),
      });
      return { ok: true };
    }

    return {
      ok: false,
      error:
        lang === 'bn'
          ? 'ব্যাকএন্ড Secrets-এ SUPABASE_URL ও SUPABASE_ANON_KEY সেট করা হয়নি, অথবা ডেমো দেখুন।'
          : 'SUPABASE_URL and SUPABASE_ANON_KEY are not set in Secrets yet, or use Demo Preview.',
    };
  };

  const handleLogout = async () => {
    authTransitionRef.current = true;
    try {
      clearAllSupabaseAuthStorage();
      clearAllUserData();
      justLoggedInRef.current = false;
      setIsLoadingData(false);
      setSession(null);
      setActiveTab('dashboard');
      setAuthChecking(false);
      if (supabaseConfig.enabled) {
        await signOutSupabase(supabaseConfig);
      }
    } finally {
      authTransitionRef.current = false;
    }
  };

  // --- CRUD Handlers ---

  useEffect(() => {
    if (!actionNotice) return;
    const timer = window.setTimeout(() => setActionNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [actionNotice]);

  const handleAddProductToCart = (product: Product) => {
    if (product.stockQty <= 0) {
      setActionNotice(
        lang === 'bn' ? `"${product.name}" এর স্টক শেষ!` : `"${product.name}" is out of stock!`
      );
      return;
    }

    const existing = posCart.find((item) => item.productId === product.id);
    if (existing && existing.qty >= product.stockQty) {
      setActionNotice(
        lang === 'bn'
          ? `"${product.name}" এর সবগুলো স্টক (${formatQtyWithUnit(
              product.stockQty,
              product.unit,
              lang
            )}) কার্টে আছে।`
          : `All ${formatQtyWithUnit(product.stockQty, product.unit, lang)} of "${
              product.name
            }" are already in the cart.`
      );
      return;
    }

    const addAmount = Math.min(1, roundStockQty(product.stockQty - (existing?.qty || 0)));

    setPosCart((prev) => {
      const prevItem = prev.find((item) => item.productId === product.id);
      if (prevItem) {
        if (prevItem.qty >= product.stockQty) return prev;
        const nextQty = roundStockQty(Math.min(product.stockQty, prevItem.qty + addAmount));
        return prev.map((item) =>
          item.productId === product.id
            ? {
                ...item,
                qty: nextQty,
                unit: product.unit || item.unit || 'piece',
                totalPrice: roundMoney(nextQty * item.unitPrice),
              }
            : item
        );
      }
      return [
        ...prev,
        {
          id: generateUuid(),
          productId: product.id,
          name: product.name,
          brand: product.brand,
          model: product.model,
          unit: product.unit || 'piece',
          qty: addAmount,
          unitPrice: product.sellingPrice,
          purchasePrice: product.purchasePrice,
          totalPrice: roundMoney(product.sellingPrice * addAmount),
        },
      ];
    });

    const nextRemaining = Math.max(
      0,
      roundStockQty(product.stockQty - ((existing?.qty || 0) + addAmount))
    );
    setActionNotice(
      lang === 'bn'
        ? `কার্টে যোগ হয়েছে: ${product.name} · বাকি স্টক: ${formatQtyWithUnit(
            nextRemaining,
            product.unit,
            lang
          )}`
        : `Added to cart: ${product.name} · Remaining: ${formatQtyWithUnit(
            nextRemaining,
            product.unit,
            lang
          )}`
    );
  };

  const handleSaveProduct = async (
    prod: Product,
    paymentInfo?: ProductPaymentInfo
  ): Promise<boolean> => {
    lastLocalWriteRef.current = Date.now();
    const prevProd = products.find((p) => p.id === prod.id);
    const stampedProd: Product = {
      ...prod,
      id: ensureUuid(prod.id),
      unit: 'piece',
      stockQty: Math.max(0, roundStockQty(prod.stockQty)),
      updatedAt: new Date().toISOString(),
    };
    setProducts((prev) => [stampedProd, ...prev.filter((p) => p.id !== stampedProd.id)]);
    prevProductsMapRef.current.set(stampedProd.id, stampedProd);
    saveProductColorStocks(stampedProd.id, stampedProd.colorStocks, session?.userId);
    saveProductColorImeis(stampedProd.id, stampedProd.colorImeis, session?.userId);
    saveProductSupplierMeta(
      stampedProd.id,
      { supplierName: stampedProd.supplierName, supplierPhone: stampedProd.supplierPhone },
      session?.userId
    );

    // Auto-create a full Stock Invoice whenever a new product is added or stock qty increases
    const addedQty = prevProd
      ? roundStockQty(stampedProd.stockQty - (prevProd.stockQty || 0))
      : stampedProd.stockQty;

    {
      const nowIso = new Date().toISOString();
      const qtySummary = formatQtyWithUnit(stampedProd.stockQty, stampedProd.unit, lang);
      if (!prevProd) {
        pushNotifications([
          {
            id: `prod_add:${stampedProd.id}:${Date.now()}`,
            type: 'product_added',
            title:
              lang === 'bn'
                ? `নতুন পণ্য যোগ হয়েছে: ${stampedProd.name}`
                : `New Product Added: ${stampedProd.name}`,
            message: `${qtySummary} · ${formatMoney(stampedProd.sellingPrice, lang)}`,
            timestamp: nowIso,
            read: false,
            source: 'web',
            productId: stampedProd.id,
          },
        ]);
      } else if (addedQty !== 0) {
        const sc = buildProductStockChange(prevProd, stampedProd);
        const notifObj: AppNotification = {
          id: `stock_upd:${stampedProd.id}:${Date.now()}`,
          type: 'stock_update',
          title:
            addedQty < 0
              ? lang === 'bn'
                ? `স্টক কমেছে: ${stampedProd.name}`
                : `Stock Reduced: ${stampedProd.name}`
              : lang === 'bn'
              ? `স্টক বেড়েছে: ${stampedProd.name}`
              : `Stock Added: ${stampedProd.name}`,
          message: formatStockChangeMessage(sc, lang),
          timestamp: nowIso,
          read: false,
          source: 'web',
          productId: stampedProd.id,
          stockChange: sc,
        };
        pushNotifications([notifObj]);
        setStockChangeToast(notifObj);
      } else {
        pushNotifications([
          {
            id: `prod_upd:${stampedProd.id}:${Date.now()}`,
            type: 'product_updated',
            title:
              lang === 'bn'
                ? `পণ্য আপডেট হয়েছে: ${stampedProd.name}`
                : `Product Updated: ${stampedProd.name}`,
            message: `${qtySummary} · ${formatMoney(stampedProd.sellingPrice, lang)}`,
            timestamp: nowIso,
            read: false,
            source: 'web',
            productId: stampedProd.id,
          },
        ]);
      }
    }
    let autoStockInvoice: StockInvoice | null = null;
    if (addedQty > 0) {
      const colorText = (stampedProd.colors || []).filter(Boolean).join(', ');
      const lineTotal = roundMoney((stampedProd.purchasePrice || 0) * addedQty);
      const effectiveSupplierName =
        (stampedProd.supplierName || '').trim() ||
        (lang === 'bn' ? 'নিজস্ব স্টক এন্ট্রি' : 'Direct Stock Entry');
      const effectiveSupplierPhone =
        (stampedProd.supplierPhone || '').trim() || effectiveShopSettings.phone || '';
      const invPaid =
        paymentInfo && Number.isFinite(paymentInfo.paidAmount)
          ? Math.max(0, Math.min(lineTotal, roundMoney(paymentInfo.paidAmount)))
          : lineTotal;
      const invDue = roundMoney(Math.max(0, lineTotal - invPaid));
      const invStatus: StockInvoice['paymentStatus'] =
        invDue <= 0 ? 'paid' : invPaid > 0 ? 'partial' : 'due';
      const invMethod: StockInvoice['paymentMethod'] =
        invDue > 0 && invPaid === 0 ? 'DUE' : paymentInfo?.paymentMethod || 'CASH';
      autoStockInvoice = {
        id: generateUuid(),
        invoiceNo: makeStockInvoiceNo(),
        purchaseDate: prevProd ? getTodayISO() : stampedProd.entryDate || getTodayISO(),
        createdAt: new Date().toISOString(),
        supplierName: effectiveSupplierName,
        supplierPhone: effectiveSupplierPhone,
        supplierAddress: effectiveShopSettings.address || '',
        items: [
          {
            id: generateUuid(),
            productId: stampedProd.id,
            productName: stampedProd.name,
            sku: stampedProd.sku || '',
            brand: stampedProd.brand || '',
            model: stampedProd.model || '',
            color: colorText,
            colorStocks: stampedProd.colorStocks,
            ram: stampedProd.ram || '',
            rom: stampedProd.rom || '',
            imeiOrSerial: stampedProd.imeiOrSerial || '',
            unit: 'piece',
            qty: addedQty,
            unitPrice: roundMoney(stampedProd.purchasePrice || 0),
            totalPrice: lineTotal,
          },
        ],
        subtotal: lineTotal,
        discount: 0,
        totalAmount: lineTotal,
        paidAmount: invPaid,
        dueAmount: invDue,
        paymentStatus: invStatus,
        paymentMethod: invMethod,
        notes:
          invDue > 0
            ? [
                stampedProd.notes || '',
                lang === 'bn'
                  ? `নগদ: ${formatMoney(invPaid, lang)}, বাকি: ${formatMoney(invDue, lang)} (${effectiveSupplierName})`
                  : `Paid: ${formatMoney(invPaid, lang)}, Due: ${formatMoney(invDue, lang)} (${effectiveSupplierName})`,
              ]
                .filter(Boolean)
                .join(' · ')
            : stampedProd.notes || '',
      };
      seenInvoiceIdsRef.current.add(`stock:${autoStockInvoice.id}`);
      setStockInvoices((prev) => [autoStockInvoice!, ...prev]);
      const clientForPreview = getSupabaseClient(supabaseConfig);
      if (!clientForPreview) {
        const summaryParts = [
          stampedProd.name,
          formatQtyWithUnit(addedQty, stampedProd.unit, lang),
          colorText ? `${lang === 'bn' ? 'কালার' : 'Color'}: ${colorText}` : '',
        ].filter(Boolean);
        setStockToast({
          invoice: autoStockInvoice,
          summaryText: summaryParts.join(' · '),
        });
        setAutoPrintStockInvoice(false);
        setActiveStockInvoice(autoStockInvoice);
      }
    }

    // When editing an existing product's purchase price, sync matching stock invoices so Today/Monthly/Yearly totals stay accurate
    const prevBuyPrice = prevProd ? roundMoney(Number(prevProd.purchasePrice) || 0) : 0;
    const nextBuyPrice = roundMoney(Number(stampedProd.purchasePrice) || 0);
    const updatedCostInvoices: Array<{ prev: StockInvoice; next: StockInvoice }> = [];
    if (prevProd && nextBuyPrice > 0 && Math.abs(nextBuyPrice - prevBuyPrice) > 0.001) {
      const targetId = String(stampedProd.id || '').trim().toLowerCase();
      const targetSku = String(stampedProd.sku || '').trim().toLowerCase();
      const targetSerial = String(stampedProd.imeiOrSerial || stampedProd.barcode || '').trim().toLowerCase();
      const targetNames = new Set(
        [prevProd.name, stampedProd.name]
          .map((n) => String(n || '').trim().toLowerCase())
          .filter((n) => n && n !== 'product' && n !== 'item' && n !== 'unnamed product' && n !== 'পণ্য')
      );
      const matchesProductItem = (it: StockInvoice['items'][number]) => {
        if (targetId && it.productId && String(it.productId).trim().toLowerCase() === targetId) return true;
        if (targetSku && it.sku && String(it.sku).trim().toLowerCase() === targetSku) return true;
        if (targetSerial && it.imeiOrSerial && String(it.imeiOrSerial).trim().toLowerCase() === targetSerial) return true;
        const itemName = String(it.productName || '').trim().toLowerCase();
        if (itemName && targetNames.has(itemName)) return true;
        return false;
      };
      stockInvoices.forEach((inv) => {
        if (!inv.items || inv.items.length === 0) return;
        let touched = false;
        const nextItems = inv.items.map((it) => {
          if (!matchesProductItem(it)) return it;
          touched = true;
          const qty = Math.max(0, Number(it.qty) || 0);
          return {
            ...it,
            unitPrice: nextBuyPrice,
            totalPrice: roundMoney(nextBuyPrice * qty),
          };
        });
        if (!touched) return;
        const nextSubtotal = roundMoney(nextItems.reduce((s, it) => s + (Number(it.totalPrice) || 0), 0));
        const discount = Math.max(0, Number(inv.discount) || 0);
        const nextTotal = roundMoney(Math.max(0, nextSubtotal - discount));
        const wasFullyPaid = (Number(inv.dueAmount) || 0) <= 0 || inv.paymentStatus === 'paid';
        const nextPaid = wasFullyPaid
          ? nextTotal
          : Math.min(nextTotal, Math.max(0, roundMoney(Number(inv.paidAmount) || 0)));
        const nextDue = roundMoney(Math.max(0, nextTotal - nextPaid));
        const nextStatus: StockInvoice['paymentStatus'] =
          nextDue <= 0 ? 'paid' : nextPaid > 0 ? 'partial' : 'due';
        updatedCostInvoices.push({
          prev: inv,
          next: {
            ...inv,
            items: nextItems,
            subtotal: nextSubtotal,
            totalAmount: nextTotal,
            paidAmount: nextPaid,
            dueAmount: nextDue,
            paymentStatus: nextStatus,
          },
        });
      });
      if (updatedCostInvoices.length > 0) {
        const updatedMap = new Map(updatedCostInvoices.map((u) => [u.next.id, u.next]));
        setStockInvoices((prev) => prev.map((inv) => updatedMap.get(inv.id) || inv));
      }
    }

    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      const { error, savedId } = await smartUpsertRow(
        client,
        supabaseConfig.tableMapping.products,
        toProductRow(
          stampedProd,
          session?.userId,
          session?.businessId,
          supabaseConfig.tableMapping.products
        )
      );
      lastLocalWriteRef.current = Date.now();
      if (error) {
        // Rollback optimistic local update so the UI never fakes a failed edit
        if (prevProd) {
          setProducts((prev) => [prevProd, ...prev.filter((p) => p.id !== stampedProd.id)]);
          prevProductsMapRef.current.set(prevProd.id, prevProd);
          saveProductColorStocks(prevProd.id, prevProd.colorStocks, session?.userId);
          saveProductColorImeis(prevProd.id, prevProd.colorImeis, session?.userId);
          saveProductSupplierMeta(
            prevProd.id,
            { supplierName: prevProd.supplierName, supplierPhone: prevProd.supplierPhone },
            session?.userId
          );
        } else {
          setProducts((prev) => prev.filter((p) => p.id !== stampedProd.id));
          prevProductsMapRef.current.delete(stampedProd.id);
          removeProductColorStocks(stampedProd.id, session?.userId);
          removeProductColorImeis(stampedProd.id, session?.userId);
          removeProductSupplierMeta(stampedProd.id, session?.userId);
        }
        if (autoStockInvoice) {
          const rollbackInvId = autoStockInvoice.id;
          seenInvoiceIdsRef.current.delete(`stock:${rollbackInvId}`);
          setStockInvoices((prev) => prev.filter((inv) => inv.id !== rollbackInvId));
        }
        if (updatedCostInvoices.length > 0) {
          const rollbackMap = new Map(updatedCostInvoices.map((u) => [u.prev.id, u.prev]));
          setStockInvoices((prev) => prev.map((inv) => rollbackMap.get(inv.id) || inv));
        }
        setSyncNotice(`Products sync: ${error.message}`);
        triggerUpdateToast(
          lang === 'bn' ? 'আপডেট ব্যর্থ হয়েছে!' : 'Update failed!',
          { message: error.message, tone: 'error' }
        );
        return false;
      }
      if (savedId && savedId !== stampedProd.id) {
        saveProductColorStocks(savedId, stampedProd.colorStocks, session?.userId);
        removeProductColorStocks(stampedProd.id, session?.userId);
        saveProductColorImeis(savedId, stampedProd.colorImeis, session?.userId);
        removeProductColorImeis(stampedProd.id, session?.userId);
        saveProductSupplierMeta(
          savedId,
          { supplierName: stampedProd.supplierName, supplierPhone: stampedProd.supplierPhone },
          session?.userId
        );
        removeProductSupplierMeta(stampedProd.id, session?.userId);
        setProducts((prev) =>
          prev.map((p) => (p.id === stampedProd.id ? { ...p, id: savedId } : p))
        );
      }
      const syncedProd = savedId && savedId !== stampedProd.id ? { ...stampedProd, id: savedId } : stampedProd;
      // Await companion color-variant sync BEFORE broadcasting / refreshing so stale rows never overwrite the edit
      await syncProductColorVariantsToSupabase(
        client,
        syncedProd,
        session?.userId,
        session?.businessId,
        supabaseConfig.tableMapping.products
      );
      if (autoStockInvoice) {
        const finalInv: StockInvoice =
          savedId && savedId !== stampedProd.id
            ? {
                ...autoStockInvoice,
                items: autoStockInvoice.items.map((it) => ({ ...it, productId: savedId })),
              }
            : autoStockInvoice;
        const colorText = (stampedProd.colors || []).filter(Boolean).join(', ');
        const summaryParts = [
          stampedProd.name,
          formatQtyWithUnit(addedQty, stampedProd.unit, lang),
          colorText ? `${lang === 'bn' ? 'কালার' : 'Color'}: ${colorText}` : '',
        ].filter(Boolean);
        setStockToast({
          invoice: finalInv,
          summaryText: summaryParts.join(' · '),
        });
        setAutoPrintStockInvoice(false);
        setActiveStockInvoice(finalInv);
        const stockInvTbl = supabaseConfig.tableMapping.stockInvoices || 'stock_invoices';
        const invRes = await smartUpsertRow(
          client,
          stockInvTbl,
          toStockInvoiceRow(finalInv, session?.userId, session?.businessId, stockInvTbl)
        );
        if (invRes.error) {
          setSyncNotice(`Stock Invoice sync: ${invRes.error.message}`);
        }
        void broadcastInvoiceEvent(
          client,
          'stock_invoice_created',
          { invoice: finalInv },
          session?.userId,
          session?.businessId
        );
      }
      if (updatedCostInvoices.length > 0) {
        const stockInvTbl = supabaseConfig.tableMapping.stockInvoices || 'stock_invoices';
        for (const pair of updatedCostInvoices) {
          if (String(pair.next.id || '').startsWith('auto-entry-')) continue;
          const upRes = await smartUpsertRow(
            client,
            stockInvTbl,
            toStockInvoiceRow(pair.next, session?.userId, session?.businessId, stockInvTbl)
          );
          if (upRes.error) {
            setSyncNotice(`Stock Invoice sync: ${upRes.error.message}`);
          }
        }
      }
      lastLocalWriteRef.current = Date.now();
      void broadcastInvoiceEvent(
        client,
        'product_updated',
        { productId: savedId || stampedProd.id },
        session?.userId,
        session?.businessId
      );
      setSyncNotice(null);
      const toastTitle = prevProd
        ? lang === 'bn'
          ? 'আপনার হিসাবটি আপডেট করা হয়েছে!'
          : 'Your record has been updated!'
        : lang === 'bn'
        ? 'পণ্য সফলভাবে যোগ হয়েছে!'
        : 'Product added!';
      const toastSub = `${stampedProd.name} · ${formatQtyWithUnit(
        stampedProd.stockQty,
        stampedProd.unit,
        lang
      )} · ${formatMoney(stampedProd.sellingPrice, lang)}`;
      triggerUpdateToast(toastTitle, { message: toastSub, tone: 'success' });
      setActionNotice(
        lang === 'bn'
          ? autoStockInvoice
            ? autoStockInvoice.dueAmount > 0
              ? `"${stampedProd.name}" যোগ হয়েছে · নগদ: ${formatMoney(
                  autoStockInvoice.paidAmount,
                  lang
                )} · বাকি: ${formatMoney(autoStockInvoice.dueAmount, lang)} (${autoStockInvoice.supplierName})`
              : `"${stampedProd.name}" (${formatQtyWithUnit(addedQty, stampedProd.unit, lang)}) স্টকে যোগ হয়েছে ও ইনভয়েস তৈরি হয়েছে (${autoStockInvoice.invoiceNo})`
            : `"${stampedProd.name}" (${formatQtyWithUnit(stampedProd.stockQty, stampedProd.unit, lang)}) সেভ হয়েছে`
          : autoStockInvoice
          ? autoStockInvoice.dueAmount > 0
            ? `"${stampedProd.name}" added · Paid: ${formatMoney(
                autoStockInvoice.paidAmount,
                lang
              )} · Due: ${formatMoney(autoStockInvoice.dueAmount, lang)} (${autoStockInvoice.supplierName})`
            : `"${stampedProd.name}" added & stock invoice created (${autoStockInvoice.invoiceNo})`
          : `"${stampedProd.name}" (${formatQtyWithUnit(stampedProd.stockQty, stampedProd.unit, lang)}) saved`
      );
      // Silent background refresh after variants & invoice have finished persisting
      void syncFromSupabase(supabaseConfig, session?.userId, session?.businessId, { silent: true });
      return true;
    }

    triggerUpdateToast(
      prevProd
        ? lang === 'bn'
          ? 'আপনার হিসাবটি আপডেট করা হয়েছে!'
          : 'Your record has been updated!'
        : lang === 'bn'
        ? 'পণ্য সফলভাবে যোগ হয়েছে!'
        : 'Product added!',
      {
        message: `${stampedProd.name} · ${formatQtyWithUnit(
          stampedProd.stockQty,
          stampedProd.unit,
          lang
        )}`,
        tone: 'success',
      }
    );
    setActionNotice(
      lang === 'bn'
        ? autoStockInvoice
          ? autoStockInvoice.dueAmount > 0
            ? `"${stampedProd.name}" যোগ হয়েছে · নগদ: ${formatMoney(
                autoStockInvoice.paidAmount,
                lang
              )} · বাকি: ${formatMoney(autoStockInvoice.dueAmount, lang)} (${autoStockInvoice.supplierName})`
            : `"${stampedProd.name}" স্টকে যোগ হয়েছে ও ইনভয়েস তৈরি হয়েছে (${autoStockInvoice.invoiceNo})`
          : `"${stampedProd.name}" (${formatQtyWithUnit(stampedProd.stockQty, stampedProd.unit, lang)}) স্টকে যোগ হয়েছে`
        : autoStockInvoice
        ? autoStockInvoice.dueAmount > 0
          ? `"${stampedProd.name}" added · Paid: ${formatMoney(
              autoStockInvoice.paidAmount,
              lang
            )} · Due: ${formatMoney(autoStockInvoice.dueAmount, lang)} (${autoStockInvoice.supplierName})`
          : `"${stampedProd.name}" added & stock invoice created (${autoStockInvoice.invoiceNo})`
        : `"${stampedProd.name}" (${formatQtyWithUnit(stampedProd.stockQty, stampedProd.unit, lang)}) saved`
    );
    return true;
  };

  const handleDeleteProduct = async (id: string) => {
    lastLocalWriteRef.current = Date.now();
    const removedProd = products.find((p) => p.id === id);
    setProducts((prev) => prev.filter((p) => p.id !== id));
    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      const { error, mode } = await smartDeleteProduct(
        client,
        supabaseConfig.tableMapping.products,
        id,
        session?.userId
      );
      lastLocalWriteRef.current = Date.now();
      if (error) {
        if (removedProd) {
          setProducts((prev) => [removedProd, ...prev.filter((p) => p.id !== id)]);
        }
        setSyncNotice(`Delete product: ${error.message}`);
      } else {
        setSyncNotice(null);
        if (removedProd) {
          pushNotifications([
            {
              id: `prod_del:${id}:${Date.now()}`,
              type: 'product_updated',
              title:
                lang === 'bn'
                  ? `পণ্য মুছে ফেলা হয়েছে: ${removedProd.name}`
                  : `Product Deleted: ${removedProd.name}`,
              message: formatQtyWithUnit(removedProd.stockQty, removedProd.unit, lang),
              timestamp: new Date().toISOString(),
              read: false,
              source: 'web',
              productId: id,
            },
          ]);
          setActionNotice(
            mode === 'archived'
              ? lang === 'bn'
                ? `"${removedProd.name}" তালিকা থেকে সরানো হয়েছে (পুরোনো বিক্রয় ইনভয়েস সংরক্ষিত আছে)`
                : `"${removedProd.name}" removed from stock (past invoices preserved)`
              : lang === 'bn'
              ? `"${removedProd.name}" মুছে ফেলা হয়েছে`
              : `"${removedProd.name}" deleted`
          );
        }
        removeProductColorStocks(id, session?.userId);
        void broadcastInvoiceEvent(
          client,
          'product_updated',
          { productId: id, deleted: true },
          session?.userId,
          session?.businessId
        );
        void syncFromSupabase(supabaseConfig, session?.userId, session?.businessId, { silent: true });
      }
    }
  };

  const handleAdjustStock = async (id: string, delta: number) => {
    lastLocalWriteRef.current = Date.now();
    const target = products.find((p) => p.id === id);
    if (!target) return;
    const nextQty = Math.max(0, roundStockQty(target.stockQty + delta));
    let nextColorStocks = target.colorStocks;
    if (Array.isArray(target.colors) && target.colors.length === 1) {
      const singleColor = target.colors[0].trim();
      if (singleColor) {
        const existingKey = nextColorStocks
          ? Object.keys(nextColorStocks).find(
              (k) => k.trim().toLowerCase() === singleColor.toLowerCase()
            )
          : undefined;
        nextColorStocks = {
          ...(nextColorStocks || {}),
          [existingKey || singleColor]: nextQty,
        };
        saveProductColorStocks(id, nextColorStocks, session?.userId);
      }
    }
    const adjustedProd: Product = {
      ...target,
      colorStocks: nextColorStocks,
      stockQty: nextQty,
      updatedAt: new Date().toISOString(),
    };

    setProducts((prev) => [adjustedProd, ...prev.filter((p) => p.id !== id)]);
    prevProductsMapRef.current.set(id, adjustedProd);
    const sc = buildProductStockChange(target, adjustedProd);
    const adjNotif: AppNotification = {
      id: `stock_adj:${id}:${Date.now()}`,
      type: 'stock_update',
      title:
        delta < 0
          ? lang === 'bn'
            ? `স্টক কমেছে: ${target.name}`
            : `Stock Reduced: ${target.name}`
          : lang === 'bn'
          ? `স্টক বেড়েছে: ${target.name}`
          : `Stock Added: ${target.name}`,
      message: formatStockChangeMessage(sc, lang),
      timestamp: new Date().toISOString(),
      read: false,
      source: 'web',
      productId: id,
      stockChange: sc,
    };
    pushNotifications([adjNotif]);
    setStockChangeToast(adjNotif);

    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      const res = await fastUpdateStockQty(
        client,
        supabaseConfig.tableMapping.products,
        id,
        nextQty,
        session?.userId,
        {
          colorStocks: adjustedProd.colorStocks,
          colorImeis: adjustedProd.colorImeis,
          colors: adjustedProd.colors,
          ram: adjustedProd.ram,
          rom: adjustedProd.rom,
        }
      );
      let adjError: string | null = null;
      if (res.error) {
        const upRes = await smartUpsertRow(
          client,
          supabaseConfig.tableMapping.products,
          toProductRow(
            adjustedProd,
            session?.userId,
            session?.businessId,
            supabaseConfig.tableMapping.products
          )
        );
        if (upRes.error) {
          adjError = upRes.error.message;
          setSyncNotice(upRes.error.message);
        } else {
          setSyncNotice(null);
        }
      } else {
        setSyncNotice(null);
      }
      if (adjError) {
        setProducts((prev) => [target, ...prev.filter((p) => p.id !== id)]);
        prevProductsMapRef.current.set(id, target);
        saveProductColorStocks(id, target.colorStocks, session?.userId);
        triggerUpdateToast(
          lang === 'bn' ? 'স্টক আপডেট ব্যর্থ হয়েছে!' : 'Stock update failed!',
          { message: adjError, tone: 'error' }
        );
        return;
      }
      await syncProductColorVariantsToSupabase(
        client,
        adjustedProd,
        session?.userId,
        session?.businessId,
        supabaseConfig.tableMapping.products
      );
      lastLocalWriteRef.current = Date.now();
      triggerUpdateToast(
        lang === 'bn' ? 'স্টক আপডেট হয়েছে!' : 'Stock updated!',
        {
          message: `${target.name}: ${formatQtyWithUnit(nextQty, target.unit, lang)}`,
          tone: 'success',
        }
      );
      void broadcastInvoiceEvent(
        client,
        'product_updated',
        { productId: id },
        session?.userId,
        session?.businessId
      );
      void syncFromSupabase(supabaseConfig, session?.userId, session?.businessId, { silent: true });
    } else {
      triggerUpdateToast(
        lang === 'bn' ? 'স্টক আপডেট হয়েছে!' : 'Stock updated!',
        {
          message: `${target.name}: ${formatQtyWithUnit(nextQty, target.unit, lang)}`,
          tone: 'success',
        }
      );
    }
  };

  const handleCreateSale = async (
    invoice: SaleInvoice,
    opts?: {
      skipStockDeductIds?: Set<string>;
      skipRemoteSync?: boolean;
      invoiceFormat?: InvoicePrintFormat;
    }
  ) => {
    lastLocalWriteRef.current = Date.now();
    const cleanInvoice: SaleInvoice = {
      ...invoice,
      id: ensureUuid(invoice.id),
    };
    setInvoices((prev) => [cleanInvoice, ...prev]);

    // Deduct stock quantities cleanly with decimal precision (and matching per-color stock)
    const updatedProducts: Product[] = [];
    const nextProductList = products.map((p) => {
      if (opts?.skipStockDeductIds?.has(p.id)) return p;
      const matchedItems = cleanInvoice.items.filter((it) => it.productId === p.id);
      const soldQty = matchedItems.reduce((sum, it) => sum + Number(it.qty || 0), 0);
      if (soldQty <= 0) return p;
      let nextColorStocks = p.colorStocks;
      if (nextColorStocks) {
        for (const it of matchedItems) {
          nextColorStocks = adjustProductColorStocks(nextColorStocks, it.variant, -Number(it.qty || 0));
        }
        saveProductColorStocks(p.id, nextColorStocks, session?.userId);
      }
      const nextProd: Product = {
        ...p,
        colorStocks: nextColorStocks,
        stockQty: Math.max(0, roundStockQty(p.stockQty - soldQty)),
        updatedAt: new Date().toISOString(),
      };
      updatedProducts.push(nextProd);
      return nextProd;
    });
    setProducts((prev) => {
      const updatedMap = new Map(updatedProducts.map((up) => [up.id, up]));
      return prev.map((p) => updatedMap.get(p.id) || p);
    });
    void nextProductList;

    const remainingSummary = updatedProducts
      .map((up) =>
        lang === 'bn'
          ? `${up.name}: বাকি ${formatQtyWithUnit(up.stockQty, up.unit, lang)}`
          : `${up.name}: ${formatQtyWithUnit(up.stockQty, up.unit, lang)} left`
      )
      .join(' · ');

    seenInvoiceIdsRef.current.add(`sale:${cleanInvoice.id}`);
    // Web sale: immediately open InvoiceModal, show toast, AND increment notification badge
    setAutoPrintInvoice(false);
    setActiveInvoiceFormat(opts?.invoiceFormat || '80mm');
    setActiveInvoice(cleanInvoice);
    setSaleToast({ invoice: cleanInvoice, remainingSummary });
    {
      const saleSummary = getInvoiceProductSummary(cleanInvoice, lang);
      pushNotifications([
        {
          id: `sale:${cleanInvoice.id}`,
          type: 'sale',
          title:
            lang === 'bn'
              ? `নতুন বিক্রি (${cleanInvoice.invoiceNo})`
              : `New Sale (${cleanInvoice.invoiceNo})`,
          message: `${saleSummary.title}${saleSummary.extraCount > 0 ? ` +${formatCount(saleSummary.extraCount, lang)}` : ''} · ${formatMoney(cleanInvoice.grandTotal, lang)} · ${cleanInvoice.customerName}`,
          timestamp: cleanInvoice.createdAt || new Date().toISOString(),
          read: false,
          source: 'web',
          invoiceId: cleanInvoice.id,
        },
      ]);
    }

    // Upsert customer record if phone or non-walkin name provided
    let customerToSync: Customer | null = null;
    const cleanCustPhone = (cleanInvoice.customerPhone || '').trim();
    const hasRealPhone = Boolean(cleanCustPhone && cleanCustPhone !== '-');
    if (
      hasRealPhone ||
      (cleanInvoice.customerName &&
        cleanInvoice.customerName !== 'নগদ কাস্টমার' &&
        cleanInvoice.customerName !== 'Walk-in Customer')
    ) {
      const existing = customers.find(
        (c) =>
          (hasRealPhone && c.phone && c.phone.trim() === cleanCustPhone) ||
          c.name.trim().toLowerCase() === cleanInvoice.customerName.trim().toLowerCase()
      );
      if (existing) {
        customerToSync = {
          ...existing,
          totalPurchases: roundMoney(existing.totalPurchases + cleanInvoice.grandTotal),
          totalDue: roundMoney(existing.totalDue + cleanInvoice.dueAmount),
        };
        setCustomers((prev) =>
          prev.map((c) => (c.id === existing.id ? customerToSync! : c))
        );
      } else {
        customerToSync = {
          id: generateUuid(),
          name: cleanInvoice.customerName,
          phone: cleanInvoice.customerPhone || '-',
          address: cleanInvoice.customerAddress || '',
          totalPurchases: cleanInvoice.grandTotal,
          totalDue: cleanInvoice.dueAmount,
          createdAt: new Date().toISOString(),
        };
        setCustomers((prev) => [customerToSync!, ...prev]);
      }
    }

    const saleCashAdded = getSaleCashPaid(cleanInvoice);
    const nextInvoicesForCash = [cleanInvoice, ...invoices.filter((i) => i.id !== cleanInvoice.id)];
    const computedCashAfterSale = computeCashBreakdown({
      invoices: nextInvoicesForCash,
      expenses,
      cashTransactions,
      normalizeDate: (p, f) => {
        const raw = (p || f || '').trim();
        if (!raw) return '';
        return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : toLocalISODate(raw);
      },
    }).net;
    const updatedCashNow =
      typeof dbCashBalance === 'number' && Number.isFinite(dbCashBalance)
        ? roundMoney(dbCashBalance + saleCashAdded)
        : computedCashAfterSale;
    if (saleCashAdded > 0 && typeof dbCashBalance === 'number' && Number.isFinite(dbCashBalance)) {
      setDbCashBalance(updatedCashNow);
    }
    prevCashBalanceRef.current = updatedCashNow;

    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      const res = await completeSaleInSupabase(
        client,
        supabaseConfig,
        cleanInvoice,
        updatedProducts,
        customerToSync,
        session?.userId,
        session?.businessId
      );
      if (res.error) {
        setSyncNotice(res.error);
      }
      if (saleCashAdded > 0 && typeof dbCashBalance === 'number' && Number.isFinite(dbCashBalance)) {
        void updateDbCashBalanceInSupabase(
          client,
          supabaseConfig,
          updatedCashNow,
          session?.userId,
          session?.businessId
        );
      }
      void broadcastInvoiceEvent(
        client,
        'sale_invoice_created',
        { invoice: cleanInvoice, currentCash: updatedCashNow },
        session?.userId,
        session?.businessId
      );
      if (!opts?.skipRemoteSync) {
        void syncFromSupabase(supabaseConfig, session?.userId, session?.businessId, { silent: true });
      }
    }
  };

  const handleCreateManualSale = async (
    invoice: SaleInvoice,
    autoStockInvoice?: StockInvoice | null,
    stockOptions?: { addToStock: boolean; stockAddMode: 'keep_qty' | 'zero' }
  ) => {
    lastLocalWriteRef.current = Date.now();
    const nowIso = new Date().toISOString();
    const shouldAddToStock = stockOptions?.addToStock !== false;
    const stockAddMode = stockOptions?.stockAddMode || 'keep_qty';
    const keepQtyInStock = stockAddMode === 'keep_qty';

    // Match existing products by name (case-insensitive) so we never duplicate or corrupt real stock
    const existingByName = new Map<string, Product>();
    products.forEach((p) => {
      const key = String(p.name || '').trim().toLowerCase();
      if (key && !existingByName.has(key)) existingByName.set(key, p);
    });

    const createdProducts: Product[] = [];
    const createdByName = new Map<string, Product>();
    const skipStockDeductIds = new Set<string>();

    // First aggregate quantities & colorStocks for any brand-new manual product names
    const linkedSaleItems = invoice.items.map((it) => {
      const cleanName = String(it.name || '').trim();
      const key = cleanName.toLowerCase();
      if (!cleanName || existingByName.has(key) || !shouldAddToStock) {
        return it;
      }
      const itemQty = Math.max(0, roundStockQty(Number(it.qty) || 0));
      const itemColor = it.color?.trim() || '';
      const itemRam = it.ram?.trim() || '';
      const itemRom = it.rom?.trim() || '';
      const itemImei = it.imeiOrSerial?.trim() || '';
      let prod = createdByName.get(key);
      if (!prod) {
        const prodId = ensureUuid(generateUuid());
        const initialColors = itemColor ? [itemColor] : [];
        const initialColorStocks: Record<string, number> | undefined =
          keepQtyInStock && itemColor && itemQty > 0 ? { [itemColor]: itemQty } : undefined;
        prod = {
          id: prodId,
          category: 'other',
          brand: '',
          model: '',
          name: cleanName,
          unit: it.unit || 'piece',
          ram: itemRam || undefined,
          rom: itemRom || undefined,
          colors: initialColors,
          colorStocks: initialColorStocks,
          imeiOrSerial: itemImei || undefined,
          purchasePrice: roundMoney(Math.max(0, Number(it.purchasePrice) || 0)),
          sellingPrice: roundMoney(Math.max(0, Number(it.unitPrice) || 0)),
          stockQty: keepQtyInStock ? itemQty : 0,
          initialQty: keepQtyInStock ? itemQty : 0,
          lowStockThreshold: 0,
          entryDate: invoice.saleDate || getTodayISO(),
          notes:
            lang === 'bn'
              ? keepQtyInStock
                ? `ম্যানুয়াল বিক্রি (${invoice.invoiceNo}) থেকে স্টকে যুক্ত`
                : `ম্যানুয়াল বিক্রি (${invoice.invoiceNo}) থেকে অটো যুক্ত · স্টক ০`
              : keepQtyInStock
              ? `Added to stock from manual sale (${invoice.invoiceNo})`
              : `Auto-added from manual sale (${invoice.invoiceNo}) · Stock 0`,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        createdByName.set(key, prod);
        createdProducts.push(prod);
        if (keepQtyInStock) skipStockDeductIds.add(prodId);
      } else {
        // Merge duplicate cart lines for the same new manual product name
        if (keepQtyInStock && itemQty > 0) {
          prod.stockQty = roundStockQty(prod.stockQty + itemQty);
          prod.initialQty = roundStockQty((prod.initialQty || 0) + itemQty);
        }
        if (itemColor) {
          if (!prod.colors.some((c) => c.trim().toLowerCase() === itemColor.toLowerCase())) {
            prod.colors = [...prod.colors, itemColor];
          }
          if (keepQtyInStock && itemQty > 0) {
            const nextMap: Record<string, number> = { ...(prod.colorStocks || {}) };
            const matchKey = Object.keys(nextMap).find(
              (k) => k.trim().toLowerCase() === itemColor.toLowerCase()
            );
            const targetKey = matchKey || itemColor;
            nextMap[targetKey] = roundStockQty((nextMap[targetKey] || 0) + itemQty);
            prod.colorStocks = nextMap;
          }
        }
        if (!prod.ram && itemRam) prod.ram = itemRam;
        if (!prod.rom && itemRom) prod.rom = itemRom;
        if (!prod.imeiOrSerial && itemImei) prod.imeiOrSerial = itemImei;
        if (!prod.purchasePrice && it.purchasePrice > 0) {
          prod.purchasePrice = roundMoney(it.purchasePrice);
        }
        if (!prod.sellingPrice && it.unitPrice > 0) {
          prod.sellingPrice = roundMoney(it.unitPrice);
        }
      }
      return {
        ...it,
        productId: prod.id,
      };
    });

    const linkedSaleInvoice: SaleInvoice = {
      ...invoice,
      items: linkedSaleItems,
    };

    const client = getSupabaseClient(supabaseConfig);
    const syncErrors: string[] = [];

    // Step 1: Add createdProducts locally AND persist them to Supabase `products` FIRST
    // so `sale_items.product_id` and `stock_invoices` always reference an existing product row.
    if (createdProducts.length > 0) {
      createdProducts.forEach((cp) => {
        prevProductsMapRef.current.set(cp.id, cp);
        if (cp.colorStocks && Object.keys(cp.colorStocks).length > 0) {
          saveProductColorStocks(cp.id, cp.colorStocks, session?.userId);
        }
      });
      setProducts((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const missing = createdProducts.filter((cp) => !existingIds.has(cp.id));
        return missing.length > 0 ? [...missing, ...prev] : prev;
      });
      if (client) {
        const prodTbl = supabaseConfig.tableMapping.products || 'products';
        for (const cp of createdProducts) {
          const { error: prodErr } = await smartUpsertRow(
            client,
            prodTbl,
            toProductRow(cp, session?.userId, session?.businessId, prodTbl)
          );
          if (prodErr) {
            syncErrors.push(`Product sync (${cp.name}): ${prodErr.message}`);
          } else {
            await syncProductColorVariantsToSupabase(
              client,
              cp,
              session?.userId,
              session?.businessId,
              prodTbl
            ).catch(() => undefined);
            void broadcastInvoiceEvent(
              client,
              'product_updated',
              { productId: cp.id },
              session?.userId,
              session?.businessId
            );
          }
        }
      }
    }

    // Step 2: Persist Sale Invoice (without premature background sync & without subtracting newly added keep_qty stock)
    await handleCreateSale(linkedSaleInvoice, {
      skipStockDeductIds,
      skipRemoteSync: true,
    });

    // Step 3: Persist linked Stock Purchase Invoice (when buy price > 0)
    if (autoStockInvoice) {
      lastLocalWriteRef.current = Date.now();
      const linkedPurchaseItems = (autoStockInvoice.items || []).map((pi) => {
        const key = String(pi.productName || '').trim().toLowerCase();
        const matchedProd = createdByName.get(key) || existingByName.get(key);
        return matchedProd ? { ...pi, productId: matchedProd.id } : pi;
      });
      const cleanStockInv: StockInvoice = {
        ...autoStockInvoice,
        id: ensureUuid(autoStockInvoice.id),
        items: linkedPurchaseItems,
      };
      seenInvoiceIdsRef.current.add(`stock:${cleanStockInv.id}`);
      setStockInvoices((prev) => [cleanStockInv, ...prev]);
      pushNotifications([
        {
          id: `stock:${cleanStockInv.id}`,
          type: 'stock_invoice',
          title:
            lang === 'bn'
              ? `নতুন স্টক ইনভয়েস (${cleanStockInv.invoiceNo})`
              : `New Stock Invoice (${cleanStockInv.invoiceNo})`,
          message: `${formatMoney(cleanStockInv.totalAmount, lang)} · ${cleanStockInv.supplierName}`,
          timestamp: cleanStockInv.createdAt || new Date().toISOString(),
          read: false,
          source: 'web',
          invoiceId: cleanStockInv.id,
        },
      ]);
      setStockToast({
        invoice: cleanStockInv,
        summaryText:
          lang === 'bn'
            ? `ম্যানুয়াল ক্রয় (${cleanStockInv.items.length}টি পণ্য) · বিক্রি ${linkedSaleInvoice.invoiceNo}`
            : `Manual purchase (${cleanStockInv.items.length} items) · Sale ${linkedSaleInvoice.invoiceNo}`,
      });
      const manualProfit = getEffectiveSaleProfit(linkedSaleInvoice);
      const manualCashAdded = getSaleCashPaid(linkedSaleInvoice);
      setActionNotice(
        lang === 'bn'
          ? `ম্যানুয়াল বিক্রি (${linkedSaleInvoice.invoiceNo}), ক্রয় ইনভয়েস (${cleanStockInv.invoiceNo})${
              createdProducts.length > 0
                ? keepQtyInStock
                  ? ` ও ${formatCount(createdProducts.length, lang)}টি পণ্য স্টকে যুক্ত`
                  : ` ও ${formatCount(createdProducts.length, lang)}টি পণ্য ০ স্টকে যুক্ত`
                : ''
            }${manualProfit > 0 ? ` · লাভ: ${formatMoney(manualProfit, lang)}` : ''}${
              manualCashAdded > 0 ? ` · ক্যাশে যোগ: ${formatMoney(manualCashAdded, lang)}` : ''
            }।`
          : `Manual sale (${linkedSaleInvoice.invoiceNo}) and purchase invoice (${cleanStockInv.invoiceNo}) created.`
      );

      if (client) {
        const stockInvTbl = supabaseConfig.tableMapping.stockInvoices || 'stock_invoices';
        const { error: stockInvErr } = await smartUpsertRow(
          client,
          stockInvTbl,
          toStockInvoiceRow(cleanStockInv, session?.userId, session?.businessId, stockInvTbl)
        );
        if (stockInvErr) {
          syncErrors.push(`Stock Invoice sync: ${stockInvErr.message}`);
        }
        lastLocalWriteRef.current = Date.now();
        void broadcastInvoiceEvent(
          client,
          'stock_invoice_created',
          { invoice: cleanStockInv },
          session?.userId,
          session?.businessId
        );
      }
    } else if (createdProducts.length > 0) {
      const manualProfit = getEffectiveSaleProfit(linkedSaleInvoice);
      const manualCashAdded = getSaleCashPaid(linkedSaleInvoice);
      setActionNotice(
        lang === 'bn'
          ? `ম্যানুয়াল বিক্রি (${linkedSaleInvoice.invoiceNo}) ও ${formatCount(createdProducts.length, lang)}টি পণ্য ${
              keepQtyInStock ? 'স্টকে' : '০ স্টকে'
            } যুক্ত হয়েছে${manualProfit > 0 ? ` · লাভ: ${formatMoney(manualProfit, lang)}` : ''}${
              manualCashAdded > 0 ? ` · ক্যাশে যোগ: ${formatMoney(manualCashAdded, lang)}` : ''
            }।`
          : `Manual sale (${linkedSaleInvoice.invoiceNo}) created and ${createdProducts.length} product(s) added to Stock.`
      );
    }

    if (syncErrors.length > 0) {
      setSyncNotice(syncErrors.join(' | '));
    }

    // Step 4: Trigger ONE clean background sync AFTER products, sale, and stock invoice are all saved
    if (client) {
      lastLocalWriteRef.current = Date.now();
      void syncFromSupabase(supabaseConfig, session?.userId, session?.businessId, { silent: true });
    }
  };

  const handleUpdateSale = async (
    updatedInvoice: SaleInvoice,
    originalInvoice: SaleInvoice
  ) => {
    lastLocalWriteRef.current = Date.now();
    const cleanInvoice: SaleInvoice = {
      ...updatedInvoice,
      id: ensureUuid(updatedInvoice.id),
    };
    setInvoices((prev) =>
      prev.map((inv) => (inv.id === originalInvoice.id ? cleanInvoice : inv))
    );
    if (activeInvoice?.id === originalInvoice.id) {
      setActiveInvoice(cleanInvoice);
    }

    // Reconcile stock delta: restore old sold qty, deduct new sold qty
    const oldQtyByProd = new Map<string, number>();
    for (const it of originalInvoice.items) {
      if (!it.productId) continue;
      oldQtyByProd.set(
        it.productId,
        roundStockQty((oldQtyByProd.get(it.productId) || 0) + Number(it.qty || 0))
      );
    }
    const newQtyByProd = new Map<string, number>();
    for (const it of cleanInvoice.items) {
      if (!it.productId) continue;
      newQtyByProd.set(
        it.productId,
        roundStockQty((newQtyByProd.get(it.productId) || 0) + Number(it.qty || 0))
      );
    }
    const touchedIds = new Set<string>([
      ...oldQtyByProd.keys(),
      ...newQtyByProd.keys(),
    ]);
    const updatedProducts: Product[] = [];
    if (touchedIds.size > 0) {
      const nextProductList = products.map((p) => {
        if (!touchedIds.has(p.id)) return p;
        const oldQ = oldQtyByProd.get(p.id) || 0;
        const newQ = newQtyByProd.get(p.id) || 0;
        const delta = roundStockQty(newQ - oldQ);
        let nextColorStocks = p.colorStocks;
        let colorChanged = false;
        if (nextColorStocks) {
          const oldItems = originalInvoice.items.filter((it) => it.productId === p.id);
          const newItems = cleanInvoice.items.filter((it) => it.productId === p.id);
          const beforeJson = JSON.stringify(nextColorStocks);
          for (const it of oldItems) {
            nextColorStocks = adjustProductColorStocks(nextColorStocks, it.variant, Number(it.qty || 0));
          }
          for (const it of newItems) {
            nextColorStocks = adjustProductColorStocks(nextColorStocks, it.variant, -Number(it.qty || 0));
          }
          colorChanged = JSON.stringify(nextColorStocks) !== beforeJson;
          if (colorChanged) {
            saveProductColorStocks(p.id, nextColorStocks, session?.userId);
          }
        }
        if (Math.abs(delta) < 0.0001 && !colorChanged) return p;
        const nextProd: Product = {
          ...p,
          colorStocks: nextColorStocks,
          stockQty: Math.max(0, roundStockQty(p.stockQty - delta)),
          updatedAt: new Date().toISOString(),
        };
        updatedProducts.push(nextProd);
        return nextProd;
      });
      setProducts(nextProductList);
    }

    // Adjust customer purchase/due totals by the invoice difference
    let customerToSync: Customer | null = null;
    const totalDiff = roundMoney(cleanInvoice.grandTotal - originalInvoice.grandTotal);
    const dueDiff = roundMoney(cleanInvoice.dueAmount - originalInvoice.dueAmount);
    const cleanCustPhone = (cleanInvoice.customerPhone || '').trim();
    const hasRealPhone = Boolean(cleanCustPhone && cleanCustPhone !== '-');
    if (Math.abs(totalDiff) > 0.009 || Math.abs(dueDiff) > 0.009) {
      const existing = customers.find(
        (c) =>
          (cleanInvoice.customerId && c.id === cleanInvoice.customerId) ||
          (hasRealPhone && c.phone && c.phone.trim() === cleanCustPhone) ||
          c.name.trim().toLowerCase() === cleanInvoice.customerName.trim().toLowerCase()
      );
      if (existing) {
        customerToSync = {
          ...existing,
          totalPurchases: Math.max(0, roundMoney(existing.totalPurchases + totalDiff)),
          totalDue: Math.max(0, roundMoney(existing.totalDue + dueDiff)),
        };
        setCustomers((prev) =>
          prev.map((c) => (c.id === existing.id ? customerToSync! : c))
        );
      }
    }

    setActionNotice(
      lang === 'bn'
        ? `ইনভয়েস (${cleanInvoice.invoiceNo}) আপডেট হয়েছে এবং স্টক সমন্বয় করা হয়েছে।`
        : `Invoice (${cleanInvoice.invoiceNo}) updated and stock adjusted.`
    );

    pushNotifications([
      {
        id: `sale_upd:${cleanInvoice.id}:${Date.now()}`,
        type: 'sale',
        title:
          lang === 'bn'
            ? `বিক্রয় ইনভয়েস আপডেট (${cleanInvoice.invoiceNo})`
            : `Sale Updated (${cleanInvoice.invoiceNo})`,
        message: `${formatMoney(cleanInvoice.grandTotal, lang)} · ${cleanInvoice.customerName}`,
        timestamp: new Date().toISOString(),
        read: false,
        source: 'web',
        invoiceId: cleanInvoice.id,
      },
    ]);

    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      const res = await updateSaleInSupabase(
        client,
        supabaseConfig,
        cleanInvoice,
        updatedProducts,
        customerToSync,
        session?.userId,
        session?.businessId
      );
      if (res.error) {
        setSyncNotice(res.error);
      } else {
        setSyncNotice(null);
      }
      void broadcastInvoiceEvent(
        client,
        'product_updated',
        { invoiceId: cleanInvoice.id },
        session?.userId,
        session?.businessId
      );
    }
  };

  const handleDeleteInvoice = async (id: string) => {
    lastLocalWriteRef.current = Date.now();
    const removedInv = invoices.find((inv) => inv.id === id);
    setInvoices((prev) => prev.filter((inv) => inv.id !== id));
    if (removedInv) {
      pushNotifications([
        {
          id: `sale_del:${id}:${Date.now()}`,
          type: 'sale',
          title:
            lang === 'bn'
              ? `বিক্রয় ইনভয়েস মুছে ফেলা হয়েছে (${removedInv.invoiceNo})`
              : `Sale Deleted (${removedInv.invoiceNo})`,
          message: `${formatMoney(removedInv.grandTotal, lang)} · ${removedInv.customerName}`,
          timestamp: new Date().toISOString(),
          read: false,
          source: 'web',
        },
      ]);
    }
    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      let q = client.from(supabaseConfig.tableMapping.sales).delete().eq('id', id);
      if (isUuid(session?.userId)) q = q.eq('user_id', session!.userId!);
      await q;
    }
  };

  // --- Expenses CRUD ---
  const handleSaveExpense = async (expense: Expense) => {
    lastLocalWriteRef.current = Date.now();
    const isNew = !expenses.some((e) => e.id === ensureUuid(expense.id));
    const cleanExp: Expense = {
      ...expense,
      id: ensureUuid(expense.id),
      updatedAt: new Date().toISOString(),
    };
    setExpenses((prev) => [cleanExp, ...prev.filter((e) => e.id !== cleanExp.id)]);
    prevExpensesIdsRef.current.add(cleanExp.id);

    const cleanTitle = formatExpenseTitle(cleanExp, lang);
    const cleanDesc = formatExpenseDescription(cleanExp, lang);
    if (isNew) {
      seenInvoiceIdsRef.current.add(`expense:${cleanExp.id}`);
      pushNotifications([
        {
          id: `expense:${cleanExp.id}`,
          type: 'expense',
          title: lang === 'bn' ? `নতুন খরচ: ${cleanTitle}` : `New Expense: ${cleanTitle}`,
          message: [formatMoney(cleanExp.amount, lang), cleanExp.expenseDate, cleanDesc]
            .filter(Boolean)
            .join(' · '),
          timestamp: cleanExp.createdAt || new Date().toISOString(),
          read: false,
          source: 'web',
          expenseId: cleanExp.id,
        },
      ]);
    } else {
      pushNotifications([
        {
          id: `expense_upd:${cleanExp.id}:${Date.now()}`,
          type: 'expense',
          title: lang === 'bn' ? `খরচ আপডেট: ${cleanTitle}` : `Expense Updated: ${cleanTitle}`,
          message: [formatMoney(cleanExp.amount, lang), cleanExp.expenseDate, cleanDesc]
            .filter(Boolean)
            .join(' · '),
          timestamp: new Date().toISOString(),
          read: false,
          source: 'web',
          expenseId: cleanExp.id,
        },
      ]);
    }

    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      const expTbl = supabaseConfig.tableMapping.expenses || 'expenses';
      const { error } = await smartUpsertRow(
        client,
        expTbl,
        toExpenseRow(cleanExp, session?.userId, session?.businessId, expTbl)
      );
      if (error) {
        setSyncNotice(`Expenses sync: ${error.message}`);
      } else {
        setSyncNotice(null);
        setActionNotice(
          lang === 'bn'
            ? `"${cleanTitle}" খরচ সেভ হয়েছে`
            : `Expense "${cleanTitle}" saved`
        );
        void broadcastInvoiceEvent(
          client,
          'expense_created',
          {
            expense: cleanExp,
            notificationTitle:
              lang === 'bn' ? `নতুন খরচ: ${cleanTitle}` : `New Expense: ${cleanTitle}`,
            notificationMessage: [
              formatMoney(cleanExp.amount, lang),
              cleanExp.expenseDate,
              cleanDesc,
            ]
              .filter(Boolean)
              .join(' · '),
          },
          session?.userId,
          session?.businessId
        );
      }
    }
  };

  const handleDeleteExpense = async (id: string) => {
    lastLocalWriteRef.current = Date.now();
    const removedExp = expenses.find((e) => e.id === id);
    setExpenses((prev) => prev.filter((e) => e.id !== id));
    if (removedExp) {
      pushNotifications([
        {
          id: `expense_del:${id}:${Date.now()}`,
          type: 'expense',
          title:
            lang === 'bn'
              ? `খরচ মুছে ফেলা হয়েছে: ${formatExpenseTitle(removedExp, lang)}`
              : `Expense Deleted: ${formatExpenseTitle(removedExp, lang)}`,
          message: [formatMoney(removedExp.amount, lang), removedExp.expenseDate]
            .filter(Boolean)
            .join(' · '),
          timestamp: new Date().toISOString(),
          read: false,
          source: 'web',
        },
      ]);
    }
    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      const expTbl = supabaseConfig.tableMapping.expenses || 'expenses';
      let q = client.from(expTbl).delete().eq('id', id);
      if (isUuid(session?.userId)) q = q.eq('user_id', session!.userId!);
      const { error } = await q;
      if (error) setSyncNotice(`Delete expense: ${error.message}`);
    }
  };

  // --- Stock Purchase & Stock Invoices CRUD ---
  const handleCompleteStockPurchase = async (
    invoice: StockInvoice,
    newProducts: Product[],
    updatedProducts: Product[]
  ) => {
    lastLocalWriteRef.current = Date.now();
    const allProdLookup = new Map<string, Product>();
    [...products, ...newProducts, ...updatedProducts].forEach((p) => {
      allProdLookup.set(p.id, p);
    });
    const cleanInv: StockInvoice = {
      ...invoice,
      id: ensureUuid(invoice.id),
      items: invoice.items.map((it) => {
        const prod = allProdLookup.get(it.productId);
        if (!prod) return it;
        return {
          ...it,
          brand: it.brand || prod.brand || '',
          model: it.model || prod.model || '',
          color: it.color || (prod.colors || []).filter(Boolean).join(', '),
          ram: it.ram || prod.ram || '',
          rom: it.rom || prod.rom || '',
          imeiOrSerial: it.imeiOrSerial || prod.imeiOrSerial || '',
        };
      }),
    };
    seenInvoiceIdsRef.current.add(`stock:${cleanInv.id}`);
    setStockInvoices((prev) => [cleanInv, ...prev]);

    setProducts((prev) => {
      const updatedMap = new Map(updatedProducts.map((p) => [p.id, p]));
      const replaced = prev.map((p) => updatedMap.get(p.id) || p);
      return [...newProducts, ...replaced];
    });

    const firstPurItem = cleanInv.items[0];
    pushNotifications([
      {
        id: `stock:${cleanInv.id}`,
        type: 'stock_invoice',
        title:
          lang === 'bn'
            ? `নতুন স্টক ইনভয়েস (${cleanInv.invoiceNo})`
            : `New Stock Invoice (${cleanInv.invoiceNo})`,
        message: firstPurItem
          ? [
              firstPurItem.productName,
              formatQtyWithUnit(firstPurItem.qty, firstPurItem.unit, lang),
              formatMoney(cleanInv.totalAmount, lang),
              cleanInv.supplierName || '',
            ]
              .filter(Boolean)
              .join(' · ')
          : `${formatMoney(cleanInv.totalAmount, lang)}${cleanInv.supplierName ? ` · ${cleanInv.supplierName}` : ''}`,
        timestamp: cleanInv.createdAt || new Date().toISOString(),
        read: false,
        source: 'web',
        invoiceId: cleanInv.id,
      },
    ]);
    setStockToast({
      invoice: cleanInv,
      summaryText: firstPurItem
        ? [
            firstPurItem.productName,
            formatQtyWithUnit(firstPurItem.qty, firstPurItem.unit, lang),
            firstPurItem.color ? `${lang === 'bn' ? 'কালার' : 'Color'}: ${firstPurItem.color}` : '',
          ]
            .filter(Boolean)
            .join(' · ')
        : cleanInv.supplierName,
    });
    setActionNotice(
      lang === 'bn'
        ? `স্টক ক্রয় সম্পন্ন হয়েছে (${cleanInv.invoiceNo}) — স্টক আপডেট করা হয়েছে।`
        : `Stock purchase completed (${cleanInv.invoiceNo}) — inventory updated.`
    );
    setAutoPrintStockInvoice(false);
    setActiveStockInvoice(cleanInv);

    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      const m = supabaseConfig.tableMapping;
      const stockInvTbl = m.stockInvoices || 'stock_invoices';
      const invPromise = smartUpsertRow(
        client,
        stockInvTbl,
        toStockInvoiceRow(cleanInv, session?.userId, session?.businessId)
      ).then(({ error }) => {
        if (error) setSyncNotice(`Stock Invoice sync: ${error.message}`);
      });

      const productTaskFns: Array<() => Promise<any>> = [
        ...newProducts.map(
          (np) => () =>
            smartUpsertRow(
              client,
              m.products,
              toProductRow(np, session?.userId, session?.businessId, m.products)
            ).then((res) => {
              if (!res.error) {
                void syncProductColorVariantsToSupabase(
                  client,
                  np,
                  session?.userId,
                  session?.businessId,
                  m.products
                );
              }
              return res;
            })
        ),
        ...updatedProducts.map(
          (up) => () =>
            fastUpdateStockQty(client, m.products, up.id, up.stockQty, session?.userId, {
              colorStocks: up.colorStocks,
              colorImeis: up.colorImeis,
              colors: up.colors,
              ram: up.ram,
              rom: up.rom,
            })
              .then((res) => {
                if (res.error) {
                  return smartUpsertRow(
                    client,
                    m.products,
                    toProductRow(up, session?.userId, session?.businessId, m.products)
                  );
                }
                return res;
              })
              .then((res) => {
                if (!res.error) {
                  void syncProductColorVariantsToSupabase(
                    client,
                    up,
                    session?.userId,
                    session?.businessId,
                    m.products
                  );
                }
                return res;
              })
        ),
      ];

      const results: any[] = [];
      const batchSize = 3;
      for (let i = 0; i < productTaskFns.length; i += batchSize) {
        const chunk = productTaskFns.slice(i, i + batchSize).map((fn) => fn());
        const chunkRes = await Promise.all(chunk);
        results.push(...chunkRes);
      }
      await invPromise;
      lastLocalWriteRef.current = Date.now();
      const firstProdErr = results.find((r) => r?.error)?.error?.message;
      if (firstProdErr) {
        setSyncNotice(`Products sync: ${firstProdErr}`);
      }
      void broadcastInvoiceEvent(
        client,
        'stock_invoice_created',
        { invoice: cleanInv },
        session?.userId,
        session?.businessId
      );
      void broadcastInvoiceEvent(
        client,
        'product_updated',
        { invoiceId: cleanInv.id },
        session?.userId,
        session?.businessId
      );
      // Silent non-blocking background pull (zero spinner/notice)
      void syncFromSupabase(supabaseConfig, session?.userId, session?.businessId, { silent: true });
    }
  };

  const handleDeleteStockInvoice = async (id: string) => {
    lastLocalWriteRef.current = Date.now();
    const removedStock = stockInvoices.find((inv) => inv.id === id);
    setStockInvoices((prev) => prev.filter((inv) => inv.id !== id));
    if (removedStock) {
      pushNotifications([
        {
          id: `stock_del:${id}:${Date.now()}`,
          type: 'stock_invoice',
          title:
            lang === 'bn'
              ? `স্টক ইনভয়েস মুছে ফেলা হয়েছে (${removedStock.invoiceNo})`
              : `Stock Invoice Deleted (${removedStock.invoiceNo})`,
          message: `${formatMoney(removedStock.totalAmount, lang)} · ${removedStock.supplierName}`,
          timestamp: new Date().toISOString(),
          read: false,
          source: 'web',
        },
      ]);
    }
    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      const tbl = supabaseConfig.tableMapping.stockInvoices || 'stock_invoices';
      let q = client.from(tbl).delete().eq('id', id);
      if (isUuid(session?.userId)) q = q.eq('user_id', session!.userId!);
      const { error } = await q;
      if (error) setSyncNotice(`Delete stock invoice: ${error.message}`);
    }
  };

  const handleSaveCustomer = async (customer: Customer) => {
    lastLocalWriteRef.current = Date.now();
    setCustomers((prev) => [customer, ...prev]);
    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      await smartUpsertRow(
        client,
        supabaseConfig.tableMapping.customers,
        toCustomerRow(customer, session?.userId, session?.businessId)
      );
    }
  };

  const handleAddDue = async (data: NewDueInput) => {
    lastLocalWriteRef.current = Date.now();
    const cleanName = data.customerName.trim();
    const cleanPhone = data.customerPhone.trim();
    const hasRealPhone = Boolean(cleanPhone && cleanPhone !== '-');
    const dueAmt = roundMoney(Math.max(0, data.amount));
    if (!cleanName || dueAmt <= 0) return;

    const existing = customers.find(
      (c) =>
        (hasRealPhone && c.phone && c.phone.trim() === cleanPhone) ||
        c.name.trim().toLowerCase() === cleanName.toLowerCase()
    );

    let savedCustomer: Customer;
    if (existing) {
      savedCustomer = {
        ...existing,
        phone: existing.phone && existing.phone !== '-' ? existing.phone : cleanPhone || '-',
        address: existing.address || data.customerAddress.trim() || data.note.trim(),
        totalDue: roundMoney((existing.totalDue || 0) + dueAmt),
      };
      setCustomers((prev) =>
        prev.map((c) => (c.id === existing.id ? savedCustomer : c))
      );
    } else {
      savedCustomer = {
        id: generateUuid(),
        name: cleanName,
        phone: cleanPhone || '-',
        address: data.customerAddress.trim() || data.note.trim(),
        totalPurchases: 0,
        totalDue: dueAmt,
        createdAt: new Date(`${data.date || getTodayISO()}T12:00:00`).toISOString(),
      };
      setCustomers((prev) => [savedCustomer, ...prev]);
    }

    pushNotifications([
      {
        id: `due_add:${savedCustomer.id}:${Date.now()}`,
        type: 'expense',
        title:
          lang === 'bn'
            ? `নতুন বাকি যোগ: ${cleanName}`
            : `New Due Added: ${cleanName}`,
        message: `${formatMoney(dueAmt, lang)}${cleanPhone ? ` · ${cleanPhone}` : ''}`,
        timestamp: new Date().toISOString(),
        read: false,
        source: 'web',
      },
    ]);
    setActionNotice(
      lang === 'bn'
        ? `${cleanName}-এর ${formatMoney(dueAmt, lang)} নতুন বাকি যোগ হয়েছে এবং বাকি লিস্টে সমন্বয় হয়েছে।`
        : `Added ${formatMoney(dueAmt, lang)} due for ${cleanName} to the customer due list.`
    );

    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      await smartUpsertRow(
        client,
        supabaseConfig.tableMapping.customers,
        toCustomerRow(savedCustomer, session?.userId, session?.businessId)
      );
    }
  };

  const handleAddCashTransaction = async (tx: CashTransaction) => {
    lastLocalWriteRef.current = Date.now();
    const cleanTx: CashTransaction = {
      ...tx,
      id: ensureUuid(tx.id),
    };
    const nextCashList = [cleanTx, ...cashTransactions.filter((t) => t.id !== cleanTx.id)];
    setCashTransactions(nextCashList);

    // Compute exact remaining overall cash balance after this transaction
    const remainingCash = computeCashBreakdown({
      invoices,
      expenses,
      cashTransactions: nextCashList,
      normalizeDate: (p, f) => {
        const raw = (p || f || '').trim();
        if (!raw) return '';
        return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : toLocalISODate(raw);
      },
    }).net;
    prevCashBalanceRef.current = remainingCash;
    seenInvoiceIdsRef.current.add(`cashtx_notif:${cleanTx.id}`);
    prevCashTxIdsRef.current.add(cleanTx.id);

    const methodText = cleanTx.method;
    if (cleanTx.type === 'cash_in') {
      const notifTitle =
        lang === 'bn'
          ? `ক্যাশ যোগ: ${formatMoney(cleanTx.amount, lang)}`
          : `Cash Added: ${formatMoney(cleanTx.amount, lang)}`;
      const notifMsg = [
        cleanTx.note || (lang === 'bn' ? 'সরাসরি ক্যাশে যোগ' : 'Manual cash in'),
        `${lang === 'bn' ? 'বর্তমান ক্যাশ' : 'Balance'}: ${formatMoney(remainingCash, lang)}`,
      ].join(' · ');
      pushNotifications([
        {
          id: `cashtx:${cleanTx.id}`,
          type: 'expense',
          title: notifTitle,
          message: notifMsg,
          timestamp: cleanTx.createdAt || new Date().toISOString(),
          read: false,
          source: 'web',
        },
      ]);
      setActionNotice(
        lang === 'bn'
          ? `ক্যাশে ${formatMoney(cleanTx.amount, lang)} যোগ হয়েছে। বর্তমান ক্যাশ: ${formatMoney(remainingCash, lang)}।`
          : `Added ${formatMoney(cleanTx.amount, lang)} to cash box. Balance: ${formatMoney(remainingCash, lang)}.`
      );
      const client = getSupabaseClient(supabaseConfig);
      if (client) {
        void broadcastInvoiceEvent(
          client,
          'expense_created',
          {
            cashTransaction: { ...cleanTx, documentUrl: undefined },
            currentCash: remainingCash,
            notificationTitle: notifTitle,
            notificationMessage: notifMsg,
          },
          session?.userId,
          session?.businessId
        );
      }
      return;
    }

    if (cleanTx.type === 'deposit') {
      const refText = cleanTx.txId
        ? `${lang === 'bn' ? 'রসিদ' : 'Ref'}: ${cleanTx.txId}`
        : '';
      const depositTitle =
        lang === 'bn'
          ? `ক্যাশ জমা (${methodText})${cleanTx.accountName ? ` — ${cleanTx.accountName}` : ''}`
          : `Cash Deposit (${methodText})${cleanTx.accountName ? ` — ${cleanTx.accountName}` : ''}`;
      const notifMsg = [
        formatMoney(cleanTx.amount, lang),
        refText,
        cleanTx.note || '',
        `${lang === 'bn' ? 'অবশিষ্ট ক্যাশ' : 'Remaining'}: ${formatMoney(remainingCash, lang)}`,
      ]
        .filter(Boolean)
        .join(' · ');

      seenInvoiceIdsRef.current.add(`expense:${cleanTx.id}`);
      prevExpensesIdsRef.current.add(cleanTx.id);
      pushNotifications([
        {
          id: `cashtx:${cleanTx.id}`,
          type: 'expense',
          title: depositTitle,
          message: notifMsg,
          timestamp: cleanTx.createdAt || new Date().toISOString(),
          read: false,
          source: 'web',
        },
      ]);
      setActionNotice(
        lang === 'bn'
          ? `${formatMoney(cleanTx.amount, lang)} ক্যাশ জমা হয়েছে। অবশিষ্ট ক্যাশ: ${formatMoney(remainingCash, lang)}।`
          : `Deposited ${formatMoney(cleanTx.amount, lang)}. Remaining cash: ${formatMoney(remainingCash, lang)}.`
      );

      const client = getSupabaseClient(supabaseConfig);
      if (client) {
        const expTbl = supabaseConfig.tableMapping.expenses || 'expenses';
        const mappedMethod: Expense['paymentMethod'] =
          cleanTx.method === 'BANK' ||
          cleanTx.method === 'BKASH' ||
          cleanTx.method === 'NAGAD' ||
          cleanTx.method === 'CASH'
            ? cleanTx.method
            : 'CASH';
        const depositExp: Expense = {
          id: cleanTx.id,
          expenseDate: cleanTx.date,
          name: depositTitle,
          category: 'other',
          description: buildCashTxExpenseDescription(cleanTx, remainingCash),
          amount: cleanTx.amount,
          paymentMethod: mappedMethod,
          createdAt: cleanTx.createdAt,
          updatedAt: new Date().toISOString(),
        };
        const { error } = await smartUpsertRow(
          client,
          expTbl,
          toExpenseRow(depositExp, session?.userId, session?.businessId, expTbl)
        );
        if (error) {
          setSyncNotice(`Cash deposit sync: ${error.message}`);
        } else {
          setSyncNotice(null);
        }
        void broadcastInvoiceEvent(
          client,
          'expense_created',
          {
            expense: depositExp,
            cashTransaction: { ...cleanTx, documentUrl: undefined },
            currentCash: remainingCash,
            notificationTitle: depositTitle,
            notificationMessage: notifMsg,
          },
          session?.userId,
          session?.businessId
        );
      }
    }
  };

  const handleDeleteCashTransaction = async (id: string) => {
    lastLocalWriteRef.current = Date.now();
    const removed = cashTransactions.find((tx) => tx.id === id);
    setCashTransactions((prev) => prev.filter((tx) => tx.id !== id));
    setActionNotice(
      lang === 'bn' ? 'ক্যাশ এন্ট্রি মুছে ফেলা হয়েছে।' : 'Cash entry deleted.'
    );
    if (removed?.type === 'deposit') {
      const client = getSupabaseClient(supabaseConfig);
      if (client) {
        const expTbl = supabaseConfig.tableMapping.expenses || 'expenses';
        let q = client.from(expTbl).delete().eq('id', id);
        if (isUuid(session?.userId)) q = q.eq('user_id', session!.userId!);
        const { error } = await q;
        if (error) setSyncNotice(`Delete cash deposit: ${error.message}`);
        void broadcastInvoiceEvent(
          client,
          'product_updated',
          { deletedCashTxId: id },
          session?.userId,
          session?.businessId
        );
      }
    }
  };

  const handleCollectDue = async (payload: CollectDuePayload) => {
    lastLocalWriteRef.current = Date.now();
    const paidAmt = roundMoney(Math.max(0, Number(payload.amount) || 0));
    if (paidAmt <= 0) return;

    const normPhone = (raw?: string): string => {
      const digits = String(raw || '').replace(/\D/g, '');
      return digits.length > 11 ? digits.slice(-11) : digits;
    };
    const targetPhone = normPhone(payload.customerPhone);
    const targetName = payload.customerName.trim().toLowerCase();

    // 1. Update matching customer totalDue (so CustomersView automatically reflects paid status)
    let updatedCustomer: Customer | null = null;
    const matchedCust = customers.find(
      (c) =>
        (payload.customerId && c.id === payload.customerId) ||
        (targetPhone && normPhone(c.phone) === targetPhone) ||
        c.name.trim().toLowerCase() === targetName
    );
    const prevDue = matchedCust ? roundMoney(matchedCust.totalDue || 0) : 0;

    if (matchedCust) {
      updatedCustomer = {
        ...matchedCust,
        totalDue: roundMoney(Math.max(0, prevDue - paidAmt)),
      };
      setCustomers((prev) =>
        prev.map((c) => (c.id === matchedCust.id ? updatedCustomer! : c))
      );
    }

    // 2. Allocate repayment across linked due invoices (oldest first)
    const dueIdSet = new Set(payload.dueInvoiceIds || []);
    const candidateInvoices = invoices
      .filter((inv) => {
        if ((inv.dueAmount || 0) <= 0.01) return false;
        if (dueIdSet.size > 0) return dueIdSet.has(inv.id);
        const invPhone = normPhone(inv.customerPhone);
        return (
          (payload.customerId && inv.customerId === payload.customerId) ||
          (targetPhone && invPhone === targetPhone) ||
          (inv.customerName || '').trim().toLowerCase() === targetName
        );
      })
      .sort((a, b) => (a.saleDate || '').localeCompare(b.saleDate || ''));

    let remainingPayment = paidAmt;
    const updatedInvoices: SaleInvoice[] = [];
    const updatedInvoiceMap = new Map<string, SaleInvoice>();

    candidateInvoices.forEach((inv) => {
      if (remainingPayment <= 0) return;
      const curDue = roundMoney(Math.max(0, inv.dueAmount || 0));
      if (curDue <= 0) return;
      const applyAmt = roundMoney(Math.min(curDue, remainingPayment));
      remainingPayment = roundMoney(remainingPayment - applyAmt);
      const nextDue = roundMoney(Math.max(0, curDue - applyAmt));
      const nextPaid = roundMoney((inv.paidAmount || 0) + applyAmt);
      const nextInv: SaleInvoice = {
        ...inv,
        paidAmount: nextPaid,
        dueAmount: nextDue <= 0.01 ? 0 : nextDue,
      };
      updatedInvoices.push(nextInv);
      updatedInvoiceMap.set(nextInv.id, nextInv);
    });

    if (updatedInvoices.length > 0) {
      setInvoices((prev) =>
        prev.map((inv) => updatedInvoiceMap.get(inv.id) || inv)
      );
    }

    // 3. Record collected cash in Cash Box ledger
    const cashMethod: CashTransaction['method'] =
      payload.method === 'BKASH' ||
      payload.method === 'NAGAD' ||
      payload.method === 'BANK' ||
      payload.method === 'CASH'
        ? payload.method
        : payload.method === 'DUE'
        ? 'CASH'
        : 'OTHER';
    const collectedTx: CashTransaction = {
      id: generateUuid(),
      type: 'due_collected',
      amount: paidAmt,
      date: payload.date || getTodayISO(),
      method: cashMethod,
      accountName: payload.customerName,
      customerId: updatedCustomer?.id || payload.customerId,
      note:
        payload.note?.trim() ||
        (lang === 'bn'
          ? `${payload.customerName} বাকি পরিশোধ`
          : `Due collected from ${payload.customerName}`),
      createdAt: new Date().toISOString(),
    };
    setCashTransactions((prev) => [collectedTx, ...prev]);

    const invoiceRemainingSum = roundMoney(
      candidateInvoices.reduce((s, inv) => {
        const updated = updatedInvoiceMap.get(inv.id);
        return s + (updated ? updated.dueAmount : inv.dueAmount || 0);
      }, 0)
    );
    const remainingDue = updatedCustomer
      ? updatedCustomer.totalDue
      : invoiceRemainingSum;

    pushNotifications([
      {
        id: `due_col:${payload.customerName}:${Date.now()}`,
        type: 'sale',
        title:
          lang === 'bn'
            ? `বাকি আদায়: ${payload.customerName}`
            : `Due Collected: ${payload.customerName}`,
        message:
          remainingDue <= 0.01
            ? `${formatMoney(paidAmt, lang)} · ${lang === 'bn' ? 'সম্পূর্ণ পরিশোধ' : 'Fully Paid'}`
            : `${formatMoney(paidAmt, lang)} · ${lang === 'bn' ? 'অবশিষ্ট বাকি' : 'Remaining'}: ${formatMoney(remainingDue, lang)}`,
        timestamp: new Date().toISOString(),
        read: false,
        source: 'web',
      },
    ]);
    setActionNotice(
      lang === 'bn'
        ? remainingDue <= 0.01
          ? `${payload.customerName}-এর ${formatMoney(paidAmt, lang)} বাকি সম্পূর্ণ পরিশোধ হয়েছে।`
          : `${payload.customerName}-এর ${formatMoney(paidAmt, lang)} পরিশোধ হয়েছে। অবশিষ্ট বাকি: ${formatMoney(remainingDue, lang)}।`
        : remainingDue <= 0.01
        ? `Fully collected ${formatMoney(paidAmt, lang)} due from ${payload.customerName}.`
        : `Collected ${formatMoney(paidAmt, lang)} from ${payload.customerName}. Remaining due: ${formatMoney(remainingDue, lang)}.`
    );

    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      if (updatedCustomer) {
        await smartUpsertRow(
          client,
          supabaseConfig.tableMapping.customers,
          toCustomerRow(updatedCustomer, session?.userId, session?.businessId)
        );
      }
      for (const inv of updatedInvoices) {
        await smartUpsertRow(
          client,
          supabaseConfig.tableMapping.sales,
          toSaleRow(inv, session?.userId, session?.businessId, supabaseConfig.tableMapping.sales)
        );
      }
    }
  };

  const handlePaySupplierDue = async (
    payload: PaySupplierDuePayload
  ): Promise<ParsedCashVoucher | undefined> => {
    lastLocalWriteRef.current = Date.now();
    const payAmt = roundMoney(Math.max(0, Number(payload.amount) || 0));
    if (payAmt <= 0) return undefined;

    const target = stockInvoices.find((inv) => inv.id === payload.stockInvoiceId);
    if (!target) return undefined;

    const curDue = roundMoney(Math.max(0, target.dueAmount || 0));
    if (curDue <= 0.01) return undefined;

    const applied = roundMoney(Math.min(curDue, payAmt));
    const prevPaid = roundMoney(Math.max(0, target.paidAmount || 0));
    const nextDue = roundMoney(Math.max(0, curDue - applied));
    const finalDue = nextDue <= 0.01 ? 0 : nextDue;
    const nextPaid = roundMoney(prevPaid + applied);
    const nextStatus: StockInvoice['paymentStatus'] =
      finalDue <= 0 ? 'paid' : nextPaid > 0 ? 'partial' : 'due';

    const payDate = payload.date || getTodayISO();
    const compactDate = payDate.replace(/-/g, '').slice(2, 8);
    const randSuffix = Math.random().toString(36).slice(2, 7).toUpperCase();
    const voucherNo = `CV-${compactDate}-${randSuffix}`;

    const productSummary = (target.items || [])
      .map((it) => {
        const meta = [it.ram, it.rom, it.color].filter(Boolean).join('/');
        return meta
          ? `${it.productName} (${meta}) x${it.qty}`
          : `${it.productName} x${it.qty}`;
      })
      .join(', ');

    const payNotePart =
      payload.note?.trim() ||
      (lang === 'bn'
        ? `${payDate} ক্যাশ ভাউচার (${voucherNo}): ${formatMoney(applied, lang)} (${payload.method})`
        : `${payDate} Cash Voucher (${voucherNo}): ${formatMoney(applied, lang)} (${payload.method})`);

    const updatedInv: StockInvoice = {
      ...target,
      paidAmount: nextPaid,
      dueAmount: finalDue,
      paymentStatus: nextStatus,
      paymentMethod:
        finalDue <= 0 && target.paymentMethod === 'DUE' ? payload.method : target.paymentMethod,
      notes: [target.notes || '', payNotePart].filter(Boolean).join(' · '),
    };

    const nowIso = new Date().toISOString();
    const voucherExpenseId = generateUuid();
    const voucherDesc = buildVoucherDescription({
      voucherNo,
      invoiceNo: updatedInv.invoiceNo,
      supplierName: updatedInv.supplierName,
      supplierPhone: updatedInv.supplierPhone,
      productSummary,
      totalBill: updatedInv.totalAmount,
      prevPaid,
      paidNow: applied,
      remainingDue: finalDue,
      note: payload.note?.trim() || '',
    });

    const voucherExpense: Expense = {
      id: voucherExpenseId,
      expenseDate: payDate,
      name:
        lang === 'bn'
          ? `বকেয়া পরিশোধ — ${updatedInv.supplierName}`
          : `Due Paid — ${updatedInv.supplierName}`,
      category: 'stock_purchase',
      description: voucherDesc,
      amount: applied,
      paymentMethod: payload.method,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const voucher: ParsedCashVoucher = {
      expenseId: voucherExpenseId,
      voucherNo,
      invoiceNo: updatedInv.invoiceNo,
      supplierName: updatedInv.supplierName,
      supplierPhone: updatedInv.supplierPhone || '',
      productSummary,
      date: payDate,
      method: payload.method,
      totalBill: roundMoney(updatedInv.totalAmount),
      prevPaid,
      paidNow: applied,
      remainingDue: finalDue,
      note: payload.note?.trim() || '',
    };

    setStockInvoices((prev) => prev.map((inv) => (inv.id === updatedInv.id ? updatedInv : inv)));
    setExpenses((prev) => [voucherExpense, ...prev]);
    prevExpensesIdsRef.current.add(voucherExpenseId);

    const notifTitle =
      lang === 'bn'
        ? `বকেয়া পরিশোধ — ${updatedInv.supplierName}`
        : `Supplier Due Paid — ${updatedInv.supplierName}`;
    const notifMessage = [
      `${formatMoney(applied, lang)} (${payload.method})`,
      `${lang === 'bn' ? 'ইনভয়েস' : 'Invoice'}: ${updatedInv.invoiceNo}`,
      `${lang === 'bn' ? 'ভাউচার' : 'Voucher'}: ${voucherNo}`,
      finalDue <= 0
        ? lang === 'bn'
          ? 'সম্পূর্ণ পরিশোধ'
          : 'Fully Paid'
        : `${lang === 'bn' ? 'বাকি' : 'Remaining'}: ${formatMoney(finalDue, lang)}`,
    ].join(' · ');

    seenInvoiceIdsRef.current.add(`expense:${voucherExpenseId}`);
    pushNotifications([
      {
        id: `expense:${voucherExpenseId}`,
        type: 'expense',
        title: notifTitle,
        message: notifMessage,
        timestamp: nowIso,
        read: false,
        source: 'web',
        expenseId: voucherExpenseId,
        invoiceId: updatedInv.id,
      },
    ]);

    setActionNotice(
      lang === 'bn'
        ? updatedInv.dueAmount <= 0
          ? `${updatedInv.supplierName} (${updatedInv.invoiceNo})-এর বাকি সম্পূর্ণ পরিশোধ হয়েছে। ক্যাশ ভাউচার: ${voucherNo}`
          : `${updatedInv.supplierName}-এর ${formatMoney(applied, lang)} পরিশোধ হয়েছে। ক্যাশ ভাউচার: ${voucherNo} · অবশিষ্ট বাকি: ${formatMoney(updatedInv.dueAmount, lang)}`
        : updatedInv.dueAmount <= 0
        ? `Supplier invoice ${updatedInv.invoiceNo} (${updatedInv.supplierName}) fully paid. Voucher: ${voucherNo}`
        : `Paid ${formatMoney(applied, lang)} to ${updatedInv.supplierName}. Voucher: ${voucherNo} · Remaining due: ${formatMoney(updatedInv.dueAmount, lang)}`
    );

    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      const tbl = supabaseConfig.tableMapping.stockInvoices || 'stock_invoices';
      const expTbl = supabaseConfig.tableMapping.expenses || 'expenses';
      const [invRes, expRes] = await Promise.all([
        smartUpsertRow(
          client,
          tbl,
          toStockInvoiceRow(updatedInv, session?.userId, session?.businessId)
        ),
        smartUpsertRow(
          client,
          expTbl,
          toExpenseRow(voucherExpense, session?.userId, session?.businessId, expTbl)
        ),
      ]);
      if (invRes.error) {
        setSyncNotice(`Supplier due payment sync: ${invRes.error.message}`);
      } else if (expRes.error) {
        setSyncNotice(`Cash voucher sync: ${expRes.error.message}`);
      } else {
        setSyncNotice(null);
      }
      // Broadcast BOTH updated stock invoice and new voucher expense so the mobile app updates and notifies immediately
      void broadcastInvoiceEvent(
        client,
        'stock_invoice_created',
        {
          invoice: updatedInv,
          voucherNo,
          paidNow: applied,
          notificationTitle: notifTitle,
          notificationMessage: notifMessage,
        },
        session?.userId,
        session?.businessId
      );
      void broadcastInvoiceEvent(
        client,
        'expense_created',
        {
          expense: voucherExpense,
          invoice: updatedInv,
          invoiceNo: updatedInv.invoiceNo,
          voucherNo,
          notificationTitle: notifTitle,
          notificationMessage: notifMessage,
        },
        session?.userId,
        session?.businessId
      );
    }

    return voucher;
  };

  const handleAddSalesman = async (sm: Salesman) => {
    const normalized: Salesman = {
      ...sm,
      hidePhone: Boolean(sm.hidePhone),
      permissions: resolvePermissions('salesman', sm.permissions),
    };
    saveSalesmanMetaEntry(session?.userId, normalized);
    setSalesmen((prev) => [normalized, ...prev]);
    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      lastLocalWriteRef.current = Date.now();
      await smartUpsertRow(
        client,
        supabaseConfig.tableMapping.salesmen,
        toSalesmanRow(normalized, session?.userId, session?.businessId)
      );
    }
  };

  const handleUpdateSalesman = async (sm: Salesman) => {
    const normalized: Salesman = {
      ...sm,
      hidePhone: Boolean(sm.hidePhone),
      permissions: resolvePermissions('salesman', sm.permissions),
    };
    saveSalesmanMetaEntry(session?.userId, normalized);
    setSalesmen((prev) => prev.map((s) => (s.id === normalized.id ? normalized : s)));
    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      lastLocalWriteRef.current = Date.now();
      await smartUpsertRow(
        client,
        supabaseConfig.tableMapping.salesmen,
        toSalesmanRow(normalized, session?.userId, session?.businessId)
      );
    }
  };

  const handleToggleSalesman = async (id: string) => {
    let target: Salesman | null = null;
    setSalesmen((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        target = { ...s, active: !s.active };
        return target;
      })
    );
    if (target) {
      saveSalesmanMetaEntry(session?.userId, target);
    }
    const client = getSupabaseClient(supabaseConfig);
    if (client && target) {
      lastLocalWriteRef.current = Date.now();
      await smartUpsertRow(
        client,
        supabaseConfig.tableMapping.salesmen,
        toSalesmanRow(target, session?.userId, session?.businessId)
      );
    }
  };

  const handleToggleHideSalesmanPhone = async (id: string) => {
    let target: Salesman | null = null;
    setSalesmen((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        target = { ...s, hidePhone: !s.hidePhone };
        return target;
      })
    );
    if (target) {
      saveSalesmanMetaEntry(session?.userId, target);
    }
    const client = getSupabaseClient(supabaseConfig);
    if (client && target) {
      lastLocalWriteRef.current = Date.now();
      await smartUpsertRow(
        client,
        supabaseConfig.tableMapping.salesmen,
        toSalesmanRow(target, session?.userId, session?.businessId)
      );
    }
  };

  const handleDeleteSalesman = async (id: string) => {
    removeSalesmanMetaEntry(session?.userId, id);
    setSalesmen((prev) => prev.filter((s) => s.id !== id));
    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      lastLocalWriteRef.current = Date.now();
      let q = client.from(supabaseConfig.tableMapping.salesmen).delete().eq('id', id);
      if (isUuid(session?.userId)) q = q.eq('user_id', session!.userId!);
      await q;
    }
  };

  const handleSaveShopSettings = async (settings: ShopSettings) => {
    setShopSettings(settings);
    try {
      if (session?.userId) {
        if (settings.logoUrl) {
          localStorage.setItem(`hn_shop_logo_${session.userId}`, settings.logoUrl);
        } else {
          localStorage.removeItem(`hn_shop_logo_${session.userId}`);
        }
      }
    } catch {
      // ignore storage errors
    }
    if (!supabaseConfig.enabled) {
      localStorage.setItem(STORAGE_KEYS.shop, JSON.stringify(settings));
    }
    const client = getSupabaseClient(supabaseConfig);
    if (client) {
      if (!isUuid(session?.userId)) {
        setSyncNotice(
          lang === 'bn'
            ? 'দোকানের তথ্য সেভ করতে আপনার অ্যাকাউন্টে লগইন করুন।'
            : 'Sign in with your account to save shop settings.'
        );
        return;
      }
      const { logoUrl: syncedLogoUrl, error } = await syncShopLogoAndSettings(
        client,
        settings,
        supabaseConfig.tableMapping.shopSettings,
        session?.userId,
        session?.businessId
      );
      if (syncedLogoUrl !== (settings.logoUrl || '')) {
        setShopSettings((prev) => ({ ...prev, logoUrl: syncedLogoUrl }));
        try {
          if (session?.userId) {
            if (syncedLogoUrl) {
              localStorage.setItem(`hn_shop_logo_${session.userId}`, syncedLogoUrl);
            } else {
              localStorage.removeItem(`hn_shop_logo_${session.userId}`);
            }
          }
        } catch {
          // ignore storage errors
        }
      }
      if (error) {
        setSyncNotice(
          lang === 'bn'
            ? `দোকান ও লোগো সেভ সমস্যা: ${error}`
            : `Shop logo/settings save error: ${error}`
        );
      } else {
        setSyncNotice(null);
        setActionNotice(
          lang === 'bn'
            ? 'দোকানের তথ্য ও লোগো সেভ হয়েছে।'
            : 'Shop settings and logo saved.'
        );
        void broadcastInvoiceEvent(
          client,
          'shop_settings_updated',
          { logoUrl: syncedLogoUrl },
          session?.userId,
          session?.businessId
        );
        void syncFromSupabase(supabaseConfig, session?.userId, session?.businessId, { silent: true });
      }
    }
  };

  const metricOverridesStorageKey = useMemo(
    () => `hn_metric_overrides_${session?.userId || 'local'}`,
    [session?.userId]
  );

  useEffect(() => {
    try {
      const raw = localStorage.getItem(metricOverridesStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          setMetricOverrides(parsed);
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setMetricOverrides({});
  }, [metricOverridesStorageKey]);

  const handleSaveMetricOverrides = useCallback(
    async (next: DashboardMetricOverrides) => {
      setMetricOverrides(next);
      try {
        localStorage.setItem(metricOverridesStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      if (typeof next.currentCash === 'number' && Number.isFinite(next.currentCash)) {
        const nextCash = roundMoney(next.currentCash);
        setDbCashBalance(nextCash);
        const client = getSupabaseClient(supabaseConfig);
        if (client) {
          void updateDbCashBalanceInSupabase(
            client,
            supabaseConfig,
            nextCash,
            session?.userId,
            session?.businessId
          );
        }
      }
      triggerUpdateToast(
        lang === 'bn' ? 'হিসাব আপডেট হয়ে গেছে!' : 'Metrics updated!',
        {
          message:
            Object.keys(next).length > 0
              ? lang === 'bn'
                ? 'ম্যানুয়াল হিসাব সফলভাবে সংরক্ষিত হয়েছে।'
                : 'Manual overrides saved.'
              : lang === 'bn'
              ? 'সব হিসাব অটো মোডে ফিরে এসেছে।'
              : 'All values restored to auto.',
          tone: 'success',
        }
      );
    },
    [metricOverridesStorageKey, supabaseConfig, session?.userId, session?.businessId, lang, triggerUpdateToast]
  );

  const handleVerifySettingsPassword = useCallback(
    async (password: string): Promise<{ ok: boolean; error?: string }> => {
      const client = getSupabaseClient(supabaseConfig);
      if (!client || !session) {
        return {
          ok: false,
          error: lang === 'bn' ? 'সার্ভার সংযোগ পাওয়া যায়নি।' : 'Server connection unavailable.',
        };
      }
      return verifyCurrentUserPasswordOrPin(client, supabaseConfig, session, password);
    },
    [supabaseConfig, session, lang]
  );

  const handleFullAccountReset = useCallback(async (): Promise<{ ok: boolean; errors?: string[] }> => {
    lastLocalWriteRef.current = Date.now();
    const client = getSupabaseClient(supabaseConfig);
    let errors: string[] = [];
    let ok = true;
    if (client && session) {
      const res = await resetAllAccountDataInSupabase(
        client,
        supabaseConfig,
        session.userId,
        session.businessId
      );
      ok = res.ok;
      errors = res.errors;
    }
    setProducts([]);
    setInvoices([]);
    setStockInvoices([]);
    setExpenses([]);
    setCustomers([]);
    setCashTransactions([]);
    setDbCashBalance(0);
    setMetricOverrides({});
    prevProductsMapRef.current = new Map();
    prevCashTxIdsRef.current = new Set();
    prevExpensesIdsRef.current = new Set();
    seenInvoiceIdsRef.current = new Set();
    prevCashBalanceRef.current = 0;
    try {
      localStorage.removeItem(metricOverridesStorageKey);
      if (session?.userId) {
        clearSupabaseTenantCache();
        localStorage.removeItem(`hn_account_cache_${session.userId}`);
        localStorage.removeItem(`hn_cash_tx_v1_${session.userId}`);
      }
    } catch {
      // ignore storage errors
    }
    setActionNotice(
      lang === 'bn'
        ? 'ওয়েবসাইট ও মোবাইল অ্যাপের সব হিসাব সফলভাবে রিসেট হয়েছে।'
        : 'All Web and Mobile App data has been reset.'
    );
    return { ok, errors };
  }, [supabaseConfig, session, metricOverridesStorageKey, lang]);

  const autoDashboardMetrics = useMemo<Required<DashboardMetricOverrides>>(() => {
    const normDate = (p?: string, f?: string) => {
      const raw = (p || f || '').trim();
      if (!raw) return '';
      return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : toLocalISODate(raw);
    };
    const currentMonth = selectedDate.slice(0, 7);
    const currentYear = selectedDate.slice(0, 4);
    const dayInvs = invoices.filter((i) => normDate(i.saleDate, i.createdAt) === selectedDate);
    const monthInvs = invoices.filter((i) => normDate(i.saleDate, i.createdAt).startsWith(currentMonth));
    const yearInvs = invoices.filter((i) => normDate(i.saleDate, i.createdAt).startsWith(currentYear));
    const todayProfitVal = roundMoney(
      dayInvs.reduce((s, i) => {
        const pf = getEffectiveSaleProfit(i);
        return s + (pf > 0 ? pf : 0);
      }, 0)
    );
    const todayLossVal = roundMoney(
      dayInvs.reduce((s, i) => {
        const pf = getEffectiveSaleProfit(i);
        return s + (pf < 0 ? Math.abs(pf) : 0);
      }, 0)
    );
    const activeProds = products.filter((p) => (Number(p.stockQty) || 0) > 0);
    const monthProds = activeProds.filter((p) =>
      normDate(p.entryDate, p.createdAt).startsWith(currentMonth)
    );
    const yearProds = activeProds.filter((p) =>
      normDate(p.entryDate, p.createdAt).startsWith(currentYear)
    );
    const overallCash = computeCashBreakdown({
      invoices,
      expenses,
      cashTransactions,
      normalizeDate: normDate,
    });
    const currentCashVal =
      typeof dbCashBalance === 'number' && Number.isFinite(dbCashBalance)
        ? roundMoney(dbCashBalance)
        : overallCash.net;
    const regularExps = expenses.filter((e) => !parseCashTxFromExpense(e));
    return {
      todaySales: roundMoney(dayInvs.reduce((s, i) => s + (Number(i.grandTotal) || 0), 0)),
      todayPurchase: roundMoney(
        stockInvoices
          .filter((si) => normDate(si.purchaseDate, si.createdAt) === selectedDate)
          .reduce((s, si) => s + (Number(si.totalAmount) || 0), 0)
      ),
      todayCash: roundMoney(dayInvs.reduce((s, i) => s + getSaleCashPaid(i), 0)),
      todayProfit: todayProfitVal,
      todayLoss: todayLossVal,
      currentCash: currentCashVal,
      todayExpenses: roundMoney(
        regularExps
          .filter((e) => normDate(e.expenseDate, e.createdAt) === selectedDate)
          .reduce((s, e) => s + Math.abs(Number(e.amount) || 0), 0)
      ),
      todayDue: roundMoney(dayInvs.reduce((s, i) => s + Math.max(0, Number(i.dueAmount) || 0), 0)),
      totalStockCost: roundMoney(
        activeProds.reduce((s, p) => s + (p.purchasePrice || 0) * Math.max(0, p.stockQty || 0), 0)
      ),
      totalStockSell: roundMoney(
        activeProds.reduce((s, p) => s + (p.sellingPrice || 0) * Math.max(0, p.stockQty || 0), 0)
      ),
      totalStockQty: roundStockQty(activeProds.reduce((s, p) => s + Math.max(0, p.stockQty || 0), 0)),
      totalProductCount: activeProds.length,
      thisMonthSales: roundMoney(monthInvs.reduce((s, i) => s + (Number(i.grandTotal) || 0), 0)),
      thisYearSales: roundMoney(yearInvs.reduce((s, i) => s + (Number(i.grandTotal) || 0), 0)),
      thisMonthPurchases: roundMoney(
        stockInvoices
          .filter((si) => normDate(si.purchaseDate, si.createdAt).startsWith(currentMonth))
          .reduce((s, si) => s + (Number(si.totalAmount) || 0), 0)
      ),
      thisYearPurchases: roundMoney(
        stockInvoices
          .filter((si) => normDate(si.purchaseDate, si.createdAt).startsWith(currentYear))
          .reduce((s, si) => s + (Number(si.totalAmount) || 0), 0)
      ),
      thisMonthStockValue: roundMoney(
        monthProds.reduce((s, p) => s + (p.purchasePrice || 0) * Math.max(0, p.stockQty || 0), 0)
      ),
      thisYearStockValue: roundMoney(
        yearProds.reduce((s, p) => s + (p.purchasePrice || 0) * Math.max(0, p.stockQty || 0), 0)
      ),
      thisMonthStockItems: monthProds.length,
      thisMonthStockQty: roundStockQty(
        monthProds.reduce((s, p) => s + Math.max(0, p.stockQty || 0), 0)
      ),
      thisYearStockQty: roundStockQty(
        yearProds.reduce((s, p) => s + Math.max(0, p.stockQty || 0), 0)
      ),
      thisMonthExpenses: roundMoney(
        regularExps
          .filter((e) => normDate(e.expenseDate, e.createdAt).startsWith(currentMonth))
          .reduce((s, e) => s + Math.abs(Number(e.amount) || 0), 0)
      ),
      thisMonthProfit: roundMoney(
        monthInvs.reduce((s, i) => {
          const pf = getEffectiveSaleProfit(i);
          return s + (pf > 0 ? pf : 0);
        }, 0)
      ),
      thisYearProfit: roundMoney(
        yearInvs.reduce((s, i) => {
          const pf = getEffectiveSaleProfit(i);
          return s + (pf > 0 ? pf : 0);
        }, 0)
      ),
      thisMonthLoss: roundMoney(
        monthInvs.reduce((s, i) => {
          const pf = getEffectiveSaleProfit(i);
          return s + (pf < 0 ? Math.abs(pf) : 0);
        }, 0)
      ),
      thisYearLoss: roundMoney(
        yearInvs.reduce((s, i) => {
          const pf = getEffectiveSaleProfit(i);
          return s + (pf < 0 ? Math.abs(pf) : 0);
        }, 0)
      ),
      totalCustomerDue: roundMoney(
        customers.reduce((s, c) => s + Math.max(0, Number(c.totalDue) || 0), 0)
      ),
    };
  }, [invoices, products, stockInvoices, expenses, customers, cashTransactions, selectedDate, dbCashBalance]);

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#FAF7F7] flex flex-col items-center justify-center gap-3 text-[#8C0D18]">
        <img
          src="/assets/aistudio/Dark_Red_Smartphone_Orbit_Icon_11ca62de.png"
          alt="HisabNexa"
          className="w-16 h-16 rounded-2xl object-cover shadow-md mb-1"
        />
        <Loader2 className="w-7 h-7 animate-spin" />
        <p className="text-sm font-bold">
          {lang === 'bn' ? 'অ্যাকাউন্ট যাচাই হচ্ছে...' : 'Verifying your session...'}
        </p>
      </div>
    );
  }

  if (!session) {
    return (
      <AuthView
        lang={lang}
        onToggleLang={() => setLang((prev) => (prev === 'bn' ? 'en' : 'bn'))}
        supabaseConfig={supabaseConfig}
        onLogin={handleLogin}
        onDemoAccess={() => {
          if (!supabaseConfig.enabled) {
            setSession({ role: 'owner', displayName: 'Owner' });
          }
        }}
      />
    );
  }

  return (
    <>
      {/* Seamless Column-First App Shell: Full-width TopBar above Sidebar + Main Content */}
      <div className="no-print h-screen w-full overflow-hidden flex flex-col bg-[#FAF7F7] text-[#1F1214]">
        <TopBar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          lang={lang}
          onToggleLang={() => setLang((prev) => (prev === 'bn' ? 'en' : 'bn'))}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          isSupabaseConnected={supabaseConfig.enabled}
          isSyncing={isSyncing}
          onSyncNow={() =>
            syncFromSupabase(supabaseConfig, session?.userId, session?.businessId, {
              notifySuccess: true,
              forceRefresh: true,
              showLoading: products.length === 0 && invoices.length === 0,
            })
          }
          shopSettings={effectiveShopSettings}
          session={session}
          unreadNotifications={unreadNotificationCount}
          onOpenNotifications={handleOpenNotifications}
        />

        <div className="flex-1 flex min-h-0 overflow-hidden">
          <Sidebar
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            lang={lang}
            shopSettings={effectiveShopSettings}
            isSupabaseConnected={supabaseConfig.enabled}
            onOpenAddProduct={() => {
              setEditingProduct(null);
              setAddProductOpen(true);
            }}
            session={session}
            onSwitchRoleClick={() => setRoleModalOpen(true)}
            onLogout={handleLogout}
            mobileOpen={mobileMenuOpen}
            onCloseMobile={() => setMobileMenuOpen(false)}
          />

          <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
            {/* Bottom-Right Slide-In Notifications (Sale, Stock Entry & Stock Change — Web & Mobile) */}
            {(saleToast || stockToast || stockChangeToast) && (
              <div className="no-print fixed bottom-20 md:bottom-4 right-4 z-[60] flex flex-col-reverse gap-2.5 w-[360px] max-w-[calc(100vw-2rem)] pointer-events-none">
                {saleToast && (
                  <div
                    key={`sale-toast-${saleToast.invoice.id}`}
                    className="pointer-events-auto hn-toast-slide-in bg-[#8C0D18] text-white rounded-2xl shadow-2xl border border-white/20 px-4 py-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0 mt-0.5">
                          <CheckCircle2 className="w-4.5 h-4.5 text-amber-300" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-extrabold tracking-tight">
                              {lang === 'bn' ? 'নতুন বিক্রয় ইনভয়েস' : 'New Sale Invoice'}
                            </span>
                            <span className="text-[10px] font-mono-num text-white/85 bg-black/20 px-1.5 py-0.5 rounded-md">
                              {saleToast.invoice.invoiceNo}
                            </span>
                          </div>
                          {(() => {
                            const summary = getInvoiceProductSummary(saleToast.invoice, lang);
                            return (
                              <div className="text-[12px] font-bold text-white/95 truncate mt-0.5 tabular-nums">
                                {summary.title}
                                {summary.extraCount > 0 ? ` +${formatCount(summary.extraCount, lang)}` : ''}
                                {' · '}
                                {formatMoney(saleToast.invoice.grandTotal, lang)}
                              </div>
                            );
                          })()}
                          {saleToast.remainingSummary && (
                            <div className="text-[11px] text-white/80 truncate tabular-nums">
                              {saleToast.remainingSummary}
                            </div>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSaleToast(null)}
                        className="p-1 rounded-full hover:bg-white/20 text-white/90 cursor-pointer shrink-0"
                        aria-label="Dismiss notification"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setAutoPrintInvoice(false);
                          setActiveInvoice(saleToast.invoice);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-[#8C0D18] hover:bg-[#FDF0F1] text-xs font-extrabold cursor-pointer transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>{lang === 'bn' ? 'দেখুন' : 'View'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          printSaleInvoice(saleToast.invoice, effectiveShopSettings, lang, false, products);
                          setAutoPrintInvoice(false);
                          setActiveInvoice(saleToast.invoice);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-300 text-[#1F1214] hover:bg-amber-200 text-xs font-extrabold cursor-pointer transition-colors"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>{lang === 'bn' ? 'প্রিন্ট' : 'Print'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {stockToast && (
                  <div
                    key={`stock-toast-${stockToast.invoice.id}`}
                    className="pointer-events-auto hn-toast-slide-in bg-[#52050B] text-white rounded-2xl shadow-2xl border border-white/20 px-4 py-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0 mt-0.5">
                          <Package className="w-4.5 h-4.5 text-emerald-200" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-extrabold tracking-tight">
                              {lang === 'bn' ? 'নতুন স্টক এন্ট্রি' : 'New Stock Entry'}
                            </span>
                            <span className="text-[10px] font-mono-num text-white/85 bg-black/20 px-1.5 py-0.5 rounded-md">
                              {stockToast.invoice.invoiceNo}
                            </span>
                          </div>
                          <div className="text-[12px] font-bold text-white/95 truncate mt-0.5 tabular-nums">
                            {formatMoney(stockToast.invoice.totalAmount, lang)}
                            {stockToast.invoice.supplierName ? ` · ${stockToast.invoice.supplierName}` : ''}
                          </div>
                          {stockToast.summaryText && (
                            <div className="text-[11px] text-white/80 truncate tabular-nums">
                              {stockToast.summaryText}
                            </div>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setStockToast(null)}
                        className="p-1 rounded-full hover:bg-white/20 text-white/90 cursor-pointer shrink-0"
                        aria-label="Dismiss stock notification"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setAutoPrintStockInvoice(false);
                          setActiveStockInvoice(stockToast.invoice);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-[#52050B] hover:bg-[#FDF0F1] text-xs font-extrabold cursor-pointer transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>{lang === 'bn' ? 'দেখুন' : 'View'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          printStockInvoice(stockToast.invoice, effectiveShopSettings, lang, true, products);
                          setAutoPrintStockInvoice(false);
                          setActiveStockInvoice(stockToast.invoice);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-300 text-[#1F1214] hover:bg-amber-200 text-xs font-extrabold cursor-pointer transition-colors"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>{lang === 'bn' ? 'প্রিন্ট' : 'Print'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {stockChangeToast && stockChangeToast.stockChange && (() => {
                  const sc = stockChangeToast.stockChange;
                  const isDown = sc.delta < 0;
                  return (
                    <div
                      key={`stock-change-toast-${stockChangeToast.id}`}
                      className={`pointer-events-auto hn-toast-slide-in text-white rounded-2xl shadow-2xl border border-white/25 px-4 py-3.5 space-y-2.5 ${
                        isDown ? 'bg-[#7C2D12]' : 'bg-[#065F46]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0 mt-0.5">
                            <Package className="w-4.5 h-4.5 text-amber-200" />
                          </div>
                          <div className="min-w-0 space-y-1">
                            <div className="text-xs font-extrabold tracking-tight">
                              {isDown
                                ? lang === 'bn'
                                  ? 'স্টক কমে গেছে'
                                  : 'Stock Reduced'
                                : lang === 'bn'
                                ? 'স্টক বেড়েছে'
                                : 'Stock Added'}
                            </div>
                            <div className="text-[12px] font-bold text-white break-words leading-snug">
                              {sc.productName}
                            </div>
                            <div className="text-[11px] font-semibold text-white/95 tabular-nums flex flex-wrap gap-x-2 gap-y-0.5">
                              <span>
                                {lang === 'bn' ? 'মোট ছিল:' : 'Was:'}{' '}
                                {formatQtyWithUnit(sc.prevQty, sc.unit, lang)}
                              </span>
                              <span className="text-amber-200 font-extrabold">
                                {isDown
                                  ? lang === 'bn'
                                    ? 'কমেছে:'
                                    : 'Down:'
                                  : lang === 'bn'
                                  ? 'বেড়েছে:'
                                  : 'Up:'}{' '}
                                {formatQtyWithUnit(Math.abs(sc.delta), sc.unit, lang)}
                              </span>
                              <span className="font-extrabold">
                                {lang === 'bn' ? 'এখন আছে:' : 'Now:'}{' '}
                                {formatQtyWithUnit(sc.newQty, sc.unit, lang)}
                              </span>
                            </div>
                            {sc.colorChanges.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {sc.colorChanges.map((cc) => (
                                  <span
                                    key={cc.color}
                                    className="px-1.5 py-0.5 rounded bg-black/25 text-[10px] font-bold text-white/95 tabular-nums"
                                  >
                                    {cc.color}: {formatCount(Math.abs(cc.delta), lang)}{' '}
                                    {lang === 'bn'
                                      ? cc.delta < 0
                                        ? 'পিস কমেছে'
                                        : 'পিস বেড়েছে'
                                      : cc.delta < 0
                                      ? 'less'
                                      : 'more'}{' '}
                                    ({formatCount(cc.prevQty, lang)} → {formatCount(cc.newQty, lang)})
                                  </span>
                                ))}
                              </div>
                            )}
                            {typeof sc.currentCash === 'number' && Number.isFinite(sc.currentCash) && (
                              <div className="text-[11px] font-bold text-emerald-200 tabular-nums">
                                {lang === 'bn' ? 'বর্তমান ক্যাশ:' : 'Cash:'}{' '}
                                {formatMoney(sc.currentCash, lang)}
                              </div>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setStockChangeToast(null)}
                          className="p-1 rounded-full hover:bg-white/20 text-white/90 cursor-pointer shrink-0"
                          aria-label="Dismiss stock change notification"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setNotifPopup({
                              expense: null,
                              notification: stockChangeToast,
                              detailsTab: 'stock',
                              detailsLabel: lang === 'bn' ? 'স্টক পেজ দেখুন' : 'View Stock',
                            });
                            setStockChangeToast(null);
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-[#1F1214] hover:bg-[#FDF0F1] text-xs font-extrabold cursor-pointer transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>{lang === 'bn' ? 'বিস্তারিত দেখুন' : 'View Details'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setStockChangeToast(null)}
                          className="px-3 py-1.5 rounded-xl bg-black/25 hover:bg-black/35 text-white text-xs font-bold cursor-pointer transition-colors"
                        >
                          {lang === 'bn' ? 'বন্ধ' : 'Close'}
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {topUpdateToast && (
              <div
                key={`top-update-toast-${topUpdateToast.id}`}
                role="status"
                aria-live="polite"
                className={`no-print hn-top-toast-theme fixed top-4 left-1/2 z-[90] w-[min(92vw,420px)] overflow-hidden rounded-2xl border shadow-2xl ${
                  topUpdateToast.leaving ? 'hn-top-toast-exit' : 'hn-top-toast-enter'
                } ${
                  topUpdateToast.tone === 'error'
                    ? 'bg-red-700 border-red-400/50 text-white'
                    : 'bg-[#8C0D18] border-white/25 text-white'
                }`}
              >
                <div className="px-4 py-3 flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                    {topUpdateToast.tone === 'error' ? (
                      <AlertCircle className="w-5 h-5 text-white" />
                    ) : (
                      <CheckCircle2 className="w-5 h-5 text-white" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-extrabold leading-tight truncate">
                      {topUpdateToast.title}
                    </div>
                    {topUpdateToast.message && (
                      <div className="text-xs font-medium text-white/90 leading-snug mt-0.5 truncate">
                        {topUpdateToast.message}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={dismissTopUpdateToast}
                    className="p-1 rounded-full hover:bg-white/20 text-white/90 cursor-pointer shrink-0"
                    aria-label={lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {!topUpdateToast.leaving && (
                  <div className="h-1 w-full bg-black/15 overflow-hidden">
                    <div className="h-full w-full bg-white/80 hn-top-toast-progress" />
                  </div>
                )}
              </div>
            )}

            {actionNotice && (
              <div className="no-print bg-[#FDF0F1] border-b border-[#EED3D5] px-4 sm:px-6 py-2 text-xs text-[#8C0D18] font-bold flex items-center justify-between gap-3 shrink-0">
                <span>{actionNotice}</span>
                <div className="flex items-center gap-3 shrink-0">
                  {posCart.length > 0 && activeTab !== 'pos' && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('pos')}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#8C0D18] text-white text-[11px] font-bold cursor-pointer"
                    >
                      <span>{lang === 'bn' ? 'কার্ট ও বিক্রি' : 'Checkout'}</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActionNotice(null)}
                    className="underline cursor-pointer"
                  >
                    {lang === 'bn' ? 'বন্ধ' : 'Close'}
                  </button>
                </div>
              </div>
            )}

            {syncNotice && (
              <div className="no-print bg-amber-50 border-b border-amber-200 px-6 py-2 text-xs text-amber-900 flex items-center justify-between gap-4 shrink-0">
                <span>{syncNotice}</span>
                <button
                  type="button"
                  onClick={() => setSyncNotice(null)}
                  className="font-bold underline cursor-pointer shrink-0"
                >
                  {lang === 'bn' ? 'বন্ধ করুন' : 'Dismiss'}
                </button>
              </div>
            )}

            <main
              className={`no-print flex-1 overflow-y-auto ${
                activeTab === 'dashboard' ? 'p-4 pb-24 sm:p-5 sm:pb-24 md:pb-5' : 'p-4 pb-24 sm:p-6 sm:pb-24 md:p-6 lg:p-7'
              }`}
            >
              {activeTab === 'dashboard' && (
                <DashboardView
                  lang={lang}
                  selectedDate={selectedDate}
                  onChangeDate={setSelectedDate}
                  products={products}
                  invoices={invoices}
                  stockInvoices={stockInvoices}
                  customers={customers}
                  expenses={expenses}
                  cashTransactions={cashTransactions}
                  dbCashBalance={dbCashBalance}
                  metricOverrides={metricOverrides}
                  session={session}
                  shopSettings={effectiveShopSettings}
                  onNavigate={setActiveTab}
                  onOpenAddProduct={() => {
                    setEditingProduct(null);
                    setAddProductOpen(true);
                  }}
                  onOpenAddExpense={() => {
                    setOpenExpenseAddOnMount(true);
                    setActiveTab('monthly-expenses');
                  }}
                  onOpenInvoice={(inv) => {
                    setAutoPrintInvoice(false);
                    setActiveInvoice(inv);
                  }}
                  onOpenManualSale={() => setManualSaleOpen(true)}
                  onOpenAddDue={() => setAddDueOpen(true)}
                  onOpenProfitLoss={(mode) => {
                    setProfitViewMode(mode);
                    setActiveTab('monthly-profit');
                  }}
                  isLoadingData={isLoadingData}
                />
              )}

              {activeTab === 'pos' && canAccessTab('pos', session.role, sessionPermissions) && (
                <PosSellView
                  lang={lang}
                  selectedDate={selectedDate}
                  onChangeDate={setSelectedDate}
                  products={products}
                  invoices={invoices}
                  customers={customers}
                  cart={posCart}
                  onChangeCart={setPosCart}
                  session={session}
                  onCreateSale={handleCreateSale}
                  onOpenReports={() => setActiveTab('reports')}
                  onOpenInvoice={(inv) => {
                    setAutoPrintInvoice(false);
                    setActiveInvoice(inv);
                  }}
                  onEditInvoice={(inv) => setEditingInvoice(inv)}
                  onOpenManualSale={() => setManualSaleOpen(true)}
                  shopSettings={effectiveShopSettings}
                />
              )}

              {activeTab === 'stock' && canAccessTab('stock', session.role, sessionPermissions) && (
                <StockView
                  lang={lang}
                  products={products}
                  cart={posCart}
                  session={session}
                  onOpenAddProduct={() => {
                    setEditingProduct(null);
                    setAddProductOpen(true);
                  }}
                  onOpenStockPurchase={() => setStockPurchaseOpen(true)}
                  onEditProduct={(p) => {
                    let nextSupplierName = p.supplierName?.trim() || '';
                    let nextSupplierPhone = p.supplierPhone?.trim() || '';
                    if (!nextSupplierName || !nextSupplierPhone) {
                      const prodId = p.id;
                      const prodSku = (p.sku || '').trim().toLowerCase();
                      const prodName = (p.name || '').trim().toLowerCase();
                      const matchedInv = stockInvoices.find((inv) =>
                        inv.items.some(
                          (it) =>
                            (it.productId && it.productId === prodId) ||
                            (prodSku && it.sku && it.sku.trim().toLowerCase() === prodSku) ||
                            (prodName && it.productName && it.productName.trim().toLowerCase() === prodName)
                        )
                      );
                      if (matchedInv) {
                        const invSupName = (matchedInv.supplierName || '').trim();
                        const invSupPhone = (matchedInv.supplierPhone || '').trim();
                        const isPlaceholderName =
                          invSupName === 'সরাসরি স্টক এন্ট্রি' || invSupName === 'Direct Stock Entry';
                        if (!nextSupplierName && invSupName && !isPlaceholderName) {
                          nextSupplierName = invSupName;
                        }
                        if (!nextSupplierPhone && invSupPhone) {
                          nextSupplierPhone = invSupPhone;
                        }
                      }
                    }
                    setEditingProduct({
                      ...p,
                      supplierName: nextSupplierName || undefined,
                      supplierPhone: nextSupplierPhone || undefined,
                    });
                    setAddProductOpen(true);
                  }}
                  onDeleteProduct={handleDeleteProduct}
                  onAdjustStock={handleAdjustStock}
                  onAddToCart={handleAddProductToCart}
                  onGoToPos={() => setActiveTab('pos')}
                />
              )}

              {activeTab === 'reports' && canAccessTab('reports', session.role, sessionPermissions) && (
                <SalesReportView
                  lang={lang}
                  selectedDate={selectedDate}
                  onChangeDate={setSelectedDate}
                  invoices={invoices}
                  products={products}
                  stockInvoices={stockInvoices}
                  session={session}
                  onBack={() => setActiveTab('dashboard')}
                  onNewSale={() => setActiveTab('pos')}
                  onOpenInvoice={(inv) => {
                    setAutoPrintInvoice(false);
                    setActiveInvoice(inv);
                  }}
                />
              )}

              {activeTab === 'daily-report' && canAccessTab('daily-report', session.role, sessionPermissions) && (
                <DailyReportView
                  lang={lang}
                  selectedDate={selectedDate}
                  onChangeDate={setSelectedDate}
                  products={products}
                  invoices={invoices}
                  stockInvoices={stockInvoices}
                  expenses={expenses}
                  session={session}
                  shopSettings={effectiveShopSettings}
                  onBack={() => setActiveTab('dashboard')}
                  onOpenInvoice={(inv, printNow) => {
                    if (printNow) {
                      printSaleInvoice(inv, effectiveShopSettings, lang, false, products);
                    }
                    setAutoPrintInvoice(false);
                    setActiveInvoice(inv);
                  }}
                  onOpenStockInvoice={(inv, printNow) => {
                    if (printNow) {
                      printStockInvoice(inv, effectiveShopSettings, lang, true, products);
                    }
                    setAutoPrintStockInvoice(false);
                    setActiveStockInvoice(inv);
                  }}
                  onOpenAddExpense={() => {
                    setOpenExpenseAddOnMount(true);
                    setActiveTab('monthly-expenses');
                  }}
                />
              )}

              {activeTab === 'monthly-sales' && canAccessTab('monthly-sales', session.role, sessionPermissions) && (
                <MonthlySalesView
                  lang={lang}
                  invoices={invoices}
                  session={session}
                  shopSettings={effectiveShopSettings}
                  onBack={() => setActiveTab('dashboard')}
                  onOpenInvoice={(inv, printNow) => {
                    if (printNow) {
                      printSaleInvoice(inv, effectiveShopSettings, lang, false, products);
                    }
                    setAutoPrintInvoice(false);
                    setActiveInvoice(inv);
                  }}
                />
              )}

              {activeTab === 'monthly-profit' && canAccessTab('monthly-profit', session.role, sessionPermissions) && (
                <MonthlyProfitView
                  lang={lang}
                  invoices={invoices}
                  session={session}
                  shopSettings={effectiveShopSettings}
                  initialMode={profitViewMode}
                  onBack={() => setActiveTab('dashboard')}
                  onOpenInvoice={(inv, printNow) => {
                    if (printNow) {
                      printSaleInvoice(inv, effectiveShopSettings, lang, false, products);
                    }
                    setAutoPrintInvoice(false);
                    setActiveInvoice(inv);
                  }}
                />
              )}

              {activeTab === 'monthly-expenses' && canAccessTab('monthly-expenses', session.role, sessionPermissions) && (
                <MonthlyExpensesView
                  lang={lang}
                  expenses={expenses}
                  stockInvoices={stockInvoices}
                  shopSettings={effectiveShopSettings}
                  onOpenStockInvoice={(inv, autoPrint = false) => {
                    if (autoPrint) {
                      printStockInvoice(inv, effectiveShopSettings, lang, true, products);
                    }
                    setAutoPrintStockInvoice(false);
                    setActiveStockInvoice(inv);
                  }}
                  onBack={() => setActiveTab('dashboard')}
                  onSaveExpense={handleSaveExpense}
                  onDeleteExpense={handleDeleteExpense}
                  isOwner={session.role === 'owner'}
                  initialOpenAdd={openExpenseAddOnMount}
                  onConsumeInitialOpenAdd={() => setOpenExpenseAddOnMount(false)}
                />
              )}

              {activeTab === 'stock-invoices' && canAccessTab('stock-invoices', session.role, sessionPermissions) && (
                <StockInvoicesView
                  lang={lang}
                  stockInvoices={stockInvoices}
                  salesInvoices={invoices}
                  products={products}
                  session={session}
                  shopSettings={effectiveShopSettings}
                  onNavigate={setActiveTab}
                  onOpenStockPurchase={() => setStockPurchaseOpen(true)}
                  onOpenStockInvoice={(inv, printNow) => {
                    if (printNow) {
                      printStockInvoice(inv, effectiveShopSettings, lang, true, products);
                    }
                    setAutoPrintStockInvoice(false);
                    setActiveStockInvoice(inv);
                  }}
                  onDeleteStockInvoice={handleDeleteStockInvoice}
                />
              )}

              {(activeTab === 'sales-invoices' || activeTab === 'invoices') &&
                canAccessTab(activeTab, session.role, sessionPermissions) && (
                <InvoicesListView
                  lang={lang}
                  invoices={invoices}
                  stockInvoices={stockInvoices}
                  session={session}
                  shopSettings={effectiveShopSettings}
                  onNavigate={setActiveTab}
                  onOpenInvoice={(inv, printNow) => {
                    if (printNow) {
                      printSaleInvoice(inv, effectiveShopSettings, lang, false, products);
                    }
                    setAutoPrintInvoice(false);
                    setActiveInvoice(inv);
                  }}
                  onEditInvoice={(inv) => setEditingInvoice(inv)}
                  onDeleteInvoice={handleDeleteInvoice}
                />
              )}

              {activeTab === 'customers' && canAccessTab('customers', session.role, sessionPermissions) && (
                <CustomersView
                  lang={lang}
                  customers={customers}
                  invoices={invoices}
                  onSaveCustomer={handleSaveCustomer}
                  onOpenInvoice={(inv, autoPrint = false) => {
                    if (autoPrint) {
                      printSaleInvoice(inv, effectiveShopSettings, lang, false, products);
                    }
                    setAutoPrintInvoice(false);
                    setActiveInvoice(inv);
                  }}
                />
              )}

              {activeTab === 'due-list' && canAccessTab('due-list', session.role, sessionPermissions) && (
                <DueListView
                  lang={lang}
                  customers={customers}
                  invoices={invoices}
                  stockInvoices={stockInvoices}
                  onBack={() => setActiveTab('dashboard')}
                  onOpenAddDue={() => setAddDueOpen(true)}
                  onCollectDue={handleCollectDue}
                  onPaySupplierDue={async (payload) => {
                    await handlePaySupplierDue(payload);
                  }}
                  onOpenInvoice={(inv, autoPrint = false) => {
                    if (autoPrint) {
                      printSaleInvoice(inv, effectiveShopSettings, lang, false, products);
                    }
                    setAutoPrintInvoice(false);
                    setActiveInvoice(inv);
                  }}
                  onOpenStockInvoice={(inv, autoPrint = false) => {
                    if (autoPrint) {
                      printStockInvoice(inv, effectiveShopSettings, lang, true, products);
                    }
                    setAutoPrintStockInvoice(false);
                    setActiveStockInvoice(inv);
                  }}
                />
              )}

              {activeTab === 'supplier-dues' &&
                canAccessTab('supplier-dues', session.role, sessionPermissions) && (
                  <SupplierDuesView
                    lang={lang}
                    stockInvoices={stockInvoices}
                    products={products}
                    expenses={expenses}
                    shopSettings={effectiveShopSettings}
                    onBack={() => setActiveTab('dashboard')}
                    onPaySupplierDue={handlePaySupplierDue}
                    onOpenStockInvoice={(inv, autoPrint = false) => {
                      if (autoPrint) {
                        printStockInvoice(inv, effectiveShopSettings, lang, true, products);
                      }
                      setAutoPrintStockInvoice(false);
                      setActiveStockInvoice(inv);
                    }}
                  />
                )}

              {activeTab === 'cash-account' && canAccessTab('cash-account', session.role, sessionPermissions) && (
                <CashAccountView
                  lang={lang}
                  selectedDate={selectedDate}
                  onChangeDate={setSelectedDate}
                  invoices={invoices}
                  expenses={expenses}
                  cashTransactions={cashTransactions}
                  dbCashBalance={dbCashBalance}
                  overrideCurrentCash={metricOverrides.currentCash}
                  overridePeriodProfit={metricOverrides.todayProfit}
                  isOwner={session.role === 'owner'}
                  onBack={() => setActiveTab('dashboard')}
                  onAddCashTransaction={handleAddCashTransaction}
                  onDeleteCashTransaction={handleDeleteCashTransaction}
                  onOpenInvoice={(inv) => {
                    setAutoPrintInvoice(false);
                    setActiveInvoice(inv);
                  }}
                />
              )}

              {activeTab === 'salesmen' && session.role === 'owner' && (
                <SalesmenView
                  lang={lang}
                  salesmen={salesmen}
                  onAddSalesman={handleAddSalesman}
                  onUpdateSalesman={handleUpdateSalesman}
                  onToggleActive={handleToggleSalesman}
                  onToggleHidePhone={handleToggleHideSalesmanPhone}
                  onDeleteSalesman={handleDeleteSalesman}
                  onLoginAsSalesman={(sm) => {
                    setSession({
                      userId: session.userId,
                      businessId: session.businessId,
                      shopName: effectiveShopSettings.shopName || session.shopName,
                      shopPhone: effectiveShopSettings.phone || session.shopPhone,
                      ownerPhone:
                        session.ownerPhone ||
                        session.phone ||
                        effectiveShopSettings.phone ||
                        undefined,
                      role: 'salesman',
                      salesmanId: sm.id,
                      displayName: sm.name,
                      phone: sm.phone,
                      permissions: resolvePermissions('salesman', sm.permissions),
                    });
                    setActiveTab('dashboard');
                  }}
                />
              )}

              {activeTab === 'notifications' && (
                <NotificationsView
                  lang={lang}
                  notifications={notifications}
                  onBack={() => setActiveTab('dashboard')}
                  onClearAll={handleClearNotifications}
                  onOpenNotification={(n) => {
                    const invNoMatch = n.title.match(/\(([^)]+)\)/)?.[1]?.trim() || '';

                    // 1. Sale notification -> open Sale Invoice popup directly
                    if (n.type === 'sale') {
                      const inv =
                        (n.invoiceId && invoices.find((item) => item.id === n.invoiceId)) ||
                        (saleToast && saleToast.invoice.id === n.invoiceId ? saleToast.invoice : null) ||
                        (invNoMatch
                          ? invoices.find((item) => item.invoiceNo === invNoMatch) || null
                          : null);
                      if (inv) {
                        setAutoPrintInvoice(false);
                        setActiveInvoice(inv);
                      } else {
                        setNotifPopup({
                          expense: null,
                          notification: n,
                          detailsTab: 'sales-invoices',
                          detailsLabel: lang === 'bn' ? 'বিক্রির হিসাব দেখুন' : 'View Sales Account',
                        });
                      }
                      return;
                    }

                    // 2. Expense notification -> if supplier voucher matches a paid Stock Invoice, open it directly!
                    if (n.type === 'expense') {
                      const targetExpId =
                        n.expenseId ||
                        (n.id.startsWith('expense:') ? n.id.slice('expense:'.length) : '');
                      const matchedExp = targetExpId
                        ? expenses.find((ex) => ex.id === targetExpId) || null
                        : null;
                      const voucherMeta = matchedExp
                        ? parseCashVoucherFromExpense(matchedExp)
                        : null;
                      const matchedStockInv =
                        (n.invoiceId && stockInvoices.find((item) => item.id === n.invoiceId)) ||
                        (voucherMeta?.invoiceNo
                          ? stockInvoices.find(
                              (item) =>
                                item.invoiceNo &&
                                item.invoiceNo.trim().toLowerCase() ===
                                  voucherMeta.invoiceNo.trim().toLowerCase()
                            ) || null
                          : null);
                      if (matchedStockInv) {
                        setAutoPrintStockInvoice(false);
                        setActiveStockInvoice(matchedStockInv);
                        return;
                      }
                      setNotifPopup({
                        expense: matchedExp,
                        notification: n,
                        detailsTab: 'monthly-expenses',
                        detailsLabel: lang === 'bn' ? 'বিস্তারিত দেখুন' : 'View Details',
                      });
                      return;
                    }

                    // 3. Stock / Product notification -> open ready-made Stock Invoice modal directly!
                    const titleProductName = n.title.includes(':')
                      ? n.title.split(':').slice(1).join(':').trim().toLowerCase()
                      : '';
                    const matchedProd =
                      (n.productId && products.find((p) => p.id === n.productId)) ||
                      (titleProductName
                        ? products.find((p) => (p.name || '').trim().toLowerCase() === titleProductName) || null
                        : null);
                    const lookupProdId = n.productId || matchedProd?.id || '';

                    let stockInv: StockInvoice | null =
                      (n.invoiceId && stockInvoices.find((item) => item.id === n.invoiceId)) ||
                      (stockToast && stockToast.invoice.id === n.invoiceId
                        ? stockToast.invoice
                        : null) ||
                      (invNoMatch
                        ? stockInvoices.find((item) => item.invoiceNo === invNoMatch) || null
                        : null);

                    if (!stockInv && lookupProdId) {
                      stockInv =
                        stockInvoices.find((inv) => inv.id === `auto-entry-${lookupProdId}`) ||
                        stockInvoices.find((inv) =>
                          inv.items.some((it) => it.productId === lookupProdId)
                        ) ||
                        null;
                    }

                    if (!stockInv && matchedProd) {
                      const qty = Math.max(1, Number(matchedProd.stockQty || 1));
                      const unitPrice = Number(matchedProd.purchasePrice || 0);
                      const totalAmount = roundMoney(unitPrice * qty);
                      const pDate = (matchedProd.entryDate || matchedProd.createdAt || getTodayISO()).slice(0, 10);
                      const shortId = String(matchedProd.id).replace(/-/g, '').slice(0, 5).toUpperCase();
                      stockInv = {
                        id: `auto-entry-${matchedProd.id}`,
                        invoiceNo: `STK-${pDate.replace(/-/g, '').slice(2)}-${shortId}`,
                        purchaseDate: pDate,
                        createdAt: matchedProd.createdAt || n.timestamp || new Date().toISOString(),
                        supplierName:
                          matchedProd.supplierName ||
                          (lang === 'bn' ? 'সরাসরি স্টক এন্ট্রি' : 'Direct Stock Entry'),
                        supplierPhone: matchedProd.supplierPhone || '',
                        items: [
                          {
                            id: `auto-item-${matchedProd.id}`,
                            productId: matchedProd.id,
                            productName: matchedProd.name || 'Product',
                            sku: matchedProd.sku || '',
                            brand: matchedProd.brand || '',
                            model: matchedProd.model || '',
                            color: (matchedProd.colors || []).filter(Boolean).join(', '),
                            colorStocks: matchedProd.colorStocks,
                            ram: matchedProd.ram || '',
                            rom: matchedProd.rom || '',
                            imeiOrSerial: matchedProd.imeiOrSerial || '',
                            unit: matchedProd.unit || 'piece',
                            qty,
                            unitPrice,
                            totalPrice: totalAmount,
                          },
                        ],
                        subtotal: totalAmount,
                        discount: 0,
                        totalAmount,
                        paidAmount: totalAmount,
                        dueAmount: 0,
                        paymentStatus: 'paid',
                        paymentMethod: 'CASH',
                        notes: matchedProd.notes || '',
                      };
                    }

                    if (n.type === 'stock_update' && n.stockChange) {
                      setNotifPopup({
                        expense: null,
                        notification: n,
                        detailsTab: 'stock',
                        detailsLabel: lang === 'bn' ? 'স্টক পেজ দেখুন' : 'View Stock Page',
                      });
                      return;
                    }

                    if (stockInv) {
                      setAutoPrintStockInvoice(false);
                      setActiveStockInvoice(stockInv);
                    } else {
                      setNotifPopup({
                        expense: null,
                        notification: n,
                        detailsTab: 'stock',
                        detailsLabel: lang === 'bn' ? 'স্টক পেজ দেখুন' : 'View Stock Page',
                      });
                    }
                  }}
                />
              )}

              {activeTab === 'settings' && canAccessTab('settings', session.role, sessionPermissions) && (
                <SettingsView
                  lang={lang}
                  onSetLang={setLang}
                  session={session}
                  shopSettings={effectiveShopSettings}
                  onSaveShopSettings={handleSaveShopSettings}
                  supabaseConfig={supabaseConfig}
                  themeId={themeId}
                  onSelectTheme={setThemeId}
                  autoReportConfig={autoReportConfig}
                  onUpdateAutoReportConfig={handleUpdateAutoReportConfig}
                  fullReportSummary={fullReportSummary}
                  onDownloadFullReport={handleDownloadFullReport}
                  autoMetrics={autoDashboardMetrics}
                  metricOverrides={metricOverrides}
                  products={products}
                  onVerifyPassword={handleVerifySettingsPassword}
                  onSaveMetricOverrides={handleSaveMetricOverrides}
                  onSaveProductOverride={async (updated) => {
                    return await handleSaveProduct(updated);
                  }}
                  onFullAccountReset={handleFullAccountReset}
                />
              )}
              {activeTab === 'barcode-qr' &&
                canAccessTab('barcode-qr', session.role, sessionPermissions) && (
                  <BarcodeQrView
                    lang={lang}
                    products={products}
                    shopSettings={effectiveShopSettings}
                    session={session}
                    onAddProductWithCode={(code, codeType) => {
                      setEditingProduct(null);
                      setPrefillProductCode({ code, codeType });
                      setAddProductOpen(true);
                    }}
                    onEditProduct={(prod) => {
                      setPrefillProductCode(null);
                      setEditingProduct(prod);
                      setAddProductOpen(true);
                    }}
                    onOpenScanSale={() => setHubScanSaleOpen(true)}
                  />
                )}
            </main>
          </div>
        </div>
        <BottomNav
          activeTab={activeTab}
          onSelectTab={(tab) => {
            setMobileMenuOpen(false);
            setActiveTab(tab);
          }}
          onOpenMenu={() => setMobileMenuOpen((v) => !v)}
          lang={lang}
          session={session}
          mobileMenuOpen={mobileMenuOpen}
        />
      </div>

      {/* Global Modals rendered outside no-print shell so window.print() captures Invoice cleanly */}
      <AddProductModal
        isOpen={addProductOpen}
        onClose={() => {
          setAddProductOpen(false);
          setEditingProduct(null);
          setPrefillProductCode(null);
        }}
        onSave={handleSaveProduct}
        lang={lang}
        editProduct={editingProduct}
        defaultLowStock={shopSettings.lowStockDefault}
        existingProducts={products}
        initialBarcode={prefillProductCode?.code}
        initialCodeType={prefillProductCode?.codeType}
      />

      <QrScanSaleModal
        isOpen={hubScanSaleOpen}
        onClose={() => setHubScanSaleOpen(false)}
        lang={lang}
        selectedDate={selectedDate}
        products={products}
        customers={customers}
        session={session}
        shopSettings={effectiveShopSettings}
        onCreateSale={handleCreateSale}
        onAddProductWithCode={(code, codeType) => {
          setEditingProduct(null);
          setPrefillProductCode({ code, codeType });
          setAddProductOpen(true);
        }}
      />

      <StockPurchaseModal
        isOpen={stockPurchaseOpen}
        onClose={() => setStockPurchaseOpen(false)}
        lang={lang}
        products={products}
        defaultLowStock={shopSettings.lowStockDefault}
        onCompletePurchase={handleCompleteStockPurchase}
      />

      <InvoiceModal
        invoice={activeInvoice}
        products={products}
        onClose={() => {
          setActiveInvoice(null);
          setAutoPrintInvoice(false);
        }}
        shopSettings={effectiveShopSettings}
        lang={lang}
        isOwner={session?.role === 'owner' || sessionPermissions.viewProfit}
        autoPrint={autoPrintInvoice}
        onAutoPrintHandled={() => setAutoPrintInvoice(false)}
        initialFormat={activeInvoiceFormat}
        previousDue={activeInvoicePreviousDue}
        sellerPhone={session?.phone || session?.ownerPhone || effectiveShopSettings.phone}
      />

      <EditInvoiceModal
        invoice={editingInvoice}
        lang={lang}
        products={products}
        customers={customers}
        session={session}
        onClose={() => setEditingInvoice(null)}
        onSave={handleUpdateSale}
      />

      <StockInvoiceModal
        invoice={activeStockInvoice}
        products={products}
        onClose={() => {
          setActiveStockInvoice(null);
          setAutoPrintStockInvoice(false);
        }}
        shopSettings={effectiveShopSettings}
        lang={lang}
        autoPrint={autoPrintStockInvoice}
        onAutoPrintHandled={() => setAutoPrintStockInvoice(false)}
      />

      <NotificationDetailModal
        lang={lang}
        expense={notifPopup?.expense || null}
        notification={notifPopup?.notification || null}
        detailsLabel={notifPopup?.detailsLabel}
        onClose={() => setNotifPopup(null)}
        onViewDetails={
          notifPopup?.detailsTab ? () => setActiveTab(notifPopup.detailsTab!) : undefined
        }
      />

      <PrintFallbackModal lang={lang} />
      <AutoInstallPromptBar lang={lang} />

      <ManualSaleModal
        isOpen={manualSaleOpen}
        onClose={() => setManualSaleOpen(false)}
        lang={lang}
        defaultDate={selectedDate}
        isOwner={session.role === 'owner' || sessionPermissions.viewProfit}
        customers={customers}
        salesmanId={session.salesmanId}
        salesmanName={session.displayName}
        currentCash={
          typeof metricOverrides.currentCash === 'number' && Number.isFinite(metricOverrides.currentCash)
            ? metricOverrides.currentCash
            : autoDashboardMetrics.currentCash
        }
        todayProfit={
          typeof metricOverrides.todayProfit === 'number' && Number.isFinite(metricOverrides.todayProfit)
            ? metricOverrides.todayProfit
            : autoDashboardMetrics.todayProfit
        }
        onCreateSale={handleCreateManualSale}
      />

      <AddDueModal
        isOpen={addDueOpen}
        onClose={() => setAddDueOpen(false)}
        lang={lang}
        defaultDate={selectedDate}
        customers={customers}
        onSaveDue={handleAddDue}
      />



      <RoleSwitchModal
        isOpen={roleModalOpen}
        onClose={() => setRoleModalOpen(false)}
        session={session}
        salesmen={salesmen}
        onSwitchSession={(s) => {
          setSession(s);
          const nextPerms = getSessionPermissions(s);
          if (!canAccessTab(activeTab, s.role, nextPerms)) {
            setActiveTab('dashboard');
          }
        }}
        lang={lang}
      />
    </>
  );
}
