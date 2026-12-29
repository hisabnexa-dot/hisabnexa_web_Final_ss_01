import { CashDepositMethod, CashTransaction, Expense, Language, PaymentMethod } from '../types';
import { formatMoney, roundMoney } from '../data/translations';

export interface ParsedCashVoucher {
  expenseId: string;
  voucherNo: string;
  invoiceNo: string;
  supplierName: string;
  supplierPhone: string;
  productSummary: string;
  date: string;
  method: PaymentMethod;
  totalBill: number;
  prevPaid: number;
  paidNow: number;
  remainingDue: number;
  note: string;
}

export function buildVoucherDescription(params: {
  voucherNo: string;
  invoiceNo: string;
  supplierName: string;
  supplierPhone?: string;
  productSummary?: string;
  totalBill: number;
  prevPaid: number;
  paidNow: number;
  remainingDue: number;
  note?: string;
}): string {
  const safe = (v?: string) => String(v || '').replace(/[|\[\]]/g, ' ').trim();
  const meta = [
    `VOUCHER:${safe(params.voucherNo)}`,
    `INV:${safe(params.invoiceNo)}`,
    `SUP:${safe(params.supplierName)}`,
    `PHONE:${safe(params.supplierPhone)}`,
    `PROD:${safe(params.productSummary)}`,
    `TOT:${roundMoney(params.totalBill)}`,
    `PREV:${roundMoney(params.prevPaid)}`,
    `NOW:${roundMoney(params.paidNow)}`,
    `REM:${roundMoney(params.remainingDue)}`,
  ].join('|');
  const note = safe(params.note);
  return note ? `[${meta}] ${note}` : `[${meta}]`;
}

export function parseCashVoucherFromExpense(exp: Expense): ParsedCashVoucher | null {
  if (exp.category !== 'stock_purchase') return null;
  const raw = String(exp.description || '');
  const match = raw.match(/^\[([^\]]+)\]\s*(.*)$/);
  if (!match) return null;
  const pairs: Record<string, string> = {};
  match[1].split('|').forEach((chunk) => {
    const idx = chunk.indexOf(':');
    if (idx > 0) {
      pairs[chunk.slice(0, idx).trim()] = chunk.slice(idx + 1).trim();
    }
  });
  if (!pairs.VOUCHER) return null;
  return {
    expenseId: exp.id,
    voucherNo: pairs.VOUCHER,
    invoiceNo: pairs.INV || '-',
    supplierName: pairs.SUP || exp.name,
    supplierPhone: pairs.PHONE || '',
    productSummary: pairs.PROD || '',
    date: exp.expenseDate || (exp.createdAt ? exp.createdAt.slice(0, 10) : ''),
    method: exp.paymentMethod || 'CASH',
    totalBill: Number(pairs.TOT) || Number(exp.amount) || 0,
    prevPaid: Number(pairs.PREV) || 0,
    paidNow: Number(pairs.NOW) || Number(exp.amount) || 0,
    remainingDue: Number(pairs.REM) || 0,
    note: match[2] || '',
  };
}

const DEPOSIT_EXPENSE_CATEGORIES = new Set([
  'deposit',
  'bank_deposit',
  'cash_deposit',
  'withdraw',
  'withdrawal',
  'cash_withdraw',
  'cash_out',
  'transfer',
  'bank_transfer',
  'cash_transfer',
  'bank',
]);

const DEPOSIT_TEXT_PATTERN =
  /(ক্যাশ\s*জমা|ব্যাংক[ে]?\s*জমা|ব্যাংক\s*ট্রান্সফার|ক্যাশ\s*উইথড্র|উইথড্র|উত্তোলন|ক্যাশ\s*আউট|cash\s*deposit|bank\s*deposit|deposit\s*to\s*bank|bank\s*transfer|cash\s*withdraw|cash\s*out|withdraw(?:al)?)/i;

function extractCashTxBracket(raw: string): { pairs: Record<string, string>; note: string } | null {
  const idxStart = raw.indexOf('[CASH_TX:');
  if (idxStart === -1) return null;
  const sub = raw.slice(idxStart);
  const match = sub.match(/^\[([^\]]+)\]\s*(.*)$/);
  if (!match) return null;
  const pairs: Record<string, string> = {};
  match[1].split('|').forEach((chunk) => {
    const idx = chunk.indexOf(':');
    if (idx > 0) {
      pairs[chunk.slice(0, idx).trim()] = chunk.slice(idx + 1).trim();
    }
  });
  if (!pairs.CASH_TX) return null;
  return { pairs, note: (match[2] || '').trim() };
}

