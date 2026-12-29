import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Package,
  Calculator,
  ShoppingBag,
  Plus,
  ChevronDown,
  FileText,
  AlertTriangle,
  Wallet,
  TrendingUp,
  TrendingDown,
  Layers,
  CreditCard,
  Receipt,
  CalendarCheck2,
  PenSquare,
  Banknote,
  Store,
  User,
  Phone,
  Users,
  ShoppingCart,
  HandCoins,
  ScanBarcode,
  ArrowRight,
} from 'lucide-react';
import {
  ActiveSession,
  CashTransaction,
  Customer,
  DashboardMetricOverrides,
  Expense,
  Language,
  NavTab,
  Product,
  SaleInvoice,
  ShopSettings,
  StockInvoice,
} from '../types';
import {
  formatCount,
  formatDisplayDate,
  formatMoney,
  getInvoiceProductSummary,
  getTodayISO,
  roundMoney,
  roundStockQty,
  shiftISODate,
  TEXT,
  toLocalISODate,
} from '../data/translations';
import { CalendarDatePicker } from './CalendarDatePicker';
import { getSessionPermissions } from '../utils/permissions';
import { computeCashBreakdown, getEffectiveSaleProfit, isCashTxExpense } from '../utils/cashVoucher';

interface DashboardViewProps {
  lang: Language;
  selectedDate: string;
  onChangeDate: (date: string) => void;
  products: Product[];
  invoices: SaleInvoice[];
  stockInvoices?: StockInvoice[];
  customers: Customer[];
  expenses: Expense[];
  cashTransactions?: CashTransaction[];
  dbCashBalance?: number | null;
  metricOverrides?: DashboardMetricOverrides;
  session: ActiveSession;
  shopSettings?: ShopSettings;
  onNavigate: (tab: NavTab) => void;
  onOpenAddProduct: () => void;
  onOpenAddExpense: () => void;
  onOpenInvoice: (invoice: SaleInvoice) => void;
  onOpenManualSale?: () => void;
  onOpenAddDue?: () => void;
  onOpenProfitLoss?: (mode: 'profit' | 'loss') => void;
  isLoadingData?: boolean;
}

type PeriodMode = 'daily' | 'weekly' | 'monthly' | 'all';

interface DashboardCardItem {
  key: string;
  title: string;
  value: React.ReactNode;
  subText: React.ReactNode;
  icon: React.ReactNode;
  iconWrapClass: string;
  valueClass?: string;
  valueSizeClass?: string;
  onClick: () => void;
}

const LoadingDots: React.FC<{ small?: boolean; className?: string }> = ({
  small = false,
  className = '',
}) => (
  <span
    className={`hn-loading-dots ${small ? 'hn-loading-dots-sm' : ''} ${className}`}
    role="status"
    aria-label="Loading"
  >
    <span />
    <span />
    <span />
  </span>
);

