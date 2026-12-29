import { SaleInvoice, ShopSettings } from '../types';

export type InvoiceDesignId =
  | 'classic-maroon'
  | 'royal-navy'
  | 'emerald-modern'
  | 'slate-minimal'
  | 'amber-gold'
  | 'indigo-tech'
  | 'teal-corporate'
  | 'crimson-bold'
  | 'rose-elegant';

export type InvoiceHeaderLayout =
  | 'classic-centered'
  | 'dark-banner'
  | 'left-accent'
  | 'swiss-grid'
  | 'luxury-frame'
  | 'ribbon-stamp'
  | 'split-card'
  | 'bold-header'
  | 'pastel-ticket';

export interface InvoiceDesignConfig {
  id: InvoiceDesignId;
  nameBn: string;
  nameEn: string;
  descBn: string;
  descEn: string;
  primary: string;
  primaryDark: string;
  accent: string;
  tableHeaderBg: string;
  tableHeaderText: string;
  tableBorder: string;
  softBg: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  headerLayout: InvoiceHeaderLayout;
  bannerText?: string;
  stripedRows?: boolean;
  rounded: 'lg' | 'xl' | 'none' | '2xl';
  swatch: string;
}

export const INVOICE_DESIGN_STORAGE_KEY = 'hisabnexa_invoice_design';

export const INVOICE_DESIGNS: InvoiceDesignConfig[] = [
  {
    id: 'classic-maroon',
    nameBn: 'ক্লাসিক সেন্টার্ড',
    nameEn: 'Classic Centered',
    descBn: 'মাঝখানে দোকানের নাম, ডাবল লাইন রুল ও ট্রেডিশনাল ক্যাশ মেমো',
    descEn: 'Centered shop title with classic double rule & memo box',
    primary: '#8C0D18',
    primaryDark: '#52050B',
    accent: '#B91C1C',
    tableHeaderBg: '#FDE8EA',
    tableHeaderText: '#8C0D18',
    tableBorder: '#E5D8D9',
    softBg: '#FCFAFA',
    badgeBg: '#FDF0F1',
    badgeText: '#8C0D18',
    badgeBorder: '#EED3D5',
    headerLayout: 'classic-centered',
    rounded: 'xl',
    swatch: '#8C0D18',
  },
  {
    id: 'royal-navy',
    nameBn: 'রয়্যাল ব্যানার',
    nameEn: 'Royal Banner',
    descBn: 'গাঢ় নেভি ফুল-ব্যানার হেডার, গোল্ডেন স্ট্রাইপ ও ডার্ক টোটাল বার',
    descEn: 'Full-width dark navy hero banner with gold stripe & total bar',
    primary: '#0F294A',
    primaryDark: '#091A30',
    accent: '#D97706',
    tableHeaderBg: '#0F294A',
    tableHeaderText: '#FFFFFF',
    tableBorder: '#CBD5E1',
    softBg: '#F8FAFC',
    badgeBg: '#FEF3C7',
    badgeText: '#92400E',
    badgeBorder: '#FCD34D',
    headerLayout: 'dark-banner',
    bannerText: '#FFFFFF',
    stripedRows: true,
    rounded: 'lg',
    swatch: '#0F294A',
  },
  {
    id: 'emerald-modern',
    nameBn: 'এমারেল্ড সাইডবার',
    nameEn: 'Emerald Sidebar',
    descBn: 'বাম পাশে চওড়া সবুজ বার, ফ্লোটিং পিল কার্ড ও আধুনিক লেআউট',
    descEn: 'Bold vertical left accent bar with rounded pill cards',
    primary: '#047857',
    primaryDark: '#064E3B',
    accent: '#10B981',
    tableHeaderBg: '#ECFDF5',
    tableHeaderText: '#065F46',
    tableBorder: '#A7F3D0',
    softBg: '#F4FBF8',
    badgeBg: '#D1FAE5',
    badgeText: '#065F46',
    badgeBorder: '#6EE7B7',
    headerLayout: 'left-accent',
    rounded: '2xl',
    swatch: '#047857',
  },
  {
    id: 'slate-minimal',
    nameBn: 'সুইস গ্রিড',
    nameEn: 'Swiss Grid',
    descBn: 'শার্প স্কয়ার অ্যাকাউন্টিং গ্রিড, পরিষ্কার হেয়ারলাইন ও মনোক্রোম ছাপ',
    descEn: 'Sharp monochrome accounting grid with clean hairline rules',
    primary: '#1E293B',
    primaryDark: '#0F172A',
    accent: '#475569',
    tableHeaderBg: '#F1F5F9',
    tableHeaderText: '#0F172A',
    tableBorder: '#94A3B8',
    softBg: '#F8FAFC',
    badgeBg: '#0F172A',
    badgeText: '#FFFFFF',
    badgeBorder: '#0F172A',
    headerLayout: 'swiss-grid',
    rounded: 'none',
    swatch: '#1E293B',
  },
  {
    id: 'amber-gold',
    nameBn: 'লাক্সারি ফ্রেম',
    nameEn: 'Luxury Frame',
    descBn: 'ডাবল সোনালি-কালো ফ্রেম, সেন্টার্ড ক্রেস্ট ও প্রিমিয়াম গোল্ড হাইলাইট',
    descEn: 'Double obsidian-gold frame with centered crest & gilded total',
    primary: '#B45309',
    primaryDark: '#1C1917',
    accent: '#F59E0B',
    tableHeaderBg: '#1C1917',
    tableHeaderText: '#FCD34D',
    tableBorder: '#D6D3D1',
    softBg: '#FFFBEB',
    badgeBg: '#FEF3C7',
    badgeText: '#92400E',
    badgeBorder: '#F59E0B',
    headerLayout: 'luxury-frame',
    bannerText: '#FCD34D',
    rounded: 'lg',
    swatch: '#B45309',
  },
  {
    id: 'indigo-tech',
    nameBn: 'ইন্ডিগো স্ট্যাম্প',
    nameEn: 'Indigo Stamp',
    descBn: 'উপরে চওড়া ইন্ডিগো ফিতা, বড় ডানপাশের INVOICE স্ট্যাম্প ও স্ট্রাইপ টেবিল',
    descEn: 'Top color ribbon with bold right-side INVOICE stamp',
    primary: '#4338CA',
    primaryDark: '#312E81',
    accent: '#6366F1',
    tableHeaderBg: '#EEF2FF',
    tableHeaderText: '#312E81',
    tableBorder: '#C7D2FE',
    softBg: '#F5F7FF',
    badgeBg: '#E0E7FF',
    badgeText: '#3730A3',
    badgeBorder: '#A5B4FC',
    headerLayout: 'ribbon-stamp',
    stripedRows: true,
    rounded: 'xl',
    swatch: '#4338CA',
  },
  {
    id: 'teal-corporate',
    nameBn: 'টিল স্প্লিট কার্ড',
    nameEn: 'Teal Split Card',
    descBn: 'ডানপাশে রঙিন ইনভয়েস মেটা কার্ড ও পরিষ্কার হরাইজন্টাল লাইন টেবিল',
    descEn: 'Left shop info with colored right meta card & clean row lines',
    primary: '#0F766E',
    primaryDark: '#134E4A',
    accent: '#14B8A6',
    tableHeaderBg: '#0F766E',
    tableHeaderText: '#FFFFFF',
    tableBorder: '#99F6E4',
    softBg: '#F0FDFA',
    badgeBg: '#CCFBF1',
    badgeText: '#115E59',
    badgeBorder: '#5EEAD4',
    headerLayout: 'split-card',
    stripedRows: true,
    rounded: 'lg',
    swatch: '#0F766E',
  },
  {
    id: 'crimson-bold',
    nameBn: 'ক্রিমসন বোল্ড স্ল্যাব',
    nameEn: 'Crimson Bold Slab',
    descBn: 'সলিড লাল হেডার স্ল্যাব, গাঢ় টেবিল বার ও হাইলাইট করা টোটাল বক্স',
    descEn: 'Solid crimson header slab with inverted total highlight box',
    primary: '#B91C1C',
    primaryDark: '#7F1D1D',
    accent: '#EF4444',
    tableHeaderBg: '#1F2937',
    tableHeaderText: '#FFFFFF',
    tableBorder: '#FCA5A5',
    softBg: '#FEF2F2',
    badgeBg: '#FFFFFF',
    badgeText: '#B91C1C',
    badgeBorder: '#FECACA',
    headerLayout: 'bold-header',
    rounded: 'lg',
    swatch: '#B91C1C',
  },
  {
    id: 'rose-elegant',
    nameBn: 'রোজ টিকেট ম্যাট',
    nameEn: 'Rose Ticket Mat',
    descBn: 'নরম গোলাপি আউটার ফ্রেমের ভেতর ডটেড লাইনসহ মার্জিত টিকেট ইনভয়েস',
    descEn: 'Soft pastel outer frame with inner dotted-line ticket sheet',
    primary: '#9D174D',
    primaryDark: '#831843',
    accent: '#DB2777',
    tableHeaderBg: '#FCE7F3',
    tableHeaderText: '#831843',
    tableBorder: '#F9A8D4',
    softBg: '#FDF2F8',
    badgeBg: '#FCE7F3',
    badgeText: '#9D174D',
    badgeBorder: '#F9A8D4',
    headerLayout: 'pastel-ticket',
    stripedRows: true,
    rounded: '2xl',
    swatch: '#9D174D',
  },
];