function inferDepositMethodFromText(text: string, fallback: PaymentMethod = 'BANK'): CashDepositMethod {
  const low = text.toLowerCase();
  if (/(bkash|বিকাশ)/.test(low)) return 'BKASH';
  if (/(nagad|নগদ)/.test(low)) return 'NAGAD';
  if (/(rocket|রকেট)/.test(low)) return 'ROCKET';
  if (/(bank|ব্যাংক|islami|brac|dutch|dbbl|city|ebl|sonali|rupali|janata|agrani|pubali|ucb|mtb|prime|asia)/.test(low)) {
    return 'BANK';
  }
  if (fallback === 'BKASH' || fallback === 'NAGAD' || fallback === 'BANK' || fallback === 'CASH') {
    return fallback;
  }
  return 'BANK';
}

export function isCashTxExpense(exp: Expense): boolean {
  if (!exp) return false;
  if (exp.category === 'stock_purchase') return false;
  const desc = String(exp.description || '');
  const name = String(exp.name || '');
  if (desc.includes('[VOUCHER:') || name.includes('[VOUCHER:')) return false;
  if (desc.includes('[CASH_TX:') || name.includes('[CASH_TX:')) return true;
  const cat = String(exp.category || '').trim().toLowerCase();
  if (DEPOSIT_EXPENSE_CATEGORIES.has(cat)) return true;
  const combined = `${name} ${desc}`.trim();
  if (combined && DEPOSIT_TEXT_PATTERN.test(combined)) return true;
  return false;
}

export function buildCashTxExpenseDescription(
  tx: CashTransaction,
  remainingCash?: number
): string {
  const safe = (v?: string) => String(v || '').replace(/[|\[\]]/g, ' ').trim();
  const parts = [
    `CASH_TX:${safe(tx.id)}`,
    `TYPE:${safe(tx.type)}`,
    `METHOD:${safe(tx.method)}`,
    ...(tx.accountName ? [`ACC:${safe(tx.accountName)}`] : []),
    ...(tx.accountNumber ? [`NUM:${safe(tx.accountNumber)}`] : []),
    ...(tx.txId ? [`TXID:${safe(tx.txId)}`] : []),
    ...(typeof remainingCash === 'number' ? [`BAL:${roundMoney(remainingCash)}`] : []),
  ];
  const note = safe(tx.note);
  return note ? `[${parts.join('|')}] ${note}` : `[${parts.join('|')}]`;
}

