import React, { useEffect, useMemo, useState } from 'react';
import { X, Download, Printer, Share2, MessageCircle, Check, Loader2, Eye, EyeOff, Palette } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Language, Product, SaleInvoice, ShopSettings } from '../types';
import {
  formatCount,
  formatMoney,
  formatUnitLabel,
  getInvoiceProductSummary,
  roundStockQty,
  toBnDigits,
} from '../data/translations';
import { downloadSaleInvoicePdf } from '../services/pdfInvoiceService';
import {
  InvoicePrintFormat,
  extractItemImei,
  extractWarrantyText,
  formatInvoiceDateTime,
  formatPaymentMethodLabel,
  formatPlainReceiptNum,
  formatReceiptQty,
  printSaleInvoice,
} from '../services/printInvoiceService';
import {
  extractInvoiceItemDetails,
  findLinkedProductForItem,
  getColorSwatchClass,
  splitColorValues,
} from '../utils/productDisplay';
import {
  INVOICE_DESIGNS,
  InvoiceDesignId,
  buildInvoiceQrPayload,
  getInvoiceDesign,
  getSavedInvoiceDesign,
  saveInvoiceDesign,
} from '../utils/invoiceDesigns';

interface InvoiceModalProps {
  invoice: SaleInvoice | null;
  products?: Product[];
  onClose: () => void;
  shopSettings: ShopSettings;
  lang: Language;
  isOwner?: boolean;
  autoPrint?: boolean;
  onAutoPrintHandled?: () => void;
  initialFormat?: InvoicePrintFormat;
  previousDue?: number;
  sellerPhone?: string;
}

const FORMAT_OPTIONS: { id: InvoicePrintFormat; bn: string; en: string }[] = [
  { id: '80mm', bn: 'রসিদ (৮০মিমি)', en: 'Receipt (80mm)' },
  { id: '58mm', bn: 'ছোট (৫৮মিমি)', en: 'POS (58mm)' },
  { id: 'a4', bn: 'A4 ইনভয়েস', en: 'A4 Invoice' },
  { id: 'a5', bn: 'A5 ইনভয়েস', en: 'A5 Invoice' },
];

