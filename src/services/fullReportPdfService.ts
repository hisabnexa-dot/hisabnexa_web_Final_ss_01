import { jsPDF } from 'jspdf';
import {
  CashTransaction,
  Customer,
  Expense,
  Language,
  Product,
  SaleInvoice,
  ShopSettings,
  StockInvoice,
} from '../types';
import {
  formatCount,
  formatMoney,
  formatUnitLabel,
  roundMoney,
  roundStockQty,
  toBnDigits,
  toLocalISODate,
} from '../data/translations';
import { computeCashBreakdown, getEffectiveSaleProfit, isCashTxExpense } from '../utils/cashVoucher';
import {
  extractInvoiceItemDetails,
  findLinkedProductForItem,
  getColorStockQty,
  getMergedProductColors,
  parseProductDisplay,
} from '../utils/productDisplay';
import { formatBangladeshDateTime, getBangladeshNowParts } from '../utils/reportSchedule';

const PAGE_W = 794; // A4 width at 96 DPI
const PAGE_H = 1123; // A4 height at 96 DPI
const SCALE = 2; // 2x retina DPI for crisp Bengali & English text
const MARGIN = 34;
const CONTENT_W = PAGE_W - MARGIN * 2;
const FOOTER_H = 38;
const BODY_BOTTOM = PAGE_H - MARGIN - FOOTER_H;
const FONT_FAMILY = "'Hind Siliguri', 'Plus Jakarta Sans', system-ui, sans-serif";

export interface FullReportSummaryStats {
  todayDateBD: string;
  monthStrBD: string;
  todaySales: number;
  todayInvoiceCount: number;
  todayPaid: number;
  todayDue: number;
  todayExpenses: number;
  todayPurchases: number;
  todayProfit: number;
  todayLoss: number;
  todayDepositOut: number;
  currentCash: number;
  monthSales: number;
  monthInvoiceCount: number;
  monthPaid: number;
  monthDue: number;
  monthExpenses: number;
  monthPurchases: number;
  monthProfit: number;
  totalSalesInvoiceCount: number;
  totalStockInvoiceCount: number;
  totalCustomerDue: number;
  totalStockValue: number;
  totalStockQty: number;
}

export interface FullReportPdfInput {
  lang: Language;
  shopSettings: ShopSettings;
  products: Product[];
  invoices: SaleInvoice[];
  stockInvoices: StockInvoice[];
  customers: Customer[];
  expenses: Expense[];
  cashTransactions: CashTransaction[];
  dbCashBalance?: number | null;
}

export interface FullReportPdfResult {
  pageCount: number;
  fileName: string;
  summary: FullReportSummaryStats;
}

function loadImageSafe(url?: string): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 2500);
    img.onload = () => {
      window.clearTimeout(timer);
      // Verify the image does not taint canvas before exporting PDF pages
      try {
        const testCanvas = document.createElement('canvas');
        testCanvas.width = 1;
        testCanvas.height = 1;
        const tctx = testCanvas.getContext('2d');
        if (!tctx) return resolve(null);
        tctx.drawImage(img, 0, 0, 1, 1);
        testCanvas.toDataURL('image/png');
        resolve(img);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

function triggerPdfBlobDownload(pdf: jsPDF, fileName: string): void {
  try {
    const blob = pdf.output('blob');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    window.setTimeout(() => {
      try {
        document.body.removeChild(a);
      } catch {
        // ignore
      }
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }, 10000);
  } catch {
    pdf.save(fileName);
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill?: string,
  stroke?: string,
  lineWidth = 1
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 4
): string[] {
  const raw = String(text || '').trim();
  if (!raw) return [''];
  const paragraphs = raw.split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const clean = para.trim();
    if (!clean) continue;
    const words = clean.split(/\s+/);
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current) lines.push(current);
        if (lines.length >= maxLines) break;
        if (ctx.measureText(word).width > maxWidth) {
          let slice = '';
          for (const ch of word) {
            if (ctx.measureText(slice + ch).width > maxWidth && slice) {
              lines.push(slice);
              if (lines.length >= maxLines) break;
              slice = ch;
            } else {
              slice += ch;
            }
          }
          current = slice;
        } else {
          current = word;
        }
      }
      if (lines.length >= maxLines) break;
    }
    if (lines.length < maxLines && current) lines.push(current);
    if (lines.length >= maxLines) break;
  }
  return lines.length > 0 ? lines : [''];
}

