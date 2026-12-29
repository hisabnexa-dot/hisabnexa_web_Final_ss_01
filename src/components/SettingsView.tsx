import React, { useEffect, useState } from 'react';
import {
  Store,
  Save,
  CheckCircle2,
  Languages,
  Upload,
  Trash2,
  Palette,
  Check,
  UserCircle2,
  Phone,
  FileDown,
  Clock,
  BellRing,
  Loader2,
  Smartphone,
  Copy,
  Database,
  ChevronDown,
  ChevronUp,
  FileText,
} from 'lucide-react';
import { ActiveSession, DashboardMetricOverrides, Language, Product, ShopSettings, SupabaseConfig } from '../types';
import { SettingsDataControls } from './SettingsDataControls';
import { DesktopInstallCard } from './DesktopInstallCard';
import { MiniInvoiceCardPreview, SettingsFullDemoInvoice } from './SettingsInvoiceDemoPreview';
import { APP_THEMES, ThemeId } from '../utils/theme';
import {
  INVOICE_DESIGNS,
  InvoiceDesignId,
  getSavedInvoiceDesign,
  saveInvoiceDesign,
} from '../utils/invoiceDesigns';
import {
  AutoReportConfig,
  DEFAULT_AUTO_REPORT_CONFIG,
  formatBangladeshDateTime,
  formatScheduleTimeLabel,
} from '../utils/reportSchedule';
import { FullReportSummaryStats } from '../services/fullReportPdfService';
import { formatCount, formatMoney } from '../data/translations';
import {
  APP_RELEASE_SETUP_SQL,
  AppReleaseInfo,
  deleteActiveAppRelease,
  fetchLatestAppRelease,
  isGoogleDriveUrl,
  saveAppRelease,
} from '../services/supabaseService';

