import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  FileText,
  HandCoins,
  Package,
  Phone,
  Printer,
  Receipt,
  Search,
  X,
} from 'lucide-react';
import {
  Expense,
  Language,
  PaymentMethod,
  Product,
  ShopSettings,
  StockInvoice,
} from '../types';
import {
  formatCount,
  formatDisplayDate,
  formatMoney,
  getTodayISO,
  roundMoney,
  toLocalISODate,
} from '../data/translations';
import {
  extractInvoiceItemDetails,
  getColorSwatchClass,
} from '../utils/productDisplay';
import { PaySupplierDuePayload } from './DueListView';
import { amountToWords, printCashVoucher } from '../services/printInvoiceService';
import {
  ParsedCashVoucher,
  buildVoucherDescription,
  parseCashVoucherFromExpense,
} from '../utils/cashVoucher';

export type { ParsedCashVoucher };
export { buildVoucherDescription, parseCashVoucherFromExpense };

export const CashVoucherModal: React.FC<{
  voucher: ParsedCashVoucher | null;
  shopSettings: ShopSettings;
  lang: Language;
  onClose: () => void;
}> = ({ voucher, shopSettings, lang, onClose }) => {
  if (!voucher) return null;
  const isBn = lang === 'bn';
  const formattedDate = voucher.date ? formatDisplayDate(voucher.date, lang) : '-';
  const wordsText = amountToWords(voucher.paidNow, lang);

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto no-print"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-xl rounded-3xl shadow-2xl border border-[#E5D3D5] overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Bar */}
        <div className="px-5 py-3.5 bg-[#52050B] text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Receipt className="w-4.5 h-4.5 text-amber-300" />
            <span className="font-bold text-sm">
              {isBn ? 'পরিশোধ ক্যাশ ভাউচার' : 'Payment Cash Voucher'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Classic Voucher Preview */}
        <div className="p-3 sm:p-4 bg-[#FAF7F7]">
          <div className="border-2 border-dashed border-[#B58E92] rounded-2xl p-1.5 bg-white">
            <div className="border-[1.5px] border-[#8C0D18] rounded-xl overflow-hidden">
              {/* Voucher Brand Header */}
              <div className="bg-[#8C0D18] text-white px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base sm:text-lg font-extrabold truncate">
                    {shopSettings.shopName}
                  </h3>
                  <div className="text-[11px] text-white/90 font-mono-num truncate">
                    {shopSettings.phone}
                    {shopSettings.address ? ` · ${shopSettings.address}` : ''}
                  </div>
                </div>
                <div className="shrink-0 bg-amber-300 text-[#1F1214] px-3 py-1 rounded-full text-[11px] sm:text-xs font-extrabold whitespace-nowrap">
                  {isBn ? 'পরিশোধ ক্যাশ ভাউচার' : 'CASH VOUCHER'}
                </div>
              </div>

              <div className="p-4 sm:p-5 space-y-3.5">
                {/* Voucher No / Date / Method strip */}
                <div className="grid grid-cols-3 gap-2 bg-[#FCF7F7] border border-[#E5D3D5] rounded-xl px-3 py-2.5 text-xs">
                  <div>
                    <div className="text-[10px] font-semibold text-[#7D6669]">
                      {isBn ? 'ভাউচার নং' : 'Voucher No'}
                    </div>
                    <div className="font-mono-num font-extrabold text-[#8C0D18] text-[11px] sm:text-xs truncate">
                      {voucher.voucherNo}
                    </div>
                  </div>
                  <div className="text-center">
                    <div className="text-[10px] font-semibold text-[#7D6669]">
                      {isBn ? 'তারিখ' : 'Date'}
                    </div>
                    <div className="font-bold text-[#1F1214] text-[11px] sm:text-xs">
                      {formattedDate}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] font-semibold text-[#7D6669]">
                      {isBn ? 'মাধ্যম' : 'Method'}
                    </div>
                    <div className="font-bold text-[#1F1214] text-[11px] sm:text-xs">
                      {voucher.method}
                    </div>
                  </div>
                </div>

                {/* Supplier & Invoice */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="border border-[#E5D3D5] rounded-xl px-3 py-2.5">
                    <div className="text-[10px] font-bold text-[#8C0D18]">
                      {isBn ? 'প্রাপক (সাপ্লায়ার)' : 'Paid To (Supplier)'}
                    </div>
                    <div className="font-extrabold text-[#1F1214] text-sm leading-snug">
                      {voucher.supplierName}
                    </div>
                    {voucher.supplierPhone && (
                      <div className="font-mono-num text-[#5A4044] text-[11px]">
                        {isBn ? 'ফোন:' : 'Phone:'} {voucher.supplierPhone}
                      </div>
                    )}
                  </div>
                  <div className="border border-[#E5D3D5] rounded-xl px-3 py-2.5 sm:text-right">
                    <div className="text-[10px] font-bold text-[#8C0D18]">
                      {isBn ? 'মূল স্টক ইনভয়েস' : 'Original Stock Invoice'}
                    </div>
                    <div className="font-mono-num font-extrabold text-[#1F1214] text-sm">
                      {voucher.invoiceNo}
                    </div>
                    <div
                      className={`text-[11px] font-bold ${
                        voucher.remainingDue <= 0 ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {voucher.remainingDue <= 0
                        ? isBn
                          ? 'সম্পূর্ণ পরিশোধিত'
                          : 'Fully Paid'
                        : isBn
                        ? 'আংশিক পরিশোধ'
                        : 'Partial Payment'}
                    </div>
                  </div>
                </div>

                {/* Particulars Table */}
                <div className="border border-[#E5D3D5] rounded-xl overflow-hidden text-xs">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr className="bg-[#FDF0F1] text-[#8C0D18]">
                        <th className="py-2 px-3 text-left font-extrabold border-b border-[#DFCBCD]">
                          {isBn ? 'বিবরণ' : 'Particulars'}
                        </th>
                        <th className="py-2 px-3 text-right font-extrabold border-b border-[#DFCBCD] w-32">
                          {isBn ? 'টাকা' : 'Amount'}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b border-[#EFE3E4]">
                        <td className="py-2 px-3 text-[#1F1214]">
                          <div className="font-bold">
                            {isBn ? 'সাপ্লায়ার বকেয়া পরিশোধ' : 'Supplier Due Payment'}
                          </div>
                          {voucher.productSummary && (
                            <div className="text-[11px] text-[#5A4044] mt-0.5 leading-snug">
                              {voucher.productSummary}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-extrabold tabular-nums text-[#1F1214] align-top">
                          {formatMoney(voucher.paidNow, lang)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#EFE3E4] text-[#5A4044]">
                        <td className="py-1.5 px-3 text-right">
                          {isBn ? 'মোট স্টক বিল' : 'Total Stock Bill'}
                        </td>
                        <td className="py-1.5 px-3 text-right font-bold tabular-nums">
                          {formatMoney(voucher.totalBill, lang)}
                        </td>
                      </tr>
                      <tr className="border-b border-[#EFE3E4] text-[#5A4044]">
                        <td className="py-1.5 px-3 text-right">
                          {isBn ? 'পূর্বে পরিশোধিত' : 'Previously Paid'}
                        </td>
                        <td className="py-1.5 px-3 text-right font-bold tabular-nums">
                          {formatMoney(voucher.prevPaid, lang)}
                        </td>
                      </tr>
                      <tr className="bg-emerald-50 text-emerald-800 border-b border-emerald-200 font-extrabold text-sm">
                        <td className="py-2 px-3 text-right">
                          {isBn ? 'এই ভাউচারে পরিশোধিত টাকা' : 'Paid Now'}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums">
                          {formatMoney(voucher.paidNow, lang)}
                        </td>
                      </tr>
                      <tr className="bg-[#FAF7F7] font-bold">
                        <td className="py-2 px-3 text-right text-[#4B393B]">
                          {isBn ? 'অবশিষ্ট বাকি' : 'Remaining Due'}
                        </td>
                        <td
                          className={`py-2 px-3 text-right tabular-nums ${
                            voucher.remainingDue > 0 ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {voucher.remainingDue <= 0
                            ? isBn
                              ? '৳০ (সম্পূর্ণ পরিশোধ)'
                              : '৳0 (Fully Paid)'
                            : formatMoney(voucher.remainingDue, lang)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Amount in words */}
                <div className="border border-dashed border-[#8C0D18] bg-[#FCF7F7] rounded-xl px-3 py-2 text-xs text-[#1F1214]">
                  <strong className="text-[#8C0D18]">{isBn ? 'কথায়:' : 'In Words:'}</strong>{' '}
                  {wordsText}
                </div>

                {voucher.note && (
                  <div className="text-xs text-[#4B393B] bg-[#FAF7F7] border border-[#E5D3D5] rounded-xl px-3 py-2">
                    <strong>{isBn ? 'নোট:' : 'Note:'}</strong> {voucher.note}
                  </div>
                )}

                {/* 3 Signatures */}
                <div className="grid grid-cols-3 gap-4 pt-8 text-center text-[10.5px] font-bold text-[#4B393B]">
                  <div className="border-t border-[#8D7477] pt-1.5">
                    {isBn ? 'প্রদানকারীর স্বাক্ষর' : 'Paid By'}
                  </div>
                  <div className="border-t border-[#8D7477] pt-1.5">
                    {isBn ? 'হিসাবরক্ষক' : 'Cashier'}
                  </div>
                  <div className="border-t border-[#8D7477] pt-1.5">
                    {isBn ? 'গ্রহণকারীর স্বাক্ষর' : 'Received By'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="px-5 py-4 bg-white border-t border-[#EFE3E4] flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-full border border-[#DFCBCD] text-[#8C0D18] hover:bg-[#FDF0F1] text-sm font-bold cursor-pointer"
          >
            {isBn ? 'বন্ধ করুন' : 'Close'}
          </button>
          <button
            type="button"
            onClick={() => printCashVoucher(voucher, shopSettings, lang)}
            className="flex-1 py-2.5 rounded-full bg-[#8C0D18] hover:bg-[#700912] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm"
          >
            <Printer className="w-4 h-4" />
            <span>{isBn ? 'প্রিন্ট করুন' : 'Print Voucher'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

interface SupplierDuesViewProps {
  lang: Language;
  stockInvoices: StockInvoice[];
  products: Product[];
  expenses: Expense[];
  shopSettings: ShopSettings;
  onBack: () => void;
  onPaySupplierDue: (
    payload: PaySupplierDuePayload
  ) => Promise<ParsedCashVoucher | void> | void;
  onOpenStockInvoice: (invoice: StockInvoice, autoPrint?: boolean) => void;
}

type FilterMode = 'month' | 'year' | 'all' | 'paid' | 'vouchers';

const dateOnly = (primary?: string, fallback?: string): string => {
  const raw = (primary || fallback || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return toLocalISODate(raw);
};

export const SupplierDuesView: React.FC<SupplierDuesViewProps> = ({
  lang,
  stockInvoices,
  products,
  expenses,
  shopSettings,
  onBack,
  onPaySupplierDue,
  onOpenStockInvoice,
}) => {
  const isBn = lang === 'bn';
  const todayISO = getTodayISO();
  const currentMonth = todayISO.slice(0, 7);
  const currentYear = todayISO.slice(0, 4);

  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [search, setSearch] = useState('');
  const [payingInv, setPayingInv] = useState<StockInvoice | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('CASH');
  const [payDate, setPayDate] = useState(todayISO);
  const [payNote, setPayNote] = useState('');
  const [payWarning, setPayWarning] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [activeVoucher, setActiveVoucher] = useState<ParsedCashVoucher | null>(null);

  const summary = useMemo(() => {
    let monthDue = 0;
    let yearDue = 0;
    let totalDue = 0;
    let priorMonthsDue = 0;
    let unpaidCount = 0;
    let paidCount = 0;

    stockInvoices.forEach((inv) => {
      const due = roundMoney(Math.max(0, Number(inv.dueAmount) || 0));
      const pDate = dateOnly(inv.purchaseDate, inv.createdAt);
      if (due > 0.01) {
        unpaidCount += 1;
        totalDue = roundMoney(totalDue + due);
        if (pDate.startsWith(currentMonth)) {
          monthDue = roundMoney(monthDue + due);
        } else if (pDate && pDate < `${currentMonth}-01`) {
          priorMonthsDue = roundMoney(priorMonthsDue + due);
        }
        if (pDate.startsWith(currentYear)) {
          yearDue = roundMoney(yearDue + due);
        }
      } else {
        paidCount += 1;
      }
    });

    return {
      monthDue,
      yearDue,
      totalDue,
      priorMonthsDue,
      unpaidCount,
      paidCount,
    };
  }, [stockInvoices, currentMonth, currentYear]);

  const cashVouchers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses
      .map(parseCashVoucherFromExpense)
      .filter((v): v is ParsedCashVoucher => Boolean(v))
      .filter((v) => {
        if (!q) return true;
        return `${v.voucherNo} ${v.invoiceNo} ${v.supplierName} ${v.supplierPhone} ${v.productSummary} ${v.note}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [expenses, search]);

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stockInvoices
      .filter((inv) => {
        const due = roundMoney(Math.max(0, Number(inv.dueAmount) || 0));
        const pDate = dateOnly(inv.purchaseDate, inv.createdAt);
        if (filterMode === 'month') return due > 0.01 && pDate.startsWith(currentMonth);
        if (filterMode === 'year') return due > 0.01 && pDate.startsWith(currentYear);
        if (filterMode === 'all') return due > 0.01;
        if (filterMode === 'paid') return due <= 0.01;
        return false;
      })
      .filter((inv) => {
        if (!q) return true;
        const itemText = (inv.items || []).map((i) => i.productName).join(' ');
        return `${inv.supplierName} ${inv.supplierPhone} ${inv.invoiceNo} ${inv.purchaseDate} ${itemText}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) =>
        (b.purchaseDate || b.createdAt || '').localeCompare(a.purchaseDate || a.createdAt || '')
      );
  }, [stockInvoices, filterMode, search, currentMonth, currentYear]);

  const openPayModal = (inv: StockInvoice) => {
    setPayingInv(inv);
    setPayAmount(String(roundMoney(inv.dueAmount || 0)));
    setPayMethod('CASH');
    setPayDate(todayISO);
    setPayNote('');
    setPayWarning('');
  };

  const handleConfirmPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingInv || submitting) return;
    const due = roundMoney(Math.max(0, Number(payingInv.dueAmount) || 0));
    const amt = roundMoney(Math.max(0, Number(payAmount) || 0));
    if (amt <= 0) return;
    if (amt > due) {
      setPayWarning(
        isBn
          ? `বাকি টাকার (${formatMoney(due, lang)}) বেশি পরিশোধ করা যাবে না।`
          : `Amount cannot exceed due (${formatMoney(due, lang)}).`
      );
      return;
    }

    setSubmitting(true);
    try {
      const createdVoucher = await onPaySupplierDue({
        stockInvoiceId: payingInv.id,
        invoiceNo: payingInv.invoiceNo,
        supplierName: payingInv.supplierName,
        supplierPhone: payingInv.supplierPhone || '',
        amount: amt,
        method: payMethod,
        date: payDate || todayISO,
        note: payNote.trim(),
      });
      setPayingInv(null);
      if (createdVoucher) {
        setActiveVoucher(createdVoucher);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const parsedAmt = roundMoney(Math.max(0, Number(payAmount) || 0));
  const invDueNow = payingInv ? roundMoney(Math.max(0, Number(payingInv.dueAmount) || 0)) : 0;
  const remainingAfter = roundMoney(Math.max(0, invDueNow - parsedAmt));

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      {/* Theme-Matched Summary Hero */}
      <section className="hn-hero-card rounded-3xl p-4 sm:p-5 text-white shadow-md space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="p-2 rounded-xl bg-black/15 hover:bg-black/25 text-white cursor-pointer shrink-0"
              aria-label={isBn ? 'ফিরে যান' : 'Back'}
            >
              <ArrowLeft className="w-4.5 h-4.5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-lg sm:text-xl font-extrabold truncate">
                {isBn ? 'আমাদের কাছে পাবে' : 'Payable (Our Due)'}
              </h2>
              <p className="text-xs text-white/85 truncate">
                {isBn
                  ? 'স্টক ক্রয়ের বাকি পরিশোধ করুন — পরিশোধ করলেই নতুন ক্যাশ ভাউচার তৈরি হবে'
                  : 'Settle supplier dues — creates a new cash payment voucher synced across Web & App'}
              </p>
            </div>
          </div>

          <span className="px-3 py-1 rounded-full bg-white/15 text-xs font-bold tabular-nums">
            {formatCount(summary.unpaidCount, lang)}{' '}
            {isBn ? 'টি বকেয়া বিল' : 'Unpaid Bills'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="rounded-2xl bg-black/15 border border-white/15 px-4 py-3">
            <div className="text-xs text-white/80 font-semibold">
              {isBn ? 'এই মাস (বাকি)' : 'This Month Due'}
            </div>
            <div className="text-xl sm:text-2xl font-extrabold text-amber-200 tabular-nums mt-0.5">
              {formatMoney(summary.monthDue, lang)}
            </div>
          </div>

          <div className="rounded-2xl bg-black/15 border border-white/15 px-4 py-3">
            <div className="text-xs text-white/80 font-semibold">
              {isBn ? 'এই বছর (মোট বাকি)' : 'This Year Due'}
            </div>
            <div className="text-xl sm:text-2xl font-extrabold text-white tabular-nums mt-0.5">
              {formatMoney(summary.yearDue, lang)}
            </div>
            {summary.priorMonthsDue > 0 && (
              <div className="text-[11px] text-amber-200 font-semibold tabular-nums mt-0.5">
                {isBn
                  ? `পূর্বের মাসের বকেয়া: ${formatMoney(summary.priorMonthsDue, lang)}`
                  : `Carried over: ${formatMoney(summary.priorMonthsDue, lang)}`}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-black/15 border border-white/15 px-4 py-3">
            <div className="text-xs text-white/80 font-semibold">
              {isBn ? 'সর্বমোট বাকি (সব সময়)' : 'Total Payable (All Time)'}
            </div>
            <div className="text-xl sm:text-2xl font-extrabold text-[#FCA5A5] tabular-nums mt-0.5">
              {formatMoney(summary.totalDue, lang)}
            </div>
          </div>
        </div>
      </section>

      {/* Filters & Search */}
      <section className="bg-white border border-[#EFE3E4] rounded-2xl p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'month', label: isBn ? 'এই মাস' : 'This Month' },
              { id: 'year', label: isBn ? 'এই বছর' : 'This Year' },
              {
                id: 'all',
                label: isBn
                  ? `সব বাকি (${formatCount(summary.unpaidCount, lang)})`
                  : `All Due (${summary.unpaidCount})`,
              },
              {
                id: 'paid',
                label: isBn
                  ? `পরিশোধিত (${formatCount(summary.paidCount, lang)})`
                  : `Paid (${summary.paidCount})`,
              },
              {
                id: 'vouchers',
                label: isBn
                  ? `ক্যাশ ভাউচার (${formatCount(cashVouchers.length, lang)})`
                  : `Cash Vouchers (${cashVouchers.length})`,
              },
            ] as const
          ).map((f) => (
            <button
              type="button"
              key={f.id}
              onClick={() => setFilterMode(f.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                filterMode === f.id
                  ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                  : 'bg-[#FCF9F9] text-[#4B393B] border-[#E7D7D8] hover:bg-[#FDF0F1]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-[#7D6669] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              isBn
                ? 'সাপ্লায়ার, পণ্য, মোবাইল বা ইনভয়েস নং খুঁজুন...'
                : 'Search supplier, product, phone, or invoice no...'
            }
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-xs sm:text-sm focus:outline-none focus:border-[#8C0D18]"
          />
        </div>
      </section>

      {/* Cash Vouchers Tab */}
      {filterMode === 'vouchers' ? (
        <section className="bg-white border border-[#EFE3E4] rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-2.5 bg-[#FDF0F1] border-b border-[#EFE3E4] flex items-center justify-between">
            <h3 className="text-xs font-extrabold text-[#1F1214] flex items-center gap-1.5">
              <Receipt className="w-4 h-4 text-[#8C0D18]" />
              <span>
                {isBn
                  ? 'পরিশোধের ক্যাশ ভাউচার তালিকা'
                  : 'Supplier Payment Cash Vouchers'}
              </span>
            </h3>
            <span className="text-[11px] font-bold text-[#8C0D18] tabular-nums">
              {formatCount(cashVouchers.length, lang)} {isBn ? 'টি' : 'vouchers'}
            </span>
          </div>

          {cashVouchers.length === 0 ? (
            <div className="py-12 text-center space-y-2 text-sm text-[#7D6669]">
              <Receipt className="w-8 h-8 mx-auto text-[#B89A9D]" />
              <div>
                {isBn
                  ? 'এখনো কোনো পরিশোধের ক্যাশ ভাউচার তৈরি হয়নি।'
                  : 'No payment cash vouchers created yet.'}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#F3E9EA]">
              {cashVouchers.map((v) => (
                <button
                  type="button"
                  key={v.expenseId}
                  onClick={() => setActiveVoucher(v)}
                  className="w-full p-4 hover:bg-[#FDF6F6] text-left flex flex-wrap items-center justify-between gap-3 cursor-pointer transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-sm text-[#1F1214]">
                        {v.supplierName}
                      </span>
                      <span className="font-mono-num text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800">
                        {v.voucherNo}
                      </span>
                    </div>
                    <div className="text-xs text-[#5A4044] truncate">
                      {v.invoiceNo}
                      {v.productSummary ? ` · ${v.productSummary}` : ''}
                    </div>
                    <div className="text-[11px] text-[#7D6669]">
                      {v.date ? formatDisplayDate(v.date, lang) : '-'} · {v.method}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-base font-extrabold text-emerald-700 tabular-nums">
                      {formatMoney(v.paidNow, lang)}
                    </div>
                    <div className="text-[11px] font-semibold text-[#8C0D18]">
                      {isBn ? 'ভাউচার দেখুন →' : 'Open Voucher →'}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        /* Invoices List */
        <section className="bg-white border border-[#EFE3E4] rounded-2xl overflow-hidden shadow-xs">
          {filteredInvoices.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <CheckCircle2 className="w-9 h-9 text-emerald-600 mx-auto" />
              <div className="text-sm font-bold text-[#1F1214]">
                {filterMode === 'month'
                  ? isBn
                    ? 'এই মাসে কোনো বকেয়া নেই!'
                    : 'No dues for this month!'
                  : filterMode === 'year'
                  ? isBn
                    ? 'এই বছরে কোনো বকেয়া নেই!'
                    : 'No dues for this year!'
                  : isBn
                  ? 'কোনো ইনভয়েস পাওয়া যায়নি।'
                  : 'No invoices found.'}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#F3E9EA]">
              {filteredInvoices.map((inv) => {
                const due = roundMoney(Math.max(0, Number(inv.dueAmount) || 0));
                const pDate = dateOnly(inv.purchaseDate, inv.createdAt);
                const isCarriedOver = due > 0.01 && Boolean(pDate) && pDate < `${currentMonth}-01`;
                const firstItem = inv.items?.[0];
                const linkedProduct = firstItem
                  ? products.find((p) => p.id === firstItem.productId) || null
                  : null;
                const details = firstItem
                  ? extractInvoiceItemDetails(firstItem, linkedProduct)
                  : null;
                const specParts = [
                  details?.ramLabel ? `RAM: ${details.ramLabel}` : '',
                  details?.romLabel ? `ROM: ${details.romLabel}` : '',
                ].filter(Boolean);
                const colorLabel =
                  details?.colorLabel || (linkedProduct?.colors || []).filter(Boolean).join(', ');

                return (
                  <div
                    key={inv.id}
                    className="p-4 hover:bg-[#FDF8F8] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-[#1F1214] text-sm sm:text-base">
                          {inv.supplierName}
                        </span>
                        <span className="font-mono-num text-[11px] font-bold text-[#8C0D18] bg-[#FDF0F1] border border-[#EED3D5] px-2 py-0.5 rounded-full">
                          {inv.invoiceNo}
                        </span>
                        {isCarriedOver && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-900">
                            {isBn ? 'পূর্বের মাসের বাকি' : 'Carried Over'}
                          </span>
                        )}
                        {due <= 0.01 && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700">
                            {isBn ? 'পরিশোধিত' : 'Paid'}
                          </span>
                        )}
                      </div>

                      {firstItem && (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[#3D2C2E]">
                          <Package className="w-3.5 h-3.5 text-[#8C0D18] shrink-0" />
                          <span>
                            {details?.displayName || firstItem.productName}
                            {inv.items.length > 1
                              ? ` +${formatCount(inv.items.length - 1, lang)}`
                              : ''}
                          </span>
                          {specParts.map((sp) => (
                            <span
                              key={sp}
                              className="text-[10px] px-1.5 py-0.5 rounded bg-[#FAF5F5] border border-[#E7D7D8]"
                            >
                              {sp}
                            </span>
                          ))}
                          {colorLabel && (
                            <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-[#FAF5F5] border border-[#E7D7D8]">
                              <span
                                className={`w-2 h-2 rounded-full border border-black/20 ${getColorSwatchClass(
                                  colorLabel
                                )}`}
                              />
                              {colorLabel}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#6B5457]">
                        <span>
                          {isBn ? 'ক্রয় তারিখ:' : 'Date:'}{' '}
                          <strong className="text-[#1F1214]">
                            {pDate ? formatDisplayDate(pDate, lang) : '-'}
                          </strong>
                        </span>
                        {inv.supplierPhone && (
                          <span className="font-mono-num inline-flex items-center gap-1">
                            <Phone className="w-3 h-3" />
                            {inv.supplierPhone}
                          </span>
                        )}
                        <span className="tabular-nums">
                          {isBn ? 'মোট:' : 'Total:'}{' '}
                          <strong className="text-[#1F1214]">
                            {formatMoney(inv.totalAmount, lang)}
                          </strong>
                        </span>
                        <span className="tabular-nums text-emerald-700 font-bold">
                          {isBn ? 'পরিশোধ:' : 'Paid:'} {formatMoney(inv.paidAmount, lang)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 border-t sm:border-t-0 border-[#F3E9EA] pt-2.5 sm:pt-0">
                      <div className="text-left sm:text-right mr-1">
                        <div className="text-[10px] font-bold text-[#7D6669]">
                          {isBn ? 'বাকি' : 'Due'}
                        </div>
                        <div
                          className={`text-base sm:text-lg font-extrabold tabular-nums ${
                            due > 0.01 ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {formatMoney(due, lang)}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenStockInvoice(inv, false)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-[#DFCBCD] bg-white hover:bg-[#FDF0F1] text-[#8C0D18] text-xs font-bold cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>{isBn ? 'ইনভয়েস' : 'Invoice'}</span>
                      </button>

                      {due > 0.01 && (
                        <button
                          type="button"
                          onClick={() => openPayModal(inv)}
                          className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#8C0D18] hover:bg-[#700912] text-white text-xs font-bold cursor-pointer shadow-xs"
                        >
                          <HandCoins className="w-3.5 h-3.5" />
                          <span>{isBn ? 'পরিশোধ' : 'Pay'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Pay Supplier Due Modal */}
      {payingInv && (
        <div
          className="no-print fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPayingInv(null)}
        >
          <div
            className="bg-white w-full max-w-md rounded-3xl border border-[#E5D3D5] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-[#8C0D18] text-white flex items-center justify-between">
              <div className="min-w-0">
                <h3 className="text-base font-bold truncate">
                  {isBn ? 'বাকি পরিশোধ ও ক্যাশ ভাউচার' : 'Pay Due & Create Voucher'}
                </h3>
                <p className="text-[11px] text-white/85 truncate font-mono-num">
                  {payingInv.supplierName} · {payingInv.invoiceNo}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingInv(null)}
                className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmPay} className="p-5 space-y-3.5">
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 space-y-1">
                <div className="flex justify-between text-xs text-amber-900">
                  <span>{isBn ? 'মোট বিল:' : 'Total Bill:'}</span>
                  <span className="font-bold tabular-nums">
                    {formatMoney(payingInv.totalAmount, lang)}
                  </span>
                </div>
                <div className="flex justify-between text-xs text-emerald-700 font-bold">
                  <span>{isBn ? 'পূর্বে পরিশোধ:' : 'Already Paid:'}</span>
                  <span className="tabular-nums">
                    {formatMoney(payingInv.paidAmount, lang)}
                  </span>
                </div>
                <div className="flex justify-between items-center pt-1.5 border-t border-amber-200">
                  <span className="text-xs font-extrabold text-amber-950">
                    {isBn ? 'এখন বাকি আছে' : 'Remaining Due'}
                  </span>
                  <span className="text-xl font-extrabold text-red-600 tabular-nums">
                    {formatMoney(invDueNow, lang)}
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-[#1F1214]">
                    {isBn ? 'পরিশোধের পরিমাণ (৳) *' : 'Payment Amount (৳) *'}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setPayAmount(String(invDueNow));
                      setPayWarning('');
                    }}
                    className="text-[11px] font-bold text-[#8C0D18] hover:underline cursor-pointer"
                  >
                    {isBn ? 'পূর্ণ পরিশোধ' : 'Full Pay'}
                  </button>
                </div>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  max={invDueNow}
                  required
                  autoFocus
                  value={payAmount}
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (raw === '') {
                      setPayAmount('');
                      setPayWarning('');
                      return;
                    }
                    const n = Number(raw);
                    if (!Number.isFinite(n) || n < 0) return;
                    if (n > invDueNow) {
                      setPayWarning(
                        isBn
                          ? `বাকি টাকার (${formatMoney(invDueNow, lang)}) বেশি দেওয়া যাবে না।`
                          : `Cannot exceed due (${formatMoney(invDueNow, lang)}).`
                      );
                      return;
                    }
                    setPayWarning('');
                    setPayAmount(raw);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-base font-extrabold tabular-nums focus:outline-none focus:border-[#8C0D18]"
                />
                {payWarning && (
                  <div className="text-[11px] font-bold text-red-600 mt-1">{payWarning}</div>
                )}
              </div>

              {parsedAmt > 0 && (
                <div
                  className={`rounded-xl px-3.5 py-2 text-xs font-bold flex items-center justify-between ${
                    remainingAfter <= 0
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border border-amber-200 text-amber-800'
                  }`}
                >
                  {remainingAfter <= 0 ? (
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      {isBn ? 'সম্পূর্ণ পরিশোধ হয়ে যাবে' : 'Will be marked Fully Paid'}
                    </span>
                  ) : (
                    <>
                      <span>{isBn ? 'অবশিষ্ট বাকি থাকবে' : 'Remaining After Pay'}</span>
                      <span className="tabular-nums font-extrabold">
                        {formatMoney(remainingAfter, lang)}
                      </span>
                    </>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1F1214] mb-1">
                    {isBn ? 'তারিখ' : 'Date'}
                  </label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#1F1214] mb-1">
                    {isBn ? 'নোট (ঐচ্ছিক)' : 'Note (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={payNote}
                    onChange={(e) => setPayNote(e.target.value)}
                    placeholder={isBn ? 'যেমন: ক্যাশ পরিশোধ' : 'e.g. Cash paid'}
                    className="w-full px-3 py-2 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#1F1214] mb-1.5 flex items-center gap-1">
                  <CreditCard className="w-3.5 h-3.5 text-[#8C0D18]" />
                  <span>{isBn ? 'পেমেন্ট মাধ্যম' : 'Payment Method'}</span>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(['CASH', 'BKASH', 'NAGAD', 'CARD', 'BANK'] as PaymentMethod[]).map((pm) => (
                    <button
                      type="button"
                      key={pm}
                      onClick={() => setPayMethod(pm)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                        payMethod === pm
                          ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                          : 'bg-white text-[#1F1214] border-[#DFCBCD]'
                      }`}
                    >
                      {pm}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setPayingInv(null)}
                  className="flex-1 py-2.5 rounded-full border border-[#DFCBCD] text-xs sm:text-sm font-bold text-[#8C0D18] cursor-pointer"
                >
                  {isBn ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={submitting || parsedAmt <= 0}
                  className="flex-[1.5] py-2.5 rounded-full bg-[#8C0D18] hover:bg-[#700912] disabled:opacity-50 text-white text-xs sm:text-sm font-bold cursor-pointer"
                >
                  {submitting
                    ? isBn
                      ? 'প্রসেস হচ্ছে...'
                      : 'Processing...'
                    : isBn
                    ? 'পরিশোধ ও ভাউচার তৈরি'
                    : 'Pay & Create Voucher'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable New Cash Payment Voucher Modal */}
      <CashVoucherModal
        voucher={activeVoucher}
        shopSettings={shopSettings}
        lang={lang}
        onClose={() => setActiveVoucher(null)}
      />
    </div>
  );
};
