import React from 'react';
import { Language, ShopSettings } from '../types';
import { InvoiceDesignConfig } from '../utils/invoiceDesigns';
import { formatMoney, toBnDigits } from '../data/translations';

interface DemoInvoiceProps {
  design: InvoiceDesignConfig;
  shopSettings: ShopSettings;
  lang: Language;
}

const DEMO_ITEMS = [
  {
    nameBn: 'Samsung Galaxy A55 5G',
    nameEn: 'Samsung Galaxy A55 5G',
    specBn: '৮/১২৮GB · কালার: Black · IMEI: 358912045671234',
    specEn: '8/128GB · Color: Black · IMEI: 358912045671234',
    qty: 1,
    rate: 42000,
  },
  {
    nameBn: 'অরিজিনাল ২৫W ফাস্ট চার্জার',
    nameEn: 'Original 25W Fast Charger',
    specBn: 'কালার: White · ওয়ারেন্টি ৬ মাস',
    specEn: 'Color: White · 6 Months Warranty',
    qty: 2,
    rate: 1200,
  },
];

/**
 * Distinct mini realistic Demo Invoice thumbnail (NO "QR" labels).
 */
export const MiniInvoiceCardPreview: React.FC<{
  design: InvoiceDesignConfig;
  lang: Language;
}> = ({ design, lang }) => {
  const isBn = lang === 'bn';
  const shop = isBn ? 'ডেমো শপ' : 'Demo Shop';
  const row1 = isBn ? 'পণ্য ১' : 'Item 1';
  const row2 = isBn ? 'পণ্য ২' : 'Item 2';
  const total = isBn ? '৳ ৪৪,৪০০' : '৳ 44,400';

  if (design.headerLayout === 'pastel-ticket') {
    return (
      <div
        className="w-full h-32 rounded-xl p-2 flex flex-col justify-between"
        style={{ backgroundColor: design.softBg, border: `1px solid ${design.tableBorder}` }}
      >
        <div className="bg-white rounded-xl h-full border border-dashed p-2 flex flex-col justify-between" style={{ borderColor: design.tableBorder }}>
          <div className="text-center border-b border-dotted pb-1" style={{ borderColor: design.tableBorder }}>
            <div className="inline-block px-2 py-0.5 rounded-full text-[8px] font-extrabold" style={{ backgroundColor: design.badgeBg, color: design.badgeText }}>
              {shop}
            </div>
          </div>
          <div className="space-y-1 text-[8px] text-[#475569]">
            <div className="flex justify-between"><span>{row1}</span><span className="font-bold tabular-nums">42,000</span></div>
            <div className="flex justify-between border-t border-dotted pt-0.5" style={{ borderColor: design.tableBorder }}><span>{row2}</span><span className="font-bold tabular-nums">2,400</span></div>
          </div>
          <div className="flex justify-between items-center rounded-full px-2 py-0.5 text-[8.5px] font-extrabold text-white" style={{ backgroundColor: design.primary }}>
            <span>{isBn ? 'মোট' : 'Total'}</span>
            <span>{total}</span>
          </div>
        </div>
      </div>
    );
  }

  if (design.headerLayout === 'luxury-frame') {
    return (
      <div className="w-full h-32 bg-white p-1 rounded-md border-2" style={{ borderColor: design.primaryDark }}>
        <div className="h-full border p-2 flex flex-col justify-between" style={{ borderColor: design.accent }}>
          <div className="text-center pb-1 border-b" style={{ borderColor: design.accent }}>
            <div className="text-[9px] font-extrabold tracking-wide uppercase" style={{ color: design.primaryDark }}>
              {shop}
            </div>
            <div className="inline-block text-[7px] px-1.5 rounded bg-[#1C1917] text-[#FCD34D] font-bold">
              CASH MEMO
            </div>
          </div>
          <div className="space-y-1">
            <div className="h-2.5 px-1.5 flex items-center justify-between text-[7.5px] font-bold" style={{ backgroundColor: design.tableHeaderBg, color: design.tableHeaderText }}>
              <span>{isBn ? 'পণ্য' : 'ITEM'}</span><span>{isBn ? 'টাকা' : 'AMT'}</span>
            </div>
            <div className="flex justify-between text-[8px] px-1"><span>{row1}</span><span>42,000</span></div>
            <div className="flex justify-between text-[8px] px-1"><span>{row2}</span><span>2,400</span></div>
          </div>
          <div className="flex justify-between items-center border-t-2 pt-0.5 text-[8.5px] font-extrabold" style={{ borderColor: design.accent, color: design.primary }}>
            <span>{isBn ? 'সর্বমোট' : 'TOTAL'}</span>
            <span>{total}</span>
          </div>
        </div>
      </div>
    );
  }

  if (design.headerLayout === 'dark-banner') {
    return (
      <div className="w-full h-32 bg-white rounded-lg border overflow-hidden flex flex-col justify-between" style={{ borderColor: design.tableBorder }}>
        <div className="px-2.5 py-2 flex items-center justify-between" style={{ backgroundColor: design.primaryDark, borderBottom: `3px solid ${design.accent}` }}>
          <div>
            <div className="text-[9.5px] font-extrabold text-white leading-tight">{shop}</div>
            <div className="text-[7px] text-white/75">INV-0102</div>
          </div>
          <span className="px-1.5 py-0.5 rounded text-[7px] font-bold" style={{ backgroundColor: design.badgeBg, color: design.badgeText }}>
            A4
          </span>
        </div>
        <div className="px-2 space-y-1 text-[8px]">
          <div className="flex justify-between font-bold px-1 py-0.5" style={{ backgroundColor: design.tableHeaderBg, color: design.tableHeaderText }}>
            <span>{row1}</span><span>42,000</span>
          </div>
          <div className="flex justify-between px-1 text-[#334155]"><span>{row2}</span><span>2,400</span></div>
        </div>
        <div className="px-2.5 py-1.5 flex justify-between text-[9px] font-extrabold text-white" style={{ backgroundColor: design.primary }}>
          <span>{isBn ? 'সর্বমোট' : 'GRAND TOTAL'}</span>
          <span>{total}</span>
        </div>
      </div>
    );
  }

  if (design.headerLayout === 'bold-header') {
    return (
      <div className="w-full h-32 bg-white rounded-lg border overflow-hidden flex flex-col justify-between" style={{ borderColor: design.tableBorder }}>
        <div className="px-2.5 py-2 flex items-center gap-2" style={{ backgroundColor: design.primary }}>
          <div className="w-5 h-5 rounded bg-white text-[9px] font-black flex items-center justify-center shrink-0" style={{ color: design.primary }}>
            D
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[9.5px] font-extrabold text-white leading-tight truncate">{shop}</div>
            <div className="text-[7px] text-white/80">01700-000000</div>
          </div>
        </div>
        <div className="px-2 space-y-1 text-[8px]">
          <div className="flex justify-between px-1 py-0.5 font-bold" style={{ backgroundColor: design.tableHeaderBg, color: design.tableHeaderText }}>
            <span>{row1}</span><span>42,000</span>
          </div>
          <div className="flex justify-between px-1 text-[#334155]"><span>{row2}</span><span>2,400</span></div>
        </div>
        <div className="mx-2 mb-2 px-2 py-1 rounded flex justify-between text-[8.5px] font-extrabold text-white" style={{ backgroundColor: design.primaryDark }}>
          <span>{isBn ? 'মোট বিল' : 'TOTAL'}</span>
          <span>{total}</span>
        </div>
      </div>
    );
  }

  if (design.headerLayout === 'swiss-grid') {
    return (
      <div className="w-full h-32 bg-white border-2 flex flex-col justify-between p-2" style={{ borderColor: design.primary }}>
        <div className="flex items-start justify-between border-b-2 pb-1" style={{ borderColor: design.primary }}>
          <span className="text-[9.5px] font-black tracking-tight uppercase text-[#0F172A]">{shop}</span>
          <span className="text-[7px] font-black px-1 py-0.5 bg-[#0F172A] text-white">INV</span>
        </div>
        <div className="grid grid-cols-2 border text-[7.5px] divide-x divide-[#94A3B8]" style={{ borderColor: design.tableBorder }}>
          <div className="px-1.5 py-0.5">{row1}</div>
          <div className="px-1.5 py-0.5 text-right font-bold tabular-nums">42,000</div>
          <div className="px-1.5 py-0.5 border-t border-[#94A3B8]">{row2}</div>
          <div className="px-1.5 py-0.5 border-t border-[#94A3B8] text-right font-bold tabular-nums">2,400</div>
        </div>
        <div className="flex justify-between items-center bg-[#F1F5F9] border-t-2 px-1.5 py-1 text-[8.5px] font-black" style={{ borderColor: design.primary }}>
          <span>TOTAL</span>
          <span>{total}</span>
        </div>
      </div>
    );
  }

  if (design.headerLayout === 'left-accent') {
    return (
      <div className="w-full h-32 bg-white rounded-2xl border overflow-hidden flex" style={{ borderColor: design.tableBorder }}>
        <div className="w-2.5 shrink-0" style={{ backgroundColor: design.primary }} />
        <div className="flex-1 p-2 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[9.5px] font-extrabold" style={{ color: design.primaryDark }}>{shop}</span>
            <span className="px-1.5 py-0.5 rounded-full text-[7px] font-bold" style={{ backgroundColor: design.badgeBg, color: design.badgeText }}>
              INV-0102
            </span>
          </div>
          <div className="rounded-lg p-1.5 space-y-1 text-[8px]" style={{ backgroundColor: design.softBg }}>
            <div className="flex justify-between font-bold"><span>{row1}</span><span>42,000</span></div>
            <div className="flex justify-between text-[#475569]"><span>{row2}</span><span>2,400</span></div>
          </div>
          <div className="flex justify-end">
            <span className="px-2 py-0.5 rounded-full text-[8.5px] font-extrabold text-white" style={{ backgroundColor: design.primary }}>
              {isBn ? 'মোট:' : 'Total:'} {total}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (design.headerLayout === 'ribbon-stamp') {
    return (
      <div className="w-full h-32 bg-white rounded-xl border overflow-hidden flex flex-col justify-between" style={{ borderColor: design.tableBorder }}>
        <div className="h-2.5 w-full" style={{ backgroundColor: design.primary }} />
        <div className="px-2.5 pt-1 flex items-start justify-between">
          <div>
            <div className="text-[9.5px] font-extrabold text-[#1E1B4B] leading-tight">{shop}</div>
            <div className="text-[7px] text-[#64748B]">{isBn ? 'ক্রেতা: রহিম' : 'Cust: Rahim'}</div>
          </div>
          <div className="text-[11px] font-black tracking-widest uppercase" style={{ color: design.primary }}>
            INVOICE
          </div>
        </div>
        <div className="px-2.5 space-y-1 text-[8px]">
          <div className="flex justify-between px-1.5 py-0.5 rounded font-bold" style={{ backgroundColor: design.tableHeaderBg, color: design.tableHeaderText }}>
            <span>{row1}</span><span>42,000</span>
          </div>
          <div className="flex justify-between px-1.5 text-[#334155]"><span>{row2}</span><span>2,400</span></div>
        </div>
        <div className="px-2.5 pb-2 flex justify-between items-center text-[8.5px] font-extrabold" style={{ color: design.primary }}>
          <span className="text-[7px] px-1.5 py-0.5 rounded" style={{ backgroundColor: design.badgeBg }}>PAID</span>
          <span>{total}</span>
        </div>
      </div>
    );
  }

  if (design.headerLayout === 'split-card') {
    return (
      <div className="w-full h-32 bg-white rounded-lg border p-2 flex flex-col justify-between" style={{ borderColor: design.tableBorder }}>
        <div className="grid grid-cols-5 gap-1.5 items-stretch">
          <div className="col-span-3 flex flex-col justify-center">
            <div className="text-[9.5px] font-extrabold" style={{ color: design.primary }}>{shop}</div>
            <div className="text-[7px] text-[#64748B]">01700-000000</div>
          </div>
          <div className="col-span-2 rounded-md p-1.5 text-white text-right flex flex-col justify-center" style={{ backgroundColor: design.primary }}>
            <div className="text-[6.5px] uppercase opacity-80">NO</div>
            <div className="text-[8px] font-extrabold leading-none">INV-0102</div>
          </div>
        </div>
        <div className="space-y-1 text-[8px] border-t border-b py-1" style={{ borderColor: design.tableBorder }}>
          <div className="flex justify-between font-semibold"><span>{row1}</span><span>42,000</span></div>
          <div className="flex justify-between text-[#475569]"><span>{row2}</span><span>2,400</span></div>
        </div>
        <div className="flex justify-between items-center text-[8.5px] font-extrabold">
          <span className="text-[#475569]">{isBn ? 'সর্বমোট' : 'Total'}</span>
          <span style={{ color: design.primary }}>{total}</span>
        </div>
      </div>
    );
  }

  // classic-centered default
  return (
    <div className="w-full h-32 bg-white rounded-xl border p-2 flex flex-col justify-between" style={{ borderColor: design.tableBorder }}>
      <div className="text-center border-b-4 border-double pb-1" style={{ borderColor: design.primary }}>
        <div className="text-[10px] font-extrabold" style={{ color: design.primary }}>{shop}</div>
        <div className="text-[7px] text-[#64748B]">{isBn ? 'ক্যাশ মেমো / ইনভয়েস' : 'CASH MEMO'}</div>
      </div>
      <div className="space-y-0.5 text-[8px]">
        <div className="flex justify-between px-1 py-0.5 font-bold rounded-xs" style={{ backgroundColor: design.tableHeaderBg, color: design.tableHeaderText }}>
          <span>{row1}</span><span>42,000</span>
        </div>
        <div className="flex justify-between px-1 text-[#334155]"><span>{row2}</span><span>2,400</span></div>
      </div>
      <div className="flex justify-between items-center border-t pt-1 text-[8.5px] font-extrabold" style={{ borderColor: design.tableBorder, color: design.primary }}>
        <span>{isBn ? 'সর্বমোট বিল' : 'Grand Total'}</span>
        <span>{total}</span>
      </div>
    </div>
  );
};

/**
 * Full realistic Demo Invoice preview rendered inside Settings when a design is selected.
 */
export const SettingsFullDemoInvoice: React.FC<DemoInvoiceProps> = ({
  design,
  shopSettings,
  lang,
}) => {
  const isEn = lang === 'en';
  const shopName = shopSettings.shopName || (isEn ? 'HisabNexa Electronics' : 'হিসাবনেক্সা ইলেকট্রনিক্স');
  const shopPhone = shopSettings.phone || '01700-000000';
  const shopAddress = shopSettings.address || (isEn ? 'Station Road, Dhaka' : 'স্টেশন রোড, ঢাকা');
  const logoSrc = shopSettings.logoUrl || '/assets/aistudio/Dark_Red_Smartphone_Orbit_Icon_11ca62de.png';
  const subtotal = 44400;
  const discount = 400;
  const grandTotal = 44000;
  const paid = 40000;
  const due = 4000;

  const isPastel = design.headerLayout === 'pastel-ticket';
  const isLuxury = design.headerLayout === 'luxury-frame';
  const isSwiss = design.headerLayout === 'swiss-grid';
  const isLeftAccent = design.headerLayout === 'left-accent';
  const isDarkBanner = design.headerLayout === 'dark-banner';
  const isBoldHeader = design.headerLayout === 'bold-header';
  const isRibbonStamp = design.headerLayout === 'ribbon-stamp';
  const isSplitCard = design.headerLayout === 'split-card';
  const isClassicCentered = design.headerLayout === 'classic-centered';

  const sheetRadius =
    design.rounded === 'none'
      ? 0
      : design.rounded === 'lg'
      ? 10
      : design.rounded === '2xl'
      ? 18
      : 14;

  const innerContent = (
    <div
      className="bg-white overflow-hidden"
      style={{
        borderRadius: isPastel ? 16 : isLuxury ? 4 : sheetRadius,
        border: isLuxury
          ? `1.5px solid ${design.accent}`
          : isPastel
          ? `1.5px dashed ${design.tableBorder}`
          : isSwiss
          ? `2px solid ${design.primary}`
          : `1px solid ${design.tableBorder}`,
        borderLeftWidth: isLeftAccent ? 8 : undefined,
        borderLeftColor: isLeftAccent ? design.primary : undefined,
      }}
    >
      {/* Top ribbon for Indigo Stamp */}
      {isRibbonStamp && <div className="h-3 w-full" style={{ backgroundColor: design.primary }} />}

      {/* Dark Banner / Bold Header */}
      {(isDarkBanner || isBoldHeader) && (
        <div
          className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-white"
          style={{
            backgroundColor: isDarkBanner ? design.primaryDark : design.primary,
            borderBottom: isDarkBanner ? `4px solid ${design.accent}` : undefined,
          }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-xl bg-white p-0.5 shrink-0 overflow-hidden">
              <img src={logoSrc} alt={shopName} className="w-full h-full object-cover rounded-lg" />
            </div>
            <div className="min-w-0">
              <div className="text-lg font-extrabold truncate">{shopName}</div>
              <div className="text-xs text-white/80 font-mono-num">
                {shopPhone} · {shopAddress}
              </div>
            </div>
          </div>
          <div className="text-right">
            <span
              className="inline-block px-3 py-1 rounded-full text-[11px] font-extrabold border"
              style={{
                backgroundColor: design.badgeBg,
                color: design.badgeText,
                borderColor: design.badgeBorder,
              }}
            >
              {isEn ? 'DEMO INVOICE' : 'ডেমো ইনভয়েস'}
            </span>
            <div className="text-xs font-mono-num text-white/85 mt-1">INV-0102</div>
          </div>
        </div>
      )}

      <div className="p-5 sm:p-6 space-y-4">
        {/* Classic Centered Header */}
        {isClassicCentered && (
          <div className="text-center pb-3.5 border-b-4 border-double space-y-1" style={{ borderColor: design.primary }}>
            <div className="w-12 h-12 rounded-xl border mx-auto overflow-hidden bg-white" style={{ borderColor: design.tableBorder }}>
              <img src={logoSrc} alt={shopName} className="w-full h-full object-cover" />
            </div>
            <h4 className="text-xl font-extrabold" style={{ color: design.primary }}>{shopName}</h4>
            <p className="text-xs text-[#475569]">{shopAddress} · {shopPhone}</p>
            <span
              className="inline-block px-3 py-0.5 rounded-full text-[11px] font-bold border"
              style={{ backgroundColor: design.badgeBg, color: design.badgeText, borderColor: design.badgeBorder }}
            >
              {isEn ? 'CASH MEMO / INVOICE' : 'ক্যাশ মেমো / ইনভয়েস'}
            </span>
          </div>
        )}

        {/* Luxury Frame Centered Crest Header */}
        {isLuxury && (
          <div className="text-center pb-3.5 border-b-2 space-y-1" style={{ borderColor: design.accent }}>
            <div className="inline-block px-4 py-1 text-[11px] font-extrabold tracking-widest uppercase bg-[#1C1917] text-[#FCD34D] rounded-xs">
              {isEn ? 'PREMIUM INVOICE' : 'প্রিমিয়াম ইনভয়েস'}
            </div>
            <h4 className="text-xl font-extrabold text-[#1C1917]">{shopName}</h4>
            <p className="text-xs text-[#57534E]">{shopAddress} · {shopPhone}</p>
          </div>
        )}

        {/* Swiss Grid Header */}
        {isSwiss && (
          <div className="flex flex-wrap items-end justify-between gap-3 pb-3 border-b-2" style={{ borderColor: design.primary }}>
            <div>
              <h4 className="text-xl font-black uppercase tracking-tight text-[#0F172A]">{shopName}</h4>
              <p className="text-xs text-[#475569]">{shopAddress} · {shopPhone}</p>
            </div>
            <div className="text-right">
              <span className="inline-block px-2.5 py-1 text-[11px] font-black bg-[#0F172A] text-white tracking-wider">
                INVOICE
              </span>
              <div className="text-xs font-mono-num font-bold text-[#0F172A] mt-1">INV-0102</div>
            </div>
          </div>
        )}

        {/* Left Accent / Pastel Ticket Header */}
        {(isLeftAccent || isPastel) && (
          <div
            className={`flex flex-wrap items-center justify-between gap-3 pb-3.5 ${
              isPastel ? 'border-b border-dotted' : 'border-b'
            }`}
            style={{ borderColor: design.tableBorder }}
          >
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl overflow-hidden border bg-white shrink-0" style={{ borderColor: design.tableBorder }}>
                <img src={logoSrc} alt={shopName} className="w-full h-full object-cover" />
              </div>
              <div>
                <h4 className="text-lg font-extrabold" style={{ color: design.primaryDark }}>{shopName}</h4>
                <p className="text-xs text-[#475569]">{shopPhone} · {shopAddress}</p>
              </div>
            </div>
            <span
              className="px-3 py-1 rounded-full text-xs font-bold border"
              style={{ backgroundColor: design.badgeBg, color: design.badgeText, borderColor: design.badgeBorder }}
            >
              INV-0102
            </span>
          </div>
        )}

        {/* Ribbon Stamp Header */}
        {isRibbonStamp && (
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b" style={{ borderColor: design.tableBorder }}>
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl overflow-hidden border bg-white shrink-0" style={{ borderColor: design.tableBorder }}>
                <img src={logoSrc} alt={shopName} className="w-full h-full object-cover" />
              </div>
              <div>
                <h4 className="text-lg font-extrabold text-[#1E1B4B]">{shopName}</h4>
                <p className="text-xs text-[#475569]">{shopAddress} · {shopPhone}</p>
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-black tracking-widest leading-none" style={{ color: design.primary }}>
                INVOICE
              </div>
              <div className="text-xs font-mono-num text-[#475569] mt-1">INV-0102</div>
            </div>
          </div>
        )}

        {/* Split Card Header */}
        {isSplitCard && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-stretch">
            <div className="sm:col-span-2 flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl overflow-hidden border bg-white shrink-0" style={{ borderColor: design.tableBorder }}>
                <img src={logoSrc} alt={shopName} className="w-full h-full object-cover" />
              </div>
              <div>
                <h4 className="text-lg font-extrabold" style={{ color: design.primary }}>{shopName}</h4>
                <p className="text-xs text-[#475569]">{shopAddress}</p>
                <p className="text-xs font-mono-num text-[#475569]">{shopPhone}</p>
              </div>
            </div>
            <div className="rounded-xl p-3 text-white flex flex-col justify-center sm:text-right" style={{ backgroundColor: design.primary }}>
              <div className="text-[10px] uppercase tracking-wider opacity-80">
                {isEn ? 'INVOICE NO' : 'ইনভয়েস নং'}
              </div>
              <div className="text-base font-extrabold font-mono-num">INV-0102</div>
              <div className="text-[11px] opacity-90">{isEn ? '28/12/2026' : '২৮/১২/২০২৬'}</div>
            </div>
          </div>
        )}

        {/* Customer & Invoice Info */}
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs ${
            isSwiss ? 'border divide-y sm:divide-y-0 sm:divide-x' : 'p-3 border'
          }`}
          style={{
            backgroundColor: design.softBg,
            borderColor: design.tableBorder,
            borderRadius: isSwiss ? 0 : 10,
          }}
        >
          <div className={isSwiss ? 'p-3' : ''}>
            <div className="text-[11px] font-semibold text-[#64748B]">{isEn ? 'Customer' : 'কাস্টমার'}</div>
            <div className="text-sm font-extrabold text-[#0F172A]">{isEn ? 'MD. Rahim Mia' : 'মোঃ রহিম মিয়া'}</div>
            <div className="font-mono-num text-[#334155]">01712-345678</div>
          </div>
          <div className={`${isSwiss ? 'p-3' : ''} sm:text-right`}>
            <div className="font-extrabold font-mono-num" style={{ color: design.primary }}>INV-0102</div>
            <div className="text-[#334155]">{isEn ? 'Date: 28/12/2026 05:15 PM' : 'তারিখ: ২৮/১২/২০২৬ ০৫:১৫ PM'}</div>
            <span
              className="inline-block mt-1 px-2 py-0.5 text-[10px] font-bold border rounded-full"
              style={{ backgroundColor: design.badgeBg, color: design.badgeText, borderColor: design.badgeBorder }}
            >
              {isEn ? 'Cash' : 'ক্যাশ'}
            </span>
          </div>
        </div>

        {/* Demo Items Table */}
        <div
          className="overflow-x-auto border"
          style={{
            borderColor: isSplitCard ? 'transparent' : design.tableBorder,
            borderRadius: isSwiss || isSplitCard ? 0 : 10,
          }}
        >
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr style={{ backgroundColor: design.tableHeaderBg, color: design.tableHeaderText }}>
                <th className="py-2 px-3 w-10">{isEn ? 'SL' : 'নং'}</th>
                <th className="py-2 px-3">{isEn ? 'Item' : 'পণ্যের নাম'}</th>
                <th className="py-2 px-3 text-center">{isEn ? 'Qty' : 'পরিমাণ'}</th>
                <th className="py-2 px-3 text-right">{isEn ? 'Rate' : 'দর'}</th>
                <th className="py-2 px-3 text-right">{isEn ? 'Total' : 'মোট'}</th>
              </tr>
            </thead>
            <tbody>
              {DEMO_ITEMS.map((item, idx) => (
                <tr
                  key={idx}
                  className={isPastel ? 'border-b border-dotted last:border-b-0' : 'border-b last:border-b-0'}
                  style={{
                    borderColor: design.tableBorder,
                    backgroundColor: design.stripedRows && idx % 2 === 1 ? design.softBg : '#FFFFFF',
                  }}
                >
                  <td className="py-2.5 px-3 font-extrabold tabular-nums" style={{ color: design.primary }}>
                    {isEn ? idx + 1 : toBnDigits(idx + 1)}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-bold text-[#0F172A]">{isEn ? item.nameEn : item.nameBn}</div>
                    <div className="text-[10.5px] text-[#64748B]">{isEn ? item.specEn : item.specBn}</div>
                  </td>
                  <td className="py-2.5 px-3 text-center font-semibold tabular-nums">
                    {isEn ? `${item.qty} pcs` : `${toBnDigits(item.qty)} পিস`}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{formatMoney(item.rate, lang)}</td>
                  <td className="py-2.5 px-3 text-right font-extrabold tabular-nums">{formatMoney(item.rate * item.qty, lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals Block (styled distinctly per layout) */}
        <div className="flex justify-end">
          <div
            className="w-full sm:w-72 overflow-hidden border text-xs"
            style={{
              borderColor: design.tableBorder,
              backgroundColor: design.softBg,
              borderRadius: isSwiss ? 0 : 12,
            }}
          >
            <div className="p-3 space-y-1">
              <div className="flex justify-between">
                <span>{isEn ? 'Subtotal' : 'মোট মূল্য'}</span>
                <span className="font-bold tabular-nums">{formatMoney(subtotal, lang)}</span>
              </div>
              <div className="flex justify-between">
                <span>{isEn ? 'Discount' : 'ডিসকাউন্ট'}</span>
                <span className="font-bold tabular-nums" style={{ color: design.primary }}>
                  -{formatMoney(discount, lang)}
                </span>
              </div>
              <div className="flex justify-between text-emerald-700 font-bold">
                <span>{isEn ? 'Paid (Cash)' : 'নগদ পরিশোধিত'}</span>
                <span className="tabular-nums">{formatMoney(paid, lang)}</span>
              </div>
              <div className="flex justify-between text-red-600 font-bold">
                <span>{isEn ? 'Due' : 'বাকি'}</span>
                <span className="tabular-nums">{formatMoney(due, lang)}</span>
              </div>
            </div>
            <div
              className="px-3 py-2 flex items-center justify-between text-sm font-extrabold"
              style={{
                backgroundColor:
                  isDarkBanner || isBoldHeader || isPastel || isLeftAccent
                    ? design.primary
                    : design.tableHeaderBg,
                color:
                  isDarkBanner || isBoldHeader || isPastel || isLeftAccent
                    ? '#FFFFFF'
                    : design.tableHeaderText,
              }}
            >
              <span>{isEn ? 'Grand Total' : 'সর্বমোট বিল'}</span>
              <span className="tabular-nums">{formatMoney(grandTotal, lang)}</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className="pt-4 grid grid-cols-2 gap-8 text-center text-[11px] text-[#64748B]"
        >
          <div className="border-t border-[#94A3B8] pt-1.5">{isEn ? 'Customer Signature' : 'ক্রেতার স্বাক্ষর'}</div>
          <div className="border-t border-[#94A3B8] pt-1.5">{isEn ? 'Seller Signature' : 'বিক্রেতার স্বাক্ষর'}</div>
        </div>
        <div
          className="text-center text-[10.5px] text-[#64748B] pt-2 border-t border-dashed"
          style={{ borderColor: design.tableBorder }}
        >
          {isEn ? 'Thank you, visit again!' : 'ধন্যবাদ, আবার আসবেন!'} · Powered by HisabNexa
        </div>
      </div>
    </div>
  );

  if (isPastel) {
    return (
      <div className="p-3 sm:p-4 rounded-2xl" style={{ backgroundColor: design.softBg, border: `1px solid ${design.tableBorder}` }}>
        {innerContent}
      </div>
    );
  }
  if (isLuxury) {
    return (
      <div className="p-1.5 rounded-lg border-2 bg-white" style={{ borderColor: design.primaryDark }}>
        {innerContent}
      </div>
    );
  }
  return innerContent;
};