function normDate(d?: string, fallback?: string): string {
  const s = String(d || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return toLocalISODate(fallback || new Date().toISOString());
}

export function computeFullReportSummary(input: Omit<FullReportPdfInput, 'lang' | 'shopSettings'>): {
  summary: FullReportSummaryStats;
  todayInvoices: SaleInvoice[];
  monthInvoices: SaleInvoice[];
  monthStockInvoices: StockInvoice[];
  monthExpenses: Expense[];
  monthCashTxs: CashTransaction[];
} {
  const bdNow = getBangladeshNowParts();
  const todayDateBD = bdNow.dateStr;
  const monthStrBD = bdNow.monthStr;

  const isToday = (d: string) => d === todayDateBD;
  const isThisMonth = (d: string) => d.startsWith(monthStrBD);

  const regularExpenses = input.expenses.filter((e) => !isCashTxExpense(e));

  const todayInvoices = input.invoices
    .filter((inv) => isToday(normDate(inv.saleDate, inv.createdAt)))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const monthInvoices = input.invoices
    .filter((inv) => isThisMonth(normDate(inv.saleDate, inv.createdAt)))
    .sort((a, b) => {
      const da = normDate(a.saleDate, a.createdAt);
      const db = normDate(b.saleDate, b.createdAt);
      if (db !== da) return db.localeCompare(da);
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

  const todayStockInvoices = input.stockInvoices.filter((si) =>
    isToday(normDate(si.purchaseDate, si.createdAt))
  );
  const monthStockInvoices = input.stockInvoices
    .filter((si) => isThisMonth(normDate(si.purchaseDate, si.createdAt)))
    .sort((a, b) =>
      normDate(b.purchaseDate, b.createdAt).localeCompare(normDate(a.purchaseDate, a.createdAt))
    );

  const todayExpensesList = regularExpenses.filter((e) =>
    isToday(normDate(e.expenseDate, e.createdAt))
  );
  const monthExpenses = regularExpenses
    .filter((e) => isThisMonth(normDate(e.expenseDate, e.createdAt)))
    .sort((a, b) =>
      normDate(b.expenseDate, b.createdAt).localeCompare(normDate(a.expenseDate, a.createdAt))
    );

  const monthCashTxs = input.cashTransactions
    .filter((tx) => isThisMonth(normDate(tx.date, tx.createdAt)))
    .sort((a, b) => normDate(b.date, b.createdAt).localeCompare(normDate(a.date, a.createdAt)));

  const sumInv = (list: SaleInvoice[], fn: (i: SaleInvoice) => number) =>
    roundMoney(list.reduce((s, i) => s + (Number(fn(i)) || 0), 0));

  const todaySales = sumInv(todayInvoices, (i) => i.grandTotal);
  const todayPaid = sumInv(todayInvoices, (i) => i.paidAmount);
  const todayDue = sumInv(todayInvoices, (i) => i.dueAmount);
  const todayProfit = roundMoney(
    todayInvoices.reduce((s, i) => {
      const pf = getEffectiveSaleProfit(i);
      return s + (pf > 0 ? pf : 0);
    }, 0)
  );
  const todayLoss = roundMoney(
    todayInvoices.reduce((s, i) => {
      const pf = getEffectiveSaleProfit(i);
      return s + (pf < 0 ? Math.abs(pf) : 0);
    }, 0)
  );
  const todayExpenses = roundMoney(
    todayExpensesList.reduce((s, e) => s + (Number(e.amount) || 0), 0)
  );
  const todayPurchases = roundMoney(
    todayStockInvoices.reduce((s, si) => s + (Number(si.totalAmount) || 0), 0)
  );

  const monthSales = sumInv(monthInvoices, (i) => i.grandTotal);
  const monthPaid = sumInv(monthInvoices, (i) => i.paidAmount);
  const monthDue = sumInv(monthInvoices, (i) => i.dueAmount);
  const monthProfit = sumInv(monthInvoices, (i) => getEffectiveSaleProfit(i));
  const monthExpensesTotal = roundMoney(
    monthExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0)
  );
  const monthPurchases = roundMoney(
    monthStockInvoices.reduce((s, si) => s + (Number(si.totalAmount) || 0), 0)
  );

  const overallCash = computeCashBreakdown({
    invoices: input.invoices,
    expenses: input.expenses,
    cashTransactions: input.cashTransactions,
    matchDate: () => true,
    normalizeDate: normDate,
  });
  const dayCash = computeCashBreakdown({
    invoices: input.invoices,
    expenses: input.expenses,
    cashTransactions: input.cashTransactions,
    matchDate: isToday,
    normalizeDate: normDate,
  });
  const currentCash =
    typeof input.dbCashBalance === 'number' && Number.isFinite(input.dbCashBalance)
      ? roundMoney(input.dbCashBalance)
      : overallCash.net;

  const totalCustomerDue = roundMoney(
    input.customers.reduce((s, c) => s + Math.max(0, Number(c.totalDue) || 0), 0)
  );
  const totalStockValue = roundMoney(
    input.products.reduce(
      (s, p) => s + Math.max(0, Number(p.purchasePrice) || 0) * Math.max(0, Number(p.stockQty) || 0),
      0
    )
  );
  const totalStockQty = roundStockQty(
    input.products.reduce((s, p) => s + Math.max(0, Number(p.stockQty) || 0), 0)
  );

  return {
    summary: {
      todayDateBD,
      monthStrBD,
      todaySales,
      todayInvoiceCount: todayInvoices.length,
      todayPaid,
      todayDue,
      todayExpenses,
      todayPurchases,
      todayProfit,
      todayLoss,
      todayDepositOut: dayCash.depositOut,
      currentCash,
      monthSales,
      monthInvoiceCount: monthInvoices.length,
      monthPaid,
      monthDue,
      monthExpenses: monthExpensesTotal,
      monthPurchases,
      monthProfit,
      totalSalesInvoiceCount: input.invoices.length,
      totalStockInvoiceCount: input.stockInvoices.length,
      totalCustomerDue,
      totalStockValue,
      totalStockQty,
    },
    todayInvoices,
    monthInvoices,
    monthStockInvoices,
    monthExpenses,
    monthCashTxs,
  };
}

function createPageCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W * SCALE;
  canvas.height = PAGE_H * SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  ctx.textBaseline = 'top';
  return { canvas, ctx };
}

function formatCashMethodLabel(method: string, type: string, lang: Language): string {
  const m = String(method || 'OTHER').toUpperCase();
  if (type === 'cash_in') return lang === 'bn' ? 'ক্যাশ ইন' : 'Cash In';
  if (type === 'due_collected') return lang === 'bn' ? 'বাকি আদায়' : 'Due Collected';
  if (lang === 'bn') {
    if (m === 'BANK') return 'ব্যাংকে জমা';
    if (m === 'CASH') return 'হাতে জমা';
    if (m === 'BKASH') return 'বিকাশে জমা';
    if (m === 'NAGAD') return 'নগদে জমা';
    if (m === 'ROCKET') return 'রকেটে জমা';
    return 'অন্যান্য জমা';
  }
  return `Deposit (${m})`;
}

export async function downloadFullBusinessReportPdf(
  input: FullReportPdfInput
): Promise<FullReportPdfResult> {
  const { lang, shopSettings, products } = input;
  const isBn = lang === 'bn';
  const fmtNum = (n: number) => (isBn ? toBnDigits(String(n)) : String(n));

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise<void>((resolve) => window.setTimeout(resolve, 2000)),
      ]);
    } catch {
      // proceed even if font check fails
    }
  }

  const { summary, monthInvoices, monthStockInvoices, monthExpenses, monthCashTxs } =
    computeFullReportSummary(input);

  const logoImg = await loadImageSafe(shopSettings.logoUrl);
  const generatedLabel = formatBangladeshDateTime(new Date(), lang);
  const shopName = String(shopSettings.shopName || (isBn ? 'দোকান' : 'Shop')).trim();

  const pages: Array<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> = [];
  let page = createPageCanvas();
  pages.push(page);
  let y = MARGIN;

  const drawContinuationHeader = (ctx: CanvasRenderingContext2D) => {
    drawRoundedRect(ctx, MARGIN, MARGIN, CONTENT_W, 38, 10, '#FDF0F1', '#F0D3D6');
    ctx.fillStyle = '#8C0D18';
    ctx.font = `700 13px ${FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.fillText(
      `${shopName} — ${isBn ? 'সম্পূর্ণ ব্যবসার রিপোর্ট' : 'Full Business Report'}`,
      MARGIN + 14,
      MARGIN + 11
    );
    ctx.fillStyle = '#6B5B5D';
    ctx.font = `600 10.5px ${FONT_FAMILY}`;
    ctx.textAlign = 'right';
    ctx.fillText(generatedLabel, MARGIN + CONTENT_W - 14, MARGIN + 13);
    ctx.textAlign = 'left';
    return MARGIN + 52;
  };

  const startNewPage = () => {
    page = createPageCanvas();
    pages.push(page);
    y = drawContinuationHeader(page.ctx);
  };

  const ensureSpace = (neededH: number, onNewPage?: () => void) => {
    if (y + neededH > BODY_BOTTOM) {
      startNewPage();
      if (onNewPage) onNewPage();
    }
  };

  const drawSectionTitle = (title: string, subtitle?: string) => {
    ensureSpace(34);
    const ctx = page.ctx;
    ctx.fillStyle = '#8C0D18';
    ctx.fillRect(MARGIN, y + 3, 4, 15);
    ctx.fillStyle = '#1F1214';
    ctx.font = `800 14px ${FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.fillText(title, MARGIN + 11, y);
    if (subtitle) {
      ctx.fillStyle = '#7D6669';
      ctx.font = `600 10.5px ${FONT_FAMILY}`;
      ctx.textAlign = 'right';
      ctx.fillText(subtitle, MARGIN + CONTENT_W, y + 3);
      ctx.textAlign = 'left';
    }
    y += 26;
  };

  // --- PAGE 1 HERO HEADER ---
  {
    const ctx = page.ctx;
    const headerH = 108;
    const grad = ctx.createLinearGradient(MARGIN, y, MARGIN + CONTENT_W, y + headerH);
    grad.addColorStop(0, '#5C060E');
    grad.addColorStop(0.55, '#8C0D18');
    grad.addColorStop(1, '#AD2B37');
    drawRoundedRect(ctx, MARGIN, y, CONTENT_W, headerH, 16, undefined);
    ctx.fillStyle = grad;
    ctx.fill();

    // Logo badge
    const logoSize = 56;
    const logoX = MARGIN + 20;
    const logoY = y + (headerH - logoSize) / 2;
    drawRoundedRect(ctx, logoX, logoY, logoSize, logoSize, 14, '#FFFFFF');
    if (logoImg) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2 - 4, 0, Math.PI * 2);
      ctx.clip();
      const ratio = Math.min((logoSize - 8) / logoImg.width, (logoSize - 8) / logoImg.height);
      const dw = logoImg.width * ratio;
      const dh = logoImg.height * ratio;
      ctx.drawImage(logoImg, logoX + (logoSize - dw) / 2, logoY + (logoSize - dh) / 2, dw, dh);
      ctx.restore();
    } else {
      ctx.fillStyle = '#8C0D18';
      ctx.font = `800 26px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.fillText(
        (shopSettings.logoText || shopName.charAt(0) || 'S').slice(0, 2).toUpperCase(),
        logoX + logoSize / 2,
        logoY + 14
      );
      ctx.textAlign = 'left';
    }

    const textX = logoX + logoSize + 16;
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 21px ${FONT_FAMILY}`;
    ctx.fillText(shopName, textX, y + 20);

    const contactLine = [shopSettings.phone, shopSettings.address].filter(Boolean).join('  ·  ');
    if (contactLine) {
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.font = `600 11.5px ${FONT_FAMILY}`;
      ctx.fillText(wrapTextLines(ctx, contactLine, CONTENT_W - 290, 1)[0], textX, y + 50);
    }

    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = `600 10.5px ${FONT_FAMILY}`;
    ctx.fillText(generatedLabel, textX, y + 72);

    // Right pill title
    const badgeW = 195;
    const badgeX = MARGIN + CONTENT_W - badgeW - 18;
    drawRoundedRect(ctx, badgeX, y + 28, badgeW, 52, 12, 'rgba(0,0,0,0.22)', 'rgba(255,255,255,0.22)');
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 13.5px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.fillText(
      isBn ? 'সম্পূর্ণ ব্যবসার রিপোর্ট' : 'Full Business Report',
      badgeX + badgeW / 2,
      y + 39
    );
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `600 10px ${FONT_FAMILY}`;
    ctx.fillText(
      isBn ? 'সর্বশেষ ২৪ ঘণ্টা ও চলতি মাস' : 'Last 24h & Current Month',
      badgeX + badgeW / 2,
      y + 60
    );
    ctx.textAlign = 'left';

    y += headerH + 20;
  }

  // Helper to draw a 4-column KPI card grid
  const drawKpiGrid = (
    cards: Array<{ label: string; value: string; accent?: string; bg?: string; border?: string }>
  ) => {
    const cols = 4;
    const gap = 10;
    const cardW = (CONTENT_W - gap * (cols - 1)) / cols;
    const cardH = 62;
    const rows = Math.ceil(cards.length / cols);
    for (let r = 0; r < rows; r++) {
      ensureSpace(cardH + 10);
      const ctx = page.ctx;
      for (let c = 0; c < cols; c++) {
        const item = cards[r * cols + c];
        if (!item) continue;
        const cx = MARGIN + c * (cardW + gap);
        drawRoundedRect(
          ctx,
          cx,
          y,
          cardW,
          cardH,
          10,
          item.bg || '#FCF9F9',
          item.border || '#EFE3E4'
        );
        ctx.fillStyle = '#6B5B5D';
        ctx.font = `600 10.5px ${FONT_FAMILY}`;
        ctx.textAlign = 'left';
        ctx.fillText(item.label, cx + 11, y + 11);

        ctx.fillStyle = item.accent || '#1F1214';
        ctx.font = `800 15px ${FONT_FAMILY}`;
        ctx.fillText(item.value, cx + 11, y + 31);
      }
      y += cardH + gap;
    }
    y += 6;
  };

  // Generic table renderer with automatic page-by-page overflow & repeated headers
  interface ColDef {
    label: string;
    width: number;
    align?: 'left' | 'right' | 'center';
    maxLines?: number;
  }

  const drawTableHeader = (cols: ColDef[]) => {
    const ctx = page.ctx;
    const h = 28;
    drawRoundedRect(ctx, MARGIN, y, CONTENT_W, h, 6, '#FDE8EA', '#F3CFD3');
    let cx = MARGIN;
    ctx.fillStyle = '#8C0D18';
    ctx.font = `700 10.5px ${FONT_FAMILY}`;
    for (const col of cols) {
      ctx.textAlign = col.align || 'left';
      const tx =
        col.align === 'right'
          ? cx + col.width - 7
          : col.align === 'center'
          ? cx + col.width / 2
          : cx + 7;
      ctx.fillText(col.label, tx, y + 8);
      cx += col.width;
    }
    ctx.textAlign = 'left';
    y += h;
  };

  const drawTable = (
    title: string,
    subtitle: string,
    cols: ColDef[],
    rows: string[][],
    emptyMessage: string,
    footerCells?: string[]
  ) => {
    drawSectionTitle(title, subtitle);
    if (rows.length === 0) {
      ensureSpace(36);
      const ctx = page.ctx;
      drawRoundedRect(ctx, MARGIN, y, CONTENT_W, 30, 8, '#FCF9F9', '#EFE3E4');
      ctx.fillStyle = '#7D6669';
      ctx.font = `600 11px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.fillText(emptyMessage, MARGIN + CONTENT_W / 2, y + 9);
      ctx.textAlign = 'left';
      y += 44;
      return;
    }

    ensureSpace(58);
    drawTableHeader(cols);

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const cells = rows[rIdx];
      const probeCtx = page.ctx;
      probeCtx.font = `600 10px ${FONT_FAMILY}`;
      const wrappedCells = cols.map((col, ci) =>
        wrapTextLines(probeCtx, cells[ci] || '-', col.width - 14, col.maxLines ?? 3)
      );
      const maxLines = Math.max(1, ...wrappedCells.map((l) => l.length));
      const rowH = Math.max(24, maxLines * 14 + 10);

      ensureSpace(rowH, () => drawTableHeader(cols));

      const ctx = page.ctx;
      if (rIdx % 2 === 1) {
        ctx.fillStyle = '#FCF9F9';
        ctx.fillRect(MARGIN, y, CONTENT_W, rowH);
      }
      ctx.strokeStyle = '#EFE3E4';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(MARGIN, y + rowH);
      ctx.lineTo(MARGIN + CONTENT_W, y + rowH);
      ctx.stroke();

      let cx = MARGIN;
      for (let ci = 0; ci < cols.length; ci++) {
        const col = cols[ci];
        const lines = wrappedCells[ci];
        ctx.fillStyle = ci === 0 ? '#8C0D18' : '#1F1214';
        ctx.font = `${ci === 0 || col.align === 'right' ? '700' : '600'} 10px ${FONT_FAMILY}`;
        ctx.textAlign = col.align || 'left';
        const tx =
          col.align === 'right'
            ? cx + col.width - 7
            : col.align === 'center'
            ? cx + col.width / 2
            : cx + 7;
        lines.forEach((ln, li) => {
          ctx.fillText(ln, tx, y + 6 + li * 14);
        });
        cx += col.width;
      }
      ctx.textAlign = 'left';
      y += rowH;
    }

    if (footerCells && footerCells.length === cols.length) {
      ensureSpace(34, () => drawTableHeader(cols));
      const ctx = page.ctx;
      const fh = 30;
      drawRoundedRect(ctx, MARGIN, y + 2, CONTENT_W, fh, 6, '#FDF0F1', '#EED3D5');
      let cx = MARGIN;
      ctx.fillStyle = '#8C0D18';
      ctx.font = `800 10.5px ${FONT_FAMILY}`;
      for (let ci = 0; ci < cols.length; ci++) {
        const col = cols[ci];
        const val = footerCells[ci] || '';
        if (val) {
          ctx.textAlign = col.align || 'left';
          const tx =
            col.align === 'right'
              ? cx + col.width - 7
              : col.align === 'center'
              ? cx + col.width / 2
              : cx + 7;
          ctx.fillText(val, tx, y + 11);
        }
        cx += col.width;
      }
      ctx.textAlign = 'left';
      y += fh + 4;
    }

    y += 18;
  };

  // --- SECTION 1: FULL STOCK PRODUCT LIST (Name, RAM, ROM, Colors + per-color stock, Price, Value) ---
  {
    const inStockProducts = products
      .filter((p) => (Number(p.stockQty) || 0) > 0)
      .sort((a, b) => {
        const valB = (Number(b.purchasePrice) || 0) * (Number(b.stockQty) || 0);
        const valA = (Number(a.purchasePrice) || 0) * (Number(a.stockQty) || 0);
        if (valB !== valA) return valB - valA;
        return String(a.name || '').localeCompare(String(b.name || ''));
      });
    const outOfStockCount = Math.max(0, products.length - inStockProducts.length);
    const listToShow = inStockProducts.length > 0 ? inStockProducts : products;

    const prodCols: ColDef[] = [
      { label: isBn ? 'নং' : 'SL', width: 32, align: 'center' },
      { label: isBn ? 'পণ্যের নাম / র‍্যাম ও রোম' : 'Product / RAM & ROM', width: 210, maxLines: 4 },
      { label: isBn ? 'কালার ও স্টক' : 'Colors & Stock', width: 178, maxLines: 6 },
      { label: isBn ? 'পরিমাণ' : 'Qty', width: 64, align: 'center' },
      { label: isBn ? 'ক্রয় দর' : 'Unit Cost', width: 108, align: 'right' },
      { label: isBn ? 'মোট মূল্য' : 'Total Value', width: 134, align: 'right' },
    ];

    const prodRows = listToShow.map((p, idx) => {
      const parsed = parseProductDisplay(p);
      const specParts = [
        p.brand ? p.brand : '',
        parsed.ramLabel ? `${isBn ? 'র‍্যাম' : 'RAM'}: ${parsed.ramLabel}` : '',
        parsed.romLabel ? `${isBn ? 'রোম' : 'ROM'}: ${parsed.romLabel}` : '',
      ].filter(Boolean);
      const nameCell =
        specParts.length > 0 ? `${parsed.displayName}\n${specParts.join(' · ')}` : parsed.displayName;

      const unitLabel = formatUnitLabel(p.unit, lang);
      const mergedColors = getMergedProductColors(p);
      const colorText =
        mergedColors.length > 0
          ? mergedColors
              .map((clr) => {
                const explicitQty = getColorStockQty(p, clr);
                const cQty =
                  explicitQty !== undefined
                    ? explicitQty
                    : mergedColors.length === 1
                    ? p.stockQty
                    : undefined;
                return cQty !== undefined
                  ? `${clr}: ${formatCount(cQty, lang)} ${unitLabel}`
                  : clr;
              })
              .join(', ')
          : '-';

      const qty = Math.max(0, roundStockQty(Number(p.stockQty) || 0));
      const cost = Math.max(0, roundMoney(Number(p.purchasePrice) || 0));
      const lineTotal = roundMoney(cost * qty);

      return [
        fmtNum(idx + 1),
        nameCell,
        colorText,
        `${formatCount(qty, lang)} ${unitLabel}`,
        formatMoney(cost, lang),
        formatMoney(lineTotal, lang),
      ];
    });

    const subtitleText = isBn
      ? `স্টকে: ${fmtNum(inStockProducts.length)} টি পণ্য · মোট: ${formatCount(summary.totalStockQty, lang)} পিস${
          outOfStockCount > 0 ? ` · স্টক শেষ: ${fmtNum(outOfStockCount)}` : ''
        }`
      : `In Stock: ${inStockProducts.length} items · Total: ${summary.totalStockQty} pcs${
          outOfStockCount > 0 ? ` · Out: ${outOfStockCount}` : ''
        }`;

    drawTable(
      isBn ? 'স্টকের পণ্যের সম্পূর্ণ তালিকা' : 'Stock Product List',
      subtitleText,
      prodCols,
      prodRows,
      isBn ? 'বর্তমানে স্টকে কোনো পণ্য নেই।' : 'No products currently in stock.',
      [
        '',
        isBn
          ? `সর্বমোট (${fmtNum(listToShow.length)} টি পণ্য)`
          : `Grand Total (${listToShow.length} items)`,
        '',
        `${formatCount(summary.totalStockQty, lang)} ${isBn ? 'পিস' : 'pcs'}`,
        '',
        formatMoney(summary.totalStockValue, lang),
      ]
    );
  }

  // --- SECTION 2: TODAY'S DAILY REPORT (Below Product List) ---
  drawSectionTitle(
    isBn ? 'আজকের দৈনিক রিপোর্ট (সর্বশেষ ২৪ ঘণ্টা)' : "Today's Daily Report (Last 24h)",
    isBn ? toBnDigits(summary.todayDateBD) : summary.todayDateBD
  );
  drawKpiGrid([
    {
      label: isBn ? 'আজকের মোট বিক্রি' : "Today's Sales",
      value: formatMoney(summary.todaySales, lang),
      accent: '#8C0D18',
      bg: '#FDF0F1',
      border: '#F0D3D6',
    },
    {
      label: isBn ? 'এখন ক্যাশে আছে' : 'Current Cash',
      value: formatMoney(summary.currentCash, lang),
      accent: '#047857',
      bg: '#ECFDF5',
      border: '#A7F3D0',
    },
    {
      label: isBn ? 'আজকের নগদ আদায়' : "Today's Cash In",
      value: formatMoney(summary.todayPaid, lang),
      accent: '#1F1214',
    },
    {
      label: isBn ? 'আজকের বাকি' : "Today's Due",
      value: formatMoney(summary.todayDue, lang),
      accent: summary.todayDue > 0 ? '#B91C1C' : '#047857',
    },
    {
      label: isBn ? 'আজকের ইনভয়েস সংখ্যা' : "Today's Invoices",
      value: `${fmtNum(summary.todayInvoiceCount)} ${isBn ? 'টি' : ''}`,
    },
    {
      label: isBn ? 'আজকের খরচ' : "Today's Expense",
      value: formatMoney(summary.todayExpenses, lang),
      accent: '#B45309',
    },
    {
      label: isBn ? 'আজকের লাভ / লস' : "Today's Profit",
      value:
        summary.todayLoss > 0 && summary.todayProfit === 0
          ? `-${formatMoney(summary.todayLoss, lang)}`
          : formatMoney(summary.todayProfit - summary.todayLoss, lang),
      accent: summary.todayProfit - summary.todayLoss < 0 ? '#B91C1C' : '#047857',
    },
    {
      label: isBn ? 'আজকের ক্রয় / স্টক' : "Today's Purchase",
      value: formatMoney(summary.todayPurchases, lang),
    },
  ]);

  // --- SECTION 2: THIS MONTH ---
  drawSectionTitle(
    isBn ? 'এই মাসের ও সর্বমোট সারসংক্ষেপ' : 'This Month & Overall Totals',
    isBn ? toBnDigits(summary.monthStrBD) : summary.monthStrBD
  );
  drawKpiGrid([
    {
      label: isBn ? 'এই মাসের মোট বিক্রি' : "Month's Sales",
      value: formatMoney(summary.monthSales, lang),
      accent: '#8C0D18',
      bg: '#FDF0F1',
      border: '#F0D3D6',
    },
    {
      label: isBn ? 'এই মাসের নগদ আদায়' : "Month's Cash",
      value: formatMoney(summary.monthPaid, lang),
      accent: '#047857',
    },
    {
      label: isBn ? 'এই মাসের বাকি' : "Month's Due",
      value: formatMoney(summary.monthDue, lang),
      accent: summary.monthDue > 0 ? '#B91C1C' : '#047857',
    },
    {
      label: isBn ? 'এই মাসের খরচ' : "Month's Expense",
      value: formatMoney(summary.monthExpenses, lang),
      accent: '#B45309',
    },
    {
      label: isBn ? 'এই মাসের মোট ক্রয়' : "Month's Purchase",
      value: formatMoney(summary.monthPurchases, lang),
    },
    {
      label: isBn ? 'এই মাসের লাভ' : "Month's Profit",
      value: formatMoney(summary.monthProfit, lang),
      accent: summary.monthProfit < 0 ? '#B91C1C' : '#047857',
    },
    {
      label: isBn ? 'মোট বিক্রয় ইনভয়েস' : 'Total Sale Invoices',
      value: `${fmtNum(summary.totalSalesInvoiceCount)} ${isBn ? 'টি' : ''}`,
    },
    {
      label: isBn ? 'মোট স্টক ইনভয়েস' : 'Total Stock Invoices',
      value: `${fmtNum(summary.totalStockInvoiceCount)} ${isBn ? 'টি' : ''}`,
    },
  ]);

  // Extra quick strip: All-time customer due & total stock value
  ensureSpace(46);
  {
    const ctx = page.ctx;
    drawRoundedRect(ctx, MARGIN, y, CONTENT_W, 38, 10, '#FAF5F5', '#E8D6D8');
    ctx.font = `700 11.5px ${FONT_FAMILY}`;
    ctx.fillStyle = '#4B393B';
    ctx.textAlign = 'left';
    ctx.fillText(
      `${isBn ? 'সর্বমোট কাস্টমার বাকি:' : 'All-Time Customer Due:'} ${formatMoney(summary.totalCustomerDue, lang)}`,
      MARGIN + 14,
      y + 12
    );
    ctx.textAlign = 'center';
    ctx.fillText(
      `${isBn ? 'আজকের ক্যাশ জমা/উত্তোলন:' : "Today's Deposits:"} ${formatMoney(summary.todayDepositOut, lang)}`,
      MARGIN + CONTENT_W / 2,
      y + 12
    );
    ctx.textAlign = 'right';
    ctx.fillText(
      `${isBn ? 'মোট স্টক মূল্য:' : 'Stock Value:'} ${formatMoney(summary.totalStockValue, lang)} (${formatCount(summary.totalStockQty, lang)})`,
      MARGIN + CONTENT_W - 14,
      y + 12
    );
    ctx.textAlign = 'left';
    y += 54;
  }

  // --- SECTION 4: SALES INVOICES (THIS MONTH, TODAY INCLUDED FIRST) ---
  const saleCols: ColDef[] = [
    { label: isBn ? 'নং' : 'SL', width: 32, align: 'center' },
    { label: isBn ? 'ইনভয়েস নং' : 'Invoice No', width: 84 },
    { label: isBn ? 'তারিখ' : 'Date', width: 72 },
    { label: isBn ? 'কাস্টমার' : 'Customer', width: 108 },
    { label: isBn ? 'পণ্য (বিবরণ)' : 'Items', width: 204 },
    { label: isBn ? 'মোট' : 'Total', width: 76, align: 'right' },
    { label: isBn ? 'নগদ' : 'Paid', width: 75, align: 'right' },
    { label: isBn ? 'বাকি' : 'Due', width: 75, align: 'right' },
  ];

  const saleRows = monthInvoices.map((inv, idx) => {
    const itemsSummary = (inv.items || [])
      .map((it) => {
        const linked = findLinkedProductForItem(it, products);
        const d = extractInvoiceItemDetails(it, linked);
        const meta = [
          d.ramLabel && d.romLabel ? `${d.ramLabel}/${d.romLabel}` : d.ramLabel || d.romLabel,
          d.colorLabel,
        ]
          .filter(Boolean)
          .join(', ');
        return `${d.displayName}${meta ? ` (${meta})` : ''} ×${formatCount(it.qty, lang)} ${formatUnitLabel(it.unit, lang)}`;
      })
      .join(' | ');
    const dStr = normDate(inv.saleDate, inv.createdAt);
    return [
      fmtNum(idx + 1),
      inv.invoiceNo || '-',
      isBn ? toBnDigits(dStr) : dStr,
      inv.customerName || '-',
      itemsSummary || '-',
      formatMoney(inv.grandTotal, lang),
      formatMoney(inv.paidAmount, lang),
      formatMoney(inv.dueAmount, lang),
    ];
  });

  drawTable(
    isBn ? 'বিক্রয় ইনভয়েসসমূহ (চলতি মাস)' : 'Sales Invoices (This Month)',
    isBn
      ? `আজ: ${fmtNum(summary.todayInvoiceCount)} টি · মাস: ${fmtNum(summary.monthInvoiceCount)} টি`
      : `Today: ${summary.todayInvoiceCount} · Month: ${summary.monthInvoiceCount}`,
    saleCols,
    saleRows,
    isBn ? 'এই মাসে কোনো বিক্রয় ইনভয়েস নেই।' : 'No sales invoices recorded this month.'
  );

  // --- SECTION 4: STOCK PURCHASE INVOICES ---
  if (monthStockInvoices.length > 0) {
    const stockCols: ColDef[] = [
      { label: isBn ? 'নং' : 'SL', width: 34, align: 'center' },
      { label: isBn ? 'চালান নং' : 'Invoice No', width: 98 },
      { label: isBn ? 'তারিখ' : 'Date', width: 78 },
      { label: isBn ? 'সাপ্লায়ার' : 'Supplier', width: 140 },
      { label: isBn ? 'পণ্য' : 'Items', width: 196 },
      { label: isBn ? 'মোট' : 'Total', width: 90, align: 'right' },
      { label: isBn ? 'বাকি' : 'Due', width: 90, align: 'right' },
    ];
    const stockRows = monthStockInvoices.map((si, idx) => {
      const dStr = normDate(si.purchaseDate, si.createdAt);
      const itemTxt = (si.items || [])
        .map((it) => `${it.productName} ×${formatCount(it.qty, lang)}`)
        .join(', ');
      return [
        fmtNum(idx + 1),
        si.invoiceNo || '-',
        isBn ? toBnDigits(dStr) : dStr,
        si.supplierName || '-',
        itemTxt || '-',
        formatMoney(si.totalAmount, lang),
        formatMoney(si.dueAmount, lang),
      ];
    });
    drawTable(
      isBn ? 'স্টক ক্রয় ইনভয়েসসমূহ (চলতি মাস)' : 'Stock Purchase Invoices (This Month)',
      isBn ? `মোট ${fmtNum(monthStockInvoices.length)} টি` : `${monthStockInvoices.length} total`,
      stockCols,
      stockRows,
      ''
    );
  }

  // --- SECTION 5: CASH DEPOSITS & FLOW ---
  if (monthCashTxs.length > 0) {
    const cashCols: ColDef[] = [
      { label: isBn ? 'নং' : 'SL', width: 36, align: 'center' },
      { label: isBn ? 'তারিখ' : 'Date', width: 86 },
      { label: isBn ? 'ধরন / মাধ্যম' : 'Type / Method', width: 170 },
      { label: isBn ? 'নোট / অ্যাকাউন্ট' : 'Note / Account', width: 314 },
      { label: isBn ? 'টাকা' : 'Amount', width: 120, align: 'right' },
    ];
    const cashRows = monthCashTxs.map((tx, idx) => {
      const dStr = normDate(tx.date, tx.createdAt);
      const noteTxt = [tx.accountName, tx.accountNumber, tx.note].filter(Boolean).join(' · ') || '-';
      return [
        fmtNum(idx + 1),
        isBn ? toBnDigits(dStr) : dStr,
        formatCashMethodLabel(tx.method, tx.type, lang),
        noteTxt,
        formatMoney(tx.amount, lang),
      ];
    });
    drawTable(
      isBn ? 'ক্যাশ জমা ও লেনদেন (চলতি মাস)' : 'Cash Deposits & Transactions (This Month)',
      isBn ? `মোট ${fmtNum(monthCashTxs.length)} টি` : `${monthCashTxs.length} entries`,
      cashCols,
      cashRows,
      ''
    );
  }

  // --- SECTION 6: EXPENSES ---
  if (monthExpenses.length > 0) {
    const expCols: ColDef[] = [
      { label: isBn ? 'নং' : 'SL', width: 36, align: 'center' },
      { label: isBn ? 'তারিখ' : 'Date', width: 88 },
      { label: isBn ? 'খরচের খাত' : 'Category', width: 160 },
      { label: isBn ? 'বিবরণ' : 'Description', width: 322 },
      { label: isBn ? 'টাকা' : 'Amount', width: 120, align: 'right' },
    ];
    const expRows = monthExpenses.map((ex, idx) => {
      const dStr = normDate(ex.expenseDate, ex.createdAt);
      return [
        fmtNum(idx + 1),
        isBn ? toBnDigits(dStr) : dStr,
        ex.category || '-',
        ex.description || '-',
        formatMoney(ex.amount, lang),
      ];
    });
    drawTable(
      isBn ? 'দৈনিক খরচের তালিকা (চলতি মাস)' : 'Expenses (This Month)',
      isBn ? `মোট: ${formatMoney(summary.monthExpenses, lang)}` : `Total: ${formatMoney(summary.monthExpenses, lang)}`,
      expCols,
      expRows,
      ''
    );
  }

  // --- STAMP FOOTERS & BUILD MULTI-PAGE PDF ---
  const totalPages = pages.length;
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
    compress: true,
  });
  const pdfW = pdf.internal.pageSize.getWidth();
  const pdfH = pdf.internal.pageSize.getHeight();

  pages.forEach((p, idx) => {
    const ctx = p.ctx;
    ctx.strokeStyle = '#EFE3E4';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(MARGIN, PAGE_H - MARGIN - 24);
    ctx.lineTo(MARGIN + CONTENT_W, PAGE_H - MARGIN - 24);
    ctx.stroke();

    ctx.fillStyle = '#7D6669';
    ctx.font = `600 10px ${FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.fillText(shopName, MARGIN, PAGE_H - MARGIN - 16);
    ctx.textAlign = 'center';
    ctx.fillText(
      isBn
        ? `পৃষ্ঠা ${fmtNum(idx + 1)} / ${fmtNum(totalPages)}`
        : `Page ${idx + 1} of ${totalPages}`,
      MARGIN + CONTENT_W / 2,
      PAGE_H - MARGIN - 16
    );
    ctx.textAlign = 'right';
    ctx.fillText(isBn ? 'স্বয়ংক্রিয় পূর্ণাঙ্গ হিসাব রিপোর্ট' : 'Complete Business Report', MARGIN + CONTENT_W, PAGE_H - MARGIN - 16);
    ctx.textAlign = 'left';

    const imgData = p.canvas.toDataURL('image/jpeg', 0.92);
    if (idx > 0) pdf.addPage();
    pdf.addImage(imgData, 'JPEG', 0, 0, pdfW, pdfH);
  });

  const fileName = `full-report-${summary.todayDateBD}.pdf`;
  triggerPdfBlobDownload(pdf, fileName);

  return {
    pageCount: totalPages,
    fileName,
    summary,
  };
}
