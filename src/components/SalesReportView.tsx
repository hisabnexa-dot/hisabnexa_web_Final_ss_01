import React, { useMemo, useState } from 'react';
import {
  FileText,
  Plus,
  ArrowLeft,
  Printer,
  X,
  Calendar,
  TrendingUp,
  TrendingDown,
  Package,
  User,
  Phone,
  CreditCard,
  Tag,
  ChevronRight,
  Layers,
  Hash,
} from 'lucide-react';
import {
  ActiveSession,
  Language,
  Product,
  SaleInvoice,
  SaleItem,
  StockInvoice,
} from '../types';
import {
  formatCount,
  formatDisplayDate,
  formatMoney,
  formatShortDateTag,
  getInvoiceProductSummary,
  roundMoney,
  roundStockQty,
  TEXT,
} from '../data/translations';
import { getEffectiveSaleProfit } from '../utils/cashVoucher';
import {
  extractColorFromVariant,
  extractInvoiceItemDetails,
  getColorSwatchClass,
} from '../utils/productDisplay';
import { getSessionPermissions } from '../utils/permissions';

interface SalesReportViewProps {
  lang: Language;
  selectedDate: string;
  onChangeDate: (date: string) => void;
  invoices: SaleInvoice[];
  products?: Product[];
  stockInvoices?: StockInvoice[];
  session: ActiveSession;
  onBack: () => void;
  onNewSale: () => void;
  onOpenInvoice: (invoice: SaleInvoice) => void;
}

interface SoldItemDetail {
  rowKey: string;
  invoice: SaleInvoice;
  item: SaleItem;
  product: Product | null;
  displayName: string;
  brand: string;
  model: string;
  ramLabel: string;
  romLabel: string;
  colorLabel: string;
  imeiLabel: string;
  supplierName: string;
  issueLabel: string;
  stockEntryDate: string;
  saleDate: string;
  qty: number;
  unitBuyPrice: number;
  unitSellPrice: number;
  totalCost: number;
  totalSell: number;
  itemProfit: number;
}

function findMatchingProduct(item: SaleItem, products: Product[]): Product | null {
  if (item.productId) {
    const byId = products.find((p) => p.id === item.productId);
    if (byId) return byId;
  }
  const needle = String(item.name || '').trim().toLowerCase();
  if (!needle) return null;
  return (
    products.find((p) => String(p.name || '').trim().toLowerCase() === needle) ||
    products.find(
      (p) =>
        `${p.brand || ''} ${p.model || ''}`.trim().toLowerCase() === needle
    ) ||
    null
  );
}

function findStockEntryDate(
  item: SaleItem,
  product: Product | null,
  stockInvoices: StockInvoice[],
  saleDate: string
): string {
  const prodId = product?.id || item.productId || '';
  const nameNeedle = String(product?.name || item.name || '').trim().toLowerCase();

  const matchingDates: string[] = [];
  stockInvoices.forEach((sinv) => {
    const pDate = String(sinv.purchaseDate || '').trim();
    if (!pDate) return;
    const hit = (sinv.items || []).some((sit) => {
      if (prodId && sit.productId && sit.productId === prodId) return true;
      if (
        nameNeedle &&
        String(sit.productName || '').trim().toLowerCase() === nameNeedle
      ) {
        return true;
      }
      return false;
    });
    if (hit) matchingDates.push(pDate);
  });

  if (matchingDates.length > 0) {
    const beforeOrOnSale = matchingDates.filter((d) => d <= saleDate).sort();
    if (beforeOrOnSale.length > 0) return beforeOrOnSale[beforeOrOnSale.length - 1];
    matchingDates.sort();
    return matchingDates[0];
  }

  if (product?.entryDate) return product.entryDate;
  if (product?.createdAt) return product.createdAt.slice(0, 10);
  return '';
}