export function parseCashTxFromExpense(exp: Expense): CashTransaction | null {
  if (!exp || exp.category === 'stock_purchase') return null;
  const rawDesc = String(exp.description || '').trim();
  const rawName = String(exp.name || '').trim();
  if (rawDesc.includes('[VOUCHER:') || rawName.includes('[VOUCHER:')) return null;

  const bracket = extractCashTxBracket(rawDesc) || extractCashTxBracket(rawName);
  if (bracket) {
    const { pairs, note } = bracket;
    const validMethod = (
      ['BANK', 'BKASH', 'NAGAD', 'ROCKET', 'CASH', 'OTHER'].includes(pairs.METHOD)
        ? pairs.METHOD
        : exp.paymentMethod === 'BANK' ||
          exp.paymentMethod === 'BKASH' ||
          exp.paymentMethod === 'NAGAD' ||
          exp.paymentMethod === 'CASH'
        ? exp.paymentMethod
        : 'OTHER'
    ) as CashDepositMethod;

    const cleanNote = note || (rawDesc && !rawDesc.includes('[CASH_TX:') ? rawDesc : '');

    return {
      id: pairs.CASH_TX || exp.id,
      date: exp.expenseDate || (exp.createdAt ? exp.createdAt.slice(0, 10) : ''),
      type:
        pairs.TYPE === 'cash_in'
          ? 'cash_in'
          : pairs.TYPE === 'due_collected'
          ? 'due_collected'
          : 'deposit',
      amount: roundMoney(Math.abs(Number(exp.amount) || 0)),
      method: validMethod,
      accountName: pairs.ACC || undefined,
      accountNumber: pairs.NUM || undefined,
      txId: pairs.TXID || undefined,
      note: cleanNote || undefined,
      createdAt: exp.createdAt || new Date().toISOString(),
    };
  }

  // Fallback: detect mobile-app bank deposit / cash withdrawal rows stored inside `expenses`
  const cat = String(exp.category || '').trim().toLowerCase();
  const combined = `${rawName} ${rawDesc}`.trim();
  if (!DEPOSIT_EXPENSE_CATEGORIES.has(cat) && !(combined && DEPOSIT_TEXT_PATTERN.test(combined))) {
    return null;
  }

  const refMatch = combined.match(/(?:trx|tx|ref|receipt|রসিদ|ট্রানজেকশন)[\s#:.-]*([a-zA-Z0-9_-]{4,})/i);
  const accNumMatch = combined.match(/\b(01[3-9]\d{8}|\d{10,18})\b/);
  const noteParts = [rawName, rawDesc].filter(Boolean);
  const uniqueNote = noteParts.length > 1 && rawDesc !== rawName ? `${rawName} — ${rawDesc}` : noteParts[0] || '';

  return {
    id: exp.id,
    date: exp.expenseDate || (exp.createdAt ? exp.createdAt.slice(0, 10) : ''),
    type: 'deposit',
    amount: roundMoney(Math.abs(Number(exp.amount) || 0)),
    method: inferDepositMethodFromText(`${cat} ${combined}`, exp.paymentMethod || 'BANK'),
    accountNumber: accNumMatch ? accNumMatch[1] : undefined,
    txId: refMatch ? refMatch[1] : undefined,
    note: uniqueNote || undefined,
    createdAt: exp.createdAt || new Date().toISOString(),
  };
}

export function mergeCashTransactions(
  primary: CashTransaction[],
  secondary: CashTransaction[] = []
): CashTransaction[] {
  const byId = new Map<string, CashTransaction>();
  const seenFingerprints = new Set<string>();

  const makeFp = (t: CashTransaction) => {
    const amt = roundMoney(Math.abs(Number(t.amount) || 0));
    const txRef = (t.txId || '').trim().toLowerCase();
    if (txRef) return `${t.type}|${t.date}|${amt}|${txRef}`;
    return `${t.type}|${t.date}|${amt}|${t.method}|${(t.accountName || '').trim().toLowerCase()}`;
  };

  const addOne = (tx: CashTransaction, preferIncoming: boolean) => {
    if (!tx || !tx.id) return;
    const existing = byId.get(tx.id);
    if (existing) {
      const merged: CashTransaction = preferIncoming
        ? { ...existing, ...tx, documentUrl: tx.documentUrl || existing.documentUrl }
        : { ...tx, ...existing, documentUrl: existing.documentUrl || tx.documentUrl };
      byId.set(tx.id, merged);
      return;
    }
    const fp = makeFp(tx);
    // Avoid duplicating the exact same deposit coming from both `cash_transactions` and `expenses`
    if (seenFingerprints.has(fp) && !preferIncoming) return;
    seenFingerprints.add(fp);
    byId.set(tx.id, tx);
  };

  primary.forEach((tx) => addOne(tx, true));
  secondary.forEach((tx) => addOne(tx, false));

  return Array.from(byId.values()).sort((a, b) => {
    if (b.date !== a.date) return b.date.localeCompare(a.date);
    return (new Date(b.createdAt).getTime() || 0) - (new Date(a.createdAt).getTime() || 0);
  });
}

export function getSaleCashPaid(inv: {
  grandTotal?: number;
  paidAmount?: number;
  dueAmount?: number;
}): number {
  const paid = Number(inv.paidAmount) || 0;
  if (paid > 0) return roundMoney(paid);
  const due = Number(inv.dueAmount) || 0;
  if (due <= 0.01) return roundMoney(Math.max(0, Number(inv.grandTotal) || 0));
  return 0;
}

export function getEffectiveSaleProfit(
  inv: {
    profit?: number;
    totalCost?: number;
    grandTotal?: number;
    items?: Array<{ purchasePrice?: number; qty?: number; productId?: string | null }>;
  },
  productCostById?: Map<string, number>
): number {
  const rawProfit = Number(inv.profit) || 0;
  if (rawProfit !== 0) return roundMoney(rawProfit);
  const itemsCost = (inv.items || []).reduce((sum, it) => {
    const directBuy = Number(it.purchasePrice) || 0;
    const itemCost =
      directBuy > 0
        ? directBuy
        : it.productId && productCostById
        ? productCostById.get(String(it.productId).toLowerCase()) || 0
        : 0;
    return sum + itemCost * Math.max(0, Number(it.qty) || 0);
  }, 0);
  const totalCost = (Number(inv.totalCost) || 0) > 0 ? Number(inv.totalCost) : itemsCost;
  const grandTotal = Number(inv.grandTotal) || 0;
  if (totalCost > 0 && grandTotal > 0) {
    return roundMoney(grandTotal - totalCost);
  }
  return 0;
}

export function computeCashBreakdown(params: {
  invoices: Array<{
    saleDate?: string;
    createdAt?: string;
    customerId?: string | null;
    grandTotal?: number;
    paidAmount?: number;
    dueAmount?: number;
  }>;
  expenses: Expense[];
  cashTransactions: CashTransaction[];
  matchDate?: (dateStr: string) => boolean;
  normalizeDate: (primary?: string, fallback?: string) => string;
}): {
  salesTotal: number;
  salesPaid: number;
  expTotal: number;
  cashIn: number;
  dueCollected: number;
  depositOut: number;
  net: number;
} {
  const match = params.matchDate || (() => true);
  const matchedInvoices = params.invoices.filter((i) =>
    match(params.normalizeDate(i.saleDate, i.createdAt))
  );
  const salesTotal = roundMoney(
    matchedInvoices.reduce((s, i) => s + (Number(i.grandTotal) || 0), 0)
  );
  const salesPaid = roundMoney(
    matchedInvoices.reduce((s, i) => s + getSaleCashPaid(i), 0)
  );
  const paidCustomerIds = new Set<string>();
  params.invoices.forEach((i) => {
    if (i.customerId && getSaleCashPaid(i) > 0) {
      paidCustomerIds.add(String(i.customerId).trim().toLowerCase());
    }
  });

  const expTotal = roundMoney(
    params.expenses
      .filter((e) => !isCashTxExpense(e) && match(params.normalizeDate(e.expenseDate, e.createdAt)))
      .reduce((s, e) => s + Math.abs(Number(e.amount) || 0), 0)
  );
  const cashIn = roundMoney(
    params.cashTransactions
      .filter((t) => t.type === 'cash_in' && match(params.normalizeDate(t.date, t.createdAt)))
      .reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0)
  );
  // Exclude due_collected entries that are already rolled into matching invoices' paidAmount
  const dueCollected = roundMoney(
    params.cashTransactions
      .filter((t) => {
        if (t.type !== 'due_collected') return false;
        if (!match(params.normalizeDate(t.date, t.createdAt))) return false;
        if (t.customerId && paidCustomerIds.has(String(t.customerId).trim().toLowerCase())) {
          return false;
        }
        return true;
      })
      .reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0)
  );
  const depositOut = roundMoney(
    params.cashTransactions
      .filter((t) => t.type === 'deposit' && match(params.normalizeDate(t.date, t.createdAt)))
      .reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0)
  );
  const net = roundMoney(cashIn + salesPaid + dueCollected - expTotal - depositOut);
  return { salesTotal, salesPaid, expTotal, cashIn, dueCollected, depositOut, net };
}