export const InvoiceModal: React.FC<InvoiceModalProps> = ({
  invoice,
  products = [],
  onClose,
  shopSettings,
  lang,
  isOwner = false,
  autoPrint = false,
  onAutoPrintHandled,
  initialFormat = '80mm',
  previousDue = 0,
  sellerPhone,
}) => {
  const [printFormat, setPrintFormat] = useState<InvoicePrintFormat>(initialFormat);
  const [selectedDesignId, setSelectedDesignId] = useState<InvoiceDesignId>(() =>
    getSavedInvoiceDesign()
  );
  const [showCostProfit, setShowCostProfit] = useState(false);
  const [copied, setCopied] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  useEffect(() => {
    setPrintFormat(initialFormat);
  }, [initialFormat, invoice?.id]);

  useEffect(() => {
    const onDesignChange = (e: Event) => {
      const next = (e as CustomEvent<InvoiceDesignId>).detail;
      if (next) setSelectedDesignId(next);
    };
    window.addEventListener('hn-invoice-design-changed', onDesignChange);
    return () => window.removeEventListener('hn-invoice-design-changed', onDesignChange);
  }, []);

  const design = useMemo(() => getInvoiceDesign(selectedDesignId), [selectedDesignId]);
  const effectiveSellerPhone = String(sellerPhone || shopSettings.phone || '').trim();
  const safePrevDue = Math.max(0, Number(previousDue) || 0);

  const handleChangeDesign = (nextId: InvoiceDesignId) => {
    setSelectedDesignId(nextId);
    saveInvoiceDesign(nextId);
    window.dispatchEvent(new CustomEvent('hn-invoice-design-changed', { detail: nextId }));
  };

  const handlePrintWithFormat = (targetFmt: InvoicePrintFormat) => {
    if (!invoice) return;
    printSaleInvoice(invoice, shopSettings, lang, targetFmt, products, {
      previousDue: safePrevDue,
      sellerPhone: effectiveSellerPhone,
      designId: selectedDesignId,
    });
  };

  const handlePrint = () => {
    handlePrintWithFormat(printFormat);
  };

  useEffect(() => {
    if (!invoice || !autoPrint) return;
    const timer = window.setTimeout(() => {
      printSaleInvoice(invoice, shopSettings, lang, printFormat, products, {
        previousDue: safePrevDue,
        sellerPhone: effectiveSellerPhone,
        designId: selectedDesignId,
      });
      onAutoPrintHandled?.();
    }, 180);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoice, autoPrint, onAutoPrintHandled]);

  if (!invoice) return null;

  const isEn = lang === 'en';
  const displayLang: Language = lang;
  const totalQty = roundStockQty(invoice.items.reduce((s, it) => s + Number(it.qty || 0), 0));
  const currentDue = Math.max(0, Number(invoice.dueAmount || 0));
  const totalCombinedDue = safePrevDue + currentDue;
  const formattedDateTime = formatInvoiceDateTime(invoice, displayLang);
  const paymentLabel = formatPaymentMethodLabel(invoice.paymentMethod, displayLang);
  const qrPayload = buildInvoiceQrPayload(invoice, shopSettings);

  const handleDownloadPdf = async () => {
    if (downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await downloadSaleInvoicePdf(invoice, shopSettings, displayLang, products);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const findLinkedProduct = (item: SaleInvoice['items'][number]) =>
    findLinkedProductForItem(item, products);

  const formatSpecSubtext = (details: ReturnType<typeof extractInvoiceItemDetails>, isEnMode: boolean) =>
    [
      details.ramLabel ? `${isEnMode ? 'RAM' : 'র‍্যাম'}: ${details.ramLabel}` : '',
      details.romLabel ? `${isEnMode ? 'ROM' : 'রোম'}: ${details.romLabel}` : '',
      details.colorLabel ? `${isEnMode ? 'Color' : 'কালার'}: ${details.colorLabel}` : '',
      ...details.extraMeta,
    ]
      .filter(Boolean)
      .join(' · ');

  const whatsappText = encodeURIComponent(
    `*${shopSettings.shopName}*\n` +
      (effectiveSellerPhone ? `Seller: ${effectiveSellerPhone}\n` : '') +
      `Invoice: ${invoice.invoiceNo}\n` +
      `Date: ${formatInvoiceDateTime(invoice, 'en')}\n` +
      `Customer: ${invoice.customerName} (${invoice.customerPhone || '-'})\n` +
      `Items:\n` +
      invoice.items
        .map((it, i) => {
          const prod = findLinkedProduct(it);
          const d = extractInvoiceItemDetails(it, prod);
          const spec = formatSpecSubtext(d, true);
          const imei = extractItemImei(it, prod);
          const warr = extractWarrantyText(it, prod, invoice, 'en');
          const extras = [imei ? `IMEI: ${imei}` : '', warr].filter(Boolean).join(', ');
          return `${i + 1}. ${d.displayName}${spec ? ` (${spec})` : ''} x${it.qty} ${formatUnitLabel(it.unit, 'en')} = ৳${it.totalPrice.toLocaleString()}${extras ? `\n   ${extras}` : ''}`;
        })
        .join('\n') +
      `\nGrand Total: ৳${invoice.grandTotal.toLocaleString()}\n` +
      `Paid (${formatPaymentMethodLabel(invoice.paymentMethod, 'en')}): ৳${invoice.paidAmount.toLocaleString()}\n` +
      `Previous Due: ৳${safePrevDue.toLocaleString()} | This Sale Due: ৳${currentDue.toLocaleString()}\n` +
      `Total Due: ৳${totalCombinedDue.toLocaleString()}`
  );

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(decodeURIComponent(whatsappText));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const printButtonLabel =
    printFormat === '58mm'
      ? isEn
        ? 'Print POS (58mm)'
        : 'ছোট প্রিন্ট (58mm)'
      : printFormat === '80mm'
      ? isEn
        ? 'Print Receipt (80mm)'
        : 'ছোট প্রিন্ট (80mm)'
      : printFormat === 'a5'
      ? isEn
        ? 'Print (A5)'
        : 'প্রিন্ট (A5)'
      : isEn
      ? 'Print (A4)'
      : 'প্রিন্ট (A4)';

  const custPhoneDisplay = invoice.customerPhone
    ? isEn
      ? invoice.customerPhone
      : toBnDigits(invoice.customerPhone)
    : '';
  const receiptCustomerLine = custPhoneDisplay
    ? `${invoice.customerName} (${custPhoneDisplay})`
    : invoice.customerName;

  const sheetBorderRadius =
    design.rounded === 'none'
      ? 0
      : design.rounded === 'lg'
      ? 10
      : design.rounded === '2xl'
      ? 18
      : 14;

  const isThermal = printFormat === '80mm' || printFormat === '58mm';
  const isDarkBanner = design.headerLayout === 'dark-banner';
  const isBoldHeader = design.headerLayout === 'bold-header';
  const isClassicCentered = design.headerLayout === 'classic-centered';
  const isLuxury = design.headerLayout === 'luxury-frame';
  const isSwiss = design.headerLayout === 'swiss-grid';
  const isLeftAccent = design.headerLayout === 'left-accent';
  const isRibbonStamp = design.headerLayout === 'ribbon-stamp';
  const isSplitCard = design.headerLayout === 'split-card';
  const isPastel = design.headerLayout === 'pastel-ticket';
  const isBannerHeader = isDarkBanner || isBoldHeader;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex flex-col overflow-y-auto print-only-container">
      {/* Top App Bar (Hidden on Print) */}
      <div className="no-print bg-[#52050B] text-white px-4 sm:px-6 py-3 flex items-center justify-between gap-3 sticky top-0 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <div className="min-w-0">
            {(() => {
              const summary = getInvoiceProductSummary(invoice, lang);
              return (
                <>
                  <div className="text-sm sm:text-base font-bold truncate">
                    {summary.title}
                    {summary.extraCount > 0
                      ? ` +${formatCount(summary.extraCount, lang)}`
                      : ''}
                  </div>
                  <div className="text-[11px] text-white/75 font-mono-num truncate">
                    {invoice.invoiceNo} · {lang === 'bn' ? 'ক্যাশ মেমো / ইনভয়েস' : 'Cash Memo / Invoice'}
                  </div>
                </>
              );
            })()}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloadingPdf}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
            title={lang === 'bn' ? 'PDF ডাউনলোড' : 'Download PDF'}
          >
            {downloadingPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">PDF</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="p-2 rounded-full bg-amber-300 text-[#1F1214] hover:bg-amber-200 cursor-pointer"
            title={printButtonLabel}
          >
            <Printer className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer ml-1"
            aria-label={lang === 'bn' ? 'বন্ধ করুন' : 'Close invoice'}
            title={lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Paper Container */}
      <div className="print-paper-wrap flex-1 py-5 px-3 sm:px-6 flex flex-col items-center">
        {/* 3-Format Selector Bar + Live Design Picker for A4/A5 */}
        <div className="no-print flex flex-wrap items-center justify-center gap-2 mb-5">
          {FORMAT_OPTIONS.map((opt) => {
            const active = printFormat === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPrintFormat(opt.id)}
                className={`px-4 sm:px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold border transition-all cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#8C0D18] text-white border-[#8C0D18] shadow-sm'
                    : 'bg-white text-[#1F1214] border-[#E0D4D6] hover:bg-[#FDF0F1] hover:border-[#8C0D18]/40'
                }`}
              >
                {isEn ? opt.en : opt.bn}
              </button>
            );
          })}

          {!isThermal && (
            <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#E0D4D6] text-xs font-bold text-[#1F1214] cursor-pointer">
              <Palette className="w-3.5 h-3.5 shrink-0" style={{ color: design.primary }} />
              <select
                value={selectedDesignId}
                onChange={(e) => handleChangeDesign(e.target.value as InvoiceDesignId)}
                className="bg-transparent focus:outline-none cursor-pointer text-xs font-bold"
                aria-label={isEn ? 'Invoice Design' : 'ইনভয়েস ডিজাইন'}
              >
                {INVOICE_DESIGNS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {isEn ? d.nameEn : d.nameBn}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* --- 80mm / 58mm THERMAL RECEIPT PREVIEW --- */}
        {isThermal ? (
          <div
            className={`print-invoice-sheet bg-white w-full ${
              printFormat === '58mm' ? 'max-w-[260px] px-3.5 py-4 text-[11px]' : 'max-w-[340px] px-5 py-6 text-[12.5px]'
            } shadow-2xl border border-[#DFD8D9] text-[#111111] font-sans leading-relaxed`}
          >
            <h3
              className={`text-center ${
                printFormat === '58mm' ? 'text-[17px]' : 'text-[22px]'
              } font-extrabold text-black leading-tight mb-2 break-words`}
            >
              {shopSettings.shopName}
            </h3>
            {shopSettings.address && (
              <p className="text-center text-[11px] text-[#333333] -mt-1 mb-2">
                {shopSettings.address}
              </p>
            )}

            <div className="border-t border-dashed border-[#222222] my-2" />

            <div className="flex items-start justify-between gap-2 text-[12.5px] tabular-nums">
              <span className="font-bold whitespace-nowrap">{invoice.invoiceNo}</span>
              <span className="text-right text-[11.5px] whitespace-nowrap">{formattedDateTime}</span>
            </div>
            <div className="text-[12.5px] text-[#111111] mt-0.5">
              {isEn ? 'Customer' : 'কাস্টমার'}: {receiptCustomerLine}
            </div>
            {effectiveSellerPhone && (
              <div className="text-[12.5px] text-[#111111] mt-0.5 font-mono-num">
                {isEn ? 'Seller' : 'বিক্রেতা'}: {effectiveSellerPhone}
              </div>
            )}

            <div className="border-t border-dashed border-[#222222] my-2.5" />

            <div className="space-y-2">
              {invoice.items.map((it) => {
                const linkedProduct = findLinkedProduct(it);
                const details = extractInvoiceItemDetails(it, linkedProduct);
                const imei = extractItemImei(it, linkedProduct);
                const warranty = extractWarrantyText(it, linkedProduct, invoice, displayLang);
                const specLine = [details.ramLabel, details.romLabel, details.colorLabel]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <div key={it.id} className="text-[12.5px]">
                    <div className="font-bold text-black leading-snug">{details.displayName}</div>
                    <div className="flex items-center justify-between gap-2 tabular-nums">
                      <span>
                        {formatReceiptQty(it.qty, displayLang)} × {formatPlainReceiptNum(it.unitPrice, displayLang)}
                      </span>
                      <span>{formatPlainReceiptNum(it.totalPrice, displayLang)}</span>
                    </div>
                    {specLine && (
                      <div className="text-[11px] text-[#333333] leading-snug">{specLine}</div>
                    )}
                    {imei && (
                      <div className="text-[11px] text-[#222222] leading-snug font-mono-num">
                        IMEI: {imei}
                      </div>
                    )}
                    {warranty && (
                      <div className="text-[11px] text-[#222222] leading-snug">{warranty}</div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="border-t border-dashed border-[#222222] my-2.5" />

            <div className="flex items-center justify-between text-[13px] tabular-nums">
              <span>{isEn ? 'Subtotal' : 'মোট'}</span>
              <span>{formatPlainReceiptNum(invoice.subtotal, displayLang)}</span>
            </div>
            {invoice.discount > 0 && (
              <div className="flex items-center justify-between text-[13px] tabular-nums mt-0.5">
                <span>{isEn ? 'Discount' : 'ডিসকাউন্ট'}</span>
                <span>-{formatPlainReceiptNum(invoice.discount, displayLang)}</span>
              </div>
            )}

            <div className="border-t border-[#111111] my-2" />

            <div className="flex items-center justify-between text-[18px] font-extrabold text-black tabular-nums">
              <span>{isEn ? 'Total' : 'সর্বমোট'}</span>
              <span>৳ {formatPlainReceiptNum(invoice.grandTotal, displayLang)}</span>
            </div>

            <div className="border-t border-[#111111] my-2" />

            <div className="flex items-center justify-between text-[13px] tabular-nums">
              <span>{paymentLabel}</span>
              <span>{formatPlainReceiptNum(invoice.paidAmount, displayLang)}</span>
            </div>

            <div className="border-t border-dashed border-[#222222] my-2.5" />

            <div className="space-y-0.5 text-[12.5px] tabular-nums">
              <div className="flex items-center justify-between">
                <span>{isEn ? 'Previous Due' : 'আগের বাকি'}</span>
                <span>{formatPlainReceiptNum(safePrevDue, displayLang)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>{isEn ? 'This Sale Due' : 'এই বিক্রির বাকি'}</span>
                <span>{formatPlainReceiptNum(currentDue, displayLang)}</span>
              </div>
              <div className="flex items-center justify-between font-extrabold text-black pt-0.5">
                <span>{isEn ? 'Total Due (Prev + Now)' : 'সর্বমোট বাকি (আগের + এখনকার)'}</span>
                <span>{formatPlainReceiptNum(totalCombinedDue, displayLang)}</span>
              </div>
            </div>

            <div className="border-t border-dashed border-[#222222] my-2.5" />

            <div className="flex flex-col items-center justify-center pt-1 pb-1">
              <QRCodeSVG value={qrPayload} size={78} level="M" includeMargin={false} />
              <span className="text-[10px] text-[#444444] font-mono-num mt-1">
                {invoice.invoiceNo}
              </span>
            </div>

            <div className="text-center text-[12.5px] font-bold text-[#111111] pt-1">
              {isEn ? 'Thank you, visit again!' : 'ধন্যবাদ, আবার আসবেন!'}
            </div>
            <div className="text-center text-[11px] text-[#333333] mt-1">
              Powered by HisabNexa
            </div>
          </div>
        ) : (
          /* --- A4 / A5 DESIGNED INVOICE PREVIEW WITH QR CODE --- */
          <div
            className={`print-invoice-sheet bg-white w-full ${
              printFormat === 'a4' ? 'max-w-[794px]' : 'max-w-[560px]'
            } shadow-2xl overflow-hidden flex flex-col justify-between ${
              isPastel ? 'p-3 sm:p-4' : isLuxury ? 'p-1.5 border-2' : ''
            }`}
            style={{
              backgroundColor: isPastel ? design.softBg : '#FFFFFF',
              borderColor: isLuxury ? design.primaryDark : design.tableBorder,
              borderRadius: isPastel ? 20 : isLuxury ? 8 : sheetBorderRadius,
              borderWidth: isPastel ? 1 : isLuxury ? 2 : 1,
              borderStyle: 'solid',
            }}
          >
            <div
              className="bg-white overflow-hidden flex flex-col justify-between flex-1"
              style={{
                borderRadius: isPastel ? 14 : isLuxury ? 4 : sheetBorderRadius,
                border: isLuxury
                  ? `1.5px solid ${design.accent}`
                  : isPastel
                  ? `1.5px dashed ${design.tableBorder}`
                  : isSwiss
                  ? `2px solid ${design.primary}`
                  : 'none',
                borderLeft: isLeftAccent ? `8px solid ${design.primary}` : undefined,
              }}
            >
              {isRibbonStamp && <div className="h-2.5 w-full" style={{ backgroundColor: design.primary }} />}
              {/* Optional full-width dark/bold banner header */}
              {isBannerHeader && (
                <div
                  className={`${
                    printFormat === 'a5' ? 'px-4 py-3.5' : 'px-7 py-5'
                  } flex items-center justify-between gap-4`}
                  style={{
                    backgroundColor: isDarkBanner ? design.primaryDark : design.primary,
                    borderBottom: isDarkBanner ? `4px solid ${design.accent}` : undefined,
                    color: '#FFFFFF',
                  }}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className={`${
                        printFormat === 'a5' ? 'w-11 h-11' : 'w-14 h-14'
                      } rounded-xl border border-white/25 bg-white flex items-center justify-center shrink-0 overflow-hidden`}
                    >
                      <img
                        src={shopSettings.logoUrl || '/assets/aistudio/Dark_Red_Smartphone_Orbit_Icon_11ca62de.png'}
                        alt={shopSettings.shopName || 'HisabNexa'}
                        className="w-full h-full object-cover scale-[1.04]"
                      />
                    </div>
                    <div className="min-w-0">
                      <h3
                        className={`${
                          printFormat === 'a5' ? 'text-lg' : 'text-xl'
                        } font-extrabold text-white truncate`}
                      >
                        {shopSettings.shopName}
                      </h3>
                      <div className="text-xs sm:text-sm text-white/80 font-mono-num">
                        {isEn ? `Ph: ${shopSettings.phone}` : shopSettings.phone}
                        {shopSettings.address ? ` · ${shopSettings.address}` : ''}
                      </div>
                    </div>
                  </div>
                  <span
                    className="px-3 py-1 text-[11px] font-bold shrink-0 border"
                    style={{
                      backgroundColor: design.badgeBg,
                      color: design.badgeText,
                      borderColor: design.badgeBorder,
                      borderRadius: design.rounded === 'none' ? 2 : 999,
                    }}
                  >
                    {printFormat === 'a5'
                      ? isEn
                        ? 'A5 INVOICE'
                        : 'A5 ইনভয়েস'
                      : isEn
                      ? 'A4 INVOICE'
                      : 'A4 ইনভয়েস'}
                  </span>
                </div>
              )}

              <div className={printFormat === 'a5' ? 'p-4 sm:p-5 space-y-4' : 'p-5 sm:p-7 space-y-5'}>
                {/* Standard / Distinct Layout Headers */}
                {!isBannerHeader && (
                  isClassicCentered ? (
                    <div
                      className="text-center pb-4 border-b-4 border-double space-y-1.5"
                      style={{ borderColor: design.primary }}
                    >
                      <div
                        className="w-12 h-12 rounded-xl border bg-white mx-auto overflow-hidden"
                        style={{ borderColor: design.tableBorder }}
                      >
                        <img
                          src={shopSettings.logoUrl || '/assets/aistudio/Dark_Red_Smartphone_Orbit_Icon_11ca62de.png'}
                          alt={shopSettings.shopName || 'HisabNexa'}
                          className="w-full h-full object-cover scale-[1.04]"
                        />
                      </div>
                      <h3 className="text-xl font-extrabold" style={{ color: design.primary }}>
                        {shopSettings.shopName}
                      </h3>
                      <div className="text-xs text-[#475569] font-mono-num">
                        {shopSettings.address ? `${shopSettings.address} · ` : ''}{shopSettings.phone}
                      </div>
                      <span
                        className="inline-block px-3 py-0.5 text-[11px] font-bold border rounded-full"
                        style={{ backgroundColor: design.badgeBg, color: design.badgeText, borderColor: design.badgeBorder }}
                      >
                        {isEn ? 'CASH MEMO / INVOICE' : 'ক্যাশ মেমো / ইনভয়েস'}
                      </span>
                    </div>
                  ) : isLuxury ? (
                    <div className="text-center pb-4 border-b-2 space-y-1" style={{ borderColor: design.accent }}>
                      <div className="inline-block px-3.5 py-0.5 text-[10.5px] font-extrabold tracking-widest uppercase bg-[#1C1917] text-[#FCD34D] rounded-xs">
                        {isEn ? 'PREMIUM INVOICE' : 'প্রিমিয়াম ইনভয়েস'}
                      </div>
                      <h3 className="text-xl font-extrabold text-[#1C1917]">{shopSettings.shopName}</h3>
                      <div className="text-xs text-[#57534E] font-mono-num">
                        {shopSettings.address ? `${shopSettings.address} · ` : ''}{shopSettings.phone}
                      </div>
                    </div>
                  ) : isRibbonStamp ? (
                    <div className="flex items-start justify-between gap-4 pb-3.5 border-b" style={{ borderColor: design.tableBorder }}>
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-12 h-12 rounded-xl border bg-white overflow-hidden shrink-0" style={{ borderColor: design.tableBorder }}>
                          <img src={shopSettings.logoUrl || '/assets/aistudio/Dark_Red_Smartphone_Orbit_Icon_11ca62de.png'} alt={shopSettings.shopName || 'HisabNexa'} className="w-full h-full object-cover scale-[1.04]" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-lg sm:text-xl font-extrabold text-[#1E1B4B] truncate">{shopSettings.shopName}</h3>
                          <div className="text-xs text-[#475569] font-mono-num">{shopSettings.phone}{shopSettings.address ? ` · ${shopSettings.address}` : ''}</div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xl sm:text-2xl font-black tracking-widest leading-none" style={{ color: design.primary }}>INVOICE</div>
                        <div className="text-xs font-mono-num text-[#475569] mt-1">{invoice.invoiceNo}</div>
                      </div>
                    </div>
                  ) : isSplitCard ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-stretch pb-2">
                      <div className="sm:col-span-2 flex items-center gap-3 min-w-0">
                        <div className="w-12 h-12 rounded-xl border bg-white overflow-hidden shrink-0" style={{ borderColor: design.tableBorder }}>
                          <img src={shopSettings.logoUrl || '/assets/aistudio/Dark_Red_Smartphone_Orbit_Icon_11ca62de.png'} alt={shopSettings.shopName || 'HisabNexa'} className="w-full h-full object-cover scale-[1.04]" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-lg sm:text-xl font-extrabold truncate" style={{ color: design.primary }}>{shopSettings.shopName}</h3>
                          <div className="text-xs text-[#475569]">{shopSettings.address}</div>
                          <div className="text-xs font-mono-num text-[#475569]">{shopSettings.phone}</div>
                        </div>
                      </div>
                      <div className="rounded-xl p-3 text-white flex flex-col justify-center sm:text-right" style={{ backgroundColor: design.primary }}>
                        <div className="text-[10px] uppercase tracking-wider opacity-80">{isEn ? 'INVOICE NO' : 'ইনভয়েস নং'}</div>
                        <div className="text-base font-extrabold font-mono-num">{invoice.invoiceNo}</div>
                        <div className="text-[10.5px] opacity-90">{formattedDateTime}</div>
                      </div>
                    </div>
                  ) : (
                    <div
                      className={`flex items-center justify-between gap-4 pb-4 ${
                        isPastel ? 'border-b border-dotted' : isSwiss ? 'border-b-2' : 'border-b'
                      }`}
                      style={{
                        borderColor: isSwiss ? design.primary : design.tableBorder,
                      }}
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div
                          className={`${
                            printFormat === 'a5' ? 'w-11 h-11' : 'w-14 h-14'
                          } border bg-white flex items-center justify-center shrink-0 overflow-hidden`}
                          style={{
                            borderColor: design.tableBorder,
                            borderRadius: isSwiss ? 0 : 12,
                          }}
                        >
                          <img
                            src={shopSettings.logoUrl || '/assets/aistudio/Dark_Red_Smartphone_Orbit_Icon_11ca62de.png'}
                            alt={shopSettings.shopName || 'HisabNexa'}
                            className="w-full h-full object-cover scale-[1.04]"
                          />
                        </div>
                        <div className="min-w-0">
                          <h3
                            className={`${
                              printFormat === 'a5' ? 'text-lg' : 'text-xl'
                            } font-extrabold truncate`}
                            style={{
                              color: isSwiss ? '#0F172A' : design.primaryDark,
                            }}
                          >
                            {shopSettings.shopName}
                          </h3>
                          <div className="text-xs sm:text-sm text-[#475569] font-mono-num">
                            {isEn ? `Ph: ${shopSettings.phone}` : shopSettings.phone}
                            {shopSettings.address ? ` · ${shopSettings.address}` : ''}
                          </div>
                        </div>
                      </div>
                      <span
                        className="px-3 py-1 text-[11px] font-bold shrink-0 border"
                        style={{
                          backgroundColor: design.badgeBg,
                          color: design.badgeText,
                          borderColor: design.badgeBorder,
                          borderRadius: isSwiss ? 2 : 999,
                        }}
                      >
                        {printFormat === 'a5'
                          ? isEn
                            ? 'A5 INVOICE'
                            : 'A5 ইনভয়েস'
                          : isEn
                          ? 'A4 INVOICE'
                          : 'A4 ইনভয়েস'}
                      </span>
                    </div>
                  )
                )}

                {/* Customer & Invoice Meta Box (2 Columns) */}
                <div
                  className="grid grid-cols-1 sm:grid-cols-2 border overflow-hidden text-sm"
                  style={{
                    borderColor: design.tableBorder,
                    borderRadius: design.rounded === 'none' ? 0 : 10,
                  }}
                >
                  <div
                    className="p-3.5 sm:border-r border-b sm:border-b-0 space-y-0.5"
                    style={{
                      backgroundColor: design.softBg,
                      borderColor: design.tableBorder,
                    }}
                  >
                    <div className="text-xs font-medium text-[#64748B]">
                      {isEn ? 'Customer' : 'কাস্টমার'}
                    </div>
                    <div className="font-extrabold text-[#0F172A] text-base">
                      {invoice.customerName}
                    </div>
                    <div className="text-xs text-[#334155] font-mono-num">
                      {isEn
                        ? `Phone: ${invoice.customerPhone || '-'}`
                        : invoice.customerPhone || '-'}
                    </div>
                    {effectiveSellerPhone && (
                      <div className="text-xs text-[#334155] font-mono-num pt-1">
                        <span className="font-semibold text-[#0F172A]">
                          {isEn ? 'Seller:' : 'বিক্রেতা:'}
                        </span>{' '}
                        {effectiveSellerPhone}
                      </div>
                    )}
                  </div>

                  <div className="p-3.5 bg-white space-y-1">
                    <div
                      className="font-extrabold font-mono-num text-sm"
                      style={{ color: design.primary }}
                    >
                      {isEn ? `No: ${invoice.invoiceNo}` : invoice.invoiceNo}
                    </div>
                    <div className="text-xs text-[#334155] font-mono-num">
                      {isEn ? `Date: ${formattedDateTime}` : `তারিখ: ${formattedDateTime}`}
                    </div>
                    <div>
                      <span
                        className="inline-block px-2.5 py-0.5 border text-[11px] font-bold"
                        style={{
                          backgroundColor: design.badgeBg,
                          color: design.badgeText,
                          borderColor: design.badgeBorder,
                          borderRadius: design.rounded === 'none' ? 2 : 999,
                        }}
                      >
                        {paymentLabel}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Line Items Table */}
                <div
                  className="border overflow-hidden"
                  style={{
                    borderColor: design.tableBorder,
                    borderRadius: design.rounded === 'none' ? 0 : 10,
                  }}
                >
                  <table className={`w-full text-left border-collapse ${printFormat === 'a5' ? 'text-xs' : 'text-sm'}`}>
                    <thead>
                      <tr
                        className="text-xs font-bold border-b"
                        style={{
                          backgroundColor: design.tableHeaderBg,
                          color: design.tableHeaderText,
                          borderColor: design.tableBorder,
                        }}
                      >
                        <th className="py-2.5 px-3 w-11">{isEn ? 'SL' : 'নং'}</th>
                        <th className="py-2.5 px-3">{isEn ? 'Item' : 'পণ্যের নাম'}</th>
                        <th className="py-2.5 px-3 text-center">{isEn ? 'Qty' : 'পরিমাণ'}</th>
                        <th className="py-2.5 px-3 text-right">{isEn ? 'Rate' : 'দর'}</th>
                        <th className="py-2.5 px-3 text-right">{isEn ? 'Total' : 'মোট'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoice.items.map((it, idx) => {
                        const linkedProduct = findLinkedProduct(it);
                        const details = extractInvoiceItemDetails(it, linkedProduct);
                        const imei = extractItemImei(it, linkedProduct);
                        const warranty = extractWarrantyText(it, linkedProduct, invoice, displayLang);
                        const ramRomLine = [
                          details.ramLabel ? `${isEn ? 'RAM' : 'র‍্যাম'}: ${details.ramLabel}` : '',
                          details.romLabel ? `${isEn ? 'ROM' : 'রোম'}: ${details.romLabel}` : '',
                          ...details.extraMeta.filter((m) => !m.startsWith('IMEI/SN:')),
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        const colorTokens = details.colorLabel
                          ? splitColorValues(details.colorLabel)
                          : [];
                        const rowBg =
                          design.stripedRows && idx % 2 === 1 ? design.softBg : '#FFFFFF';
                        return (
                          <tr
                            key={it.id}
                            className="align-top border-b last:border-b-0"
                            style={{ backgroundColor: rowBg, borderColor: design.tableBorder }}
                          >
                            <td
                              className="py-3 px-3 font-extrabold tabular-nums"
                              style={{ color: design.primary }}
                            >
                              {isEn ? idx + 1 : toBnDigits(idx + 1)}
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-bold text-[#0F172A] leading-snug">
                                {details.displayName}
                              </div>
                              {ramRomLine && (
                                <div className="text-[11px] font-semibold text-[#475569] mt-0.5 leading-snug">
                                  {ramRomLine}
                                </div>
                              )}
                              {colorTokens.length > 0 && (
                                <div
                                  className="text-[11px] font-semibold mt-1 leading-snug flex flex-wrap items-center gap-x-2 gap-y-0.5"
                                  style={{ color: design.primary }}
                                >
                                  <span>{isEn ? 'Color:' : 'কালার:'}</span>
                                  {colorTokens.map((c, cIdx) => (
                                    <span
                                      key={`${c}-${cIdx}`}
                                      className="inline-flex items-center gap-1 text-[#1E293B]"
                                    >
                                      <span
                                        className={`w-2.5 h-2.5 rounded-full border border-black/20 shrink-0 ${getColorSwatchClass(
                                          c
                                        )}`}
                                      />
                                      <span>{c}</span>
                                    </span>
                                  ))}
                                </div>
                              )}
                              {imei && (
                                <div className="text-[11px] font-semibold text-[#334155] mt-0.5 font-mono-num">
                                  IMEI: {imei}
                                </div>
                              )}
                              {warranty && (
                                <div className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                                  {warranty}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-center font-semibold text-[#0F172A] tabular-nums">
                              {formatCount(it.qty, displayLang)} {formatUnitLabel(it.unit, displayLang)}
                            </td>
                            <td className="py-3 px-3 text-right text-[#334155] tabular-nums">
                              {formatMoney(it.unitPrice, displayLang)}
                            </td>
                            <td className="py-3 px-3 text-right font-extrabold text-[#0F172A] tabular-nums">
                              {formatMoney(it.totalPrice, displayLang)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Bottom QR + Totals Row */}
                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-end justify-between gap-4">
                  {/* Scannable QR Code Card */}
                  <div
                    className="border p-3 bg-white flex flex-col items-center justify-center shrink-0 self-center sm:self-end"
                    style={{
                      borderColor: design.tableBorder,
                      borderRadius: design.rounded === 'none' ? 0 : 12,
                    }}
                  >
                    <QRCodeSVG
                      value={qrPayload}
                      size={printFormat === 'a5' ? 70 : 86}
                      level="M"
                      includeMargin={false}
                    />
                    <span
                      className="text-[10px] font-bold mt-1.5"
                      style={{ color: design.primary }}
                    >
                      {isEn ? 'Scan Invoice' : 'কিউআর স্ক্যান'}
                    </span>
                  </div>

                  {/* Totals Card */}
                  <div
                    className={`${
                      printFormat === 'a4' ? 'sm:w-[340px]' : 'sm:w-[270px]'
                    } w-full border p-4 space-y-2 text-sm`}
                    style={{
                      borderColor: design.tableBorder,
                      backgroundColor: design.softBg,
                      borderRadius: design.rounded === 'none' ? 0 : 12,
                    }}
                  >
                    <div className="flex justify-between text-[#334155]">
                      <span>{isEn ? 'Total Items & Qty' : 'মোট আইটেম ও পরিমাণ'}</span>
                      <span className="font-bold text-[#0F172A] tabular-nums">
                        {isEn
                          ? `${invoice.items.length} Items · ${formatCount(totalQty, 'en')}`
                          : `${toBnDigits(invoice.items.length)}টি পণ্য • ${formatCount(totalQty, 'bn')}`}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#334155]">
                      <span>{isEn ? 'Subtotal' : 'মোট মূল্য'}</span>
                      <span className="font-bold text-[#0F172A] tabular-nums">
                        {formatMoney(invoice.subtotal, displayLang)}
                      </span>
                    </div>
                    {invoice.discount > 0 && (
                      <div className="flex justify-between text-[#334155]">
                        <span>{isEn ? 'Discount' : 'ডিসকাউন্ট'}</span>
                        <span
                          className="font-bold tabular-nums"
                          style={{ color: design.primary }}
                        >
                          -{formatMoney(invoice.discount, displayLang)}
                        </span>
                      </div>
                    )}

                    <div
                      className="flex justify-between items-center pt-2 border-t-2 text-base font-extrabold"
                      style={{ borderColor: design.primary, color: design.primary }}
                    >
                      <span>{isEn ? 'Grand Total' : 'সর্বমোট বিল'}</span>
                      <span className="tabular-nums text-lg">
                        {formatMoney(invoice.grandTotal, displayLang)}
                      </span>
                    </div>

                    <div className="flex justify-between font-bold text-emerald-700">
                      <span>
                        {paymentLabel} ({isEn ? 'Paid' : 'পরিশোধিত'})
                      </span>
                      <span className="tabular-nums">
                        {formatMoney(invoice.paidAmount, displayLang)}
                      </span>
                    </div>

                    <div
                      className="pt-2 border-t border-dashed space-y-1 text-xs sm:text-sm"
                      style={{ borderColor: design.tableBorder }}
                    >
                      <div className="flex justify-between text-[#334155]">
                        <span>{isEn ? 'Previous Due' : 'আগের বাকি'}</span>
                        <span className="font-bold tabular-nums text-[#0F172A]">
                          {formatMoney(safePrevDue, displayLang)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[#334155]">
                        <span>{isEn ? 'This Sale Due' : 'এই বিক্রির বাকি'}</span>
                        <span
                          className={`font-bold tabular-nums ${
                            currentDue > 0 ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {formatMoney(currentDue, displayLang)}
                        </span>
                      </div>
                      <div
                        className="flex justify-between font-extrabold pt-1 border-t"
                        style={{ borderColor: design.tableBorder }}
                      >
                        <span className="text-[#0F172A]">
                          {isEn ? 'Total Due (Prev + Now)' : 'সর্বমোট বাকি (আগের + এখনকার)'}
                        </span>
                        <span
                          className={`tabular-nums ${
                            totalCombinedDue > 0 ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {formatMoney(totalCombinedDue, displayLang)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

            {/* Signatures & Footer */}
            <div className={`${printFormat === 'a5' ? 'px-5 pb-4 pt-8 space-y-4' : 'px-6 sm:px-8 pb-6 pt-12 space-y-6'}`}>
              <div className="grid grid-cols-2 gap-8 text-center text-xs text-[#475569]">
                <div className="border-t border-[#94A3B8] pt-2">
                  {isEn ? 'Customer Signature' : 'ক্রেতার স্বাক্ষর'}
                </div>
                <div className="border-t border-[#94A3B8] pt-2">
                  {isEn ? 'Seller Signature' : 'বিক্রেতার স্বাক্ষর'}
                </div>
              </div>
              <div
                className="text-center text-[11px] text-[#64748B] pt-2 border-t border-dashed"
                style={{ borderColor: design.tableBorder }}
              >
                {isEn ? 'Thank you, visit again!' : 'ধন্যবাদ, আবার আসবেন!'} · Powered by HisabNexa
              </div>
            </div>
            </div>
          </div>
        )}

        {/* Owner-only Screen Breakdown (NEVER printed on customer invoice) */}
        {isOwner && (() => {
          const itemsCost = invoice.items.reduce(
            (s, it) => s + (Number(it.purchasePrice) || 0) * (Number(it.qty) || 0),
            0
          );
          const totalBuy = invoice.totalCost > 0 ? invoice.totalCost : itemsCost;
          const totalSell = invoice.grandTotal;
          const netProfit =
            invoice.profit !== 0 || totalBuy <= 0 ? invoice.profit : totalSell - totalBuy;
          const isLoss = netProfit < 0;
          return (
            <div className="no-print w-full max-w-[540px] mt-4 bg-white border border-[#EFE3E4] rounded-2xl p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#4B393B]">
                  {lang === 'bn'
                    ? 'কেনা, বিক্রি ও লাভ/লসের হিসাব (প্রিন্টে দেখাবে না)'
                    : 'Cost, Sell & Profit Summary (Screen only)'}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowCostProfit((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                      showCostProfit
                        ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                        : 'bg-white text-[#5E4B4D] border-[#E5D6D7] hover:bg-[#FDF0F1]'
                    }`}
                    aria-label={showCostProfit ? 'Hide cost and profit' : 'Show cost and profit'}
                  >
                    {showCostProfit ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                  <span
                    className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full tabular-nums ${
                      !showCostProfit
                        ? 'bg-[#F5EFEF] text-[#7D6669] tracking-widest'
                        : isLoss
                        ? 'bg-red-50 text-red-700'
                        : 'bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {!showCostProfit
                      ? '••••••'
                      : isLoss
                      ? `${lang === 'bn' ? 'লস' : 'Loss'}: ${formatMoney(Math.abs(netProfit), lang)}`
                      : `${lang === 'bn' ? 'লাভ' : 'Profit'}: ${formatMoney(netProfit, lang)}`}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-[#FCF9F9] border border-[#EFE3E4] p-2.5">
                  <div className="text-[11px] text-[#7D6669]">
                    {lang === 'bn' ? 'মোট বিক্রি' : 'Total Sell'}
                  </div>
                  <div className="text-sm font-extrabold text-[#1F1214] tabular-nums">
                    {formatMoney(totalSell, lang)}
                  </div>
                </div>
                <div className="rounded-xl bg-[#FCF9F9] border border-[#EFE3E4] p-2.5">
                  <div className="text-[11px] text-[#7D6669]">
                    {lang === 'bn' ? 'কেনা প্রাইস' : 'Buy Cost'}
                  </div>
                  <div
                    className={`text-sm font-extrabold tabular-nums ${
                      showCostProfit ? 'text-[#1F1214]' : 'text-[#8C7577] tracking-widest'
                    }`}
                  >
                    {showCostProfit ? formatMoney(totalBuy, lang) : '••••••'}
                  </div>
                </div>
                <div
                  className={`rounded-xl border p-2.5 ${
                    !showCostProfit
                      ? 'bg-[#FCF9F9] border-[#EFE3E4]'
                      : isLoss
                      ? 'bg-red-50 border-red-200'
                      : 'bg-emerald-50 border-emerald-200'
                  }`}
                >
                  <div className="text-[11px] text-[#4B393B]">
                    {isLoss
                      ? lang === 'bn'
                        ? 'মোট লস'
                        : 'Total Loss'
                      : lang === 'bn'
                      ? 'মোট লাভ'
                      : 'Total Profit'}
                  </div>
                  <div
                    className={`text-sm font-extrabold tabular-nums ${
                      !showCostProfit
                        ? 'text-[#8C7577] tracking-widest'
                        : isLoss
                        ? 'text-red-700'
                        : 'text-emerald-700'
                    }`}
                  >
                    {showCostProfit ? formatMoney(Math.abs(netProfit), lang) : '••••••'}
                  </div>
                </div>
              </div>

              {invoice.items.length > 0 && (
                <div className="divide-y divide-[#F3E9EA] text-xs pt-1">
                  {invoice.items.map((it, i) => {
                    const lineBuy = (Number(it.purchasePrice) || 0) * (Number(it.qty) || 1);
                    const lineSell =
                      it.totalPrice > 0
                        ? it.totalPrice
                        : (Number(it.unitPrice) || 0) * (Number(it.qty) || 1);
                    const lineDiff = lineBuy > 0 ? lineSell - lineBuy : 0;
                    const lineLoss = lineDiff < 0;
                    return (
                      <div key={it.id || i} className="py-1.5 flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#1F1214] truncate">
                          {extractInvoiceItemDetails(it, findLinkedProduct(it)).displayName}
                        </span>
                        <span className="text-[11px] text-[#7D6669] tabular-nums shrink-0">
                          {lang === 'bn' ? 'কেনা' : 'Buy'}{' '}
                          {showCostProfit ? formatMoney(lineBuy, lang) : '••••'} ·{' '}
                          {lang === 'bn' ? 'বিক্রি' : 'Sell'} {formatMoney(lineSell, lang)} ·{' '}
                          <strong
                            className={
                              !showCostProfit
                                ? 'text-[#8C7577]'
                                : lineLoss
                                ? 'text-red-600'
                                : 'text-emerald-700'
                            }
                          >
                            {!showCostProfit
                              ? '••••'
                              : lineLoss
                              ? `-${formatMoney(Math.abs(lineDiff), lang)}`
                              : formatMoney(lineDiff, lang)}
                          </strong>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}

        {/* Bottom 4 Action Buttons */}
        <div className="no-print w-full max-w-[540px] mt-5 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloadingPdf}
            className="py-3 px-4 rounded-full bg-[#15803D] hover:bg-[#166534] disabled:opacity-65 text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer shadow-sm"
          >
            {downloadingPdf ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span>
              {downloadingPdf
                ? lang === 'bn'
                  ? 'PDF তৈরি হচ্ছে...'
                  : 'Generating...'
                : lang === 'bn'
                ? 'PDF ডাউনলোড'
                : 'Download PDF'}
            </span>
          </button>

          <a
            href={`https://wa.me/${invoice.customerPhone.replace(/\D/g, '')}?text=${whatsappText}`}
            target="_blank"
            rel="noopener noreferrer"
            className="py-3 px-4 rounded-full bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm"
          >
            <MessageCircle className="w-4 h-4" />
            <span>{lang === 'bn' ? 'হোয়াটসঅ্যাপ' : 'WhatsApp'}</span>
          </a>

          <button
            type="button"
            onClick={handleCopySummary}
            className="py-3 px-4 rounded-full bg-white border border-[#E7D7D8] text-[#8C0D18] hover:bg-[#FDF0F1] font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            {copied ? (
              <Check className="w-4 h-4 text-emerald-600" />
            ) : (
              <Share2 className="w-4 h-4" />
            )}
            <span>
              {copied
                ? lang === 'bn'
                  ? 'কপি হয়েছে'
                  : 'Copied'
                : lang === 'bn'
                ? 'কপি / শেয়ার'
                : 'Copy / Share'}
            </span>
          </button>

          <button
            type="button"
            onClick={handlePrint}
            className="py-3 px-4 rounded-full bg-[#8C0D18] hover:bg-[#700912] text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer shadow-sm"
          >
            <Printer className="w-4 h-4" />
            <span>{printButtonLabel}</span>
          </button>

          {isThermal && (
            <button
              type="button"
              onClick={() => handlePrintWithFormat('a4')}
              className="col-span-2 py-2.5 px-4 rounded-full bg-white border border-[#8C0D18] text-[#8C0D18] hover:bg-[#FDF0F1] font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>{isEn ? 'Or Print on A4 Page' : 'অথবা A4 পেজে প্রিন্ট করুন'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
