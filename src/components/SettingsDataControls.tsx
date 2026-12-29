import React, { useEffect, useMemo, useState } from 'react';
import {
  SlidersHorizontal,
  Save,
  RotateCcw,
  Lock,
  Package,
  Search,
  Pencil,
  Trash2,
  X,
  CheckCircle2,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { DashboardMetricOverrides, Language, Product } from '../types';
import { formatCount, formatMoney, roundMoney, roundStockQty } from '../data/translations';
import { PasswordConfirmModal } from './PasswordConfirmModal';

interface SettingsDataControlsProps {
  lang: Language;
  autoMetrics: Required<DashboardMetricOverrides>;
  metricOverrides: DashboardMetricOverrides;
  products: Product[];
  onVerifyPassword: (password: string) => Promise<{ ok: boolean; error?: string }>;
  onSaveMetricOverrides: (next: DashboardMetricOverrides) => Promise<void> | void;
  onSaveProductOverride: (updated: Product) => Promise<boolean | void> | void;
  onFullAccountReset: () => Promise<{ ok: boolean; errors?: string[] }>;
}

interface FieldDef {
  key: keyof DashboardMetricOverrides;
  labelBn: string;
  labelEn: string;
  isCount?: boolean;
}

const DAILY_FIELDS: FieldDef[] = [
  { key: 'todaySales', labelBn: 'আজকের বিক্রি', labelEn: "Today's Sales" },
  { key: 'todayPurchase', labelBn: 'আজকের ক্রয়', labelEn: "Today's Purchase" },
  { key: 'todayCash', labelBn: 'আজকের নগদ', labelEn: "Today's Cash" },
  { key: 'todayProfit', labelBn: 'আজকের লাভ', labelEn: "Today's Profit" },
  { key: 'todayLoss', labelBn: 'আজকের লস', labelEn: "Today's Loss" },
  { key: 'currentCash', labelBn: 'এখন ক্যাশ', labelEn: 'Cash Now' },
  { key: 'todayExpenses', labelBn: 'দৈনিক খরচ', labelEn: 'Daily Expenses' },
  { key: 'todayDue', labelBn: 'আজকের বাকি', labelEn: "Today's Due" },
];

const MONTHLY_YEARLY_FIELDS: FieldDef[] = [
  { key: 'thisMonthSales', labelBn: 'এই মাসের মোট বিক্রি', labelEn: "This Month's Sales" },
  { key: 'thisYearSales', labelBn: 'বছরের মোট বিক্রি', labelEn: "This Year's Sales" },
  { key: 'thisMonthPurchases', labelBn: 'এই মাসের মোট ক্রয়', labelEn: "This Month's Purchases" },
  { key: 'thisYearPurchases', labelBn: 'বছরের মোট ক্রয়', labelEn: "This Year's Purchases" },
  { key: 'thisMonthStockValue', labelBn: 'এই মাসের মোট স্টক মূল্য', labelEn: "This Month's Stock Value" },
  { key: 'thisYearStockValue', labelBn: 'বছরের মোট স্টক মূল্য', labelEn: "This Year's Stock Value" },
  { key: 'thisMonthStockItems', labelBn: 'এই মাসের স্টক আইটেম', labelEn: "This Month's Stock Items", isCount: true },
  { key: 'thisMonthStockQty', labelBn: 'এই মাসের স্টক পিস', labelEn: "This Month's Stock Qty", isCount: true },
  { key: 'thisYearStockQty', labelBn: 'বছরের স্টক পিস', labelEn: "This Year's Stock Qty", isCount: true },
  { key: 'thisMonthExpenses', labelBn: 'এই মাসের খরচ', labelEn: "This Month's Expenses" },
  { key: 'thisMonthProfit', labelBn: 'এই মাসের লাভ', labelEn: "This Month's Profit" },
  { key: 'thisYearProfit', labelBn: 'বছরের লাভ', labelEn: "This Year's Profit" },
  { key: 'thisMonthLoss', labelBn: 'এই মাসের লস', labelEn: "This Month's Loss" },
  { key: 'thisYearLoss', labelBn: 'বছরের লস', labelEn: "This Year's Loss" },
];

const STOCK_DUE_FIELDS: FieldDef[] = [
  { key: 'totalStockCost', labelBn: 'মোট স্টক ক্রয়মূল্য', labelEn: 'Total Stock Cost' },
  { key: 'totalStockSell', labelBn: 'মোট স্টক বিক্রয়মূল্য', labelEn: 'Total Stock Sell Value' },
  { key: 'totalStockQty', labelBn: 'এখন মোট স্টক পিস', labelEn: 'Total Stock Qty', isCount: true },
  { key: 'totalProductCount', labelBn: 'মোট প্রোডাক্ট আইটেম', labelEn: 'Total Product Items', isCount: true },
  { key: 'totalCustomerDue', labelBn: 'মোট বাকি', labelEn: 'Total Customer Due' },
];

type PendingAction =
  | { kind: 'save_metrics'; payload: DashboardMetricOverrides }
  | { kind: 'clear_metrics' }
  | { kind: 'save_product'; payload: Product }
  | { kind: 'full_reset' };

export const SettingsDataControls: React.FC<SettingsDataControlsProps> = ({
  lang,
  autoMetrics,
  metricOverrides,
  products,
  onVerifyPassword,
  onSaveMetricOverrides,
  onSaveProductOverride,
  onFullAccountReset,
}) => {
  const isBn = lang === 'bn';
  const [metricsExpanded, setMetricsExpanded] = useState(true);
  const [productsExpanded, setProductsExpanded] = useState(false);

  // Draft text map for metric override inputs (empty string = auto live value)
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [statusErr, setStatusErr] = useState<string | null>(null);

  // Product quick edit state
  const [prodSearch, setProdSearch] = useState('');
  const [editingProd, setEditingProd] = useState<Product | null>(null);
  const [prodName, setProdName] = useState('');
  const [prodBuy, setProdBuy] = useState('');
  const [prodSell, setProdSell] = useState('');
  const [prodQty, setProdQty] = useState('');
  const [prodRam, setProdRam] = useState('');
  const [prodRom, setProdRom] = useState('');
  const [prodImei, setProdImei] = useState('');
  const [prodColorDrafts, setProdColorDrafts] = useState<Record<string, string>>({});

  // Password confirmation modal state
  const [pending, setPending] = useState<PendingAction | null>(null);

  useEffect(() => {
    const next: Record<string, string> = {};
    [...DAILY_FIELDS, ...MONTHLY_YEARLY_FIELDS, ...STOCK_DUE_FIELDS].forEach(({ key }) => {
      const val = metricOverrides[key];
      next[key] = typeof val === 'number' && Number.isFinite(val) ? String(val) : '';
    });
    setDrafts(next);
  }, [metricOverrides]);

  const activeOverrideCount = useMemo(
    () =>
      Object.values(metricOverrides).filter(
        (v) => typeof v === 'number' && Number.isFinite(v)
      ).length,
    [metricOverrides]
  );

  const filteredProducts = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    const list = products.filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q) ||
        (p.model || '').toLowerCase().includes(q) ||
        (p.imeiOrSerial || '').toLowerCase().includes(q)
      );
    });
    return list.slice(0, 60);
  }, [products, prodSearch]);

  const flashStatus = (msg: string, isErr = false) => {
    if (isErr) {
      setStatusErr(msg);
      setStatusMsg(null);
      window.setTimeout(() => setStatusErr(null), 5000);
    } else {
      setStatusMsg(msg);
      setStatusErr(null);
      window.setTimeout(() => setStatusMsg(null), 4000);
    }
  };

  const buildOverridesPayload = (): DashboardMetricOverrides => {
    const out: DashboardMetricOverrides = {};
    [...DAILY_FIELDS, ...MONTHLY_YEARLY_FIELDS, ...STOCK_DUE_FIELDS].forEach(({ key, isCount }) => {
      const raw = (drafts[key] ?? '').trim();
      if (!raw) return;
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 0) return;
      out[key] = isCount ? roundStockQty(num) : roundMoney(num);
    });
    return out;
  };

  const handleRequestSaveMetrics = (e: React.FormEvent) => {
    e.preventDefault();
    setPending({ kind: 'save_metrics', payload: buildOverridesPayload() });
  };

  const handleStartEditProduct = (p: Product) => {
    setEditingProd(p);
    setProdName(p.name || '');
    setProdBuy(String(p.purchasePrice ?? 0));
    setProdSell(String(p.sellingPrice ?? 0));
    setProdQty(String(p.stockQty ?? 0));
    setProdRam(p.ram || '');
    setProdRom(p.rom || '');
    setProdImei(p.imeiOrSerial || '');
    const cMap: Record<string, string> = {};
    if (p.colorStocks) {
      Object.entries(p.colorStocks).forEach(([c, q]) => {
        cMap[c] = String(q);
      });
    }
    (p.colors || []).forEach((c) => {
      if (c && !(c in cMap)) cMap[c] = '0';
    });
    setProdColorDrafts(cMap);
  };

  const handleRequestSaveProduct = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProd) return;
    const cleanName = prodName.trim();
    if (!cleanName) {
      flashStatus(isBn ? 'প্রোডাক্টের নাম লিখুন।' : 'Enter product name.', true);
      return;
    }
    const nextColorStocks: Record<string, number> = {};
    let colorSum = 0;
    let colorChanged = false;
    const colorKeys = Object.keys(prodColorDrafts);
    colorKeys.forEach((c) => {
      const q = Math.max(0, roundStockQty(Number(prodColorDrafts[c]) || 0));
      const prevColorQ = Number(editingProd.colorStocks?.[c] ?? 0);
      if (Math.abs(q - prevColorQ) > 0.001) colorChanged = true;
      if (q > 0 || editingProd.colorStocks?.[c] !== undefined) {
        nextColorStocks[c] = q;
      }
      colorSum = roundStockQty(colorSum + q);
    });
    const hasColors = Object.keys(nextColorStocks).length > 0;
    const manualQty = Math.max(0, roundStockQty(Number(prodQty) || 0));
    const qtyChanged = Math.abs(manualQty - (Number(editingProd.stockQty) || 0)) > 0.001;
    let finalQty = manualQty;
    if (hasColors && colorChanged && !qtyChanged) {
      finalQty = colorSum;
    } else if (hasColors && qtyChanged && !colorChanged && Object.keys(nextColorStocks).length === 1) {
      const onlyKey = Object.keys(nextColorStocks)[0];
      nextColorStocks[onlyKey] = manualQty;
    }

    const updated: Product = {
      ...editingProd,
      name: cleanName,
      purchasePrice: Math.max(0, roundMoney(Number(prodBuy) || 0)),
      sellingPrice: Math.max(0, roundMoney(Number(prodSell) || 0)),
      stockQty: finalQty,
      ram: prodRam.trim() || undefined,
      rom: prodRom.trim() || undefined,
      imeiOrSerial: prodImei.trim() || undefined,
      colorStocks: hasColors ? nextColorStocks : editingProd.colorStocks,
      colors: hasColors ? Object.keys(nextColorStocks) : editingProd.colors,
      updatedAt: new Date().toISOString(),
    };
    setPending({ kind: 'save_product', payload: updated });
  };

  const renderFieldGroup = (titleBn: string, titleEn: string, fields: FieldDef[]) => (
    <div className="space-y-2.5">
      <div className="text-xs font-extrabold text-[#8C0D18] uppercase tracking-wide border-b border-[#F2E5E7] pb-1">
        {isBn ? titleBn : titleEn}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {fields.map(({ key, labelBn, labelEn, isCount }) => {
          const valStr = drafts[key] ?? '';
          const hasOverride = valStr.trim().length > 0;
          const liveVal = autoMetrics[key] ?? 0;
          return (
            <div
              key={key}
              className={`rounded-2xl border p-3 transition-colors ${
                hasOverride
                  ? 'border-[#8C0D18]/60 bg-[#FDF6F6]'
                  : 'border-[#EFE3E4] bg-[#FCF9F9]'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 mb-1">
                <label className="text-[11px] font-bold text-[#3D2C2E] truncate">
                  {isBn ? labelBn : labelEn}
                </label>
                {hasOverride && (
                  <button
                    type="button"
                    onClick={() => setDrafts((prev) => ({ ...prev, [key]: '' }))}
                    className="text-[10px] font-bold text-[#8C0D18] hover:underline cursor-pointer shrink-0"
                    title={isBn ? 'অটো মানে ফিরিয়ে দিন' : 'Reset to auto'}
                  >
                    {isBn ? 'অটো' : 'Auto'}
                  </button>
                )}
              </div>
              <input
                type="number"
                min="0"
                step="any"
                value={valStr}
                onChange={(e) => setDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                placeholder={isBn ? `অটো: ${isCount ? liveVal : liveVal}` : `Auto: ${liveVal}`}
                className="w-full px-3 py-2 rounded-xl bg-white border border-[#E5D6D7] text-sm font-extrabold text-[#1F1214] tabular-nums focus:outline-none focus:border-[#8C0D18]"
              />
              <div className="mt-1 text-[10px] font-semibold text-[#7D6669] tabular-nums">
                {isBn ? 'লাইভ অটো:' : 'Live auto:'}{' '}
                <span className="font-bold text-[#4B393B]">
                  {isCount ? formatCount(liveVal, lang) : formatMoney(liveVal, lang)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  const modalProps = useMemo(() => {
    if (!pending) return null;
    if (pending.kind === 'save_metrics') {
      return {
        title: isBn ? 'হিসাব আপডেট নিশ্চিত করুন' : 'Confirm Metric Update',
        description: isBn
          ? 'ওভারভিউ ও ড্যাশবোর্ডের ম্যানুয়াল মান আপডেট করতে আপনার লগইন পাসওয়ার্ড / পিন কোড দিন। পাসওয়ার্ড মিললে সাথে সাথে আপডেট হবে।'
          : 'Enter your login password / PIN to save these manual dashboard values.',
        confirmLabel: isBn ? 'পাসওয়ার্ড দিয়ে সেভ করুন' : 'Verify & Save',
        danger: false,
        requireResetAck: false,
      };
    }
    if (pending.kind === 'clear_metrics') {
      return {
        title: isBn ? 'সব ম্যানুয়াল এডিট বাতিল করুন' : 'Restore All Auto Values',
        description: isBn
          ? 'সব ফিল্ড লাইভ অটো হিসাবে ফেরত আনতে আপনার লগইন পাসওয়ার্ড / পিন কোড দিন।'
          : 'Enter your login password / PIN to clear all manual overrides and restore automatic values.',
        confirmLabel: isBn ? 'অটো হিসাবে ফিরিয়ে দিন' : 'Restore Auto',
        danger: false,
        requireResetAck: false,
      };
    }
    if (pending.kind === 'save_product') {
      return {
        title: isBn ? 'প্রোডাক্ট আপডেট নিশ্চিত করুন' : 'Confirm Product Update',
        description: isBn
          ? `"${pending.payload.name}"-এর তথ্য ও স্টক পরিবর্তন করতে আপনার লগইন পাসওয়ার্ড / পিন কোড দিন।`
          : `Enter your login password / PIN to update "${pending.payload.name}".`,
        confirmLabel: isBn ? 'পাসওয়ার্ড দিয়ে আপডেট করুন' : 'Verify & Update',
        danger: false,
        requireResetAck: false,
      };
    }
    return {
      title: isBn ? 'সবকিছু রিসেট নিশ্চিত করুন!' : 'Confirm Full Account Reset!',
      description: isBn
        ? 'সতর্কতা! আপনার লগইন পিন/পাসওয়ার্ড মিললে ওয়েবসাইট ও মোবাইল অ্যাপ দুই জায়গা থেকেই আপনার সব স্টক, বিক্রি, ক্রয় ইনভয়েস, খরচ, বাকি, কাস্টমার ও ক্যাশ মুছে নতুন করে ০ থেকে শুরু হবে।'
        : 'Warning! If your login PIN/password matches, ALL products, sales, stock invoices, expenses, dues, customers, and cash records will be wiped from BOTH Web and Mobile App.',
      confirmLabel: isBn ? 'সবকিছু রিসেট করুন' : 'Reset Everything',
      danger: true,
      requireResetAck: true,
    };
  }, [pending, isBn]);

  const executePendingAction = async () => {
    if (!pending) return;
    if (pending.kind === 'save_metrics') {
      await onSaveMetricOverrides(pending.payload);
      flashStatus(
        isBn
          ? 'ম্যানুয়াল হিসাব পাসওয়ার্ড যাচাইয়ের পর সফলভাবে আপডেট হয়েছে!'
          : 'Manual metric overrides saved!'
      );
      return;
    }
    if (pending.kind === 'clear_metrics') {
      await onSaveMetricOverrides({});
      flashStatus(
        isBn
          ? 'সব ফিল্ড সফলভাবে লাইভ অটো হিসাবে ফিরে এসেছে।'
          : 'All dashboard metrics restored to automatic calculation.'
      );
      return;
    }
    if (pending.kind === 'save_product') {
      const saveRes = await onSaveProductOverride(pending.payload);
      if (saveRes === false) {
        flashStatus(
          isBn
            ? `"${pending.payload.name}" আপডেট করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।`
            : `Failed to update "${pending.payload.name}". Please try again.`,
          true
        );
        return;
      }
      setEditingProd(null);
      flashStatus(
        isBn
          ? `"${pending.payload.name}" সফলভাবে আপডেট হয়েছে!`
          : `"${pending.payload.name}" updated!`
      );
      return;
    }
    if (pending.kind === 'full_reset') {
      const res = await onFullAccountReset();
      if (res.ok) {
        flashStatus(
          isBn
            ? 'ওয়েবসাইট ও মোবাইল অ্যাপের সব হিসাব সফলভাবে রিসেট হয়েছে। এখন ০ থেকে নতুন করে শুরু করতে পারবেন।'
            : 'All Web and Mobile App data has been reset to zero.'
        );
      } else {
        flashStatus(
          isBn
            ? `রিসেটে কিছু সমস্যা হয়েছে: ${(res.errors || []).join(', ')}`
            : `Reset completed with errors: ${(res.errors || []).join(', ')}`,
          true
        );
      }
    }
  };

  return (
    <div className="space-y-6">
      {statusMsg && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 text-sm font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}
      {statusErr && (
        <div className="rounded-2xl bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-sm font-bold">
          {statusErr}
        </div>
      )}

      {/* 1. Manual Dashboard Metric Overrides (Password-protected) */}
      <section className="bg-white border border-[#EFE3E4] rounded-3xl p-5 sm:p-6 space-y-5">
        <button
          type="button"
          onClick={() => setMetricsExpanded((v) => !v)}
          className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-extrabold text-[#1F1214] flex flex-wrap items-center gap-2">
                <span>{isBn ? 'হিসাব ম্যানুয়াল এডিট (পাসওয়ার্ড সুরক্ষিত)' : 'Manual Metric Edit (Password Protected)'}</span>
                {activeOverrideCount > 0 && (
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#FDF0F1] text-[#8C0D18] border border-[#EBC7CA]">
                    {formatCount(activeOverrideCount, lang)} {isBn ? 'টি এডিট সক্রিয়' : 'active'}
                  </span>
                )}
              </h3>
              <p className="text-xs text-[#7D6669]">
                {isBn
                  ? 'আজকের বিক্রি, নগদ, লাভ, লস, ক্যাশ, স্টক, মাসিক/বার্ষিক হিসাব ও বাকি — খালি রাখলে অটো হিসাব চলবে। সেভ করতে প্রতিবার পাসওয়ার্ড লাগবে।'
                  : 'Edit daily, monthly, yearly, stock, and due figures. Leave blank for auto calculation. Password required on every save.'}
              </p>
            </div>
          </div>
          {metricsExpanded ? (
            <ChevronUp className="w-5 h-5 text-[#7D6669] shrink-0" />
          ) : (
            <ChevronDown className="w-5 h-5 text-[#7D6669] shrink-0" />
          )}
        </button>

        {metricsExpanded && (
          <form onSubmit={handleRequestSaveMetrics} className="space-y-5 pt-2 border-t border-[#F3EAEB]">
            {renderFieldGroup('আজকের হিসাব', "Today's Figures", DAILY_FIELDS)}
            {renderFieldGroup('মাসিক ও বার্ষিক হিসাব', 'Monthly & Yearly Figures', MONTHLY_YEARLY_FIELDS)}
            {renderFieldGroup('মোট স্টক ও বাকি হিসাব', 'Total Stock & Due', STOCK_DUE_FIELDS)}

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[#F3EAEB]">
              <button
                type="button"
                onClick={() => setPending({ kind: 'clear_metrics' })}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#DFCFD1] bg-white hover:bg-[#FAF4F4] text-xs sm:text-sm font-bold text-[#4B393B] cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>{isBn ? 'সব অটো হিসাবে ফিরিয়ে দিন' : 'Restore All Auto'}</span>
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#8C0D18] hover:bg-[#700912] text-white text-xs sm:text-sm font-extrabold cursor-pointer shadow-xs"
              >
                <Lock className="w-4 h-4" />
                <Save className="w-4 h-4" />
                <span>{isBn ? 'পাসওয়ার্ড দিয়ে আপডেট সেভ করুন' : 'Save Updates (Password)'}</span>
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 2. Quick Product Manual Edit inside Settings (Password-protected) */}
      <section className="bg-white border border-[#EFE3E4] rounded-3xl p-5 sm:p-6 space-y-4">
        <button
          type="button"
          onClick={() => setProductsExpanded((v) => !v)}
          className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center shrink-0">
              <Package className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-extrabold text-[#1F1214]">
                {isBn ? 'প্রোডাক্ট ম্যানুয়াল এডিট (স্টক ও মূল্য)' : 'Product Manual Edit (Stock & Price)'}
              </h3>
              <p className="text-xs text-[#7D6669]">
                {isBn
                  ? 'স্টকে কোন প্রোডাক্ট কত পিস আছে, কালার স্টক, ক্রয়মূল্য বা বিক্রয়মূল্য এখান থেকে এডিট করুন — আপডেটে পাসওয়ার্ড লাগবে'
                  : 'Edit any product stock quantity, color stock, buy or sell price — password required to update'}
              </p>
            </div>
          </div>
          {productsExpanded ? (
            <ChevronUp className="w-5 h-5 text-[#7D6669] shrink-0" />
          ) : (
            <ChevronDown className="w-5 h-5 text-[#7D6669] shrink-0" />
          )}
        </button>

        {productsExpanded && (
          <div className="space-y-4 pt-2 border-t border-[#F3EAEB]">
            <div className="relative">
              <Search className="w-4 h-4 text-[#7D6669] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={prodSearch}
                onChange={(e) => setProdSearch(e.target.value)}
                placeholder={isBn ? 'প্রোডাক্টের নাম বা IMEI লিখে খুঁজুন...' : 'Search product name or IMEI...'}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#E5D6D7] text-sm focus:outline-none focus:border-[#8C0D18]"
              />
            </div>

            {editingProd && (
              <form
                onSubmit={handleRequestSaveProduct}
                className="rounded-2xl border-2 border-[#8C0D18]/40 bg-[#FDF6F6] p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-extrabold text-[#8C0D18]">
                    {isBn ? `এডিট: ${editingProd.name}` : `Edit: ${editingProd.name}`}
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingProd(null)}
                    className="p-1 rounded-full hover:bg-black/5 cursor-pointer"
                  >
                    <X className="w-4 h-4 text-[#5E4B4D]" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-[#4B393B] mb-1">
                      {isBn ? 'প্রোডাক্টের নাম' : 'Product Name'}
                    </label>
                    <input
                      type="text"
                      value={prodName}
                      onChange={(e) => setProdName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E5D6D7] text-sm font-semibold focus:outline-none focus:border-[#8C0D18]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#4B393B] mb-1">
                      {isBn ? 'স্টক পরিমাণ (পিস)' : 'Stock Qty'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={prodQty}
                      onChange={(e) => setProdQty(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E5D6D7] text-sm font-extrabold tabular-nums focus:outline-none focus:border-[#8C0D18]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#4B393B] mb-1">
                      {isBn ? 'IMEI / সিরিয়াল' : 'IMEI / Serial'}
                    </label>
                    <input
                      type="text"
                      value={prodImei}
                      onChange={(e) => setProdImei(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E5D6D7] text-sm font-mono-num focus:outline-none focus:border-[#8C0D18]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#4B393B] mb-1">
                      {isBn ? 'ক্রয়মূল্য (৳)' : 'Purchase Price'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={prodBuy}
                      onChange={(e) => setProdBuy(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E5D6D7] text-sm font-bold tabular-nums focus:outline-none focus:border-[#8C0D18]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#4B393B] mb-1">
                      {isBn ? 'বিক্রয়মূল্য (৳)' : 'Selling Price'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={prodSell}
                      onChange={(e) => setProdSell(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E5D6D7] text-sm font-bold tabular-nums focus:outline-none focus:border-[#8C0D18]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#4B393B] mb-1">
                      {isBn ? 'র‍্যাম (RAM)' : 'RAM'}
                    </label>
                    <input
                      type="text"
                      value={prodRam}
                      onChange={(e) => setProdRam(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E5D6D7] text-sm focus:outline-none focus:border-[#8C0D18]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-[#4B393B] mb-1">
                      {isBn ? 'রোম (ROM)' : 'ROM'}
                    </label>
                    <input
                      type="text"
                      value={prodRom}
                      onChange={(e) => setProdRom(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E5D6D7] text-sm focus:outline-none focus:border-[#8C0D18]"
                    />
                  </div>
                </div>

                {Object.keys(prodColorDrafts).length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] font-bold text-[#4B393B]">
                      {isBn ? 'কালার অনুযায়ী স্টক পিস' : 'Per-Color Stock Qty'}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {Object.keys(prodColorDrafts).map((color) => (
                        <div
                          key={color}
                          className="flex items-center gap-1.5 rounded-full bg-white border border-[#E5D6D7] px-3 py-1"
                        >
                          <span className="text-xs font-bold text-[#1F1214]">{color}</span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={prodColorDrafts[color]}
                            onChange={(e) =>
                              setProdColorDrafts((prev) => ({ ...prev, [color]: e.target.value }))
                            }
                            className="w-14 px-1.5 py-0.5 rounded-lg border border-[#EFE3E4] text-xs font-extrabold text-center tabular-nums"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setEditingProd(null)}
                    className="px-3.5 py-2 rounded-xl border border-[#DFCFD1] bg-white text-xs font-bold text-[#4B393B] cursor-pointer"
                  >
                    {isBn ? 'বাতিল' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#8C0D18] hover:bg-[#700912] text-white text-xs font-extrabold cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{isBn ? 'পাসওয়ার্ড দিয়ে আপডেট করুন' : 'Update (Password)'}</span>
                  </button>
                </div>
              </form>
            )}

            <div className="divide-y divide-[#F3EAEB] max-h-[300px] overflow-y-auto rounded-2xl border border-[#EFE3E4]">
              {filteredProducts.length === 0 ? (
                <div className="p-6 text-center text-xs font-semibold text-[#7D6669]">
                  {isBn ? 'কোনো প্রোডাক্ট পাওয়া যায়নি।' : 'No products found.'}
                </div>
              ) : (
                filteredProducts.map((p) => (
                  <div
                    key={p.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#FCF8F8]"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[#1F1214] truncate">{p.name}</div>
                      <div className="text-[11px] font-semibold text-[#7D6669] tabular-nums">
                        {isBn ? 'স্টক' : 'Stock'}: {formatCount(p.stockQty, lang)} ·{' '}
                        {isBn ? 'ক্রয়' : 'Buy'}: {formatMoney(p.purchasePrice, lang)} ·{' '}
                        {isBn ? 'বিক্রয়' : 'Sell'}: {formatMoney(p.sellingPrice, lang)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleStartEditProduct(p)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#FDF0F1] hover:bg-[#8C0D18] text-[#8C0D18] hover:text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>{isBn ? 'এডিট' : 'Edit'}</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </section>

      {/* 3. Full Account Reset Danger Zone (Web + Mobile App) */}
      <section className="bg-red-50/60 border border-red-200 rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className="w-11 h-11 rounded-2xl bg-red-100 text-red-700 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-extrabold text-red-900">
                {isBn ? 'সব হিসাব রিসেট করুন (ওয়েব ও অ্যাপ)' : 'Reset All Data (Web & App)'}
              </h3>
              <p className="text-xs text-red-800/90 leading-relaxed mt-0.5">
                {isBn
                  ? 'স্টক থেকে শুরু করে বিক্রি, ক্রয় ইনভয়েস, খরচ, বাকি, কাস্টমার ও ক্যাশ — সবকিছু একদম ০ থেকে নতুন করে শুরু করতে পারবেন। রিসেট করার সময় লগইন পিন/পাসওয়ার্ড চাইবে; মিললে ওয়েবসাইট ও মোবাইল অ্যাপ দুই জায়গা থেকেই রিসেট হবে।'
                  : 'Reset stock, sales, purchase invoices, expenses, dues, customers, and cash to zero across BOTH Web and Mobile App. Requires your login PIN/password.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPending({ kind: 'full_reset' })}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-red-700 hover:bg-red-800 text-white text-sm font-extrabold cursor-pointer shadow-xs shrink-0"
          >
            <Trash2 className="w-4 h-4" />
            <span>{isBn ? 'সবকিছু রিসেট করুন' : 'Reset Everything'}</span>
          </button>
        </div>
      </section>

      {pending && modalProps && (
        <PasswordConfirmModal
          isOpen={true}
          lang={lang}
          title={modalProps.title}
          description={modalProps.description}
          confirmLabel={modalProps.confirmLabel}
          danger={modalProps.danger}
          requireResetAck={modalProps.requireResetAck}
          onVerify={onVerifyPassword}
          onSuccess={executePendingAction}
          onClose={() => setPending(null)}
        />
      )}
    </div>
  );
};
