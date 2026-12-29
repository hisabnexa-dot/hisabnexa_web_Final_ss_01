import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Edit3,
  FileText,
  Plus,
  Receipt,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  Expense,
  ExpenseCategory,
  Language,
  PaymentMethod,
  ShopSettings,
  StockInvoice,
} from '../types';
import {
  EXPENSE_CATEGORIES,
  formatCount,
  formatDisplayDate,
  formatExpenseCategory,
  formatMoney,
  formatMonthLabel,
  getTodayISO,
} from '../data/translations';
import { ensureUuid, generateUuid } from '../services/supabaseService';
import {
  formatExpenseDescription,
  formatExpenseTitle,
  isCashTxExpense,
  parseCashVoucherFromExpense,
  ParsedCashVoucher,
} from '../utils/cashVoucher';
import { CashVoucherModal } from './SupplierDuesView';

interface MonthlyExpensesViewProps {
  lang: Language;
  expenses: Expense[];
  stockInvoices?: StockInvoice[];
  shopSettings?: ShopSettings;
  onOpenStockInvoice?: (invoice: StockInvoice, autoPrint?: boolean) => void;
  onBack: () => void;
  onSaveExpense: (expense: Expense) => Promise<void> | void;
  onDeleteExpense: (id: string) => Promise<void> | void;
  isOwner: boolean;
  initialOpenAdd?: boolean;
  onConsumeInitialOpenAdd?: () => void;
}

const PAGE_SIZE = 25;

