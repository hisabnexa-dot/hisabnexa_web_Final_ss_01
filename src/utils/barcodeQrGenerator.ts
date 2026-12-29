import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import { Language, ShopSettings } from '../types';
import { printHtmlDocument } from '../services/printInvoiceService';

export type LabelCodeMode = 'barcode' | 'qr';
export type LabelSheetSize = 'compact' | 'medium' | 'large';

export interface GeneratedCodeBatch {
  id: string;
  mode: LabelCodeMode;
  prefix: string;
  startNumber: number;
  count: number;
  codes: string[];
  createdAt: string;
  showShopName: boolean;
  sheetSize: LabelSheetSize;
}

export interface SheetLayoutSpec {
  id: LabelSheetSize;
  labelBn: string;
  labelEn: string;
  cols: number;
  rows: number;
  perPage: number;
}

export const LABEL_SHEET_LAYOUTS: Record<LabelSheetSize, SheetLayoutSpec> = {
  compact: {
    id: 'compact',
    labelBn: 'ছোট (৪০/পৃষ্ঠা)',
    labelEn: 'Small (40/page)',
    cols: 4,
    rows: 10,
    perPage: 40,
  },
  medium: {
    id: 'medium',
    labelBn: 'মাঝারি (২৪/পৃষ্ঠা)',
    labelEn: 'Medium (24/page)',
    cols: 3,
    rows: 8,
    perPage: 24,
  },
  large: {
    id: 'large',
    labelBn: 'বড় (১০/পৃষ্ঠা)',
    labelEn: 'Large (10/page)',
    cols: 2,
    rows: 5,
    perPage: 10,
  },
};

const SEQ_STORAGE_KEY = 'hisabnexa_label_seq_v1';
const BATCH_HISTORY_KEY = 'hisabnexa_label_batches_v1';

function getUserScopeKey(base: string, userId?: string): string {
  return `${base}_${(userId || 'default').slice(0, 24)}`;
}

export function loadNextSequence(mode: LabelCodeMode, userId?: string): number {
  try {
    const raw = localStorage.getItem(getUserScopeKey(SEQ_STORAGE_KEY, userId));
    if (!raw) return 1;
    const parsed = JSON.parse(raw) as Record<string, number>;
    const val = Number(parsed?.[mode]);
    return Number.isFinite(val) && val >= 1 ? Math.floor(val) : 1;
  } catch {
    return 1;
  }
}

export function saveNextSequence(mode: LabelCodeMode, nextSeq: number, userId?: string): void {
  try {
    const key = getUserScopeKey(SEQ_STORAGE_KEY, userId);
    const raw = localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    parsed[mode] = Math.max(1, Math.floor(nextSeq));
    localStorage.setItem(key, JSON.stringify(parsed));
  } catch {
    // ignore storage errors
  }
}