interface SettingsViewProps {
  lang: Language;
  onSetLang: (lang: Language) => void;
  session?: ActiveSession | null;
  shopSettings: ShopSettings;
  onSaveShopSettings: (settings: ShopSettings) => void;
  supabaseConfig?: SupabaseConfig;
  themeId: ThemeId;
  onSelectTheme: (theme: ThemeId) => void;
  autoReportConfig?: AutoReportConfig;
  onUpdateAutoReportConfig?: (cfg: AutoReportConfig) => void;
  fullReportSummary?: FullReportSummaryStats;
  onDownloadFullReport?: (source?: 'manual' | 'auto') => Promise<{ pageCount: number; fileName: string } | null>;
  autoMetrics?: Required<DashboardMetricOverrides>;
  metricOverrides?: DashboardMetricOverrides;
  products?: Product[];
  onVerifyPassword?: (password: string) => Promise<{ ok: boolean; error?: string }>;
  onSaveMetricOverrides?: (next: DashboardMetricOverrides) => Promise<void> | void;
  onSaveProductOverride?: (updated: Product) => Promise<boolean | void> | void;
  onFullAccountReset?: () => Promise<{ ok: boolean; errors?: string[] }>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  lang,
  onSetLang,
  session,
  shopSettings,
  onSaveShopSettings,
  supabaseConfig,
  themeId,
  onSelectTheme,
  autoReportConfig,
  onUpdateAutoReportConfig,
  fullReportSummary,
  onDownloadFullReport,
  autoMetrics,
  metricOverrides,
  products,
  onVerifyPassword,
  onSaveMetricOverrides,
  onSaveProductOverride,
  onFullAccountReset,
}) => {
  const [form, setForm] = useState<ShopSettings>(shopSettings);
  const [saved, setSaved] = useState(false);
  const [downloadingReport, setDownloadingReport] = useState(false);
  const [reportDoneText, setReportDoneText] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [clockTick, setClockTick] = useState<number>(() => Date.now());
  const reportCfg = autoReportConfig || DEFAULT_AUTO_REPORT_CONFIG;
  const [invoiceDesignId, setInvoiceDesignId] = useState<InvoiceDesignId>(() =>
    getSavedInvoiceDesign()
  );

  const handleSelectInvoiceDesign = (id: InvoiceDesignId) => {
    setInvoiceDesignId(id);
    saveInvoiceDesign(id);
    window.dispatchEvent(new CustomEvent('hn-invoice-design-changed', { detail: id }));
  };

  // Owner-only Android APK Release manager state
  const [apkOpen, setApkOpen] = useState(false);
  const [apkSqlOpen, setApkSqlOpen] = useState(false);
  const [apkSqlCopied, setApkSqlCopied] = useState(false);
  const [apkRelease, setApkRelease] = useState<AppReleaseInfo | null>(null);
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [apkUrlInput, setApkUrlInput] = useState('');
  const [apkVersion, setApkVersion] = useState('');
  const [apkUpdateNote, setApkUpdateNote] = useState('');
  const [apkSaving, setApkSaving] = useState(false);
  const [apkMsg, setApkMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!supabaseConfig?.enabled) return;
    if (session && session.role !== 'owner') return;
    let active = true;
    fetchLatestAppRelease(supabaseConfig)
      .then((res) => {
        if (!active) return;
        if (res) {
          setApkRelease(res);
          setApkUrlInput(res.apkUrl);
          setApkVersion(res.version || '');
          setApkUpdateNote(res.updateNote || '');
        } else {
          setApkRelease(null);
          setApkUrlInput('');
          setApkVersion('');
          setApkUpdateNote('');
        }
      })
      .catch(() => {
        // ignore lookup error
      });
    return () => {
      active = false;
    };
  }, [supabaseConfig, session]);

  const handleSaveApkRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabaseConfig?.enabled) return;
    setApkSaving(true);
    setApkMsg(null);
    const res = await saveAppRelease(supabaseConfig, {
      apkFile,
      apkUrl: apkUrlInput,
      version: apkVersion,
      updateNote: apkUpdateNote,
      fileName:
        apkFile?.name ||
        (isGoogleDriveUrl(apkUrlInput) ? '' : apkRelease?.fileName || ''),
      userId: session?.userId,
    });
    setApkSaving(false);
    if (!res.ok) {
      setApkMsg({ tone: 'err', text: res.error || 'APK সেভ করা যায়নি।' });
      return;
    }
    if (res.release) {
      setApkRelease(res.release);
      setApkUrlInput(res.release.apkUrl);
    }
    setApkFile(null);
    setApkMsg({
      tone: 'ok',
      text:
        lang === 'bn'
          ? 'APK / Google Drive লিংক সেভ হয়েছে! লগইন পেজ থেকে এখন ডাউনলোড করা যাবে।'
          : 'APK / Google Drive link saved! It is now available on the login page.',
    });
  };

  const handleDeleteApkRelease = async () => {
    if (!supabaseConfig?.enabled || apkSaving) return;
    setApkSaving(true);
    setApkMsg(null);
    const res = await deleteActiveAppRelease(supabaseConfig);
    setApkSaving(false);
    if (!res.ok) {
      setApkMsg({
        tone: 'err',
        text: res.error || (lang === 'bn' ? 'লিংক ডিলিট করা যায়নি।' : 'Could not remove link.'),
      });
      return;
    }
    setApkRelease(null);
    setApkUrlInput('');
    setApkVersion('');
    setApkUpdateNote('');
    setApkFile(null);
    setApkMsg({
      tone: 'ok',
      text:
        lang === 'bn'
          ? 'APK / Google Drive লিংক সরিয়ে দেওয়া হয়েছে।'
          : 'APK / Google Drive link removed.',
    });
  };

  const handleCopyApkSql = async () => {
    try {
      await navigator.clipboard.writeText(APP_RELEASE_SETUP_SQL);
      setApkSqlCopied(true);
      window.setTimeout(() => setApkSqlCopied(false), 2500);
    } catch {
      setApkSqlCopied(false);
    }
  };

  useEffect(() => {
    setForm(shopSettings);
  }, [shopSettings]);

  useEffect(() => {
    const id = window.setInterval(() => setClockTick(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, []);

  const handleManualDownload = async () => {
    if (!onDownloadFullReport || downloadingReport) return;
    setDownloadingReport(true);
    setReportDoneText(null);
    try {
      const res = await onDownloadFullReport('manual');
      if (res) {
        setReportDoneText(
          lang === 'bn'
            ? `${formatCount(res.pageCount, lang)} পৃষ্ঠার PDF ডাউনলোড হয়েছে!`
            : `Downloaded ${res.pageCount}-page PDF!`
        );
        setTimeout(() => setReportDoneText(null), 4000);
      }
    } finally {
      setDownloadingReport(false);
    }
  };

  const handleRequestNotifPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const perm = await Notification.requestPermission();
      setNotifPermission(perm);
      if (onUpdateAutoReportConfig) {
        onUpdateAutoReportConfig({ ...reportCfg, browserNotifEnabled: perm === 'granted' });
      }
    } catch {
      // ignore permission errors
    }
  };

  const applyTimePreset = (hour12: number, minute: number, ampm: 'AM' | 'PM') => {
    if (!onUpdateAutoReportConfig) return;
    onUpdateAutoReportConfig({
      ...reportCfg,
      enabled: true,
      hour12,
      minute,
      ampm,
      lastRunDateBD: '',
    });
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveShopSettings(form);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 200;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, size, size);
        const scale = Math.min(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        const dataUrl = canvas.toDataURL('image/png');
        const nextSettings = { ...form, logoUrl: dataUrl };
        setForm(nextSettings);
        onSaveShopSettings(nextSettings);
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveLogo = () => {
    const nextSettings = { ...form, logoUrl: '' };
    setForm(nextSettings);
    onSaveShopSettings(nextSettings);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Language Settings Card */}
      <section className="bg-white border border-[#EFE3E4] rounded-3xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center">
            <Languages className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-[#1F1214]">
              {lang === 'bn' ? 'ভাষা নির্বাচন করুন (Language)' : 'App Language'}
            </h3>
            <p className="text-xs text-[#7D6669]">
              {lang === 'bn'
                ? 'সম্পূর্ণ ওয়েবসাইট বাংলা বা ইংরেজিতে ব্যবহার করুন'
                : 'Switch the entire web app between Bengali and English'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 bg-[#FAF5F5] p-1 rounded-full border border-[#EFE3E4]">
          <button
            type="button"
            onClick={() => onSetLang('bn')}
            className={`px-4 py-2 rounded-full text-xs font-bold cursor-pointer transition-colors ${
              lang === 'bn'
                ? 'bg-[#8C0D18] text-white'
                : 'text-[#4B393B] hover:text-[#1F1214]'
            }`}
          >
            বাংলা
          </button>
          <button
            type="button"
            onClick={() => onSetLang('en')}
            className={`px-4 py-2 rounded-full text-xs font-bold cursor-pointer transition-colors ${
              lang === 'en'
                ? 'bg-[#8C0D18] text-white'
                : 'text-[#4B393B] hover:text-[#1F1214]'
            }`}
          >
            English
          </button>
        </div>
      </section>

      {/* Desktop App Install (Standalone PWA) */}
      <DesktopInstallCard lang={lang} />

      {/* Theme Color Picker Card */}
      <section className="bg-white border border-[#EFE3E4] rounded-3xl p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center">
            <Palette className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-[#1F1214]">
              {lang === 'bn' ? 'থিম কালার নির্বাচন করুন' : 'App Theme Color'}
            </h3>
            <p className="text-xs text-[#7D6669]">
              {lang === 'bn'
                ? 'পছন্দের রঙ নির্বাচন করুন, সাথে সাথে সম্পূর্ণ ওয়েবসাইটের রঙ পরিবর্তন হবে'
                : 'Pick a color theme to update the entire app immediately'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {APP_THEMES.map((theme) => {
            const active = themeId === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => onSelectTheme(theme.id)}
                className={`flex flex-col items-center justify-center gap-2 p-3 rounded-2xl border transition-all cursor-pointer ${
                  active
                    ? 'border-[#1F1214] bg-[#FAF7F7] shadow-xs ring-2 ring-black/10'
                    : 'border-[#EFE3E4] bg-white hover:bg-[#FCF9F9]'
                }`}
              >
                <span
                  className="w-9 h-9 rounded-full flex items-center justify-center shadow-xs border border-black/10"
                  style={{ backgroundColor: theme.swatch }}
                >
                  {active && (
                    <Check
                      className="w-4 h-4 stroke-[3]"
                      style={{ color: theme.onPrimary }}
                    />
                  )}
                </span>
                <span className="text-[11px] font-bold text-[#1F1214] leading-tight text-center">
                  {lang === 'bn' ? theme.nameBn : theme.nameEn}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Invoice Design Selector (9 genuinely distinct Demo Invoice designs) */}
      <section className="bg-white border border-[#EFE3E4] rounded-3xl p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-[#1F1214]">
              {lang === 'bn' ? 'ইনভয়েস ডিজাইন সিলেক্ট করুন' : 'Select Invoice Design'}
            </h3>
            <p className="text-xs text-[#7D6669]">
              {lang === 'bn'
                ? 'যেকোনো একটি ডিজাইনে ক্লিক করুন — নিচে সম্পূর্ণ ডেমো ইনভয়েস দেখাবে'
                : 'Click any design below to preview the complete demo invoice layout'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {INVOICE_DESIGNS.map((design) => {
            const active = invoiceDesignId === design.id;
            return (
              <button
                key={design.id}
                type="button"
                onClick={() => handleSelectInvoiceDesign(design.id)}
                className={`group text-left rounded-2xl border p-3 transition-all cursor-pointer flex flex-col gap-2.5 relative ${
                  active
                    ? 'border-[#1F1214] bg-[#FAF7F7] ring-2 ring-black/10 shadow-xs'
                    : 'border-[#EFE3E4] bg-white hover:bg-[#FCF9F9] hover:border-[#D9C7C9]'
                }`}
              >
                <div className="relative w-full">
                  <MiniInvoiceCardPreview design={design} lang={lang} />
                  {active && (
                    <span
                      className="absolute top-1.5 right-1.5 w-5.5 h-5.5 rounded-full flex items-center justify-center shadow-sm border-2 border-white"
                      style={{ backgroundColor: design.primary, color: '#FFFFFF' }}
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  )}
                </div>

                <div className="flex items-start justify-between gap-2 px-0.5">
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-[#1F1214] flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                        style={{ backgroundColor: design.swatch }}
                      />
                      <span className="truncate">
                        {lang === 'bn' ? design.nameBn : design.nameEn}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-[#7D6669] leading-snug mt-0.5">
                      {lang === 'bn' ? design.descBn : design.descEn}
                    </div>
                  </div>
                  {active && (
                    <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-full shrink-0">
                      {lang === 'bn' ? 'চালু' : 'Active'}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Full Live Demo Invoice Preview for the Selected Design */}
        {(() => {
          const activeDesign = INVOICE_DESIGNS.find((d) => d.id === invoiceDesignId) || INVOICE_DESIGNS[0];
          return (
            <div className="pt-4 border-t border-[#EFE3E4] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-extrabold text-[#1F1214] flex items-center gap-2">
                  <span
                    className="w-3 h-3 rounded-full border border-black/10"
                    style={{ backgroundColor: activeDesign.swatch }}
                  />
                  <span>
                    {lang === 'bn'
                      ? `সম্পূর্ণ ডেমো ইনভয়েস: ${activeDesign.nameBn}`
                      : `Full Demo Invoice: ${activeDesign.nameEn}`}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-[#7D6669]">
                  {lang === 'bn'
                    ? 'A4 ও A5 প্রিন্ট ও প্রিভিউতে এই ডিজাইন দেখাবে'
                    : 'Applied to A4 & A5 previews and prints'}
                </span>
              </div>
              <div className="bg-[#FAF6F6] border border-[#EFE3E4] rounded-2xl p-3 sm:p-5">
                <SettingsFullDemoInvoice
                  design={activeDesign}
                  shopSettings={form}
                  lang={lang}
                />
              </div>
            </div>
          );
        })()}
      </section>

      {/* Account / ID Info Card (Top — separate from Shop Name) */}
      {session && (
        <section className="bg-white border border-[#EFE3E4] rounded-3xl p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center">
              <UserCircle2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-[#1F1214]">
                {lang === 'bn' ? 'আইডির তথ্য (অ্যাকাউন্ট)' : 'Account / ID Details'}
              </h3>
              <p className="text-xs text-[#7D6669]">
                {lang === 'bn'
                  ? 'লগইন করা আইডির নাম ও মোবাইল নম্বর'
                  : 'Personal name and login phone number of this account'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="rounded-2xl bg-[#FCF9F9] border border-[#EFE3E4] px-4 py-3">
              <div className="text-[11px] font-bold text-[#7D6669] mb-0.5">
                {lang === 'bn' ? 'আইডির নাম' : 'Account Name'}
              </div>
              <div className="text-sm font-extrabold text-[#1F1214]">
                {session.displayName || (lang === 'bn' ? 'মালিক' : 'Owner')}
              </div>
            </div>

            <div className="rounded-2xl bg-[#FCF9F9] border border-[#EFE3E4] px-4 py-3">
              <div className="text-[11px] font-bold text-[#7D6669] mb-0.5 flex items-center gap-1">
                <Phone className="w-3 h-3 text-[#8C0D18]" />
                <span>{lang === 'bn' ? 'আইডির ফোন নাম্বার' : 'Login Phone Number'}</span>
              </div>
              <div className="text-sm font-extrabold text-[#1F1214] font-mono-num">
                {session.phone || shopSettings.phone || '-'}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Shop Info & Logo Settings (Reflected in Sidebar, Topbar & Invoices) */}
      <section className="bg-white border border-[#EFE3E4] rounded-3xl p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center">
            <Store className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-[#1F1214]">
              {lang === 'bn' ? 'দোকান, লোগো ও ঠিকানা' : 'Shop Profile, Logo & Address'}
            </h3>
            <p className="text-xs text-[#7D6669]">
              {lang === 'bn'
                ? 'অ্যাপে থাকা দোকানের নাম, লোগো ও ঠিকানা এখানে, ড্যাশবোর্ড ও প্রতিটি ইনভয়েসে দেখাবে'
                : 'Synced from your app and shown across the header, dashboard, and invoices'}
            </p>
          </div>
        </div>

        {/* Shop Logo Uploader & Monogram */}
        <div className="rounded-2xl bg-[#FCF9F9] border border-[#EFE3E4] p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-2xl border border-[#E7D7D8] bg-white flex items-center justify-center overflow-hidden shrink-0">
              <img
                src={form.logoUrl || '/assets/aistudio/Dark_Red_Smartphone_Orbit_Icon_11ca62de.png'}
                alt={form.shopName || 'HisabNexa'}
                className={form.logoUrl ? 'w-full h-full object-contain' : 'w-full h-full object-cover scale-[1.04]'}
              />
            </div>
            <div>
              <div className="text-sm font-bold text-[#1F1214]">
                {lang === 'bn' ? 'দোকানের লোগো' : 'Shop Logo'}
              </div>
              <div className="text-xs text-[#7D6669]">
                {lang === 'bn'
                  ? 'ছবি আপলোড করুন অথবা সংক্ষিপ্ত লোগো অক্ষর দিন — ওয়েব ও মোবাইল অ্যাপ দুই জায়গায় একই লোগো সেট হবে'
                  : 'Upload an image or set a short monogram — the same logo syncs across web and mobile app'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#8C0D18] hover:bg-[#700912] text-white text-xs font-bold cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'লোগো আপলোড' : 'Upload Logo'}</span>
              <input
                type="file"
                accept="image/*"
                onChange={handleLogoFileChange}
                className="hidden"
              />
            </label>

            {form.logoUrl && (
              <button
                type="button"
                onClick={handleRemoveLogo}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[#E7D7D8] bg-white hover:bg-red-50 text-red-700 text-xs font-bold cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'মুছুন' : 'Remove'}</span>
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
          <div>
            <label className="block text-xs font-bold text-[#4B393B] mb-1">
              {lang === 'bn' ? 'দোকানের নাম' : 'Shop Name'}
            </label>
            <input
              type="text"
              value={form.shopName}
              onChange={(e) => setForm({ ...form, shopName: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#E7D7D8] text-sm font-semibold"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-[#4B393B] mb-1">
              {lang === 'bn' ? 'দোকানের মোবাইল নম্বর' : 'Shop Phone Number'}
            </label>
            <input
              type="text"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#E7D7D8] text-sm font-mono-num"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-[#4B393B] mb-1">
              {lang === 'bn' ? 'দোকানের ঠিকানা' : 'Shop Address'}
            </label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#E7D7D8] text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-[#4B393B] mb-1">
              {lang === 'bn' ? 'লোগো অক্ষর (১–২ অক্ষর)' : 'Logo Monogram (1–2 chars)'}
            </label>
            <input
              type="text"
              maxLength={3}
              value={form.logoText}
              onChange={(e) => setForm({ ...form, logoText: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#E7D7D8] text-sm font-bold"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-[#4B393B] mb-1">
              {lang === 'bn' ? 'কম স্টক সতর্কতা সীমা (পিস)' : 'Low Stock Alert Limit (Pcs)'}
            </label>
            <input
              type="number"
              min="1"
              value={form.lowStockDefault}
              onChange={(e) =>
                setForm({ ...form, lowStockDefault: Math.max(1, Number(e.target.value) || 5) })
              }
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#E7D7D8] text-sm font-bold tabular-nums"
            />
          </div>

          <div className="sm:col-span-2 flex items-center justify-between pt-2">
            {saved ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                {lang === 'bn' ? 'তথ্য সেভ হয়েছে!' : 'Settings saved!'}
              </span>
            ) : (
              <span />
            )}

            <button
              type="submit"
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#8C0D18] hover:bg-[#700912] text-white text-sm font-bold cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{lang === 'bn' ? 'সেভ করুন' : 'Save Settings'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Full Business Report PDF & Daily 24-Hour Auto Download Card */}
      {onDownloadFullReport && (
        <section className="bg-white border border-[#EFE3E4] rounded-3xl p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center shrink-0">
                <FileDown className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-[#1F1214]">
                  {lang === 'bn'
                    ? 'সম্পূর্ণ রিপোর্ট PDF ও অটো ডাউনলোড'
                    : 'Full Report PDF & Auto Download'}
                </h3>
                <p className="text-xs text-[#7D6669] leading-relaxed">
                  {lang === 'bn'
                    ? 'স্টকের সব পণ্যের সম্পূর্ণ লিস্ট (নাম, র‍্যাম, রোম, কালার ও মোট মূল্য) এবং আজকের দৈনিক রিপোর্ট (বিক্রি, খরচ, লাভ/লস, ক্যাশ) একসাথে PDF আকারে ডাউনলোড করুন।'
                    : 'Download the full stock product list (name, RAM, ROM, color stock & total value) together with today’s daily report (sales, expenses, profit/loss, cash) as a PDF.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleManualDownload}
              disabled={downloadingReport}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#8C0D18] hover:bg-[#700912] disabled:opacity-60 text-white text-sm font-bold cursor-pointer whitespace-nowrap shadow-xs transition-colors"
            >
              {downloadingReport ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileDown className="w-4 h-4" />
              )}
              <span>
                {downloadingReport
                  ? lang === 'bn'
                    ? 'তৈরি হচ্ছে...'
                    : 'Generating...'
                  : lang === 'bn'
                  ? 'সম্পূর্ণ রিপোর্ট ডাউনলোড (PDF)'
                  : 'Download Full Report (PDF)'}
              </span>
            </button>
          </div>

          {reportDoneText && (
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{reportDoneText}</span>
            </div>
          )}

          {/* Live Summary Snapshot */}
          {fullReportSummary && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-2xl bg-[#FCF9F9] border border-[#EFE3E4] p-3">
                <div className="text-[11px] font-semibold text-[#7D6669]">
                  {lang === 'bn' ? 'আজকের বিক্রি' : "Today's Sales"}
                </div>
                <div className="text-sm font-extrabold text-[#8C0D18] tabular-nums mt-0.5">
                  {formatMoney(fullReportSummary.todaySales, lang)}
                </div>
              </div>
              <div className="rounded-2xl bg-[#ECFDF5] border border-emerald-200/80 p-3">
                <div className="text-[11px] font-semibold text-emerald-800">
                  {lang === 'bn' ? 'এখন ক্যাশে আছে' : 'Current Cash'}
                </div>
                <div className="text-sm font-extrabold text-emerald-800 tabular-nums mt-0.5">
                  {formatMoney(fullReportSummary.currentCash, lang)}
                </div>
              </div>
              <div className="rounded-2xl bg-[#FCF9F9] border border-[#EFE3E4] p-3">
                <div className="text-[11px] font-semibold text-[#7D6669]">
                  {lang === 'bn' ? 'মাসিক বিক্রি / বাকি' : 'Month Sale / Due'}
                </div>
                <div className="text-xs font-extrabold text-[#1F1214] tabular-nums mt-0.5">
                  {formatMoney(fullReportSummary.monthSales, lang)}
                </div>
                <div className="text-[10px] font-bold text-red-600 tabular-nums">
                  {lang === 'bn' ? 'বাকি:' : 'Due:'}{' '}
                  {formatMoney(fullReportSummary.monthDue, lang)}
                </div>
              </div>
              <div className="rounded-2xl bg-[#FCF9F9] border border-[#EFE3E4] p-3">
                <div className="text-[11px] font-semibold text-[#7D6669]">
                  {lang === 'bn' ? 'ইনভয়েস (আজ / মোট)' : 'Invoices (Today / Total)'}
                </div>
                <div className="text-sm font-extrabold text-[#1F1214] tabular-nums mt-0.5">
                  {formatCount(fullReportSummary.todayInvoiceCount, lang)} /{' '}
                  {formatCount(fullReportSummary.totalSalesInvoiceCount, lang)}
                </div>
              </div>
            </div>
          )}

          {/* Auto Download Schedule (Every 24 Hours — Bangladesh Time) */}
          {onUpdateAutoReportConfig && (
            <div className="rounded-2xl border border-[#E8D6D8] bg-[#FCF9F9] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-white border border-[#EFE3E4] text-[#8C0D18] flex items-center justify-center shrink-0">
                    <Clock className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-[#1F1214]">
                      {lang === 'bn'
                        ? 'অটো ডাউনলোড (প্রতিদিন ২৪ ঘণ্টায় একবার)'
                        : 'Auto Download (Once Every 24 Hours)'}
                    </div>
                    <div className="text-[11px] text-[#7D6669]">
                      {lang === 'bn'
                        ? 'বাংলাদেশ সময় (AM/PM) অনুযায়ী প্রতিদিন নির্ধারিত সময়ে অটো PDF ডাউনলোড ও নোটিফিকেশন যাবে'
                        : 'Automatically downloads PDF & sends notifications daily at your set Bangladesh time'}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={reportCfg.enabled}
                  onClick={() =>
                    onUpdateAutoReportConfig({ ...reportCfg, enabled: !reportCfg.enabled })
                  }
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    reportCfg.enabled ? 'bg-[#8C0D18]' : 'bg-[#D6C5C7]'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                      reportCfg.enabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1 border-t border-[#EFE3E4]">
                {/* Bangladesh Time Picker */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-[#4B393B]">
                    {lang === 'bn'
                      ? 'প্রতিদিন ডাউনলোডের সময় (বাংলাদেশ সময়)'
                      : 'Daily Download Time (Bangladesh Time)'}
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={reportCfg.hour12}
                      onChange={(e) =>
                        onUpdateAutoReportConfig({
                          ...reportCfg,
                          hour12: Number(e.target.value) || 9,
                        })
                      }
                      className="px-3 py-2 rounded-xl bg-white border border-[#E7D7D8] text-sm font-bold text-[#1F1214] tabular-nums cursor-pointer"
                    >
                      {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                        <option key={h} value={h}>
                          {lang === 'bn'
                            ? formatCount(h, lang).padStart(2, '০')
                            : String(h).padStart(2, '0')}
                        </option>
                      ))}
                    </select>
                    <span className="font-bold text-[#7D6669]">:</span>
                    <select
                      value={reportCfg.minute}
                      onChange={(e) =>
                        onUpdateAutoReportConfig({
                          ...reportCfg,
                          minute: Number(e.target.value) || 0,
                        })
                      }
                      className="px-3 py-2 rounded-xl bg-white border border-[#E7D7D8] text-sm font-bold text-[#1F1214] tabular-nums cursor-pointer"
                    >
                      {Array.from({ length: 60 }, (_, i) => i).map((m) => (
                        <option key={m} value={m}>
                          {lang === 'bn'
                            ? formatCount(m, lang).padStart(2, '০')
                            : String(m).padStart(2, '0')}
                        </option>
                      ))}
                    </select>

                    <div className="inline-flex rounded-xl border border-[#E7D7D8] bg-white p-0.5">
                      {(['AM', 'PM'] as const).map((period) => (
                        <button
                          key={period}
                          type="button"
                          onClick={() => onUpdateAutoReportConfig({ ...reportCfg, ampm: period })}
                          className={`px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                            reportCfg.ampm === period
                              ? 'bg-[#8C0D18] text-white'
                              : 'text-[#6B5B5D] hover:text-[#1F1214]'
                          }`}
                        >
                          {period}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Quick Time Presets */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {[
                      { h: 8, m: 0, p: 'PM' as const, bn: 'রাত ৮:০০', en: '8:00 PM' },
                      { h: 9, m: 0, p: 'PM' as const, bn: 'রাত ৯:০০', en: '9:00 PM' },
                      { h: 12, m: 0, p: 'AM' as const, bn: 'রাত ১২:০০', en: '12:00 AM' },
                    ].map((preset) => {
                      const active =
                        reportCfg.enabled &&
                        reportCfg.hour12 === preset.h &&
                        reportCfg.minute === preset.m &&
                        reportCfg.ampm === preset.p;
                      return (
                        <button
                          key={preset.en}
                          type="button"
                          onClick={() => applyTimePreset(preset.h, preset.m, preset.p)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#FDF0F1] border-[#8C0D18] text-[#8C0D18]'
                              : 'bg-white border-[#EFE3E4] text-[#5E4B4D] hover:border-[#8C0D18]'
                          }`}
                        >
                          {lang === 'bn' ? preset.bn : preset.en}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Status & Notification Controls */}
                <div className="space-y-2.5 flex flex-col justify-between">
                  <div className="space-y-1 text-xs text-[#4B393B]">
                    <div>
                      <span className="font-semibold text-[#7D6669]">
                        {lang === 'bn' ? 'অবস্থা:' : 'Status:'}{' '}
                      </span>
                      <span
                        className={`font-bold ${
                          reportCfg.enabled ? 'text-emerald-700' : 'text-[#7D6669]'
                        }`}
                      >
                        {reportCfg.enabled
                          ? lang === 'bn'
                            ? `চালু — প্রতিদিন ${formatScheduleTimeLabel(reportCfg, lang)}`
                            : `Active — daily at ${formatScheduleTimeLabel(reportCfg, lang)} BST`
                          : lang === 'bn'
                          ? 'বন্ধ আছে'
                          : 'Off'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#7D6669]">
                      {lang === 'bn' ? 'সর্বশেষ ডাউনলোড:' : 'Last download:'}{' '}
                      <span className="font-semibold text-[#4B393B]">
                        {reportCfg.lastRunAt
                          ? formatBangladeshDateTime(new Date(reportCfg.lastRunAt), lang)
                          : lang === 'bn'
                          ? 'এখনো হয়নি'
                          : 'Not yet'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#7D6669]">
                      {lang === 'bn' ? 'বর্তমান সময়:' : 'Now:'}{' '}
                      {formatBangladeshDateTime(new Date(clockTick), lang)}
                    </div>
                  </div>

                  {notifPermission !== 'unsupported' && (
                    <div>
                      <button
                        type="button"
                        onClick={handleRequestNotifPermission}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold border cursor-pointer transition-colors ${
                          notifPermission === 'granted'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : 'bg-white border-[#E7D7D8] text-[#8C0D18] hover:bg-[#FDF0F1]'
                        }`}
                      >
                        <BellRing className="w-3.5 h-3.5" />
                        <span>
                          {notifPermission === 'granted'
                            ? lang === 'bn'
                              ? 'ব্রাউজার নোটিফিকেশন চালু আছে'
                              : 'Browser Notifications Active'
                            : lang === 'bn'
                            ? 'ব্রাউজার নোটিফিকেশন চালু করুন'
                            : 'Enable Browser Notifications'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Owner-only Android APK Upload & Update Note Manager */}
      {(!session || session.role === 'owner') && supabaseConfig?.enabled && (
        <section className="bg-white border border-[#EFE3E4] rounded-3xl overflow-hidden shadow-2xs">
          <button
            type="button"
            onClick={() => setApkOpen((v) => !v)}
            className="w-full px-5 sm:px-6 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#FDF8F8] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-[#1F1214] truncate">
                  {lang === 'bn'
                    ? 'অ্যান্ড্রয়েড অ্যাপ (APK) আপলোড ও আপডেট নোট'
                    : 'Android App (APK) Upload & Update Note'}
                </h3>
                <p className="text-xs text-[#7D6669] truncate">
                  {apkRelease
                    ? lang === 'bn'
                      ? `সক্রিয়: ${
                          isGoogleDriveUrl(apkRelease.apkUrl)
                            ? 'Google Drive লিংক'
                            : apkRelease.fileName || 'HisabNexa.apk'
                        }${apkRelease.version ? ` • v${apkRelease.version}` : ''}`
                      : `Active: ${
                          isGoogleDriveUrl(apkRelease.apkUrl)
                            ? 'Google Drive link'
                            : apkRelease.fileName || 'HisabNexa.apk'
                        }${apkRelease.version ? ` • v${apkRelease.version}` : ''}`
                    : lang === 'bn'
                    ? 'লগইন পেজের ডাউনলোড বাটনের জন্য APK ফাইল বা Google Drive লিংক সেট করুন'
                    : 'Upload an APK or Google Drive link for the login page download button'}
                </p>
              </div>
            </div>
            {apkOpen ? (
              <ChevronUp className="w-4.5 h-4.5 text-[#7D6669] shrink-0" />
            ) : (
              <ChevronDown className="w-4.5 h-4.5 text-[#7D6669] shrink-0" />
            )}
          </button>

          {apkOpen && (
            <form onSubmit={handleSaveApkRelease} className="px-5 sm:px-6 pb-5 pt-2 border-t border-[#F4EBEB] space-y-4">
              {apkMsg && (
                <div
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold border ${
                    apkMsg.tone === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {apkMsg.text}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A282A]">
                    {lang === 'bn' ? 'APK ফাইল আপলোড (.apk)' : 'Upload APK File (.apk)'}
                  </span>
                  <input
                    type="file"
                    accept=".apk,application/vnd.android.package-archive"
                    onChange={(e) => setApkFile(e.target.files?.[0] || null)}
                    className="block w-full text-xs text-[#4B393B] file:mr-3 file:py-2 file:px-3.5 file:rounded-xl file:border-0 file:bg-[#FDF0F1] file:text-[#8C0D18] file:font-bold hover:file:bg-[#F9E1E3] cursor-pointer"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A282A]">
                    {lang === 'bn' ? 'ভার্সন (ঐচ্ছিক)' : 'Version (Optional)'}
                  </span>
                  <input
                    type="text"
                    value={apkVersion}
                    onChange={(e) => setApkVersion(e.target.value)}
                    placeholder="1.0.5"
                    className="w-full px-3.5 py-2 rounded-xl bg-[#FCF9F9] border border-[#E7D7D8] text-sm text-[#1F1214] focus:outline-none focus:border-[#8C0D18]"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[#3A282A]">
                  {lang === 'bn'
                    ? 'অথবা Google Drive / সরাসরি APK ডাউনলোড লিংক (https://...)'
                    : 'Or Google Drive / direct APK download URL (https://...)'}
                </span>
                <input
                  type="url"
                  value={apkUrlInput}
                  onChange={(e) => setApkUrlInput(e.target.value)}
                  placeholder="https://drive.google.com/..."
                  className="w-full px-3.5 py-2 rounded-xl bg-[#FCF9F9] border border-[#E7D7D8] text-xs sm:text-sm text-[#1F1214] focus:outline-none focus:border-[#8C0D18]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[#3A282A]">
                  {lang === 'bn'
                    ? 'লেটেস্ট আপডেট টেক্সট (ঐচ্ছিক — খালি রাখলে কিছু দেখাবে না)'
                    : 'Latest update text (optional — hidden when empty)'}
                </span>
                <input
                  type="text"
                  value={apkUpdateNote}
                  onChange={(e) => setApkUpdateNote(e.target.value)}
                  placeholder={
                    lang === 'bn'
                      ? 'যেমন: নতুন আপডেট — দ্রুত সিঙ্ক ও বাগ ফিক্স'
                      : 'e.g. Latest update — faster sync & bug fixes'
                  }
                  className="w-full px-3.5 py-2 rounded-xl bg-[#FCF9F9] border border-[#E7D7D8] text-sm text-[#1F1214] focus:outline-none focus:border-[#8C0D18]"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setApkSqlOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#8C0D18] hover:underline cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'bn' ? 'এককালীন Supabase SQL সেটআপ' : 'One-time Supabase SQL setup'}
                  </span>
                </button>

                <div className="flex items-center gap-2">
                  {apkRelease && (
                    <button
                      type="button"
                      disabled={apkSaving}
                      onClick={handleDeleteApkRelease}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 disabled:opacity-60 text-red-700 text-xs font-bold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{lang === 'bn' ? 'ডিলিট' : 'Remove'}</span>
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={apkSaving}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#8C0D18] hover:bg-[#700912] disabled:opacity-70 text-white text-xs sm:text-sm font-bold cursor-pointer"
                  >
                    {apkSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                    <span>
                      {apkSaving
                        ? lang === 'bn'
                          ? 'আপলোড হচ্ছে...'
                          : 'Saving...'
                        : lang === 'bn'
                        ? 'APK / লিংক সেভ করুন'
                        : 'Save APK / Link'}
                    </span>
                  </button>
                </div>
              </div>

              {apkSqlOpen && (
                <div className="rounded-2xl border border-[#EFE3E4] bg-[#FCF9F9] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#5E494B]">
                      {lang === 'bn'
                        ? 'মোবাইল অ্যাপ অ্যাডমিন প্যানেল ও ওয়েব থেকে একই APK সিঙ্ক করতে Supabase SQL Editor-এ একবার Run করুন।'
                        : 'Run once in Supabase SQL Editor to share APK uploads between mobile admin panel and web.'}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyApkSql}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#8C0D18] text-white text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      {apkSqlCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{apkSqlCopied ? (lang === 'bn' ? 'কপি হয়েছে' : 'Copied') : 'SQL'}</span>
                    </button>
                  </div>
                  <pre className="bg-[#1F1214] text-[#F9EAEA] text-[10.5px] rounded-xl p-2.5 overflow-x-auto max-h-44 leading-relaxed">
                    {APP_RELEASE_SETUP_SQL}
                  </pre>
                </div>
              )}
            </form>
          )}
        </section>
      )}

      {(!session || session.role === 'owner') &&
        autoMetrics &&
        metricOverrides &&
        products &&
        onVerifyPassword &&
        onSaveMetricOverrides &&
        onSaveProductOverride &&
        onFullAccountReset && (
          <SettingsDataControls
            lang={lang}
            autoMetrics={autoMetrics}
            metricOverrides={metricOverrides}
            products={products}
            onVerifyPassword={onVerifyPassword}
            onSaveMetricOverrides={onSaveMetricOverrides}
            onSaveProductOverride={onSaveProductOverride}
            onFullAccountReset={onFullAccountReset}
          />
        )}
    </div>
  );
};