export const MonthlyExpensesView: React.FC<MonthlyExpensesViewProps> = ({
  lang,
  expenses,
  stockInvoices = [],
  shopSettings,
  onOpenStockInvoice,
  onBack,
  onSaveExpense,
  onDeleteExpense,
  isOwner,
  initialOpenAdd = false,
  onConsumeInitialOpenAdd,
}) => {
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getTodayISO().slice(0, 7));
  const [dateFilter, setDateFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ExpenseCategory>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [activeVoucher, setActiveVoucher] = useState<ParsedCashVoucher | null>(null);

  // Add / Edit / View Expense Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [expenseDate, setExpenseDate] = useState(getTodayISO());
  const [customOtherName, setCustomOtherName] = useState('');
  const [expenseCat, setExpenseCat] = useState<ExpenseCategory>('rent');
  const [expenseDesc, setExpenseDesc] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expensePayment, setExpensePayment] = useState<PaymentMethod>('CASH');

  const stockInvoiceByNo = useMemo(() => {
    const map = new Map<string, StockInvoice>();
    stockInvoices.forEach((inv) => {
      if (inv.invoiceNo) map.set(inv.invoiceNo.trim().toLowerCase(), inv);
    });
    return map;
  }, [stockInvoices]);

  const handleOpenVoucherInvoice = (voucher: ParsedCashVoucher) => {
    const matched =
      voucher.invoiceNo && voucher.invoiceNo !== '-'
        ? stockInvoiceByNo.get(voucher.invoiceNo.trim().toLowerCase()) || null
        : null;
    if (matched && onOpenStockInvoice) {
      onOpenStockInvoice(matched, false);
      return;
    }
    setActiveVoucher(voucher);
  };

  const openAddModal = () => {
    setEditingExpense(null);
    setExpenseDate(getTodayISO());
    setCustomOtherName('');
    setExpenseCat('rent');
    setExpenseDesc('');
    setExpenseAmount('');
    setExpensePayment('CASH');
    setModalOpen(true);
  };

  useEffect(() => {
    if (initialOpenAdd) {
      openAddModal();
      onConsumeInitialOpenAdd?.();
    }
  }, [initialOpenAdd, onConsumeInitialOpenAdd]);

  const openEditModal = (exp: Expense) => {
    setEditingExpense(exp);
    setExpenseDate(exp.expenseDate);
    setExpenseCat(exp.category);
    setCustomOtherName(exp.category === 'other' ? exp.name : '');
    setExpenseDesc(exp.description || '');
    setExpenseAmount(String(exp.amount));
    setExpensePayment(exp.paymentMethod || 'CASH');
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(expenseAmount) || 0;
    const isOther = expenseCat === 'other';
    const existingName = editingExpense?.name?.trim() || '';
    const isGenericExisting =
      !existingName ||
      ['expense', 'other', 'other expense', 'other expenses', 'অন্যান্য', 'অন্যান্য খরচ'].includes(
        existingName.toLowerCase()
      );
    const finalName = isOther
      ? customOtherName.trim()
      : editingExpense && editingExpense.category === expenseCat && !isGenericExisting
      ? existingName
      : formatExpenseCategory(expenseCat, lang);
    if (!finalName || amt <= 0) return;

    const saved: Expense = {
      id: editingExpense ? ensureUuid(editingExpense.id) : generateUuid(),
      expenseDate: expenseDate || getTodayISO(),
      name: finalName,
      category: expenseCat,
      description: expenseDesc.trim(),
      amount: amt,
      paymentMethod: expensePayment,
      createdAt: editingExpense?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await onSaveExpense(saved);
    setModalOpen(false);
  };

  const shiftMonth = (delta: number) => {
    const [y, m] = selectedMonth.split('-').map(Number);
    const dt = new Date(y, m - 1 + delta, 1);
    setSelectedMonth(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`);
    setDateFilter('');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  const monthlyExpenses = useMemo(
    () =>
      expenses
        .filter((e) => !isCashTxExpense(e) && e.expenseDate.startsWith(selectedMonth))
        .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate)),
    [expenses, selectedMonth]
  );

  const dailySummary = useMemo(() => {
    const map = new Map<string, { date: string; count: number; total: number }>();
    monthlyExpenses.forEach((e) => {
      const existing = map.get(e.expenseDate);
      if (existing) {
        existing.count += 1;
        existing.total += e.amount;
      } else {
        map.set(e.expenseDate, { date: e.expenseDate, count: 1, total: e.amount });
      }
    });
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [monthlyExpenses]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return monthlyExpenses.filter((e) => {
      if (dateFilter && e.expenseDate !== dateFilter) return false;
      if (fromDate && e.expenseDate < fromDate) return false;
      if (toDate && e.expenseDate > toDate) return false;
      if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
      if (q) {
        const titleText = formatExpenseTitle(e, lang);
        const descText = formatExpenseDescription(e, lang);
        const v = parseCashVoucherFromExpense(e);
        const hay = `${titleText} ${descText} ${e.name} ${v?.invoiceNo || ''} ${v?.voucherNo || ''} ${v?.supplierName || ''} ${v?.productSummary || ''} ${formatExpenseCategory(e.category, lang)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [monthlyExpenses, dateFilter, fromDate, toDate, categoryFilter, search, lang]);

  const totals = useMemo(() => {
    const todayIso = getTodayISO();
    const totalAmount = filtered.reduce((s, e) => s + e.amount, 0);
    const todayAmount = monthlyExpenses
      .filter((e) => e.expenseDate === todayIso)
      .reduce((s, e) => s + e.amount, 0);
    return {
      totalAmount,
      todayAmount,
      count: filtered.length,
    };
  }, [filtered, monthlyExpenses]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="max-w-6xl mx-auto space-y-3">
      {/* Unified Colored Top Header Bar + Compact Summary */}
      <section className="hn-hero-card rounded-2xl p-3 sm:p-4 text-white shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="p-1.5 rounded-xl bg-black/15 hover:bg-black/25 text-white cursor-pointer shrink-0 transition-colors"
              aria-label={lang === 'bn' ? 'ফিরে যান' : 'Back'}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold leading-tight truncate text-white">
                {lang === 'bn' ? 'খরচের হিসাব ও তালিকা' : 'Expenses List'}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 bg-black/15 border border-white/20 rounded-xl px-1 py-0.5">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="p-1 rounded-lg hover:bg-black/25 text-white cursor-pointer transition-colors"
                aria-label={lang === 'bn' ? 'আগের মাস' : 'Previous month'}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <label className="relative px-2 py-0.5 text-xs font-bold text-white cursor-pointer whitespace-nowrap select-none">
                <span>{formatMonthLabel(selectedMonth, lang)}</span>
                <input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => {
                    if (e.target.value) {
                      setSelectedMonth(e.target.value);
                      setDateFilter('');
                      setFromDate('');
                      setToDate('');
                      setPage(1);
                    }
                  }}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  aria-label={lang === 'bn' ? 'মাস নির্বাচন করুন' : 'Select month'}
                />
              </label>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                className="p-1 rounded-lg hover:bg-black/25 text-white cursor-pointer transition-colors"
                aria-label={lang === 'bn' ? 'পরের মাস' : 'Next month'}
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-[#FAF0F1] text-[#8C0D18] text-xs font-extrabold cursor-pointer whitespace-nowrap shadow-xs transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'নতুন খরচ' : 'Add'}</span>
            </button>
          </div>
        </div>

        {/* Compact Summary Strip blended inside the header bar */}
        <div className="grid grid-cols-3 gap-2">
          <div className="bg-black/15 border border-white/15 rounded-xl px-3 py-2">
            <div className="text-[11px] font-semibold text-white/90 truncate">
              {lang === 'bn' ? 'মাসিক খরচ' : 'Monthly Total'}
            </div>
            <div className="text-base sm:text-lg font-extrabold text-white tabular-nums leading-snug">
              {formatMoney(totals.totalAmount, lang)}
            </div>
          </div>
          <div className="bg-black/15 border border-white/15 rounded-xl px-3 py-2">
            <div className="text-[11px] font-semibold text-white/90 truncate">
              {lang === 'bn' ? 'আজকের খরচ' : "Today's"}
            </div>
            <div className="text-base sm:text-lg font-extrabold text-white tabular-nums leading-snug">
              {formatMoney(totals.todayAmount, lang)}
            </div>
          </div>
          <div className="bg-black/15 border border-white/15 rounded-xl px-3 py-2">
            <div className="text-[11px] font-semibold text-white/90 truncate">
              {lang === 'bn' ? 'মোট এন্ট্রি' : 'Entries'}
            </div>
            <div className="text-base sm:text-lg font-extrabold text-white tabular-nums leading-snug">
              {formatCount(totals.count, lang)}
            </div>
          </div>
        </div>
      </section>

      {/* Compact Search & Date Filters (no category filter) */}
      <section className="bg-white border border-[#E5D3D5] rounded-2xl p-2.5 sm:p-3 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-4 h-4 text-[#4B3538] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={lang === 'bn' ? 'খরচের নাম বা বিবরণ খুঁজুন...' : 'Search name or note...'}
            className="w-full pl-9 pr-3 py-1.5 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-xs sm:text-sm font-medium text-[#1F1214] placeholder:text-[#6B5054] focus:outline-none focus:border-[#8C0D18]"
          />
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
            aria-label={lang === 'bn' ? 'তারিখ হতে' : 'From date'}
            className="px-2.5 py-1.5 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-xs font-semibold text-[#1F1214] focus:outline-none focus:border-[#8C0D18]"
          />
          <span className="text-xs font-bold text-[#3A2729]">{lang === 'bn' ? 'থেকে' : 'to'}</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
            aria-label={lang === 'bn' ? 'তারিখ পর্যন্ত' : 'To date'}
            className="px-2.5 py-1.5 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-xs font-semibold text-[#1F1214] focus:outline-none focus:border-[#8C0D18]"
          />
          {(dateFilter || fromDate || toDate || categoryFilter !== 'all' || search) && (
            <button
              type="button"
              onClick={() => {
                setDateFilter('');
                setFromDate('');
                setToDate('');
                setCategoryFilter('all');
                setSearch('');
                setPage(1);
              }}
              className="px-2.5 py-1.5 rounded-xl border border-[#DFCBCD] bg-[#FDF0F1] text-xs font-bold text-[#8C0D18] cursor-pointer whitespace-nowrap"
            >
              {lang === 'bn' ? 'রিসেট' : 'Reset'}
            </button>
          )}
        </div>
      </section>

      {/* Compact Horizontal Daily Expense Strip */}
      {dailySummary.length > 0 && (
        <section className="bg-white border border-[#E5D3D5] rounded-2xl px-3 py-2 flex items-center gap-2 overflow-x-auto scroll-smooth">
          <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#1F1214] whitespace-nowrap shrink-0 pr-1 border-r border-[#E5D3D5]">
            <Calendar className="w-3.5 h-3.5 text-[#8C0D18]" />
            <span>{lang === 'bn' ? 'দৈনিক' : 'Daily'}</span>
          </div>
          {dailySummary.map((d) => {
            const active = dateFilter === d.date;
            return (
              <button
                type="button"
                key={d.date}
                onClick={() => {
                  setDateFilter(active ? '' : d.date);
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                    : 'bg-[#FCF9F9] text-[#1F1214] border-[#DFCBCD] hover:bg-[#FDF0F1]'
                }`}
              >
                <span className="font-mono-num">{d.date}</span>
                <span className={active ? 'text-white/95' : 'text-[#8C0D18]'}>
                  {formatMoney(d.total, lang)}
                </span>
              </button>
            );
          })}
          {dateFilter && (
            <button
              type="button"
              onClick={() => setDateFilter('')}
              className="text-[11px] font-extrabold text-[#8C0D18] underline whitespace-nowrap shrink-0 cursor-pointer px-1"
            >
              {lang === 'bn' ? 'সব' : 'All'}
            </button>
          )}
        </section>
      )}

      {/* Compact-header, Smooth-scrolling 5-column Expense Table */}
      <section className="bg-white border border-[#E5D3D5] rounded-2xl overflow-hidden shadow-xs">
        <div className="px-3.5 py-2 bg-[#FDF0F1] border-b border-[#E5D3D5] flex items-center justify-between">
          <h3 className="text-xs font-extrabold text-[#1F1214]">
            {lang === 'bn' ? 'খরচের বিবরণ' : 'Expense Details'}
          </h3>
          <span className="text-[11px] font-bold text-[#8C0D18] tabular-nums">
            {formatCount(filtered.length, lang)} {lang === 'bn' ? 'টি এন্ট্রি' : 'entries'}
          </span>
        </div>

        {paged.length === 0 ? (
          <div className="py-10 text-center space-y-2.5">
            <p className="text-sm font-semibold text-[#3A2729]">
              {lang === 'bn' ? 'কোনো খরচের রেকর্ড পাওয়া যায়নি।' : 'No expense records found.'}
            </p>
            <button
              type="button"
              onClick={openAddModal}
              className="px-4 py-2 rounded-xl bg-[#8C0D18] text-white text-xs font-bold cursor-pointer"
            >
              + {lang === 'bn' ? 'নতুন খরচ যোগ করুন' : 'Add Expense'}
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto overflow-y-auto max-h-[58vh] scroll-smooth">
            <table className="w-full text-left border-collapse text-sm">
              <thead className="sticky top-0 z-10 bg-[#FDF0F1] shadow-[0_1px_0_0_#E5D3D5]">
                <tr className="text-[#8C0D18] text-xs font-extrabold">
                  <th className="py-2.5 px-3.5 whitespace-nowrap">{lang === 'bn' ? 'তারিখ' : 'Date'}</th>
                  <th className="py-2.5 px-3.5 whitespace-nowrap">{lang === 'bn' ? 'খরচের নাম ও ইনভয়েস' : 'Expense & Invoice'}</th>
                  <th className="py-2.5 px-3.5 whitespace-nowrap">{lang === 'bn' ? 'বিবরণ' : 'Details'}</th>
                  <th className="py-2.5 px-3.5 text-right whitespace-nowrap">{lang === 'bn' ? 'পরিমাণ' : 'Amount'}</th>
                  <th className="py-2.5 px-3.5 text-right whitespace-nowrap">{lang === 'bn' ? 'অ্যাকশন' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE3E4]">
                {paged.map((exp) => {
                  const voucher = parseCashVoucherFromExpense(exp);
                  const catLabel = formatExpenseCategory(exp.category, lang);
                  const methodLabel = exp.paymentMethod || 'CASH';

                  if (voucher) {
                    const isFullyPaid = voucher.remainingDue <= 0;
                    const matchedInv =
                      voucher.invoiceNo && voucher.invoiceNo !== '-'
                        ? stockInvoiceByNo.get(voucher.invoiceNo.trim().toLowerCase()) || null
                        : null;
                    return (
                      <tr
                        key={exp.id}
                        onClick={() => handleOpenVoucherInvoice(voucher)}
                        className="bg-emerald-50/35 hover:bg-emerald-50/80 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-3.5 font-mono-num text-xs font-bold text-[#2A191B] whitespace-nowrap align-top">
                          <div>{formatDisplayDate(exp.expenseDate, lang)}</div>
                          <div className="mt-1 inline-flex items-center px-2 py-0.5 rounded-md bg-white border border-emerald-200 text-[10px] font-bold text-emerald-800">
                            {methodLabel}
                          </div>
                        </td>
                        <td className="py-3 px-3.5 align-top">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-extrabold text-[#1F1214] text-sm leading-snug">
                              {lang === 'bn'
                                ? `বকেয়া পরিশোধ — ${voucher.supplierName}`
                                : `Due Paid — ${voucher.supplierName}`}
                            </span>
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                isFullyPaid
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                  : 'bg-amber-100 text-amber-800 border-amber-200'
                              }`}
                            >
                              {isFullyPaid
                                ? lang === 'bn'
                                  ? 'সম্পূর্ণ পরিশোধ'
                                  : 'Paid'
                                : lang === 'bn'
                                ? 'আংশিক পরিশোধ'
                                : 'Partial'}
                            </span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenVoucherInvoice(voucher);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#FDF0F1] hover:bg-[#8C0D18] text-[#8C0D18] hover:text-white border border-[#E5C9CC] text-[11px] font-bold font-mono-num transition-colors cursor-pointer"
                              title={
                                matchedInv
                                  ? lang === 'bn'
                                    ? 'পরিশোধিত স্টক ইনভয়েস দেখুন'
                                    : 'View paid stock invoice'
                                  : lang === 'bn'
                                  ? 'ক্যাশ ভাউচার দেখুন'
                                  : 'View cash voucher'
                              }
                            >
                              <FileText className="w-3 h-3" />
                              <span>
                                {lang === 'bn' ? 'ইনভয়েস:' : 'INV:'} {voucher.invoiceNo}
                              </span>
                            </button>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white text-[#4B393B] border border-[#E5D8D9] text-[10.5px] font-bold font-mono-num">
                              <Receipt className="w-3 h-3 text-emerald-700" />
                              <span>{voucher.voucherNo}</span>
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3.5 text-xs text-[#3A2729] max-w-[300px] align-top">
                          {voucher.productSummary && (
                            <div className="font-semibold text-[#1F1214] leading-snug line-clamp-2">
                              {voucher.productSummary}
                            </div>
                          )}
                          <div className="mt-1 text-[11px] flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#5A4044]">
                            <span>
                              {lang === 'bn' ? 'মোট বিল:' : 'Bill:'}{' '}
                              <strong className="tabular-nums text-[#1F1214]">
                                {formatMoney(voucher.totalBill, lang)}
                              </strong>
                            </span>
                            {voucher.remainingDue > 0 ? (
                              <span className="text-red-600 font-bold tabular-nums">
                                {lang === 'bn' ? 'বাকি:' : 'Due:'}{' '}
                                {formatMoney(voucher.remainingDue, lang)}
                              </span>
                            ) : (
                              <span className="text-emerald-700 font-bold">
                                {lang === 'bn' ? 'বাকি: ৳০' : 'Due: ৳0'}
                              </span>
                            )}
                          </div>
                          {voucher.note && (
                            <div className="mt-0.5 text-[11px] text-[#6E5659] italic truncate">
                              {voucher.note}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3.5 text-right align-top whitespace-nowrap">
                          <div className="font-extrabold text-emerald-800 text-sm sm:text-base tabular-nums">
                            {formatMoney(exp.amount, lang)}
                          </div>
                          <div className="text-[10px] font-semibold text-emerald-700/90 mt-0.5">
                            {lang === 'bn' ? 'ক্যাশ ভাউচার' : 'Cash Voucher'}
                          </div>
                        </td>
                        <td
                          className="py-3 px-3.5 text-right whitespace-nowrap align-top"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenVoucherInvoice(voucher)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#FDF0F1] hover:bg-[#8C0D18] text-[#8C0D18] hover:text-white border border-[#E5C9CC] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                              title={lang === 'bn' ? 'ইনভয়েস দেখুন' : 'View Invoice'}
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>{lang === 'bn' ? 'ইনভয়েস' : 'Invoice'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setActiveVoucher(voucher)}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-700 text-emerald-800 hover:text-white border border-emerald-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                              title={lang === 'bn' ? 'ভাউচার প্রিন্ট' : 'Print Voucher'}
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              <span>{lang === 'bn' ? 'ভাউচার' : 'Voucher'}</span>
                            </button>
                            {isOwner && (
                              <button
                                type="button"
                                onClick={() => onDeleteExpense(exp.id)}
                                className="p-1.5 rounded-lg hover:bg-red-50 text-[#6B5054] hover:text-red-600 cursor-pointer transition-colors"
                                title={lang === 'bn' ? 'মুছে ফেলুন' : 'Delete'}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  }

                  const rawName = (exp.name || '').trim();
                  const rawDesc = (exp.description || '').trim();
                  const isGenericName =
                    !rawName ||
                    ['expense', 'other', 'other expense', 'other expenses', 'অন্যান্য', 'অন্যান্য খরচ'].includes(
                      rawName.toLowerCase()
                    );
                  const displayName = !isGenericName
                    ? rawName
                    : rawDesc
                    ? rawDesc
                    : catLabel;
                  const displayDesc =
                    !isGenericName && rawDesc && rawDesc !== rawName ? rawDesc : '';
                  return (
                    <tr
                      key={exp.id}
                      onClick={() => openEditModal(exp)}
                      className="hover:bg-[#FDF0F1]/75 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-3.5 font-mono-num text-xs font-bold text-[#2A191B] whitespace-nowrap align-top">
                        <div>{formatDisplayDate(exp.expenseDate, lang)}</div>
                        <div className="mt-1 inline-flex items-center px-2 py-0.5 rounded-md bg-[#FCF9F9] border border-[#E5D8D9] text-[10px] font-bold text-[#5A4044]">
                          {methodLabel}
                        </div>
                      </td>
                      <td className="py-3 px-3.5 align-top">
                        <div className="font-bold text-[#1F1214] text-sm leading-snug">
                          {displayName}
                        </div>
                        <span className="mt-1 inline-flex items-center px-2 py-0.5 rounded-md bg-[#FDF0F1] border border-[#EFE3E4] text-[10.5px] font-bold text-[#8C0D18]">
                          {catLabel}
                        </span>
                      </td>
                      <td className="py-3 px-3.5 text-xs sm:text-sm font-medium text-[#4B393B] max-w-[280px] align-top">
                        {displayDesc ? (
                          <span className="line-clamp-2">{displayDesc}</span>
                        ) : (
                          <span className="text-[#9E888B]">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3.5 text-right font-extrabold text-[#8C0D18] text-sm sm:text-base tabular-nums whitespace-nowrap align-top">
                        {formatMoney(exp.amount, lang)}
                      </td>
                      <td
                        className="py-3 px-3.5 text-right whitespace-nowrap align-top"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(exp)}
                            className="p-1.5 rounded-lg hover:bg-white text-[#2A191B] hover:text-[#8C0D18] cursor-pointer transition-colors"
                            title={lang === 'bn' ? 'সম্পাদনা' : 'Edit'}
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => onDeleteExpense(exp.id)}
                              className="p-1.5 rounded-lg hover:bg-red-50 text-[#4B3538] hover:text-red-600 cursor-pointer transition-colors"
                              title={lang === 'bn' ? 'মুছে ফেলুন' : 'Delete'}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="px-3.5 py-2 border-t border-[#E5D3D5] bg-[#FCF9F9] flex items-center justify-between text-xs font-semibold text-[#2A191B]">
            <span>
              {lang === 'bn'
                ? `পৃষ্ঠা ${formatCount(safePage, lang)} / ${formatCount(totalPages, lang)}`
                : `Page ${safePage} of ${totalPages}`}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-lg border border-[#DFCBCD] bg-white text-[#1F1214] font-bold disabled:opacity-40 cursor-pointer"
              >
                {lang === 'bn' ? 'পূর্ববর্তী' : 'Prev'}
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1 rounded-lg border border-[#DFCBCD] bg-white text-[#1F1214] font-bold disabled:opacity-40 cursor-pointer"
              >
                {lang === 'bn' ? 'পরবর্তী' : 'Next'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Add / Edit Expense Modal */}
      {modalOpen && (
        <div className="no-print fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl border border-[#E5D3D5] shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#8C0D18] text-white flex items-center justify-between">
              <h3 className="text-sm sm:text-base font-bold">
                {editingExpense
                  ? lang === 'bn'
                    ? 'খরচ সম্পাদনা করুন'
                    : 'Edit Expense'
                  : lang === 'bn'
                  ? 'নতুন খরচ যোগ করুন'
                  : 'Add New Expense'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-[#1F1214] mb-1">
                  {lang === 'bn' ? 'তারিখ *' : 'Date *'}
                </label>
                <input
                  type="date"
                  required
                  value={expenseDate}
                  onChange={(e) => setExpenseDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-sm font-semibold text-[#1F1214]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1F1214] mb-1">
                    {lang === 'bn' ? 'খরচের ধরন / ক্যাটাগরি *' : 'Expense Category *'}
                  </label>
                  <select
                    value={expenseCat}
                    onChange={(e) => {
                      const nextCat = e.target.value as ExpenseCategory;
                      setExpenseCat(nextCat);
                      if (nextCat !== 'other') {
                        setCustomOtherName('');
                      }
                    }}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-sm font-semibold text-[#1F1214]"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {lang === 'bn' ? c.bn : c.en}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1F1214] mb-1">
                    {lang === 'bn' ? 'টাকার পরিমাণ (৳) *' : 'Amount (৳) *'}
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    required
                    value={expenseAmount}
                    onChange={(e) => setExpenseAmount(e.target.value)}
                    placeholder="0"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-sm font-bold text-[#1F1214] tabular-nums"
                  />
                </div>
              </div>

              {expenseCat === 'other' && (
                <div>
                  <label className="block text-xs font-bold text-[#1F1214] mb-1">
                    {lang === 'bn' ? 'অন্যান্য খরচের নাম *' : 'Other Expense Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={customOtherName}
                    onChange={(e) => setCustomOtherName(e.target.value)}
                    placeholder={
                      lang === 'bn' ? 'যেমন: চা-নাস্তা, কুরিয়ার ফি...' : 'e.g. Tea, Courier fee...'
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-sm font-semibold text-[#1F1214] focus:outline-none focus:border-[#8C0D18]"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-[#1F1214] mb-1">
                  {lang === 'bn' ? 'বিবরণ (ঐচ্ছিক)' : 'Description (Optional)'}
                </label>
                <textarea
                  rows={2}
                  value={expenseDesc}
                  onChange={(e) => setExpenseDesc(e.target.value)}
                  placeholder={lang === 'bn' ? 'খরচের সংক্ষিপ্ত নোট...' : 'Short note...'}
                  className="w-full px-3.5 py-2 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-sm font-medium text-[#1F1214]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#1F1214] mb-1">
                  {lang === 'bn' ? 'পেমেন্ট মাধ্যম' : 'Payment Method'}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(['CASH', 'BKASH', 'NAGAD', 'CARD', 'BANK'] as PaymentMethod[]).map((pm) => (
                    <button
                      type="button"
                      key={pm}
                      onClick={() => setExpensePayment(pm)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                        expensePayment === pm
                          ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                          : 'bg-white text-[#1F1214] border-[#DFCBCD]'
                      }`}
                    >
                      {pm}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="flex-1 py-2.5 rounded-full border border-[#DFCBCD] text-sm font-bold text-[#8C0D18] cursor-pointer"
                >
                  {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-full bg-[#8C0D18] text-white text-sm font-bold cursor-pointer"
                >
                  {lang === 'bn' ? 'সেভ করুন' : 'Save Expense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {shopSettings && (
        <CashVoucherModal
          voucher={activeVoucher}
          shopSettings={shopSettings}
          lang={lang}
          onClose={() => setActiveVoucher(null)}
        />
      )}
    </div>
  );
};