export function loadBatchHistory(userId?: string): GeneratedCodeBatch[] {
  try {
    const raw = localStorage.getItem(getUserScopeKey(BATCH_HISTORY_KEY, userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 10) : [];
  } catch {
    return [];
  }
}

export function saveBatchHistory(batches: GeneratedCodeBatch[], userId?: string): void {
  try {
    const trimmed = batches.slice(0, 10);
    localStorage.setItem(getUserScopeKey(BATCH_HISTORY_KEY, userId), JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}

export function sanitizeCodePrefix(raw: string, mode: LabelCodeMode): string {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 8);
  return cleaned || (mode === 'barcode' ? 'HN' : 'QR');
}

export function generateUniqueCodeBatch(opts: {
  mode: LabelCodeMode;
  prefix: string;
  startNumber: number;
  count: number;
  existingCodes: Set<string>;
}): { codes: string[]; nextStartNumber: number; cleanPrefix: string } {
  const cleanPrefix = sanitizeCodePrefix(opts.prefix, opts.mode);
  const yearTag = String(new Date().getFullYear()).slice(-2);
  const safeCount = Math.min(1000, Math.max(1, Math.floor(opts.count) || 1));
  let seq = Math.max(1, Math.floor(opts.startNumber) || 1);
  const used = new Set<string>(
    Array.from(opts.existingCodes).map((c) => c.trim().toLowerCase())
  );
  const codes: string[] = [];

  while (codes.length < safeCount) {
    const padded = String(seq).padStart(5, '0');
    const candidate = `${cleanPrefix}${yearTag}${padded}`;
    seq += 1;
    const low = candidate.toLowerCase();
    if (used.has(low)) continue;
    used.add(low);
    codes.push(candidate);
  }

  return { codes, nextStartNumber: seq, cleanPrefix };
}

export async function renderCodeDataUrl(
  code: string,
  mode: LabelCodeMode
): Promise<string> {
  if (mode === 'qr') {
    return QRCode.toDataURL(code, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 220,
      color: { dark: '#111111', light: '#FFFFFF' },
    });
  }

  const canvas = document.createElement('canvas');
  JsBarcode(canvas, code, {
    format: 'CODE128',
    displayValue: false,
    width: 2.1,
    height: 64,
    margin: 6,
    background: '#FFFFFF',
    lineColor: '#111111',
  });
  return canvas.toDataURL('image/png');
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function buildLabelSheetPdfBlob(opts: {
  codes: string[];
  mode: LabelCodeMode;
  sheetSize: LabelSheetSize;
  shopName?: string;
  showShopName?: boolean;
  onProgress?: (done: number, total: number) => void;
}): Promise<Blob> {
  const layout = LABEL_SHEET_LAYOUTS[opts.sheetSize] || LABEL_SHEET_LAYOUTS.medium;
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const marginX = 8;
  const marginY = 8;
  const gapX = 2.5;
  const gapY = 2.5;
  const usableW = pageW - marginX * 2 - gapX * (layout.cols - 1);
  const usableH = pageH - marginY * 2 - gapY * (layout.rows - 1);
  const cellW = usableW / layout.cols;
  const cellH = usableH / layout.rows;
  const total = opts.codes.length;
  const showShop = Boolean(opts.showShopName && opts.shopName?.trim());
  const cleanShop = showShop ? String(opts.shopName || '').trim().slice(0, 26) : '';
  const safeShopIsAscii = /^[\x20-\x7E]+$/.test(cleanShop);

  for (let i = 0; i < total; i++) {
    if (i > 0 && i % layout.perPage === 0) {
      pdf.addPage();
    }
    const idxOnPage = i % layout.perPage;
    const col = idxOnPage % layout.cols;
    const row = Math.floor(idxOnPage / layout.cols);
    const x = marginX + col * (cellW + gapX);
    const y = marginY + row * (cellH + gapY);

    pdf.setDrawColor(215, 200, 202);
    pdf.setLineWidth(0.2);
    pdf.setLineDashPattern([1, 1], 0);
    pdf.roundedRect(x, y, cellW, cellH, 1.2, 1.2);
    pdf.setLineDashPattern([], 0);

    const code = opts.codes[i];
    const dataUrl = await renderCodeDataUrl(code, opts.mode);

    const topPad = safeShopIsAscii && showShop ? 4.4 : 1.8;
    const bottomPad = layout.id === 'compact' ? 3.8 : 4.8;
    const innerW = cellW - 3.6;
    const innerH = Math.max(8, cellH - topPad - bottomPad);

    if (safeShopIsAscii && showShop) {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(layout.id === 'compact' ? 5.5 : 6.8);
      pdf.setTextColor(140, 13, 24);
      pdf.text(cleanShop, x + cellW / 2, y + 3.1, { align: 'center' });
    }

    if (opts.mode === 'qr') {
      const side = Math.min(innerW, innerH);
      pdf.addImage(
        dataUrl,
        'PNG',
        x + (cellW - side) / 2,
        y + topPad + (innerH - side) / 2,
        side,
        side
      );
    } else {
      const barH = Math.min(innerH, layout.id === 'compact' ? 14 : layout.id === 'medium' ? 20 : 28);
      pdf.addImage(
        dataUrl,
        'PNG',
        x + 1.8,
        y + topPad + (innerH - barH) / 2,
        innerW,
        barH
      );
    }

    pdf.setFont('courier', 'bold');
    pdf.setFontSize(layout.id === 'compact' ? 6.2 : layout.id === 'medium' ? 7.5 : 9);
    pdf.setTextColor(25, 18, 20);
    pdf.text(code, x + cellW / 2, y + cellH - 1.5, { align: 'center' });

    if (opts.onProgress && (i % 10 === 0 || i === total - 1)) {
      opts.onProgress(i + 1, total);
      // Yield briefly to keep UI responsive when rendering 300-500 codes
      await new Promise((r) => window.setTimeout(r, 0));
    }
  }

  return pdf.output('blob');
}

export function renderQrSvgMarkup(code: string): string {
  const qr = QRCode.create(code, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const data = qr.modules.data;
  const margin = 1;
  const total = size + margin * 2;
  let pathD = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (data[r * size + c]) {
        pathD += `M${c + margin},${r + margin}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges" class="hn-qr-svg" aria-label="${escapeHtml(code)}"><rect width="${total}" height="${total}" fill="#FFFFFF"/><path d="${pathD}" fill="#111111"/></svg>`;
}

function renderBarcodeSvgMarkup(code: string): string {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  JsBarcode(svg, code, {
    format: 'CODE128',
    displayValue: false,
    width: 1.9,
    height: 56,
    margin: 4,
    background: '#FFFFFF',
    lineColor: '#111111',
  });
  const rawW = parseFloat(svg.getAttribute('width') || '0');
  const rawH = parseFloat(svg.getAttribute('height') || '0');
  if (!svg.getAttribute('viewBox') && rawW > 0 && rawH > 0) {
    svg.setAttribute('viewBox', `0 0 ${rawW} ${rawH}`);
  }
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('class', 'hn-bar-svg');
  svg.removeAttribute('width');
  svg.removeAttribute('height');
  svg.setAttribute('aria-label', code);
  return svg.outerHTML;
}

export function renderCodeSvgMarkup(code: string, mode: LabelCodeMode): string {
  return mode === 'qr' ? renderQrSvgMarkup(code) : renderBarcodeSvgMarkup(code);
}

export function printLabelSheetNow(opts: {
  codes: string[];
  mode: LabelCodeMode;
  sheetSize: LabelSheetSize;
  shopSettings: ShopSettings;
  displayLang: Language;
  showShopName?: boolean;
  onDownloadPdf?: () => Promise<void> | void;
}): boolean {
  const layout = LABEL_SHEET_LAYOUTS[opts.sheetSize] || LABEL_SHEET_LAYOUTS.medium;
  const total = opts.codes.length;
  const shopNameText = String(opts.shopSettings.shopName || '').trim();
  const showShop = Boolean(opts.showShopName && shopNameText);
  const shopHtml = showShop ? `<div class="hn-lbl-shop">${escapeHtml(shopNameText)}</div>` : '';

  const pageChunks: string[][] = [];
  for (let i = 0; i < total; i += layout.perPage) {
    pageChunks.push(opts.codes.slice(i, i + layout.perPage));
  }

  const pageHtmlParts = pageChunks.map((chunk) => {
    const cells = chunk
      .map((code) => {
        const svgMarkup = renderCodeSvgMarkup(code, opts.mode);
        return `<div class="hn-lbl-cell">
          ${shopHtml}
          <div class="hn-lbl-code-wrap">${svgMarkup}</div>
          <div class="hn-lbl-code-text">${escapeHtml(code)}</div>
        </div>`;
      })
      .join('');
    return `<div class="hn-lbl-page">${cells}</div>`;
  });

  const cellHeightMm = (296.5 - 16 - (layout.rows - 1) * 2.5) / layout.rows;
  const title = `${opts.mode === 'qr' ? 'QR-Codes' : 'Barcodes'}-${total}`;

  const styles = `
    @page { size: A4; margin: 0; }
    #hn-print-root, #hn-print-root * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    #hn-print-root .hn-print-wrap {
      margin: 0;
      padding: 0;
      font-family: 'Plus Jakarta Sans', 'Hind Siliguri', Arial, sans-serif;
    }
    #hn-print-root .hn-lbl-page {
      width: 210mm;
      height: 296.5mm;
      padding: 8mm;
      margin: 0 auto 18px;
      background: #FFFFFF;
      box-shadow: 0 2px 16px rgba(0, 0, 0, 0.12);
      display: grid;
      grid-template-columns: repeat(${layout.cols}, minmax(0, 1fr));
      grid-template-rows: repeat(${layout.rows}, ${cellHeightMm.toFixed(2)}mm);
      gap: 2.5mm;
      page-break-after: always;
      break-after: page;
    }
    #hn-print-root .hn-lbl-page:last-child {
      margin-bottom: 0;
      page-break-after: auto;
      break-after: auto;
    }
    #hn-print-root .hn-lbl-cell {
      border: 0.6pt dashed #cab8ba;
      border-radius: 2mm;
      padding: 1.4mm 1.8mm;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-between;
      overflow: hidden;
      background: #FFFFFF;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    #hn-print-root .hn-lbl-shop {
      font-size: ${layout.id === 'compact' ? '6pt' : layout.id === 'medium' ? '7.2pt' : '8.5pt'};
      font-weight: 700;
      color: #8C0D18;
      line-height: 1.1;
      max-width: 100%;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    #hn-print-root .hn-lbl-code-wrap {
      flex: 1;
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 0;
      overflow: hidden;
      padding: 0.6mm 0;
    }
    #hn-print-root .hn-bar-svg {
      width: 100%;
      height: 100%;
      max-width: 100%;
      max-height: 100%;
      display: block;
    }
    #hn-print-root .hn-qr-svg {
      height: 100%;
      width: auto;
      max-width: 100%;
      max-height: 100%;
      aspect-ratio: 1 / 1;
      display: block;
    }
    #hn-print-root .hn-lbl-code-text {
      font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: ${layout.id === 'compact' ? '6.5pt' : layout.id === 'medium' ? '8pt' : '9.5pt'};
      font-weight: 700;
      letter-spacing: 0.4px;
      color: #111111;
      line-height: 1.1;
      white-space: nowrap;
    }
    @media print {
      #hn-print-root .hn-lbl-page {
        margin: 0 !important;
        box-shadow: none !important;
        border: none !important;
      }
    }
  `;

  return printHtmlDocument(title, styles, pageHtmlParts.join(''), {
    kind: 'labels',
    shopSettings: opts.shopSettings,
    displayLang: opts.displayLang,
    onDownloadPdf: opts.onDownloadPdf,
  });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