export function formatExpenseTitle(exp: Expense, lang: Language): string {
  const cashTx = parseCashTxFromExpense(exp);
  if (cashTx) {
    return lang === 'bn'
      ? `ক্যাশ জমা — ${cashTx.method}`
      : `Cash Deposit — ${cashTx.method}`;
  }
  const voucher = parseCashVoucherFromExpense(exp);
  if (voucher) {
    return lang === 'bn'
      ? `বকেয়া পরিশোধ — ${voucher.supplierName}`
      : `Due Paid — ${voucher.supplierName}`;
  }
  return (exp.name || '').trim() || (lang === 'bn' ? 'খরচ' : 'Expense');
}

export function formatExpenseDescription(exp: Expense, lang: Language): string {
  const cashTx = parseCashTxFromExpense(exp);
  if (cashTx) {
    const parts: string[] = [];
    if (cashTx.accountName) parts.push(cashTx.accountName);
    if (cashTx.accountNumber) parts.push(cashTx.accountNumber);
    if (cashTx.txId) parts.push(`${lang === 'bn' ? 'রসিদ' : 'Ref'}: ${cashTx.txId}`);
    if (cashTx.note) parts.push(cashTx.note);
    return parts.join(' · ');
  }
  const voucher = parseCashVoucherFromExpense(exp);
  if (!voucher) {
    return (exp.description || '').trim();
  }
  const parts: string[] = [];
  if (voucher.productSummary) parts.push(voucher.productSummary);
  if (voucher.invoiceNo && voucher.invoiceNo !== '-') {
    parts.push(`${lang === 'bn' ? 'ইনভয়েস' : 'Invoice'}: ${voucher.invoiceNo}`);
  }
  parts.push(`${lang === 'bn' ? 'ভাউচার' : 'Voucher'}: ${voucher.voucherNo}`);
  if (voucher.remainingDue <= 0) {
    parts.push(lang === 'bn' ? 'সম্পূর্ণ পরিশোধিত' : 'Fully Paid');
  } else {
    parts.push(
      `${lang === 'bn' ? 'অবশিষ্ট বাকি' : 'Due Left'}: ${formatMoney(voucher.remainingDue, lang)}`
    );
  }
  if (voucher.note) parts.push(voucher.note);
  return parts.join(' · ');
}