export const DashboardView: React.FC<DashboardViewProps> = ({
  lang,
  selectedDate,
  onChangeDate,
  products,
  invoices,
  stockInvoices = [],
  customers,
  expenses,
  cashTransactions = [],
  dbCashBalance = null,
  metricOverrides,
  session,
  shopSettings,
  onNavigate,
  onOpenAddProduct,
  onOpenAddExpense,
  onOpenInvoice,
  onOpenManualSale,
  onOpenAddDue,
  onOpenProfitLoss,
  isLoadingData = false,
}) => {
  const t = TEXT[lang];
  const [period, setPeriod] = useState<PeriodMode>('daily');
  const isOwner = session.role === 'owner';
  const perms = getSessionPermissions(session);

  const stats = useMemo(() => {
    const todayISO = getTodayISO();
    const currentMonth = todayISO.slice(0, 7);
    const currentYear = todayISO.slice(0, 4);

    const dateOnly = (primary?: string, fallback?: string): string => {
      const raw = (primary || fallback || '').trim();
      if (!raw) return '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
      return toLocalISODate(raw);
    };

    const isInPeriod = (dateStr: string) => {
      if (!dateStr) return false;
      if (period === 'daily') return dateStr === selectedDate;
      if (period === 'monthly') return dateStr.startsWith(selectedDate.slice(0, 7));
      if (period === 'weekly') {
        const minDate = shiftISODate(selectedDate, -6);
        return dateStr >= minDate && dateStr <= selectedDate;
      }
      return true;
    };

    const isInMonth = (dateStr: string) => Boolean(dateStr && dateStr.startsWith(currentMonth));
    const isInYear = (dateStr: string) => Boolean(dateStr && dateStr.startsWith(currentYear));

    // Helper to skip placeholder product names during matching
    const isGenericProdName = (name?: string) => {
      const n = String(name || '').trim().toLowerCase();
      return !n || n === 'product' || n === 'item' || n === 'unnamed product' || n === 'পণ্য';
    };

    // Product cost lookups for profit/loss fallback & live purchase-price sync after stock edits
    const productCostById = new Map<string, number>();
    const productCostBySku = new Map<string, number>();
    const productCostBySerial = new Map<string, number>();
    const productCostByName = new Map<string, number>();
    products.forEach((p) => {
      const buy = Number(p.purchasePrice) || 0;
      if (buy <= 0) return;
      if (p.id) productCostById.set(String(p.id).trim().toLowerCase(), buy);
      if (p.sku) productCostBySku.set(String(p.sku).trim().toLowerCase(), buy);
      const serial = String(p.imeiOrSerial || p.barcode || '').trim().toLowerCase();
      if (serial) productCostBySerial.set(serial, buy);
      const pname = String(p.name || '').trim().toLowerCase();
      if (pname && !isGenericProdName(pname)) productCostByName.set(pname, buy);
    });

    const getLiveProductBuyCost = (it: StockInvoice['items'][number]): number | undefined => {
      if (it.productId) {
        const hit = productCostById.get(String(it.productId).trim().toLowerCase());
        if (hit !== undefined && hit > 0) return hit;
      }
      if (it.sku) {
        const hit = productCostBySku.get(String(it.sku).trim().toLowerCase());
        if (hit !== undefined && hit > 0) return hit;
      }
      if (it.imeiOrSerial) {
        const hit = productCostBySerial.get(String(it.imeiOrSerial).trim().toLowerCase());
        if (hit !== undefined && hit > 0) return hit;
      }
      if (it.productName && !isGenericProdName(it.productName)) {
        const hit = productCostByName.get(String(it.productName).trim().toLowerCase());
        if (hit !== undefined && hit > 0) return hit;
      }
      return undefined;
    };

    const getEffectiveProfit = (inv: SaleInvoice): number =>
      getEffectiveSaleProfit(inv, productCostById);

    // Build exact real-database purchase lookup without double-counting products or dropping item-less invoices
    const realStockInvoices = stockInvoices.filter((si) => !String(si.id || '').startsWith('auto-entry-'));
    const fallbackAutoInvoices = stockInvoices.filter((si) => String(si.id || '').startsWith('auto-entry-'));

    const coveredProductIds = new Set<string>();
    const coveredSkus = new Set<string>();
    const coveredSerials = new Set<string>();
    const coveredNames = new Set<string>();
    const realInvoiceTotalByDate = new Map<string, number>();

    const getRealInvoiceAmount = (si: StockInvoice): number => {
      const dbTotal = roundMoney(Number(si.totalAmount) || 0);
      const items = si.items || [];
      let matchedLiveCost = false;
      const itemsSum = roundMoney(
        items.reduce((s, it) => {
          const qty = Math.max(0, Number(it.qty) || 0);
          const liveUnit = getLiveProductBuyCost(it);
          if (liveUnit !== undefined && qty > 0) {
            matchedLiveCost = true;
            return s + roundMoney(liveUnit * qty);
          }
          const unit = Number(it.unitPrice) || 0;
          const lineTotal = unit > 0 && qty > 0 ? roundMoney(unit * qty) : Number(it.totalPrice) || 0;
          return s + lineTotal;
        }, 0)
      );
      const discount = Math.max(0, Number(si.discount) || 0);
      const expectedTotal = roundMoney(Math.max(0, itemsSum - discount));
      if (matchedLiveCost && expectedTotal > 0) {
        return expectedTotal;
      }
      if (dbTotal > 0) {
        // Only override DB total when a single-item multi-piece mobile row stored 1-unit price as total_amount
        if (
          items.length === 1 &&
          (Number(items[0].qty) || 0) > 1 &&
          (Number(items[0].unitPrice) || 0) > 0 &&
          discount === 0 &&
          Math.abs(dbTotal - (Number(items[0].unitPrice) || 0)) < 0.01 &&
          expectedTotal > dbTotal
        ) {
          return expectedTotal;
        }
        return dbTotal;
      }
      return expectedTotal;
    };

    realStockInvoices.forEach((si) => {
      const rawDate = si.purchaseDate || si.createdAt || '';
      if (!rawDate) return;
      const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : toLocalISODate(rawDate);
      if (!dateKey) return;
      const amt = getRealInvoiceAmount(si);
      realInvoiceTotalByDate.set(dateKey, roundMoney((realInvoiceTotalByDate.get(dateKey) || 0) + amt));
      (si.items || []).forEach((it) => {
        if (it.productId) coveredProductIds.add(String(it.productId).trim().toLowerCase());
        if (it.sku) coveredSkus.add(String(it.sku).trim().toLowerCase());
        if (it.imeiOrSerial) coveredSerials.add(String(it.imeiOrSerial).trim().toLowerCase());
        if (it.productName && !isGenericProdName(it.productName)) {
          coveredNames.add(String(it.productName).trim().toLowerCase());
        }
      });
    });

    const isProductCovered = (p: Product): boolean => {
      const pid = String(p.id || '').trim().toLowerCase();
      if (pid && coveredProductIds.has(pid)) return true;
      const sku = String(p.sku || '').trim().toLowerCase();
      if (sku && coveredSkus.has(sku)) return true;
      const serial = String(p.imeiOrSerial || p.barcode || '').trim().toLowerCase();
      if (serial && coveredSerials.has(serial)) return true;
      const pname = String(p.name || '').trim().toLowerCase();
      if (pname && !isGenericProdName(pname) && coveredNames.has(pname)) return true;
      return false;
    };

    // Track non-manual sold quantity per product so un-invoiced products retain their real original purchase cost
    const soldQtyByProductId = new Map<string, Array<{ date: string; qty: number }>>();
    invoices.forEach((inv) => {
      const sDate = dateOnly(inv.saleDate, inv.createdAt);
      (inv.items || []).forEach((it) => {
        if (it.isManual || !it.productId) return;
        const pid = String(it.productId).toLowerCase();
        const qty = Math.max(0, Number(it.qty) || 0);
        if (qty <= 0) return;
        const arr = soldQtyByProductId.get(pid) || [];
        arr.push({ date: sDate, qty });
        soldQtyByProductId.set(pid, arr);
      });
    });

    const autoCoveredIds = new Set<string>();
    const unlinkedProductPurchaseByDate = new Map<string, number>();

    // Include synthetic auto-entry fallback invoices only when NOT covered by a real stock invoice
    fallbackAutoInvoices.forEach((si) => {
      const rawDate = si.purchaseDate || si.createdAt || '';
      const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : toLocalISODate(rawDate);
      if (!dateKey) return;
      const item = (si.items || [])[0];
      const pid = item?.productId ? String(item.productId).trim().toLowerCase() : '';
      if (pid && coveredProductIds.has(pid)) return;
      if (item?.sku && coveredSkus.has(String(item.sku).trim().toLowerCase())) return;
      if (item?.imeiOrSerial && coveredSerials.has(String(item.imeiOrSerial).trim().toLowerCase())) return;
      if (item?.productName && !isGenericProdName(item.productName) && coveredNames.has(String(item.productName).trim().toLowerCase())) return;
      if (pid) autoCoveredIds.add(pid);
      const amt = getRealInvoiceAmount(si);
      if (amt > 0) {
        unlinkedProductPurchaseByDate.set(
          dateKey,
          roundMoney((unlinkedProductPurchaseByDate.get(dateKey) || 0) + amt)
        );
      }
    });

    // Include products entered directly without any real or auto-entry invoice
    products.forEach((p) => {
      const pid = String(p.id || '').trim().toLowerCase();
      if (!pid || autoCoveredIds.has(pid) || isProductCovered(p)) return;
      const unitBuy = Number(p.purchasePrice) || 0;
      if (unitBuy <= 0) return;
      const rawEntry = p.entryDate || p.createdAt || '';
      if (!rawEntry) return;
      const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawEntry) ? rawEntry : toLocalISODate(rawEntry);
      if (!dateKey) return;
      let originalQty = 0;
      if (typeof p.initialQty === 'number' && p.initialQty > 0) {
        originalQty = roundStockQty(p.initialQty);
      } else {
        const soldAfterEntry = (soldQtyByProductId.get(pid) || [])
          .filter((s) => !s.date || s.date >= dateKey)
          .reduce((sum, s) => sum + s.qty, 0);
        originalQty = roundStockQty(Math.max(0, Number(p.stockQty) || 0) + soldAfterEntry);
      }
      if (originalQty <= 0) return;
      const cost = roundMoney(unitBuy * originalQty);
      unlinkedProductPurchaseByDate.set(
        dateKey,
        roundMoney((unlinkedProductPurchaseByDate.get(dateKey) || 0) + cost)
      );
    });

    const allPurchaseDates = new Set<string>([
      ...realInvoiceTotalByDate.keys(),
      ...unlinkedProductPurchaseByDate.keys(),
    ]);

    const calcPurchases = (matchDate: (d: string) => boolean) => {
      let total = 0;
      allPurchaseDates.forEach((d) => {
        if (!matchDate(d)) return;
        total += (realInvoiceTotalByDate.get(d) || 0) + (unlinkedProductPurchaseByDate.get(d) || 0);
      });
      return roundMoney(total);
    };

    // Helper: compute REAL live stock strictly from database `products` table
    const calcLiveStock = (matchDate: (d: string) => boolean) => {
      const matchedProds = products.filter(
        (p) => matchDate(dateOnly(p.entryDate, p.createdAt)) && (Number(p.stockQty) || 0) > 0
      );
      const qty = roundStockQty(
        matchedProds.reduce((sum, p) => sum + Math.max(0, Number(p.stockQty) || 0), 0)
      );
      const costValue = roundMoney(
        matchedProds.reduce(
          (sum, p) => sum + (Number(p.purchasePrice) || 0) * Math.max(0, Number(p.stockQty) || 0),
          0
        )
      );
      const sellValue = roundMoney(
        matchedProds.reduce(
          (sum, p) => sum + (Number(p.sellingPrice) || 0) * Math.max(0, Number(p.stockQty) || 0),
          0
        )
      );
      return {
        itemCount: matchedProds.length,
        qty,
        costValue,
        sellValue,
      };
    };

    // Helper: compute cumulative stock added in the current year (NEVER decreases when sold)
    const calcCumulativeYearStock = () => {
      const productMapById = new Map<string, typeof products[number]>();
      products.forEach((p) => {
        if (p.id) productMapById.set(String(p.id).toLowerCase(), p);
      });

      const invoicedQtyByProd = new Map<string, number>();
      const invoicedCostByProd = new Map<string, number>();
      const invoicedSellByProd = new Map<string, number>();
      let unlinkedYearQty = 0;
      let unlinkedYearCost = 0;
      let unlinkedYearSell = 0;
      const yearItemIds = new Set<string>();

      stockInvoices.forEach((si) => {
        const rawDate = si.purchaseDate || si.createdAt || '';
        if (!rawDate) return;
        const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : toLocalISODate(rawDate);
        if (!isInYear(dateKey)) return;

        (si.items || []).forEach((it) => {
          const qty = Math.max(0, Number(it.qty) || 0);
          if (qty <= 0) return;
          const unitBuy = Math.max(0, Number(it.unitPrice) || 0);
          const pid = it.productId ? String(it.productId).toLowerCase() : '';
          const matchedProd = pid ? productMapById.get(pid) : undefined;
          const unitSell = matchedProd ? Math.max(0, Number(matchedProd.sellingPrice) || 0) : unitBuy;

          if (matchedProd && pid) {
            yearItemIds.add(pid);
            invoicedQtyByProd.set(pid, roundStockQty((invoicedQtyByProd.get(pid) || 0) + qty));
            invoicedCostByProd.set(
              pid,
              roundMoney((invoicedCostByProd.get(pid) || 0) + qty * ((Number(matchedProd.purchasePrice) || 0) || unitBuy))
            );
            invoicedSellByProd.set(
              pid,
              roundMoney((invoicedSellByProd.get(pid) || 0) + qty * unitSell)
            );
          } else {
            const key = pid || `unlinked:${(it.productName || '').trim().toLowerCase()}:${si.id}`;
            yearItemIds.add(key);
            unlinkedYearQty = roundStockQty(unlinkedYearQty + qty);
            unlinkedYearCost = roundMoney(unlinkedYearCost + qty * unitBuy);
            unlinkedYearSell = roundMoney(unlinkedYearSell + qty * unitSell);
          }
        });
      });

      let qty = unlinkedYearQty;
      let costValue = unlinkedYearCost;
      let sellValue = unlinkedYearSell;

      products.forEach((p) => {
        const pid = String(p.id || '').toLowerCase();
        const rawEntry = p.entryDate || p.createdAt || '';
        const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawEntry) ? rawEntry : toLocalISODate(rawEntry);
        const liveQty = Math.max(0, Number(p.stockQty) || 0);
        const unitBuy = Math.max(0, Number(p.purchasePrice) || 0);
        const unitSell = Math.max(0, Number(p.sellingPrice) || 0);

        if (pid && invoicedQtyByProd.has(pid)) {
          const invQty = invoicedQtyByProd.get(pid) || 0;
          const extraQty = Math.max(0, roundStockQty(liveQty - invQty));
          qty = roundStockQty(qty + invQty + extraQty);
          costValue = roundMoney(costValue + (invoicedCostByProd.get(pid) || 0) + extraQty * unitBuy);
          sellValue = roundMoney(sellValue + (invoicedSellByProd.get(pid) || 0) + extraQty * unitSell);
          return;
        }

        if (!isInYear(dateKey)) return;

        const soldAfterEntry = pid
          ? (soldQtyByProductId.get(pid) || [])
              .filter((s) => !s.date || s.date >= dateKey)
              .reduce((sum, s) => sum + s.qty, 0)
          : 0;
        const reconstructedQty = roundStockQty(liveQty + soldAfterEntry);
        const initial = typeof p.initialQty === 'number' && p.initialQty > 0 ? roundStockQty(p.initialQty) : 0;
        const cumulativeQty = Math.max(initial, reconstructedQty, liveQty);
        if (cumulativeQty <= 0) return;

        if (pid) yearItemIds.add(pid);
        qty = roundStockQty(qty + cumulativeQty);
        costValue = roundMoney(costValue + cumulativeQty * unitBuy);
        sellValue = roundMoney(sellValue + cumulativeQty * unitSell);
      });

      return {
        itemCount: yearItemIds.size,
        qty,
        costValue,
        sellValue,
      };
    };

    // --- Red Hero Card (respects selectedDate & period selector) ---
    const periodInvoices = invoices.filter((inv) => isInPeriod(dateOnly(inv.saleDate, inv.createdAt)));
    const dailyInvoices = invoices.filter((inv) => dateOnly(inv.saleDate, inv.createdAt) === selectedDate);
    const periodSales = periodInvoices.reduce((sum, inv) => sum + (Number(inv.grandTotal) || 0), 0);
    const periodCash = periodInvoices.reduce((sum, inv) => sum + (Number(inv.paidAmount) || 0), 0);
    const periodDue = periodInvoices.reduce((sum, inv) => sum + Math.max(0, Number(inv.dueAmount) || 0), 0);
    const periodProfit = roundMoney(
      periodInvoices.reduce((sum, inv) => {
        const pf = getEffectiveProfit(inv);
        return sum + (pf > 0 ? pf : 0);
      }, 0)
    );
    const periodLoss = roundMoney(
      periodInvoices.reduce((sum, inv) => {
        const pf = getEffectiveProfit(inv);
        return sum + (pf < 0 ? Math.abs(pf) : 0);
      }, 0)
    );
    const periodPurchases = calcPurchases(isInPeriod);

    // --- Fixed Current Month & Current Year Stats (NOT affected by selectedDate) ---
    const thisMonthInvoices = invoices.filter((inv) => isInMonth(dateOnly(inv.saleDate, inv.createdAt)));
    const thisYearInvoices = invoices.filter((inv) => isInYear(dateOnly(inv.saleDate, inv.createdAt)));

    const thisMonthSales = thisMonthInvoices.reduce((sum, inv) => sum + (Number(inv.grandTotal) || 0), 0);
    const thisYearSales = thisYearInvoices.reduce((sum, inv) => sum + (Number(inv.grandTotal) || 0), 0);

    const thisMonthProfit = roundMoney(
      thisMonthInvoices.reduce((sum, inv) => {
        const pf = getEffectiveProfit(inv);
        return sum + (pf > 0 ? pf : 0);
      }, 0)
    );
    const thisYearProfit = roundMoney(
      thisYearInvoices.reduce((sum, inv) => {
        const pf = getEffectiveProfit(inv);
        return sum + (pf > 0 ? pf : 0);
      }, 0)
    );

    const thisMonthLoss = roundMoney(
      thisMonthInvoices.reduce((sum, inv) => {
        const pf = getEffectiveProfit(inv);
        return sum + (pf < 0 ? Math.abs(pf) : 0);
      }, 0)
    );
    const thisYearLoss = roundMoney(
      thisYearInvoices.reduce((sum, inv) => {
        const pf = getEffectiveProfit(inv);
        return sum + (pf < 0 ? Math.abs(pf) : 0);
      }, 0)
    );

    const thisMonthPurchases = calcPurchases(isInMonth);
    const thisYearPurchases = calcPurchases(isInYear);

    const monthStockStats = calcLiveStock(isInMonth);
    const yearStockStats = calcCumulativeYearStock();

    // Expenses: exclude cash deposit/withdrawal entries so daily/monthly totals match Cash Now & Cash Account
    const shopExpenseRows = expenses.filter((e) => !isCashTxExpense(e));
    const todayExpenseRows = shopExpenseRows.filter(
      (e) => dateOnly(e.expenseDate, e.createdAt) === selectedDate
    );
    const todayExpenses = roundMoney(
      todayExpenseRows.reduce((sum, e) => sum + Math.abs(Number(e.amount) || 0), 0)
    );
    const thisMonthExpenses = roundMoney(
      shopExpenseRows
        .filter((e) => isInMonth(dateOnly(e.expenseDate, e.createdAt)))
        .reduce((sum, e) => sum + Math.abs(Number(e.amount) || 0), 0)
    );

    // Dues (Customer receivable)
    const dailyDue = dailyInvoices.reduce((sum, inv) => sum + Math.max(0, inv.dueAmount || 0), 0);
    const monthDue = thisMonthInvoices.reduce(
      (sum, inv) => sum + Math.max(0, inv.dueAmount || 0),
      0
    );

    // Payable Dues (Supplier / Our Due from stockInvoices)
    let monthSupplierDue = 0;
    let yearSupplierDue = 0;
    let allTimeSupplierDue = 0;
    let unpaidSupplierBillsCount = 0;
    stockInvoices.forEach((si) => {
      const due = roundMoney(Math.max(0, Number(si.dueAmount) || 0));
      if (due <= 0.01) return;
      unpaidSupplierBillsCount += 1;
      allTimeSupplierDue = roundMoney(allTimeSupplierDue + due);
      const pDate = dateOnly(si.purchaseDate, si.createdAt);
      if (isInMonth(pDate)) {
        monthSupplierDue = roundMoney(monthSupplierDue + due);
      }
      if (isInYear(pDate)) {
        yearSupplierDue = roundMoney(yearSupplierDue + due);
      }
    });

    // Live Total Stock (for inner hero sub-card) — active in-stock products only
    const activeAllProducts = products.filter((p) => (p.stockQty || 0) > 0);
    const totalStockQty = roundStockQty(
      activeAllProducts.reduce((sum, p) => sum + Math.max(0, p.stockQty || 0), 0)
    );
    const totalStockCost = roundMoney(
      activeAllProducts.reduce((sum, p) => sum + (p.purchasePrice || 0) * Math.max(0, p.stockQty || 0), 0)
    );
    const totalStockSell = roundMoney(
      activeAllProducts.reduce((sum, p) => sum + (p.sellingPrice || 0) * Math.max(0, p.stockQty || 0), 0)
    );

    // Due Customers List (deduplicated across customers table & due sales invoices)
    interface DueCustomerEntry {
      key: string;
      name: string;
      phone: string;
      dueAmount: number;
      invoiceCount: number;
      latestDate: string;
      dueInvoices: SaleInvoice[];
    }
    const dueMap = new Map<string, DueCustomerEntry>();
    const isWalkIn = (name: string) => {
      const n = name.trim().toLowerCase();
      return !n || n === 'walk-in customer' || n === 'walk-in' || n === 'খুচরা কাস্টমার' || n === 'customer';
    };
    const customerKeyById = new Map<string, string>();
    const customerKeyByPhone = new Map<string, string>();

    customers.forEach((c) => {
      const phoneKey = (c.phone || '').trim().toLowerCase();
      const idKey = (c.id || '').trim().toLowerCase();
      const key = phoneKey || idKey || (c.name || '').trim().toLowerCase();
      if (!key) return;
      if (idKey) customerKeyById.set(idKey, key);
      if (phoneKey) customerKeyByPhone.set(phoneKey, key);
      if ((c.totalDue || 0) > 0) {
        dueMap.set(key, {
          key,
          name: c.name || (lang === 'bn' ? 'কাস্টমার' : 'Customer'),
          phone: c.phone || '',
          dueAmount: c.totalDue || 0,
          invoiceCount: 0,
          latestDate: c.createdAt ? c.createdAt.slice(0, 10) : '',
          dueInvoices: [],
        });
      }
    });

    const invDueByKey = new Map<
      string,
      { total: number; invoices: SaleInvoice[]; name: string; phone: string }
    >();
    invoices.forEach((inv) => {
      if ((inv.dueAmount || 0) <= 0) return;
      const cid = inv.customerId ? String(inv.customerId).trim().toLowerCase() : '';
      const phoneKey = (inv.customerPhone || '').trim().toLowerCase();
      const nameStr = (inv.customerName || '').trim();
      const mappedKey =
        (cid && customerKeyById.get(cid)) ||
        (phoneKey && customerKeyByPhone.get(phoneKey)) ||
        phoneKey ||
        cid ||
        (isWalkIn(nameStr) ? `walkin:${inv.id}` : nameStr.toLowerCase());
      const prev = invDueByKey.get(mappedKey) || {
        total: 0,
        invoices: [],
        name: nameStr || (lang === 'bn' ? 'খুচরা কাস্টমার' : 'Walk-in Customer'),
        phone: inv.customerPhone || '',
      };
      prev.total += inv.dueAmount;
      prev.invoices.push(inv);
      if (!prev.phone && inv.customerPhone) prev.phone = inv.customerPhone;
      invDueByKey.set(mappedKey, prev);
    });

    invDueByKey.forEach((invData, key) => {
      const existing = dueMap.get(key);
      const latestDate = invData.invoices.reduce(
        (max, inv) => (inv.saleDate > max ? inv.saleDate : max),
        existing?.latestDate || ''
      );
      if (existing) {
        existing.dueAmount = Math.max(existing.dueAmount, invData.total);
        existing.invoiceCount = invData.invoices.length;
        existing.dueInvoices = invData.invoices;
        existing.latestDate = latestDate;
        if (!existing.phone && invData.phone) existing.phone = invData.phone;
      } else {
        dueMap.set(key, {
          key,
          name: invData.name,
          phone: invData.phone,
          dueAmount: invData.total,
          invoiceCount: invData.invoices.length,
          latestDate,
          dueInvoices: invData.invoices,
        });
      }
    });

    const dueCustomers = Array.from(dueMap.values()).sort((a, b) => b.dueAmount - a.dueAmount);
    const totalCustomerDue = dueCustomers.reduce((s, c) => s + c.dueAmount, 0);
    const totalDueInvoicesCount = invoices.filter((inv) => (inv.dueAmount || 0) > 0).length;

    const ov = metricOverrides || {};
    const hasOv = (k: keyof DashboardMetricOverrides) =>
      typeof ov[k] === 'number' && Number.isFinite(ov[k]);
    const todayProfitCalc = roundMoney(
      dailyInvoices.reduce((sum, inv) => {
        const pf = getEffectiveProfit(inv);
        return sum + (pf > 0 ? pf : 0);
      }, 0)
    );
    const todayLossCalc = roundMoney(
      dailyInvoices.reduce((sum, inv) => {
        const pf = getEffectiveProfit(inv);
        return sum + (pf < 0 ? Math.abs(pf) : 0);
      }, 0)
    );
    const todayPurchaseCalc = calcPurchases((d) => d === selectedDate);
    const todaySalesCalc = dailyInvoices.reduce((sum, inv) => sum + inv.grandTotal, 0);
    const todayCashCalc = dailyInvoices.reduce((sum, inv) => sum + (Number(inv.paidAmount) || 0), 0);

    const isDaily = period === 'daily';

    return {
      periodSales: isDaily && hasOv('todaySales') ? roundMoney(ov.todaySales!) : periodSales,
      periodCash: isDaily && hasOv('todayCash') ? roundMoney(ov.todayCash!) : periodCash,
      periodDue: isDaily && hasOv('todayDue') ? roundMoney(ov.todayDue!) : periodDue,
      periodPurchases: isDaily && hasOv('todayPurchase') ? roundMoney(ov.todayPurchase!) : periodPurchases,
      periodProfit: isDaily && hasOv('todayProfit') ? roundMoney(ov.todayProfit!) : periodProfit,
      periodLoss: isDaily && hasOv('todayLoss') ? roundMoney(ov.todayLoss!) : periodLoss,
      todayProfit: hasOv('todayProfit') ? roundMoney(ov.todayProfit!) : todayProfitCalc,
      todayLoss: hasOv('todayLoss') ? roundMoney(ov.todayLoss!) : todayLossCalc,
      todayPurchase: hasOv('todayPurchase') ? roundMoney(ov.todayPurchase!) : todayPurchaseCalc,
      todayCash: hasOv('todayCash') ? roundMoney(ov.todayCash!) : todayCashCalc,
      thisMonthSales: hasOv('thisMonthSales') ? roundMoney(ov.thisMonthSales!) : thisMonthSales,
      thisYearSales: hasOv('thisYearSales') ? roundMoney(ov.thisYearSales!) : thisYearSales,
      thisMonthPurchases: hasOv('thisMonthPurchases') ? roundMoney(ov.thisMonthPurchases!) : thisMonthPurchases,
      thisYearPurchases: hasOv('thisYearPurchases') ? roundMoney(ov.thisYearPurchases!) : thisYearPurchases,
      thisMonthStockValue: hasOv('thisMonthStockValue')
        ? roundMoney(ov.thisMonthStockValue!)
        : isOwner
        ? monthStockStats.costValue
        : monthStockStats.sellValue,
      thisYearStockValue: hasOv('thisYearStockValue')
        ? roundMoney(ov.thisYearStockValue!)
        : isOwner
        ? yearStockStats.costValue
        : yearStockStats.sellValue,
      thisMonthStockItems: hasOv('thisMonthStockItems')
        ? roundStockQty(ov.thisMonthStockItems!)
        : monthStockStats.itemCount,
      thisMonthStockQty: hasOv('thisMonthStockQty')
        ? roundStockQty(ov.thisMonthStockQty!)
        : monthStockStats.qty,
      thisYearStockQty: hasOv('thisYearStockQty')
        ? roundStockQty(ov.thisYearStockQty!)
        : yearStockStats.qty,
      todayExpenses: hasOv('todayExpenses') ? roundMoney(ov.todayExpenses!) : todayExpenses,
      thisMonthExpenses: hasOv('thisMonthExpenses') ? roundMoney(ov.thisMonthExpenses!) : thisMonthExpenses,
      todaySales: hasOv('todaySales') ? roundMoney(ov.todaySales!) : todaySalesCalc,
      dailyDue: hasOv('todayDue') ? roundMoney(ov.todayDue!) : dailyDue,
      monthDue,
      monthSupplierDue,
      yearSupplierDue,
      allTimeSupplierDue,
      unpaidSupplierBillsCount,
      thisMonthProfit: hasOv('thisMonthProfit') ? roundMoney(ov.thisMonthProfit!) : thisMonthProfit,
      thisYearProfit: hasOv('thisYearProfit') ? roundMoney(ov.thisYearProfit!) : thisYearProfit,
      thisMonthLoss: hasOv('thisMonthLoss') ? roundMoney(ov.thisMonthLoss!) : thisMonthLoss,
      thisYearLoss: hasOv('thisYearLoss') ? roundMoney(ov.thisYearLoss!) : thisYearLoss,
      totalStockQty: hasOv('totalStockQty') ? roundStockQty(ov.totalStockQty!) : totalStockQty,
      totalProductCount: hasOv('totalProductCount')
        ? Math.max(0, Math.round(ov.totalProductCount!))
        : activeAllProducts.length,
      totalStockCost: hasOv('totalStockCost') ? roundMoney(ov.totalStockCost!) : totalStockCost,
      totalStockSell: hasOv('totalStockSell') ? roundMoney(ov.totalStockSell!) : totalStockSell,
      dueCustomers,
      totalCustomerDue: hasOv('totalCustomerDue') ? roundMoney(ov.totalCustomerDue!) : totalCustomerDue,
      totalDueInvoicesCount,
      dailyInvoices,
    };
  }, [invoices, products, stockInvoices, customers, expenses, period, selectedDate, isOwner, lang, metricOverrides]);

  const cashSummary = useMemo(() => {
    const todayISO = getTodayISO();
    const isViewingTodayOrLater = !selectedDate || selectedDate >= todayISO;
    const normalize = (primary?: string, fallback?: string) => {
      const raw = (primary || fallback || '').trim();
      if (!raw) return '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
      return toLocalISODate(raw);
    };
    const upToDate = (d: string) => {
      // When viewing today, include all entries so UTC-skewed mobile deposits are ALWAYS deducted
      if (isViewingTodayOrLater) return true;
      return Boolean(d && d <= selectedDate);
    };
    const isSelectedDay = (d: string) => {
      if (!selectedDate) return true;
      return d === selectedDate;
    };

    const overallBreakdown = computeCashBreakdown({
      invoices,
      expenses,
      cashTransactions,
      matchDate: upToDate,
      normalizeDate: normalize,
    });
    const dayBreakdown = computeCashBreakdown({
      invoices,
      expenses,
      cashTransactions,
      matchDate: isSelectedDay,
      normalizeDate: normalize,
    });

    // Method-wise deposits for selected date (today)
    const depositByMethodMap = new Map<string, number>();
    cashTransactions.forEach((tx) => {
      if (tx.type !== 'deposit') return;
      const d = normalize(tx.date, tx.createdAt);
      if (!isSelectedDay(d)) return;
      const m = String(tx.method || 'OTHER').toUpperCase();
      depositByMethodMap.set(m, roundMoney((depositByMethodMap.get(m) || 0) + Math.abs(Number(tx.amount) || 0)));
    });

    const methodOrder = ['BANK', 'CASH', 'BKASH', 'NAGAD', 'ROCKET', 'OTHER'];
    const methodLabelBn: Record<string, string> = {
      BANK: 'ব্যাংকে জমা',
      CASH: 'হাতে জমা',
      BKASH: 'বিকাশে জমা',
      NAGAD: 'নগদে জমা',
      ROCKET: 'রকেটে জমা',
      OTHER: 'অন্যান্য জমা',
    };
    const methodLabelEn: Record<string, string> = {
      BANK: 'Bank',
      CASH: 'Hand',
      BKASH: 'bKash',
      NAGAD: 'Nagad',
      ROCKET: 'Rocket',
      OTHER: 'Other',
    };
    const depositBreakdown = methodOrder
      .map((m) => ({
        method: m,
        label: lang === 'bn' ? methodLabelBn[m] || m : methodLabelEn[m] || m,
        amount: roundMoney(depositByMethodMap.get(m) || 0),
      }))
      .filter((entry) => entry.amount > 0);

    const currentCash =
      typeof metricOverrides?.currentCash === 'number' && Number.isFinite(metricOverrides.currentCash)
        ? roundMoney(metricOverrides.currentCash)
        : isViewingTodayOrLater && typeof dbCashBalance === 'number' && Number.isFinite(dbCashBalance)
        ? roundMoney(dbCashBalance)
        : overallBreakdown.net;

    return {
      currentCash,
      salesTotal:
        typeof metricOverrides?.todayCash === 'number' && Number.isFinite(metricOverrides.todayCash)
          ? roundMoney(metricOverrides.todayCash)
          : dayBreakdown.salesPaid,
      todayExpense:
        typeof metricOverrides?.todayExpenses === 'number' && Number.isFinite(metricOverrides.todayExpenses)
          ? roundMoney(metricOverrides.todayExpenses)
          : dayBreakdown.expTotal,
      todayDepositTotal: dayBreakdown.depositOut,
      depositBreakdown,
    };
  }, [invoices, expenses, cashTransactions, selectedDate, dbCashBalance, metricOverrides, lang]);

  const periodLabels: Record<PeriodMode, string> = {
    daily: t.daily,
    weekly: t.weekly,
    monthly: t.monthly,
    all: t.allTime,
  };

  const lowStockItems = useMemo(
    () => products.filter((p) => p.stockQty <= p.lowStockThreshold).slice(0, 6),
    [products]
  );

  const v = (text: string, small = false): React.ReactNode =>
    isLoadingData ? <LoadingDots small={small} /> : text;

  const orderedCards = useMemo<DashboardCardItem[]>(() => {
    const yearLabel = lang === 'bn' ? 'বছর' : 'Year';
    const monthLabel = lang === 'bn' ? 'মাস' : 'Month';

    const list: DashboardCardItem[] = [
      // 1. এই মাসের মোট বিক্রি
      ...(perms.monthlySales || perms.viewTotalSales
        ? [
            {
              key: 'month-sales',
              title: lang === 'bn' ? 'এই মাসের মোট বিক্রি' : "This Month's Sales",
              value: perms.viewTotalSales ? v(formatMoney(stats.thisMonthSales, lang)) : '••••',
              subText: perms.viewTotalSales
                ? v(`${yearLabel}: ${formatMoney(stats.thisYearSales, lang)}`, true)
                : lang === 'bn'
                ? 'লুকানো'
                : 'Hidden',
              icon: <Calculator className="w-4.5 h-4.5" />,
              iconWrapClass: 'bg-[#FDF0F1] text-[#8C0D18]',
              onClick: () => perms.monthlySales && onNavigate('monthly-sales'),
            } as DashboardCardItem,
          ]
        : []),
      // 2. এই মাসের মোট ক্রয়
      ...(perms.stockInvoices || perms.viewTotalPurchase
        ? [
            {
              key: 'month-purchases',
              title: lang === 'bn' ? 'এই মাসের মোট ক্রয়' : "This Month's Purchases",
              value: perms.viewTotalPurchase
                ? v(formatMoney(stats.thisMonthPurchases, lang))
                : '••••',
              subText: perms.viewTotalPurchase
                ? v(`${yearLabel}: ${formatMoney(stats.thisYearPurchases, lang)}`, true)
                : lang === 'bn'
                ? 'লুকানো'
                : 'Hidden',
              icon: <ShoppingBag className="w-4.5 h-4.5" />,
              iconWrapClass: 'bg-amber-50 text-amber-700',
              onClick: () => perms.stockInvoices && onNavigate('stock-invoices'),
            } as DashboardCardItem,
          ]
        : []),
      // 3. এই মাসের মোট স্টক মূল্য
      ...(perms.viewStockValue
        ? [
            {
              key: 'month-stock-value',
              title: lang === 'bn' ? 'এই মাসের মোট স্টক মূল্য' : "This Month's Stock Value",
              value: v(
                formatMoney(
                  isOwner || perms.viewPurchasePrice
                    ? stats.thisMonthStockValue
                    : stats.totalStockSell,
                  lang
                )
              ),
              subText: v(
                `${yearLabel}: ${formatMoney(
                  isOwner || perms.viewPurchasePrice
                    ? stats.thisYearStockValue
                    : stats.totalStockSell,
                  lang
                )}`,
                true
              ),
              icon: <Wallet className="w-4.5 h-4.5" />,
              iconWrapClass: 'bg-[#FDF0F1] text-[#8C0D18]',
              onClick: () => perms.stock && onNavigate('stock'),
            } as DashboardCardItem,
          ]
        : []),
      // 4. এই মাসের মোট স্টক
      ...(perms.stock
        ? [
            {
              key: 'month-stock-items',
              title: lang === 'bn' ? 'এই মাসের মোট স্টক' : "This Month's Stock",
              value: v(
                `${formatCount(stats.thisMonthStockItems, lang)} ${lang === 'bn' ? 'আইটেম' : 'items'} • ${formatCount(
                  stats.thisMonthStockQty,
                  lang
                )} ${t.pcs}`
              ),
              subText: v(`${yearLabel}: ${formatCount(stats.thisYearStockQty, lang)} ${t.pcs}`, true),
              icon: <Layers className="w-4.5 h-4.5" />,
              iconWrapClass: 'bg-[#FDF0F1] text-[#8C0D18]',
              valueSizeClass: 'text-sm sm:text-[15px] whitespace-nowrap',
              onClick: () => onNavigate('stock'),
            } as DashboardCardItem,
          ]
        : []),
      // 5. দৈনিক খরচ
      ...(perms.expenses
        ? [
            {
              key: 'daily-expenses',
              title: lang === 'bn' ? 'দৈনিক খরচ' : 'Daily Expenses',
              value: v(formatMoney(stats.todayExpenses, lang)),
              subText: v(`${monthLabel}: ${formatMoney(stats.thisMonthExpenses, lang)}`, true),
              icon: <CreditCard className="w-4.5 h-4.5" />,
              iconWrapClass: 'bg-orange-50 text-orange-700',
              onClick: () => onNavigate('monthly-expenses'),
            } as DashboardCardItem,
          ]
        : []),
      // 6-7: This Month Profit & Loss
      ...(perms.viewProfit
        ? [
            {
              key: 'month-profit',
              title: lang === 'bn' ? 'এই মাসের লাভ' : "This Month's Profit",
              value: v(formatMoney(stats.thisMonthProfit, lang)),
              subText: v(`${yearLabel}: ${formatMoney(stats.thisYearProfit, lang)}`, true),
              icon: <TrendingUp className="w-4.5 h-4.5" />,
              iconWrapClass: 'bg-emerald-50 text-emerald-700',
              valueClass: 'text-emerald-700',
              onClick: () =>
                perms.monthlyProfit
                  ? onOpenProfitLoss
                    ? onOpenProfitLoss('profit')
                    : onNavigate('monthly-profit')
                  : undefined,
            } as DashboardCardItem,
            {
              key: 'month-loss',
              title: lang === 'bn' ? 'এই মাসের লস' : "This Month's Loss",
              value: v(formatMoney(stats.thisMonthLoss, lang)),
              subText: v(`${yearLabel}: ${formatMoney(stats.thisYearLoss, lang)}`, true),
              icon: <TrendingDown className="w-4.5 h-4.5" />,
              iconWrapClass: 'bg-red-50 text-red-600',
              valueClass: 'text-red-600',
              onClick: () =>
                perms.monthlyProfit
                  ? onOpenProfitLoss
                    ? onOpenProfitLoss('loss')
                    : onNavigate('monthly-profit')
                  : undefined,
            } as DashboardCardItem,
          ]
        : []),
      // 8. মোট বাকি
      ...(perms.dueList || perms.viewDueAmount
        ? [
            {
              key: 'total-due',
              title: lang === 'bn' ? 'মোট বাকি' : 'Total Due',
              value: perms.viewDueAmount ? v(formatMoney(stats.totalCustomerDue, lang)) : '••••',
              subText: perms.viewDueAmount
                ? v(`${lang === 'bn' ? 'আজকের বাকি' : "Today's due"}: ${formatMoney(stats.dailyDue, lang)}`, true)
                : lang === 'bn'
                ? 'লুকানো'
                : 'Hidden',
              icon: <Receipt className="w-4.5 h-4.5" />,
              iconWrapClass:
                stats.totalCustomerDue > 0 ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700',
              valueClass: stats.totalCustomerDue > 0 ? 'text-red-600' : 'text-emerald-700',
              onClick: () => perms.dueList && onNavigate('due-list'),
            } as DashboardCardItem,
          ]
        : []),
      // For salesman when dailyReport allowed and grid is odd/missing profit
      ...(!isOwner && perms.dailyReport
        ? [
            {
              key: 'daily-report-summary',
              title: lang === 'bn' ? 'ডেইলি রিপোর্ট' : 'Daily Report',
              value: perms.viewTotalSales ? v(formatMoney(stats.todaySales, lang)) : '••••',
              subText: perms.expenses
                ? v(`${lang === 'bn' ? 'ব্যয়' : 'Exp'}: ${formatMoney(stats.todayExpenses, lang)}`, true)
                : lang === 'bn'
                ? 'রিপোর্ট দেখুন'
                : 'View report',
              icon: <CalendarCheck2 className="w-4.5 h-4.5" />,
              iconWrapClass: 'bg-[#FDF0F1] text-[#8C0D18]',
              valueClass: 'text-[#8C0D18]',
              onClick: () => onNavigate('daily-report'),
            } as DashboardCardItem,
          ]
        : []),
    ];

    return list;
  }, [stats, isOwner, perms, isLoadingData, lang, onNavigate, onOpenProfitLoss, t.pcs]);

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      {/* Date Navigator Bar */}
      <div className="bg-white border border-[#EFE3E4] rounded-2xl px-4 py-2 flex items-center justify-between shadow-2xs">
        <button
          onClick={() => onChangeDate(shiftISODate(selectedDate, -1))}
          className="p-1.5 rounded-xl hover:bg-[#FAF0F1] text-[#3D2C2E] transition-colors cursor-pointer"
          aria-label="Previous day"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <CalendarDatePicker
          lang={lang}
          value={selectedDate}
          label={formatDisplayDate(selectedDate, lang)}
          onChange={onChangeDate}
          buttonClassName="flex items-center gap-2.5 text-sm sm:text-base font-bold text-[#1F1214] cursor-pointer px-3 py-1 rounded-xl hover:bg-[#FAF5F5] transition-colors"
          align="center"
        />

        <button
          onClick={() => onChangeDate(shiftISODate(selectedDate, 1))}
          className="p-1.5 rounded-xl hover:bg-[#FAF0F1] text-[#3D2C2E] transition-colors cursor-pointer"
          aria-label="Next day"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* Salesman Shop & Account Info Card + Quick Access Shortcuts */}
      {session.role === 'salesman' && (() => {
        const displayShopName =
          shopSettings?.shopName || session.shopName || (lang === 'bn' ? 'দোকান' : 'Shop');
        const displayShopPhone = (
          shopSettings?.phone ||
          session.shopPhone ||
          session.ownerPhone ||
          ''
        ).trim();
        const displayOwnerPhone = (session.ownerPhone || '').trim();
        const displaySalesmanPhone = (session.phone || '').trim();
        const showSeparateOwnerPhone =
          Boolean(displayOwnerPhone) && displayOwnerPhone !== displayShopPhone;

        const rawShortcuts: Array<{
          key: NavTab;
          show: boolean;
          label: string;
          icon: React.ReactNode;
        }> = [
          {
            key: 'stock',
            show: perms.stock,
            label: lang === 'bn' ? 'স্টক' : 'Stock',
            icon: <Package className="w-4 h-4" />,
          },
          {
            key: 'pos',
            show: perms.pos,
            label: lang === 'bn' ? 'বিক্রি' : 'Sell',
            icon: <ShoppingCart className="w-4 h-4" />,
          },
          {
            key: 'sales-invoices',
            show: perms.salesInvoices,
            label: lang === 'bn' ? 'বিক্রির হিসাব' : 'Sales Account',
            icon: <FileText className="w-4 h-4" />,
          },
          {
            key: 'daily-report',
            show: perms.dailyReport,
            label: lang === 'bn' ? 'ডেইলি রিপোর্ট' : 'Daily Report',
            icon: <CalendarCheck2 className="w-4 h-4" />,
          },
          {
            key: 'due-list',
            show: perms.dueList,
            label: lang === 'bn' ? 'বাকি লিস্ট' : 'Due List',
            icon: <HandCoins className="w-4 h-4" />,
          },
          {
            key: 'customers',
            show: perms.customers,
            label: lang === 'bn' ? 'কাস্টমার' : 'Customers',
            icon: <Users className="w-4 h-4" />,
          },
        ];
        const shortcuts = rawShortcuts.filter((s) => s.show);

        return (
          <section className="space-y-3">
            <div className="bg-white border border-[#EFE3E4] rounded-2xl p-3.5 sm:p-4 shadow-2xs grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Parent Shop Details */}
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#FDF0F1] border border-[#EED3D5] text-[#8C0D18] flex items-center justify-center shrink-0">
                  <Store className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold text-[#7D6669]">
                    {lang === 'bn' ? 'দোকানের তথ্য' : 'Shop Details'}
                  </div>
                  <div className="text-sm sm:text-base font-extrabold text-[#1F1214] truncate">
                    {displayShopName}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#4B393B] mt-0.5">
                    {displayShopPhone && (
                      <span className="inline-flex items-center gap-1 font-mono-num">
                        <Phone className="w-3 h-3 text-[#8C0D18] shrink-0" />
                        <span>{displayShopPhone}</span>
                      </span>
                    )}
                    {showSeparateOwnerPhone && (
                      <span className="inline-flex items-center gap-1 font-mono-num text-[#7D6669]">
                        <span>
                          {lang === 'bn' ? 'আইডি ফোন:' : 'Account ID:'} {displayOwnerPhone}
                        </span>
                      </span>
                    )}
                  </div>
                  {shopSettings?.address && (
                    <div className="text-[11px] text-[#7D6669] truncate mt-0.5">
                      {shopSettings.address}
                    </div>
                  )}
                </div>
              </div>

              {/* Salesman Account Details */}
              <div className="flex items-start gap-3 min-w-0 md:border-l md:border-[#F3E9EA] md:pl-3">
                <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 flex items-center justify-center shrink-0">
                  <User className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold text-[#7D6669]">
                    {lang === 'bn' ? 'সেলসম্যানের তথ্য' : 'Salesman Profile'}
                  </div>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm sm:text-base font-extrabold text-[#1F1214] truncate">
                      {session.displayName}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                      {lang === 'bn' ? 'সেলসম্যান' : 'Salesman'}
                    </span>
                  </div>
                  {displaySalesmanPhone && (
                    <div className="inline-flex items-center gap-1 text-xs text-[#4B393B] font-mono-num mt-0.5">
                      <Phone className="w-3 h-3 text-amber-700 shrink-0" />
                      <span>{displaySalesmanPhone}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {shortcuts.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {shortcuts.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => onNavigate(s.key)}
                    className="bg-white hover:bg-[#FDF0F1] border border-[#EFE3E4] hover:border-[#8C0D18] rounded-xl px-2 py-2.5 flex flex-col items-center justify-center gap-1 text-center cursor-pointer transition-colors shadow-2xs"
                  >
                    <span className="text-[#8C0D18]">{s.icon}</span>
                    <span className="text-[11.5px] font-bold text-[#1F1214] leading-tight">
                      {s.label}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        );
      })()}

      {/* Hero Account Statement Card (follows selected Theme Color) */}
      <section className="hn-hero-card rounded-3xl bg-gradient-to-br from-[#52050B] via-[#7A0A14] to-[#99101C] text-white p-4 sm:p-5 shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="text-sm sm:text-base font-medium text-white/90">
            {formatDisplayDate(selectedDate, lang)} • {t.accountStatement}
          </div>

          <div className="relative">
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as PeriodMode)}
              className="appearance-none bg-white/12 hover:bg-white/20 border border-white/20 text-white text-xs sm:text-sm font-semibold rounded-full pl-4 pr-8 py-1.5 cursor-pointer focus:outline-none"
            >
              {(['daily', 'weekly', 'monthly', 'all'] as PeriodMode[]).map((p) => (
                <option key={p} value={p} className="text-[#1F1214] bg-white">
                  {periodLabels[p]}
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-white/80 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
          </div>
        </div>

        {(perms.viewTotalSales || perms.viewTotalPurchase || perms.viewProfit) && (
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 text-center mb-4">
            {perms.viewTotalSales && (
              <div className="rounded-2xl bg-black/15 border border-white/10 px-3 py-2.5">
                <div className="text-[11px] sm:text-xs text-white/75 mb-0.5">
                  {period === 'daily'
                    ? lang === 'bn'
                      ? 'আজকের বিক্রি'
                      : "Today's Sales"
                    : lang === 'bn'
                    ? 'বিক্রি'
                    : 'Sales'}
                </div>
                <div className="text-lg sm:text-2xl font-extrabold tabular-nums tracking-tight text-white">
                  {isLoadingData ? <LoadingDots /> : formatMoney(stats.periodSales, lang)}
                </div>
              </div>
            )}

            {perms.viewTotalPurchase && (
              <button
                type="button"
                onClick={() => perms.stockInvoices && onNavigate('stock-invoices')}
                className="rounded-2xl bg-black/15 hover:bg-black/25 border border-white/10 px-3 py-2.5 text-center transition-colors cursor-pointer"
              >
                <div className="text-[11px] sm:text-xs text-white/75 mb-0.5">
                  {period === 'daily'
                    ? lang === 'bn'
                      ? 'আজকের ক্রয়'
                      : "Today's Purchase"
                    : lang === 'bn'
                    ? 'ক্রয়'
                    : 'Purchase'}
                </div>
                <div className="text-lg sm:text-2xl font-extrabold tabular-nums tracking-tight text-amber-200">
                  {isLoadingData ? <LoadingDots /> : formatMoney(stats.periodPurchases, lang)}
                </div>
              </button>
            )}

            {perms.viewProfit && (
              <>
                <div className="rounded-2xl bg-black/15 border border-white/10 px-3 py-2.5">
                  <div className="text-[11px] sm:text-xs text-white/75 mb-0.5">
                    {period === 'daily'
                      ? lang === 'bn'
                        ? 'আজকের লাভ'
                        : "Today's Profit"
                      : lang === 'bn'
                      ? 'লাভ'
                      : 'Profit'}
                  </div>
                  <div className="text-lg sm:text-2xl font-extrabold tabular-nums tracking-tight text-[#4ADE80]">
                    {isLoadingData ? <LoadingDots /> : formatMoney(stats.periodProfit, lang)}
                  </div>
                </div>

                <div className="rounded-2xl bg-black/15 border border-white/10 px-3 py-2.5">
                  <div className="text-[11px] sm:text-xs text-white/75 mb-0.5">
                    {period === 'daily'
                      ? lang === 'bn'
                        ? 'আজকের লস'
                        : "Today's Loss"
                      : lang === 'bn'
                      ? 'লস'
                      : 'Loss'}
                  </div>
                  <div className="text-lg sm:text-2xl font-extrabold tabular-nums tracking-tight text-[#FCA5A5]">
                    {isLoadingData ? <LoadingDots /> : formatMoney(stats.periodLoss, lang)}
                  </div>
                </div>
              </>
            )}

            {!isOwner && !perms.viewTotalPurchase && !perms.viewProfit && perms.viewCashAmount && (
              <div className="rounded-2xl bg-black/15 border border-white/10 px-3 py-2.5">
                <div className="text-[11px] sm:text-xs text-white/75 mb-0.5">{t.cashCollected}</div>
                <div className="text-lg sm:text-2xl font-extrabold tabular-nums tracking-tight text-[#4ADE80]">
                  {isLoadingData ? <LoadingDots /> : formatMoney(stats.periodCash, lang)}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Inner Live Cash Sub-card (theme-matched, permission-gated) */}
        {perms.viewCashAmount && (
          <button
            type="button"
            onClick={() => perms.cashAccount && onNavigate('cash-account')}
            className="w-full text-left rounded-2xl bg-black/20 hover:bg-black/25 border border-white/15 px-4 py-3 mb-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-10 h-10 rounded-xl bg-[#9F1522] border border-white/15 flex items-center justify-center shrink-0">
                <Banknote className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                <div className="min-w-0 shrink-0">
                  <div className="text-sm font-bold text-white truncate">
                    {lang === 'bn' ? 'এখন ক্যাশ' : 'Cash Now'}
                  </div>
                  {(perms.viewTotalSales || perms.viewProfit) && (
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums">
                      {perms.viewTotalSales && (
                        <span className="text-white/75 whitespace-nowrap">
                          {lang === 'bn' ? 'আজকের নগদ' : "Today's Cash"}:{' '}
                          {isLoadingData ? <LoadingDots small /> : formatMoney(cashSummary.salesTotal, lang)}
                        </span>
                      )}
                      {perms.viewProfit && (
                        <span className="text-[#4ADE80] font-bold whitespace-nowrap">
                          {lang === 'bn' ? 'আজকের লাভ' : "Today's Profit"}:{' '}
                          {isLoadingData ? <LoadingDots small /> : formatMoney(stats.todayProfit, lang)}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {!isLoadingData &&
                  (cashSummary.todayExpense > 0 || cashSummary.depositBreakdown.length > 0) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-semibold tabular-nums sm:border-l sm:border-white/15 sm:pl-4">
                      {cashSummary.todayExpense > 0 && (
                        <span className="text-amber-200 whitespace-nowrap">
                          {lang === 'bn' ? 'দৈনিক খরচ' : 'Daily Exp'}:{' '}
                          {formatMoney(cashSummary.todayExpense, lang)}
                        </span>
                      )}
                      {cashSummary.depositBreakdown.map((dep) => (
                        <span key={dep.method} className="text-white/85 whitespace-nowrap">
                          {dep.label}: {formatMoney(dep.amount, lang)}
                        </span>
                      ))}
                    </div>
                  )}
              </div>
            </div>

            <div className="text-right shrink-0">
              <div className="text-lg sm:text-xl font-extrabold text-white/95 tabular-nums tracking-tight">
                {isLoadingData ? <LoadingDots /> : formatMoney(cashSummary.currentCash, lang)}
              </div>
              {perms.cashAccount && (
                <div className="text-[10px] font-semibold text-white/70">
                  {lang === 'bn' ? 'হিসাব দেখুন →' : 'Open cash →'}
                </div>
              )}
            </div>
          </button>
        )}

        {/* Inner Total Stock Value Sub-card (permission-gated) */}
        {perms.stock && (
          <button
            onClick={() => onNavigate('stock')}
            className="w-full text-left rounded-2xl bg-black/20 hover:bg-black/25 border border-white/15 px-4 py-3 flex items-center justify-between gap-4 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#9F1522] border border-white/15 flex items-center justify-center shrink-0">
                <Package className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <div className="text-sm sm:text-base font-bold text-white truncate">
                  {perms.viewStockValue && (isOwner || perms.viewPurchasePrice)
                    ? t.totalStockValue
                    : t.productsInStock}
                </div>
                <div className="text-xs text-white/75 tabular-nums">
                  {isLoadingData ? (
                    <LoadingDots small />
                  ) : (
                    `${formatCount(stats.totalStockQty, lang)} ${t.pcs} • ${formatCount(
                      stats.totalProductCount,
                      lang
                    )} ${t.items}`
                  )}
                </div>
              </div>
            </div>

            {perms.viewStockValue && (
              <div className="text-right shrink-0">
                {isOwner || perms.viewPurchasePrice ? (
                  <>
                    <div className="text-lg font-extrabold text-white tabular-nums">
                      {isLoadingData ? <LoadingDots /> : formatMoney(stats.totalStockCost, lang)}
                    </div>
                    <div className="text-xs font-semibold text-[#4ADE80] tabular-nums">
                      {t.sellingValue}{' '}
                      {isLoadingData ? <LoadingDots small /> : formatMoney(stats.totalStockSell, lang)}
                    </div>
                  </>
                ) : (
                  <div className="text-lg font-extrabold text-[#4ADE80] tabular-nums">
                    {isLoadingData ? <LoadingDots /> : formatMoney(stats.totalStockSell, lang)}
                  </div>
                )}
              </div>
            )}
          </button>
        )}
      </section>

      {/* Uniform Summary Cards (4x2 for Owner, 3x2 for Salesman — all exact same size) */}
      <section
        className={`grid grid-cols-2 ${
          isOwner ? 'md:grid-cols-4' : 'md:grid-cols-3'
        } gap-3 items-stretch`}
      >
        {orderedCards.map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={card.onClick}
            className="h-full min-h-[118px] bg-white border border-[#EFE3E4] hover:border-[#8C0D18] rounded-2xl p-3.5 sm:p-4 flex flex-col items-center justify-center text-center transition-colors cursor-pointer shadow-2xs"
          >
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center mb-2 shrink-0 ${card.iconWrapClass}`}
            >
              {card.icon}
            </div>
            <div className="text-xs font-semibold text-[#4B393B] leading-snug mb-1">
              {card.title}
            </div>
            <div
              className={`font-extrabold tabular-nums tracking-tight leading-tight ${
                card.valueSizeClass || 'text-base sm:text-lg'
              } ${card.valueClass || 'text-[#1F1214]'}`}
            >
              {card.value}
            </div>
            <div className="text-[11px] font-medium text-[#7D6669] tabular-nums mt-1 leading-snug max-w-full truncate">
              {card.subText}
            </div>
          </button>
        ))}
      </section>

      {/* Uniform Action Cards Row (4 balanced cards, permission-gated) */}
      {(perms.dailyReport ||
        perms.manualSale ||
        perms.addDue ||
        perms.dueList ||
        perms.stockInvoices) && (
        <section className="grid grid-cols-2 md:grid-cols-4 gap-3 items-stretch">

          {perms.dailyReport && (
            <button
              type="button"
              onClick={() => onNavigate('daily-report')}
              className="h-full min-h-[96px] bg-white hover:bg-[#FDF0F1] border border-[#EFE3E4] hover:border-[#8C0D18] rounded-2xl p-3.5 flex flex-col items-center justify-center text-center gap-1 cursor-pointer shadow-2xs transition-colors"
            >
              <div className="w-9 h-9 rounded-xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center shrink-0">
                <CalendarCheck2 className="w-4.5 h-4.5" />
              </div>
              <span className="text-xs sm:text-sm font-bold text-[#1F1214] leading-snug">
                {lang === 'bn' ? 'ডেইলি রিপোর্ট' : 'Daily Report'}
              </span>
              {perms.viewTotalSales && (
                <span className="text-[11px] font-medium text-[#7D6669] tabular-nums truncate max-w-full">
                  {isLoadingData ? (
                    <LoadingDots small />
                  ) : (
                    `${lang === 'bn' ? 'বিক্রি' : 'Sale'}: ${formatMoney(stats.todaySales, lang)}`
                  )}
                </span>
              )}
            </button>
          )}

          {perms.manualSale && (
            <button
              type="button"
              onClick={onOpenManualSale}
              className="h-full min-h-[96px] bg-white hover:bg-[#FDF0F1] border border-[#EFE3E4] hover:border-[#8C0D18] rounded-2xl p-3.5 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer shadow-2xs transition-colors"
            >
              <div className="w-9 h-9 rounded-xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center shrink-0">
                <PenSquare className="w-4.5 h-4.5" />
              </div>
              <span className="text-xs sm:text-sm font-bold text-[#1F1214] leading-snug">
                {lang === 'bn' ? 'হাতে বিক্রি যোগ করি' : 'Add Manual Sale'}
              </span>
            </button>
          )}

          {perms.addDue && (
            <button
              type="button"
              onClick={onOpenAddDue}
              className="h-full min-h-[96px] bg-white hover:bg-[#FEF2F2] border border-[#EFE3E4] hover:border-red-400 rounded-2xl p-3.5 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer shadow-2xs transition-colors"
            >
              <div className="w-9 h-9 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <CreditCard className="w-4.5 h-4.5" />
              </div>
              <span className="text-xs sm:text-sm font-bold text-[#1F1214] leading-snug">
                {lang === 'bn' ? 'নতুন বাকি যোগ করি' : 'Add New Due'}
              </span>
            </button>
          )}

          {(isOwner || perms.dueList || perms.stockInvoices) && (
            <button
              type="button"
              onClick={() => onNavigate('supplier-dues')}
              className={`h-full min-h-[96px] border rounded-2xl p-3.5 flex flex-col items-center justify-center text-center gap-1 cursor-pointer shadow-2xs transition-colors ${
                stats.allTimeSupplierDue > 0
                  ? 'bg-amber-50/70 hover:bg-amber-100/70 border-amber-300 hover:border-amber-500'
                  : 'bg-white hover:bg-[#FDF0F1] border-[#EFE3E4] hover:border-[#8C0D18]'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  stats.allTimeSupplierDue > 0
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                <Receipt className="w-4.5 h-4.5" />
              </div>
              <span className="text-xs sm:text-sm font-bold text-[#1F1214] leading-snug">
                {lang === 'bn' ? 'আমাদের কাছে পাবে' : 'Payable (Our Due)'}
              </span>
              <span
                className={`text-xs font-extrabold tabular-nums leading-tight ${
                  stats.monthSupplierDue > 0 ? 'text-red-600' : 'text-emerald-700'
                }`}
              >
                {isLoadingData ? (
                  <LoadingDots small />
                ) : (
                  `${lang === 'bn' ? 'মাস' : 'Month'}: ${formatMoney(
                    stats.monthSupplierDue,
                    lang
                  )}`
                )}
              </span>
              <span
                className={`text-[11px] font-bold tabular-nums leading-tight ${
                  stats.yearSupplierDue > 0 ? 'text-amber-900' : 'text-[#7D6669]'
                }`}
              >
                {isLoadingData ? (
                  <LoadingDots small />
                ) : (
                  `${lang === 'bn' ? 'বছর' : 'Year'}: ${formatMoney(
                    stats.yearSupplierDue,
                    lang
                  )}`
                )}
              </span>
            </button>
          )}
        </section>
      )}

      {/* Quick Actions & Today's Activity Split */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Recent Invoices for Selected Date */}
        <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4">
          <div className="flex items-center justify-between gap-3 mb-3">
            <h2 className="text-sm sm:text-base font-bold text-[#1F1214]">
              {lang === 'bn' ? 'আজকের বিক্রির হিসাব' : "Selected Date's Sales Account"} (
              {formatCount(stats.dailyInvoices.length, lang)})
            </h2>
            <button
              onClick={() => onNavigate('pos')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#8C0D18] hover:bg-[#730912] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'নতুন বিক্রি' : 'New Sale'}</span>
            </button>
          </div>

          {stats.dailyInvoices.length === 0 ? (
            <div className="py-6 text-center text-sm text-[#7D6669]">
              {lang === 'bn'
                ? 'এই তারিখে কোনো বিক্রি রেকর্ড করা হয়নি।'
                : 'No sales recorded on this date.'}
            </div>
          ) : (
            <div className="divide-y divide-[#F3E9EA] max-h-[210px] overflow-y-auto pr-1">
              {stats.dailyInvoices.map((inv) => {
                const summary = getInvoiceProductSummary(inv, lang);
                const effProfit = getEffectiveSaleProfit(inv);
                const isLoss = effProfit < 0;
                return (
                  <button
                    key={inv.id}
                    onClick={() => onOpenInvoice(inv)}
                    className="w-full py-2.5 flex items-center justify-between gap-3 hover:bg-[#FCF7F7] px-2 rounded-lg transition-colors text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center shrink-0">
                        <FileText className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-[#1F1214] truncate">
                          {summary.title}
                          {summary.extraCount > 0 && (
                            <span className="ml-1.5 text-[11px] font-semibold text-[#8C0D18]">
                              +{formatCount(summary.extraCount, lang)}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#7D6669] truncate">
                          <span className="font-mono-num text-[#8C0D18]/80">{inv.invoiceNo}</span>
                          {' · '}
                          {inv.customerName}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-extrabold text-[#1F1214] tabular-nums">
                        {formatMoney(inv.grandTotal, lang)}
                      </div>
                      {isOwner ? (
                        <div
                          className={`text-[11px] font-semibold tabular-nums ${
                            isLoss ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {isLoss
                            ? `${lang === 'bn' ? 'লস' : 'Loss'}: ${formatMoney(Math.abs(effProfit), lang)}`
                            : `${lang === 'bn' ? 'লাভ' : 'Profit'}: ${formatMoney(effProfit, lang)}`}
                        </div>
                      ) : (
                        <div className="text-[11px] font-semibold text-emerald-700">
                          {inv.paymentMethod}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Low Stock Alert & Quick Product Entry */}
        <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4">
          <div className="flex items-center justify-between gap-3 mb-3">
            <h2 className="text-sm sm:text-base font-bold text-[#1F1214] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <span>{lang === 'bn' ? 'কম স্টক সতর্কতা' : 'Low Stock Alerts'}</span>
            </h2>
            <div className="flex items-center gap-2">
              <button
                onClick={onOpenAddExpense}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FDF0F1] hover:bg-[#FBE4E6] text-[#8C0D18] text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'খরচ' : 'Expense'}</span>
              </button>
              <button
                onClick={onOpenAddProduct}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#8C0D18] text-[#8C0D18] hover:bg-[#FDF0F1] text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'পণ্য যোগ করুন' : 'Add Product'}</span>
              </button>
            </div>
          </div>

          {lowStockItems.length === 0 ? (
            <div className="py-6 text-center text-sm text-[#7D6669]">
              {lang === 'bn' ? 'সব পণ্যের পর্যাপ্ত স্টক রয়েছে।' : 'All products are well stocked.'}
            </div>
          ) : (
            <div className="divide-y divide-[#F3E9EA] max-h-[190px] overflow-y-auto pr-1">
              {lowStockItems.map((prod) => (
                <div
                  key={prod.id}
                  className="py-2.5 px-2 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#1F1214] truncate">{prod.name}</div>
                    <div className="text-xs text-[#7D6669] truncate">
                      {prod.brand} · {formatMoney(prod.sellingPrice, lang)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`text-xs font-bold tabular-nums ${
                        prod.stockQty <= 0 ? 'text-red-600' : 'text-amber-700'
                      }`}
                    >
                      {prod.stockQty <= 0
                        ? lang === 'bn'
                          ? 'স্টক শেষ'
                          : 'Out of stock'
                        : `${formatCount(prod.stockQty, lang)} ${t.pcs}`}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {(isOwner || perms.stock || perms.addProduct || perms.pos) && (
        <section>
          <button
            type="button"
            onClick={() => onNavigate('barcode-qr')}
            className="w-full bg-white hover:bg-[#FDF0F1] border border-[#EFE3E4] hover:border-[#8C0D18] rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 cursor-pointer shadow-2xs transition-colors text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center shrink-0">
                <ScanBarcode className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-[#1F1214] truncate">
                  {lang === 'bn' ? 'বারকোড ও QR কোড' : 'Barcode & QR'}
                </div>
                <div className="text-xs text-[#7D6669] truncate">
                  {lang === 'bn'
                    ? 'একসাথে বারকোড ও কিউআর কোড তৈরি, প্রিন্ট ও স্ক্যান'
                    : 'Generate, print & scan barcodes and QR codes'}
                </div>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-[#8C0D18] shrink-0" />
          </button>
        </section>
      )}
    </div>
  );
};