export function getInvoiceDesign(id?: string | null): InvoiceDesignConfig {
  const found = INVOICE_DESIGNS.find((d) => d.id === id);
  return found || INVOICE_DESIGNS[0];
}

export function getSavedInvoiceDesign(): InvoiceDesignId {
  try {
    const raw = window.localStorage.getItem(INVOICE_DESIGN_STORAGE_KEY);
    if (raw && INVOICE_DESIGNS.some((d) => d.id === raw)) {
      return raw as InvoiceDesignId;
    }
  } catch {
    // ignore storage errors
  }
  return 'classic-maroon';
}

export function saveInvoiceDesign(id: InvoiceDesignId): void {
  try {
    window.localStorage.setItem(INVOICE_DESIGN_STORAGE_KEY, id);
  } catch {
    // ignore storage errors
  }
}

export function buildInvoiceQrPayload(
  invoice: Pick<
    SaleInvoice,
    'invoiceNo' | 'saleDate' | 'customerName' | 'customerPhone' | 'grandTotal' | 'paidAmount' | 'dueAmount'
  >,
  shopSettings: Pick<ShopSettings, 'shopName' | 'phone'>
): string {
  const lines = [
    `INV: ${invoice.invoiceNo}`,
    shopSettings.shopName ? `Shop: ${shopSettings.shopName}` : '',
    shopSettings.phone ? `Tel: ${shopSettings.phone}` : '',
    `Date: ${invoice.saleDate}`,
    `Cust: ${invoice.customerName}${invoice.customerPhone ? ` (${invoice.customerPhone})` : ''}`,
    `Total: BDT ${invoice.grandTotal}`,
    `Paid: BDT ${invoice.paidAmount}`,
    `Due: BDT ${invoice.dueAmount}`,
  ].filter(Boolean);
  return lines.join('\n');
}