function extractImeiFromItem(item: SaleItem, product: Product | null): string {
  const variant = String(item.variant || '');
  const imeiMatch = variant.match(/IMEI\s*[:#-]?\s*([A-Za-z0-9\-/]+)/i);
  if (imeiMatch?.[1]) return imeiMatch[1].trim();
  const snMatch = variant.match(/S\/?N\s*[:#-]?\s*([A-Za-z0-9\-/]+)/i);
  if (snMatch?.[1]) return snMatch[1].trim();
  if (product?.imeiOrSerial) return product.imeiOrSerial;
  return '';
}

export const SalesReportView: React.FC<SalesReportViewProps> = ({
  lang,
  selectedDate,
  onChangeDate,
  invoices,
  products = [],
  stockInvoices = [],
  session,
  onBack,
  onNewSale,
  onOpenInvoice,
}) => {
  const t = TEXT[lang];
  const isOwner = session.role === 'owner';
  const perms = useMemo(() => getSessionPermissions(session), [session]);
  const canSeeBuyPrice = isOwner || perms.viewPurchasePrice;
  const canSeeProfit = isOwner || perms.viewProfit;

  const [selectedDetail, setSelectedDetail] = useState<SoldItemDetail | null>(null);

  const dayData = useMemo(() => {
    const dayInvoices = invoices
      .filter((inv) => inv.saleDate === selectedDate)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    const totalSales = roundMoney(dayInvoices.reduce((s, inv) => s + (inv.grandTotal || 0), 0));
    const totalPaid = roundMoney(dayInvoices.reduce((s, inv) => s + (inv.paidAmount || 0), 0));
    const totalDue = roundMoney(dayInvoices.reduce((s, inv) => s + (inv.dueAmount || 0), 0));
    const totalProfit = roundMoney(dayInvoices.reduce((s, inv) => s + getEffectiveSaleProfit(inv), 0));

    const soldEntries: SoldItemDetail[] = [];
    let totalPieces = 0;

    dayInvoices.forEach((inv) => {
      (inv.items || []).forEach((it, itemIdx) => {
        const qty = Math.max(0, roundStockQty(Number(it.qty || 0)));
        totalPieces = roundStockQty(totalPieces + qty);

        const product = findMatchingProduct(it, products);
        const parsed = extractInvoiceItemDetails(it, product);
        const variantColor = extractColorFromVariant(it.variant, product?.colors || []);
        const colorLabel =
          variantColor ||
          parsed.colorLabel ||
          (product?.colors || []).filter(Boolean).join(', ') ||
          '';

        const unitSellPrice = roundMoney(
          Number(it.unitPrice) || (qty > 0 ? Number(it.totalPrice || 0) / qty : 0)
        );
        const unitBuyPrice = roundMoney(
          Number(it.purchasePrice) > 0
            ? Number(it.purchasePrice)
            : Number(product?.purchasePrice || 0)
        );
        const totalSell = roundMoney(
          Number(it.totalPrice) > 0 ? Number(it.totalPrice) : unitSellPrice * qty
        );
        const totalCost = roundMoney(unitBuyPrice * qty);
        const itemProfit = roundMoney(totalSell - totalCost);

        const stockEntryDate = findStockEntryDate(
          it,
          product,
          stockInvoices,
          inv.saleDate
        );

        soldEntries.push({
          rowKey: `${inv.id}__${it.id || itemIdx}`,
          invoice: inv,
          item: it,
          product,
          displayName: parsed.displayName || it.name,
          brand: it.brand || product?.brand || '',
          model: it.model || product?.model || '',
          ramLabel: parsed.ramLabel || product?.ram || '',
          romLabel: parsed.romLabel || product?.rom || '',
          colorLabel,
          imeiLabel: extractImeiFromItem(it, product),
          supplierName: product?.supplierName || '',
          issueLabel: product?.issue || '',
          stockEntryDate,
          saleDate: inv.saleDate,
          qty,
          unitBuyPrice,
          unitSellPrice,
          totalCost,
          totalSell,
          itemProfit,
        });
      });
    });

    return {
      dayInvoices,
      totalSales,
      totalPaid,
      totalDue,
      totalProfit,
      totalPieces,
      soldEntries,
    };
  }, [invoices, products, stockInvoices, selectedDate]);

  const formatDateOrDash = (iso: string) =>
    iso ? formatDisplayDate(iso, lang) : lang === 'bn' ? 'উল্লেখ নেই' : 'N/A';

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="p-2 rounded-full hover:bg-white border border-transparent hover:border-[#EFE3E4] cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5 text-[#1F1214]" />
          </button>
          <div>
            <h2 className="text-xl font-bold text-[#1F1214]">
              {lang === 'bn' ? 'বিক্রির সামারি ও রিপোর্ট' : 'Sales Summary & Report'}
            </h2>
            <div className="flex items-center gap-2 text-xs text-[#7D6669]">
              <span>{formatShortDateTag(selectedDate, lang)}</span>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && onChangeDate(e.target.value)}
                className="text-xs border border-[#EFE3E4] rounded px-1.5 py-0.5 bg-white"
              />
            </div>
          </div>
        </div>

        {dayData.dayInvoices.length > 0 && (
          <button
            type="button"
            onClick={() => onOpenInvoice(dayData.dayInvoices[0])}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#8C0D18] hover:bg-[#700912] text-white text-xs sm:text-sm font-bold cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>{lang === 'bn' ? 'PDF ইনভয়েস' : 'PDF Invoice'}</span>
          </button>
        )}
      </div>

      {/* Summary Hero Card */}
      <section className="hn-hero-card rounded-3xl bg-gradient-to-br from-[#680710] via-[#8C0D18] to-[#A61724] text-white p-6 shadow-md space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-sm text-white/85 mb-1">{t.todayTotalSales}</div>
            <div className="text-3xl sm:text-4xl font-extrabold tabular-nums">
              {formatMoney(dayData.totalSales, lang)}
            </div>
          </div>
          <span className="px-3.5 py-1.5 rounded-full bg-white/15 text-xs font-bold tabular-nums">
            {formatCount(dayData.dayInvoices.length, lang)}
            {lang === 'bn' ? 'টি ইনভয়েস' : ' Invoices'}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-4 border-t border-white/15 pt-4">
          <div>
            <div className="text-xs text-white/75">
              {lang === 'bn' ? 'নগদ / আদায়' : 'Cash / Collected'}
            </div>
            <div className="text-lg sm:text-xl font-extrabold text-[#4ADE80] tabular-nums">
              {formatMoney(dayData.totalPaid, lang)}
            </div>
          </div>
          <div>
            <div className="text-xs text-white/75">{t.due}</div>
            <div className="text-lg sm:text-xl font-extrabold text-white tabular-nums">
              {formatMoney(dayData.totalDue, lang)}
            </div>
          </div>
          <div>
            <div className="text-xs text-white/75">
              {lang === 'bn' ? 'মোট পণ্য' : 'Total Qty'}
            </div>
            <div className="text-lg sm:text-xl font-extrabold text-white tabular-nums">
              {formatCount(dayData.totalPieces, lang)} {t.pcs}
            </div>
          </div>
        </div>

        {canSeeProfit && (
          <div className="rounded-2xl bg-black/20 px-4 py-3 flex items-center justify-between">
            <span className="text-sm font-medium text-white/90">
              {dayData.totalProfit < 0
                ? lang === 'bn'
                  ? 'এই দিনের মোট লস'
                  : 'Total Loss'
                : lang === 'bn'
                ? 'এই দিনের মোট লাভ'
                : 'Total Profit'}
            </span>
            <span
              className={`text-lg font-extrabold tabular-nums ${
                dayData.totalProfit < 0 ? 'text-[#FCA5A5]' : 'text-[#4ADE80]'
              }`}
            >
              {formatMoney(Math.abs(dayData.totalProfit), lang)}
            </span>
          </div>
        )}

        {dayData.dayInvoices.length > 0 && (
          <button
            type="button"
            onClick={() => onOpenInvoice(dayData.dayInvoices[0])}
            className="w-full py-3 px-4 rounded-2xl bg-white hover:bg-[#FAF0F1] text-[#8C0D18] font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <FileText className="w-4 h-4" />
            <span>
              {lang === 'bn'
                ? `সবগুলো ইনভয়েস PDF আকারে দেখুন (${formatCount(dayData.dayInvoices.length, lang)}টি)`
                : `View Invoices as PDF (${dayData.dayInvoices.length})`}
            </span>
          </button>
        )}
      </section>

      {/* Detailed Sold Items Table (কী কী বিক্রি হয়েছে) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold text-[#1F1214]">
              {lang === 'bn'
                ? `বিক্রিত পণ্যের বিস্তারিত তালিকা (${formatCount(dayData.soldEntries.length, lang)}টি এন্ট্রি)`
                : `Detailed Sold Items (${dayData.soldEntries.length})`}
            </h3>
            <p className="text-xs text-[#7D6669]">
              {lang === 'bn'
                ? 'যেকোনো পণ্যে ক্লিক করলে সম্পূর্ণ ইনভয়েস, স্টক তারিখ, কেনা-বেচা ও লাভ দেখা যাবে'
                : 'Click any item to inspect full invoice, stock date, buy/sell price & profit'}
            </p>
          </div>
          <button
            type="button"
            onClick={onNewSale}
            className="inline-flex items-center gap-1 text-sm font-bold text-[#8C0D18] hover:underline cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'bn' ? 'নতুন বিক্রি' : 'New Sale'}</span>
          </button>
        </div>

        <div className="bg-white border border-[#EFE3E4] rounded-2xl overflow-hidden shadow-xs">
          {dayData.soldEntries.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#7D6669]">
              {lang === 'bn' ? 'এই তারিখে কোনো পণ্য বিক্রি হয়নি।' : 'No items sold on this date.'}
            </div>
          ) : (
            <div className="divide-y divide-[#F3E9EA]">
              {dayData.soldEntries.map((entry, idx) => {
                const isLoss = entry.itemProfit < 0;
                const specs = [
                  entry.ramLabel ? `RAM: ${entry.ramLabel}` : '',
                  entry.romLabel ? `ROM: ${entry.romLabel}` : '',
                ].filter(Boolean);

                return (
                  <button
                    type="button"
                    key={entry.rowKey}
                    onClick={() => setSelectedDetail(entry)}
                    className="w-full p-4 text-left hover:bg-[#FDF6F6] transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 group"
                  >
                    {/* Left: Index + Full Product Specs */}
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <span className="w-6 h-6 rounded-full bg-[#FCE7E9] text-[#8C0D18] text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                        {formatCount(idx + 1, lang)}
                      </span>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-extrabold text-[#1F1214] text-sm sm:text-base group-hover:text-[#8C0D18] transition-colors">
                            {entry.displayName}
                          </span>
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#FCE7E9] text-[#8C0D18] tabular-nums">
                            {formatCount(entry.qty, lang)} {t.pcs}
                          </span>
                        </div>

                        {/* RAM / ROM / Color / IMEI */}
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[#4B393B]">
                          {specs.map((sp) => (
                            <span
                              key={sp}
                              className="px-2 py-0.5 rounded-md bg-[#FAF5F5] border border-[#E7D7D8]"
                            >
                              {sp}
                            </span>
                          ))}
                          {entry.colorLabel && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FAF5F5] border border-[#E7D7D8]">
                              <span
                                className={`w-2.5 h-2.5 rounded-full border border-black/20 shrink-0 ${getColorSwatchClass(
                                  entry.colorLabel
                                )}`}
                              />
                              <span>{entry.colorLabel}</span>
                            </span>
                          )}
                          {entry.imeiLabel && (
                            <span className="px-2 py-0.5 rounded-md bg-[#FAF5F5] border border-[#E7D7D8] font-mono-num">
                              IMEI/SN: {entry.imeiLabel}
                            </span>
                          )}
                        </div>

                        {/* Invoice No, Customer, Stock & Sale Dates */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#6B5457]">
                          <span className="font-mono-num font-bold text-[#8C0D18]">
                            {entry.invoice.invoiceNo}
                          </span>
                          <span>{entry.invoice.customerName}</span>
                          {entry.stockEntryDate && (
                            <span>
                              {lang === 'bn' ? 'স্টক:' : 'Stock:'}{' '}
                              <strong className="text-[#3D2C2E]">
                                {formatDateOrDash(entry.stockEntryDate)}
                              </strong>
                            </span>
                          )}
                          <span>
                            {lang === 'bn' ? 'বিক্রি:' : 'Sold:'}{' '}
                            <strong className="text-[#3D2C2E]">
                              {formatDateOrDash(entry.saleDate)}
                            </strong>
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Right: Buy, Sell, Profit & Expand Arrow */}
                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pl-9 sm:pl-0 border-t sm:border-t-0 border-[#F3E9EA] pt-2 sm:pt-0">
                      <div className="flex flex-wrap sm:flex-col items-end gap-x-3 gap-y-0.5 text-right">
                        {canSeeBuyPrice && (
                          <div className="text-[11px] font-semibold text-[#6B5457] tabular-nums">
                            {lang === 'bn' ? 'কেনা:' : 'Buy:'}{' '}
                            <span className="text-[#1F1214] font-bold">
                              {formatMoney(entry.totalCost, lang)}
                            </span>
                          </div>
                        )}
                        <div className="text-sm sm:text-base font-extrabold text-[#1F1214] tabular-nums">
                          {lang === 'bn' ? 'বিক্রি:' : 'Sell:'}{' '}
                          {formatMoney(entry.totalSell, lang)}
                        </div>
                        {canSeeProfit && (
                          <div
                            className={`text-xs font-extrabold tabular-nums inline-flex items-center gap-1 ${
                              isLoss ? 'text-red-600' : 'text-emerald-700'
                            }`}
                          >
                            {isLoss ? (
                              <TrendingDown className="w-3.5 h-3.5" />
                            ) : (
                              <TrendingUp className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isLoss
                                ? `${lang === 'bn' ? 'লস' : 'Loss'}: ${formatMoney(
                                    Math.abs(entry.itemProfit),
                                    lang
                                  )}`
                                : `${lang === 'bn' ? 'লাভ' : 'Profit'}: ${formatMoney(
                                    entry.itemProfit,
                                    lang
                                  )}`}
                            </span>
                          </div>
                        )}
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#8C0D18]/70 group-hover:translate-x-0.5 transition-transform shrink-0" />
                    </div>
                  </button>
                );
              })}

              {/* Summary Footer */}
              <div className="bg-[#FDF8F8] px-4 py-3.5 flex flex-wrap items-center justify-between gap-2 text-sm font-extrabold border-t border-[#EFE3E4]">
                <span className="text-[#1F1214]">
                  {lang === 'bn' ? 'সর্বমোট বিক্রি' : 'Total Sales'} (
                  {formatCount(dayData.totalPieces, lang)} {t.pcs})
                </span>
                <div className="flex flex-wrap items-center gap-4 tabular-nums">
                  <span className="text-[#8C0D18]">
                    {formatMoney(dayData.totalSales, lang)}
                  </span>
                  {canSeeProfit && (
                    <span
                      className={
                        dayData.totalProfit < 0 ? 'text-red-600' : 'text-emerald-700'
                      }
                    >
                      {dayData.totalProfit < 0
                        ? `${lang === 'bn' ? 'মোট লস:' : 'Total Loss:'} ${formatMoney(
                            Math.abs(dayData.totalProfit),
                            lang
                          )}`
                        : `${lang === 'bn' ? 'মোট লাভ:' : 'Total Profit:'} ${formatMoney(
                            dayData.totalProfit,
                            lang
                          )}`}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Invoices List for Selected Day */}
      <section className="space-y-3">
        <h3 className="text-lg font-bold text-[#1F1214]">
          {lang === 'bn'
            ? `বিক্রির হিসাব (${formatCount(dayData.dayInvoices.length, lang)}টি)`
            : `Sales Account (${dayData.dayInvoices.length})`}
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {dayData.dayInvoices.map((inv) => {
            const summary = getInvoiceProductSummary(inv, lang);
            const isLoss = inv.profit < 0;
            const firstItem = inv.items[0];
            const firstProduct = firstItem ? findMatchingProduct(firstItem, products) : null;
            const firstDetails = firstItem
              ? extractInvoiceItemDetails(firstItem, firstProduct)
              : null;
            const firstColor = firstItem
              ? extractColorFromVariant(firstItem.variant, firstProduct?.colors || []) ||
                firstDetails?.colorLabel ||
                ''
              : '';
            const firstSpec = [
              firstDetails?.ramLabel || firstProduct?.ram || '',
              firstDetails?.romLabel || firstProduct?.rom || '',
              firstColor,
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <button
                type="button"
                key={inv.id}
                onClick={() => onOpenInvoice(inv)}
                className="bg-white border border-[#EFE3E4] hover:border-[#8C0D18] rounded-2xl p-4 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-base font-bold text-[#1F1214] truncate">
                    {summary.title}
                    {summary.extraCount > 0 && (
                      <span className="ml-1.5 text-xs font-semibold text-[#8C0D18]">
                        +{formatCount(summary.extraCount, lang)}
                      </span>
                    )}
                  </div>
                  {firstSpec && (
                    <div className="text-[11px] font-semibold text-[#5A4044] truncate">
                      {firstSpec}
                    </div>
                  )}
                  <div className="text-[11px] font-mono-num text-[#7D6669]">
                    {inv.invoiceNo} · {inv.customerName}
                  </div>
                  <div className="text-xs text-[#7D6669]">
                    {inv.customerPhone || inv.paymentMethod}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-base font-extrabold text-[#1F1214] tabular-nums">
                    {formatMoney(inv.grandTotal, lang)}
                  </div>
                  {canSeeProfit && (
                    <div
                      className={`text-xs font-bold tabular-nums ${
                        isLoss ? 'text-red-600' : 'text-emerald-700'
                      }`}
                    >
                      {isLoss
                        ? `${lang === 'bn' ? 'লস' : 'Loss'}: ${formatMoney(
                            Math.abs(inv.profit),
                            lang
                          )}`
                        : `${lang === 'bn' ? 'লাভ' : 'Profit'}: ${formatMoney(
                            inv.profit,
                            lang
                          )}`}
                    </div>
                  )}
                  <div className="text-[11px] font-semibold text-[#8C0D18]">
                    {lang === 'bn' ? 'মেমো দেখুন →' : 'View Memo →'}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Rich Product & Invoice Detail Modal */}
      {selectedDetail && (
        <div
          className="no-print fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => setSelectedDetail(null)}
        >
          <div
            className="bg-[#FDF8F8] w-full max-w-2xl max-h-[92vh] rounded-3xl shadow-2xl border border-[#EFE3E4] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-4 bg-[#8C0D18] text-white flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-white/80 font-mono-num">
                  {selectedDetail.invoice.invoiceNo} ·{' '}
                  {lang === 'bn' ? 'বিক্রয় বিস্তারিত' : 'Sale Detail'}
                </div>
                <h3 className="text-lg font-extrabold truncate">
                  {selectedDetail.displayName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer shrink-0"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Dates Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-white border border-[#EFE3E4] rounded-2xl p-3.5 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center shrink-0">
                    <Package className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-[#7D6669]">
                      {lang === 'bn' ? 'স্টক করার তারিখ' : 'Stock Entry Date'}
                    </div>
                    <div className="text-sm font-extrabold text-[#1F1214]">
                      {formatDateOrDash(selectedDetail.stockEntryDate)}
                    </div>
                  </div>
                </div>
                <div className="bg-white border border-[#EFE3E4] rounded-2xl p-3.5 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                    <Calendar className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-[#7D6669]">
                      {lang === 'bn' ? 'বিক্রির তারিখ' : 'Sale Date'}
                    </div>
                    <div className="text-sm font-extrabold text-[#1F1214]">
                      {formatDateOrDash(selectedDetail.saleDate)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Price & Profit Breakdown */}
              <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4 space-y-3">
                <div className="text-xs font-extrabold text-[#8C0D18] flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'bn' ? 'দাম ও লাভের হিসাব' : 'Price & Profit Breakdown'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded-xl bg-[#FAF7F7] border border-[#EFE3E4] p-3">
                    <div className="text-[11px] font-medium text-[#7D6669]">
                      {lang === 'bn' ? 'পরিমাণ' : 'Qty'}
                    </div>
                    <div className="text-base font-extrabold text-[#1F1214] tabular-nums">
                      {formatCount(selectedDetail.qty, lang)} {t.pcs}
                    </div>
                  </div>

                  {canSeeBuyPrice && (
                    <div className="rounded-xl bg-[#FAF7F7] border border-[#EFE3E4] p-3">
                      <div className="text-[11px] font-medium text-[#7D6669]">
                        {lang === 'bn' ? 'কেনা প্রাইস' : 'Buy Price'}
                      </div>
                      <div className="text-base font-extrabold text-[#1F1214] tabular-nums">
                        {formatMoney(selectedDetail.totalCost, lang)}
                      </div>
                      {selectedDetail.qty > 1 && (
                        <div className="text-[10px] text-[#7D6669] tabular-nums">
                          {formatMoney(selectedDetail.unitBuyPrice, lang)} / {t.pcs}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="rounded-xl bg-[#FAF7F7] border border-[#EFE3E4] p-3">
                    <div className="text-[11px] font-medium text-[#7D6669]">
                      {lang === 'bn' ? 'বিক্রয় প্রাইস' : 'Sell Price'}
                    </div>
                    <div className="text-base font-extrabold text-[#8C0D18] tabular-nums">
                      {formatMoney(selectedDetail.totalSell, lang)}
                    </div>
                    {selectedDetail.qty > 1 && (
                      <div className="text-[10px] text-[#7D6669] tabular-nums">
                        {formatMoney(selectedDetail.unitSellPrice, lang)} / {t.pcs}
                      </div>
                    )}
                  </div>

                  {canSeeProfit && (
                    <div
                      className={`rounded-xl border p-3 ${
                        selectedDetail.itemProfit < 0
                          ? 'bg-red-50 border-red-200'
                          : 'bg-emerald-50 border-emerald-200'
                      }`}
                    >
                      <div className="text-[11px] font-semibold text-[#4B393B]">
                        {selectedDetail.itemProfit < 0
                          ? lang === 'bn'
                            ? 'লস'
                            : 'Loss'
                          : lang === 'bn'
                          ? 'প্রফিট / লাভ'
                          : 'Profit'}
                      </div>
                      <div
                        className={`text-base font-extrabold tabular-nums ${
                          selectedDetail.itemProfit < 0
                            ? 'text-red-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {formatMoney(Math.abs(selectedDetail.itemProfit), lang)}
                      </div>
                    </div>
                  )}
                </div>

                {selectedDetail.invoice.discount > 0 && canSeeProfit && (
                  <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                    {lang === 'bn'
                      ? `ইনভয়েসে মোট ডিসকাউন্ট: ${formatMoney(
                          selectedDetail.invoice.discount,
                          lang
                        )} · পুরো ইনভয়েসের নিট লাভ: ${formatMoney(
                          selectedDetail.invoice.profit,
                          lang
                        )}`
                      : `Invoice Discount: ${formatMoney(
                          selectedDetail.invoice.discount,
                          lang
                        )} · Net Invoice Profit: ${formatMoney(
                          selectedDetail.invoice.profit,
                          lang
                        )}`}
                  </div>
                )}
              </div>

              {/* Product Specifications */}
              <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4 space-y-3">
                <div className="text-xs font-extrabold text-[#8C0D18] flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'bn' ? 'পণ্যের সম্পূর্ণ বিবরণ' : 'Product Specifications'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <div className="text-[#7D6669]">{lang === 'bn' ? 'ব্র্যান্ড' : 'Brand'}</div>
                    <div className="font-bold text-[#1F1214]">
                      {selectedDetail.brand || '-'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D6669]">{lang === 'bn' ? 'মডেল' : 'Model'}</div>
                    <div className="font-bold text-[#1F1214]">
                      {selectedDetail.model || '-'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D6669]">{lang === 'bn' ? 'র‍্যাম (RAM)' : 'RAM'}</div>
                    <div className="font-bold text-[#1F1214]">
                      {selectedDetail.ramLabel || '-'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D6669]">{lang === 'bn' ? 'রম (ROM)' : 'ROM'}</div>
                    <div className="font-bold text-[#1F1214]">
                      {selectedDetail.romLabel || '-'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D6669]">{lang === 'bn' ? 'কালার / রঙ' : 'Color'}</div>
                    <div className="font-bold text-[#1F1214] inline-flex items-center gap-1.5">
                      {selectedDetail.colorLabel ? (
                        <>
                          <span
                            className={`w-3 h-3 rounded-full border border-black/20 ${getColorSwatchClass(
                              selectedDetail.colorLabel
                            )}`}
                          />
                          <span>{selectedDetail.colorLabel}</span>
                        </>
                      ) : (
                        '-'
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D6669]">
                      {lang === 'bn' ? 'সাপ্লায়ার' : 'Supplier'}
                    </div>
                    <div className="font-bold text-[#1F1214]">
                      {selectedDetail.supplierName || '-'}
                    </div>
                  </div>
                  {selectedDetail.imeiLabel && (
                    <div className="col-span-2 sm:col-span-3">
                      <div className="text-[#7D6669] flex items-center gap-1">
                        <Hash className="w-3 h-3" />
                        <span>{lang === 'bn' ? 'IMEI / সিরিয়াল নম্বর' : 'IMEI / Serial'}</span>
                      </div>
                      <div className="font-bold text-[#1F1214] font-mono-num break-all">
                        {selectedDetail.imeiLabel}
                      </div>
                    </div>
                  )}
                  {selectedDetail.issueLabel && (
                    <div className="col-span-2 sm:col-span-3">
                      <div className="text-[#7D6669]">
                        {lang === 'bn' ? 'পণ্যের সমস্যা / নোট' : 'Condition / Issue'}
                      </div>
                      <div className="font-bold text-amber-800">{selectedDetail.issueLabel}</div>
                    </div>
                  )}
                </div>
              </div>

              {/* Customer & Invoice Payment Summary */}
              <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4 space-y-3">
                <div className="text-xs font-extrabold text-[#8C0D18] flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'bn' ? 'কাস্টমার ও ইনভয়েস তথ্য' : 'Customer & Invoice Info'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="font-bold text-sm text-[#1F1214]">
                      {selectedDetail.invoice.customerName}
                    </div>
                    {selectedDetail.invoice.customerPhone && (
                      <div className="text-[#5A4044] font-mono-num flex items-center gap-1.5">
                        <Phone className="w-3 h-3" />
                        <span>{selectedDetail.invoice.customerPhone}</span>
                      </div>
                    )}
                    {selectedDetail.invoice.customerAddress && (
                      <div className="text-[#5A4044]">
                        {selectedDetail.invoice.customerAddress}
                      </div>
                    )}
                    {selectedDetail.invoice.salesmanName && (
                      <div className="text-[#7D6669]">
                        {lang === 'bn' ? 'বিক্রয়কর্মী:' : 'Salesman:'}{' '}
                        <span className="font-semibold text-[#1F1214]">
                          {selectedDetail.invoice.salesmanName}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1 bg-[#FAF7F7] border border-[#EFE3E4] rounded-xl p-3">
                    <div className="flex justify-between">
                      <span className="text-[#5A4044]">
                        {lang === 'bn' ? 'পেমেন্ট মাধ্যম' : 'Method'}
                      </span>
                      <span className="font-bold text-[#1F1214] inline-flex items-center gap-1">
                        <CreditCard className="w-3 h-3 text-[#8C0D18]" />
                        {selectedDetail.invoice.paymentMethod}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#5A4044]">
                        {lang === 'bn' ? 'মোট বিল' : 'Grand Total'}
                      </span>
                      <span className="font-extrabold text-[#1F1214] tabular-nums">
                        {formatMoney(selectedDetail.invoice.grandTotal, lang)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#5A4044]">
                        {lang === 'bn' ? 'নগদ / পরিশোধ' : 'Paid'}
                      </span>
                      <span className="font-bold text-emerald-700 tabular-nums">
                        {formatMoney(selectedDetail.invoice.paidAmount, lang)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#5A4044]">
                        {lang === 'bn' ? 'বাকি' : 'Due'}
                      </span>
                      <span
                        className={`font-bold tabular-nums ${
                          selectedDetail.invoice.dueAmount > 0
                            ? 'text-red-600'
                            : 'text-emerald-700'
                        }`}
                      >
                        {formatMoney(selectedDetail.invoice.dueAmount, lang)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* All Items in This Invoice */}
                {selectedDetail.invoice.items.length > 1 && (
                  <div className="pt-2 border-t border-[#F3E9EA] space-y-1.5">
                    <div className="text-[11px] font-bold text-[#7D6669]">
                      {lang === 'bn'
                        ? `এই ইনভয়েসের সকল পণ্য (${formatCount(
                            selectedDetail.invoice.items.length,
                            lang
                          )}টি)`
                        : `All Items in This Invoice (${selectedDetail.invoice.items.length})`}
                    </div>
                    <div className="space-y-1">
                      {selectedDetail.invoice.items.map((it) => (
                        <div
                          key={it.id}
                          className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-[#FAF7F7]"
                        >
                          <span className="font-semibold text-[#1F1214] truncate pr-2">
                            {it.name}
                            {it.variant ? ` (${it.variant})` : ''} ×{' '}
                            {formatCount(it.qty, lang)} {t.pcs}
                          </span>
                          <span className="font-bold tabular-nums shrink-0">
                            {formatMoney(it.totalPrice, lang)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 bg-white border-t border-[#EFE3E4] flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="flex-1 py-2.5 px-4 rounded-full border border-[#E7D7D8] text-[#8C0D18] text-sm font-bold hover:bg-[#FAF0F1] cursor-pointer"
              >
                {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const inv = selectedDetail.invoice;
                  setSelectedDetail(null);
                  onOpenInvoice(inv);
                }}
                className="flex-[1.6] py-2.5 px-4 rounded-full bg-[#8C0D18] hover:bg-[#700912] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <FileText className="w-4 h-4" />
                <span>
                  {lang === 'bn' ? 'পূর্ণ ইনভয়েস ও প্রিন্ট দেখুন' : 'Open Full Invoice'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
