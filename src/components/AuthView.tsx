import React, { useEffect, useState } from 'react';
import {
  Phone,
  Lock,
  Eye,
  EyeOff,
  Database,
  Languages,
  Loader2,
  AlertCircle,
  ArrowRight,
  Laptop,
  Monitor,
  Smartphone,
  Tv,
  Tablet,
  Headphones,
} from 'lucide-react';
import { Language, SupabaseConfig } from '../types';
import {
  AppReleaseInfo,
  fetchLatestAppRelease,
  isGoogleDriveUrl,
  isSafeHttpUrl,
  LoginDiagnostics,
  subscribeAppSettingsRelease,
} from '../services/supabaseService';

interface AuthViewProps {
  lang: Language;
  onToggleLang: () => void;
  supabaseConfig: SupabaseConfig;
  onLogin: (
    phone: string,
    password: string
  ) => Promise<{
    ok: boolean;
    error?: string;
    needsLoginFixSql?: boolean;
    diagnostics?: LoginDiagnostics;
  }>;
  onDemoAccess: () => void;
}

interface OrbitDevice {
  key: string;
  labelBn: string;
  labelEn: string;
  angleDeg: number;
  Icon: React.ComponentType<{ className?: string }>;
}

const ORBIT_DEVICES: OrbitDevice[] = [
  { key: 'mobile', labelBn: 'মোবাইল', labelEn: 'Mobile', angleDeg: -90, Icon: Smartphone },
  { key: 'laptop', labelBn: 'ল্যাপটপ', labelEn: 'Laptop', angleDeg: -30, Icon: Laptop },
  { key: 'computer', labelBn: 'কম্পিউটার', labelEn: 'Computer', angleDeg: 30, Icon: Monitor },
  { key: 'tv', labelBn: 'টিভি', labelEn: 'TV', angleDeg: 90, Icon: Tv },
  { key: 'tablet', labelBn: 'ট্যাবলেট', labelEn: 'Tablet', angleDeg: 150, Icon: Tablet },
  { key: 'headphones', labelBn: 'হেডফোন', labelEn: 'Headphones', angleDeg: 210, Icon: Headphones },
];

const SVG_SIZE = 400;
const CENTER = SVG_SIZE / 2; // 200
const RING_RADIUS = 138;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function buildArcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number) {
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export const AuthView: React.FC<AuthViewProps> = ({
  lang,
  onToggleLang,
  supabaseConfig,
  onLogin,
  onDemoAccess,
}) => {
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [diagnostics, setDiagnostics] = useState<LoginDiagnostics | null>(null);
  const [appRelease, setAppRelease] = useState<AppReleaseInfo | null>(null);
  const [apkNotice, setApkNotice] = useState('');

  const isSupabaseConnected = supabaseConfig.enabled;

  useEffect(() => {
    if (!supabaseConfig.enabled) {
      setAppRelease(null);
      return;
    }
    let active = true;
    const loadRelease = () => {
      fetchLatestAppRelease(supabaseConfig)
        .then((res) => {
          if (!active) return;
          if (res && isSafeHttpUrl(res.apkUrl)) {
            setAppRelease(res);
          } else {
            setAppRelease(null);
          }
        })
        .catch(() => {
          // Silent background lookup so login stays fast
        });
    };

    loadRelease();
    const unsubscribe = subscribeAppSettingsRelease(supabaseConfig, loadRelease);
    const onFocus = () => loadRelease();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') loadRelease();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [supabaseConfig]);

  const hasValidApk = Boolean(appRelease && isSafeHttpUrl(appRelease.apkUrl));
  const isDriveApk = Boolean(appRelease && isGoogleDriveUrl(appRelease.apkUrl));
  const releaseNote = (appRelease?.updateNote || '').trim();

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setDiagnostics(null);
    if (!loginPhone.trim() || !loginPassword) {
      setErrorMsg(
        lang === 'bn'
          ? 'ফোন নাম্বার বা আইডি এবং পাসওয়ার্ড দিন।'
          : 'Please enter phone number or ID and password.'
      );
      return;
    }
    setLoading(true);
    const res = await onLogin(loginPhone.trim(), loginPassword);
    setLoading(false);
    if (!res.ok) {
      setErrorMsg(res.error || (lang === 'bn' ? 'লগইন ব্যর্থ হয়েছে।' : 'Login failed.'));
      if (res.diagnostics) setDiagnostics(res.diagnostics);
    }
  };

  return (
    <div className="min-h-screen flex flex-col relative overflow-x-hidden bg-[linear-gradient(140deg,#2C090E_0%,#4A121A_42%,#631A24_72%,#350C12_100%)]">
      {/* Soft muted red-shadow atmospheric layers (not harsh bright red) */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_60%_55%_at_26%_48%,rgba(168,38,54,0.34)_0%,transparent_72%),radial-gradient(ellipse_55%_50%_at_76%_50%,rgba(138,24,38,0.28)_0%,transparent_72%),radial-gradient(circle_at_50%_0%,rgba(220,120,132,0.12)_0%,transparent_58%)]" />
        <div className="absolute inset-0 opacity-30 bg-[radial-gradient(circle,rgba(255,235,238,0.14)_1px,transparent_1px)] bg-[size:32px_32px] [mask-image:radial-gradient(ellipse_85%_80%_at_50%_50%,black_20%,transparent_88%)]" />
      </div>

      {/* Minimal translucent top bar blended into the red-shadow canvas */}
      <header className="relative z-10 h-16 bg-black/15 backdrop-blur-md border-b border-white/10 px-4 sm:px-8 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl overflow-hidden shrink-0 ring-1 ring-white/35 shadow-[0_6px_16px_-4px_rgba(0,0,0,0.45)]">
            <img
              src="/assets/aistudio/Dark_Red_Smartphone_Orbit_Icon_11ca62de.png"
              alt="HisabNexa"
              className="w-full h-full object-cover scale-[1.04]"
            />
          </div>
          <span className="font-bold text-base sm:text-lg tracking-tight text-white whitespace-nowrap truncate">
            HisabNexa
          </span>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          {isSupabaseConnected && (
            <div className="hidden sm:flex items-center gap-1.5 text-xs font-medium text-emerald-300 whitespace-nowrap">
              <Database className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'লাইভ কানেক্টেড' : 'Live Connected'}</span>
            </div>
          )}

          <button
            type="button"
            onClick={onToggleLang}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/12 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0"
          >
            <Languages className="w-3.5 h-3.5 text-rose-200" />
            <span>{lang === 'bn' ? 'EN' : 'বাং'}</span>
          </button>
        </div>
      </header>

      {/* Main Stage: Detached Left Circular Diagram & Detached Right Elevated Login Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-5 py-10 sm:px-8 sm:py-12 lg:px-12">
        <div className="w-full max-w-[1140px] grid grid-cols-1 lg:grid-cols-12 items-center gap-12 lg:gap-14 xl:gap-20">
          {/* LEFT SIDE: Unboxed Circular Electronics Orbit floating directly over the red-shadow background */}
          <div className="lg:col-span-6 flex flex-col items-center justify-center">
            <div className="relative w-full max-w-[330px] sm:max-w-[390px] xl:max-w-[420px] aspect-square">
              {/* Soft subtle glow behind the orbit circle */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-[8%] rounded-full bg-[radial-gradient(circle,rgba(255,210,216,0.14)_0%,rgba(140,18,32,0.12)_55%,transparent_76%)]"
              />

              {/* SVG Base Rings & Curved Clockwise Dashed Arrows */}
              <svg
                viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
                aria-hidden="true"
                className="relative z-10 w-full h-full overflow-visible"
              >
                <defs>
                  <marker
                    id="hnOrbitArrow"
                    viewBox="0 0 10 10"
                    refX="7"
                    refY="5"
                    markerWidth="5.5"
                    markerHeight="5.5"
                    orient="auto"
                  >
                    <path
                      d="M 1 1.5 L 8.5 5 L 1 8.5 z"
                      fill="rgba(255, 228, 232, 0.94)"
                    />
                  </marker>
                </defs>

                {/* Soft outer circular ring guide */}
                <circle
                  cx={CENTER}
                  cy={CENTER}
                  r={RING_RADIUS}
                  fill="none"
                  stroke="rgba(255, 228, 232, 0.22)"
                  strokeWidth="1.25"
                />

                {/* Subtle inner framing ring around the center hub */}
                <circle
                  cx={CENTER}
                  cy={CENTER}
                  r={84}
                  fill="none"
                  stroke="rgba(255, 228, 232, 0.2)"
                  strokeWidth="1"
                  strokeDasharray="4 6"
                />

                {/* 6 Clockwise Curved Dashed Arrow Arcs connecting devices around the circle border */}
                {ORBIT_DEVICES.map((device, index) => {
                  const startDeg = device.angleDeg + 18;
                  const endDeg = device.angleDeg + 42;
                  return (
                    <path
                      key={`arrow-${device.key}-${index}`}
                      d={buildArcPath(CENTER, CENTER, RING_RADIUS, startDeg, endDeg)}
                      fill="none"
                      stroke="rgba(255, 228, 232, 0.9)"
                      strokeWidth="2.1"
                      strokeLinecap="round"
                      strokeDasharray="5 6"
                      markerEnd="url(#hnOrbitArrow)"
                      className="hn-orbit-dash"
                    />
                  );
                })}
              </svg>

              {/* Center Hub: হিসাব নিকাশ & HisabNexa */}
              <div className="absolute z-20 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[132px] h-[132px] sm:w-[150px] sm:h-[150px] rounded-full bg-white text-[#5C060E] shadow-[0_18px_40px_-8px_rgba(18,2,5,0.62)] ring-4 ring-white/25 flex flex-col items-center justify-center text-center px-3">
                <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl overflow-hidden shadow-sm mb-1.5 shrink-0">
                  <img
                    src="/assets/aistudio/Dark_Red_Smartphone_Orbit_Icon_11ca62de.png"
                    alt="HisabNexa"
                    className="w-full h-full object-cover scale-[1.04]"
                  />
                </div>
                <div className="text-[14px] sm:text-[16px] font-extrabold leading-tight tracking-tight text-[#4A050B]">
                  {lang === 'bn' ? 'হিসাব নিকাশ' : 'Accounting'}
                </div>
                <div className="text-[11px] sm:text-xs font-semibold text-[#8C0D18] mt-0.5 tracking-wide">
                  HisabNexa
                </div>
              </div>

              {/* 6 Electronics Device Nodes Centered Exactly on the Circle Border */}
              {ORBIT_DEVICES.map(({ key, labelBn, labelEn, angleDeg, Icon }) => {
                const pos = polarToCartesian(CENTER, CENTER, RING_RADIUS, angleDeg);
                const leftPct = `${(pos.x / SVG_SIZE) * 100}%`;
                const topPct = `${(pos.y / SVG_SIZE) * 100}%`;
                const label = lang === 'bn' ? labelBn : labelEn;

                return (
                  <div
                    key={key}
                    className="absolute z-20 -translate-x-1/2 -translate-y-1/2"
                    style={{ left: leftPct, top: topPct }}
                  >
                    <div
                      title={label}
                      className="w-11 h-11 sm:w-[52px] sm:h-[52px] rounded-full bg-white text-[#8C0D18] shadow-[0_10px_24px_-6px_rgba(18,2,5,0.58)] ring-2 ring-white/35 flex items-center justify-center transition-transform duration-200 hover:scale-110"
                    >
                      <Icon className="w-5 h-5 sm:w-[22px] sm:h-[22px]" />
                    </div>
                    <span className="absolute top-full left-1/2 -translate-x-1/2 mt-1.5 text-[10.5px] sm:text-[11.5px] font-semibold text-white/95 whitespace-nowrap leading-none drop-shadow-[0_2px_4px_rgba(0,0,0,0.55)] pointer-events-none">
                      {label}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Compact Black Google Play Style App Download Button directly below the orbit */}
            <div className="mt-7 sm:mt-8 flex flex-col items-center gap-2">
              {hasValidApk && appRelease ? (
                <a
                  href={appRelease.apkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  {...(!isDriveApk ? { download: appRelease.fileName || 'HisabNexa.apk' } : {})}
                  className="inline-flex items-center gap-2.5 px-4 py-2 rounded-xl bg-[#09090B] hover:bg-[#19191E] text-white border border-white/25 shadow-[0_12px_26px_-10px_rgba(0,0,0,0.72)] transition-all duration-150 hover:scale-[1.02] active:scale-[0.98]"
                >
                  <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0" aria-hidden="true">
                    <path fill="#00D2FF" d="M3.2 2.4c-.2.2-.3.6-.3 1v17.2c0 .4.1.8.3 1l.1.1 9.6-9.6v-.2L3.3 2.3l-.1.1z" />
                    <path fill="#00F076" d="M16.1 15.3l-3.2-3.2v-.2l3.2-3.2.1.1 3.8 2.2c1.1.6 1.1 1.6 0 2.2l-3.8 2.1-.1 0z" />
                    <path fill="#FFCE00" d="M16.2 15.2L12.9 12 3.2 21.6c.4.4 1 .4 1.7 0l11.3-6.4z" />
                    <path fill="#FF3A44" d="M16.2 8.8L4.9 2.4c-.7-.4-1.3-.4-1.7 0L12.9 12l3.3-3.2z" />
                  </svg>
                  <span className="flex flex-col text-left leading-tight">
                    <span className="text-[9px] uppercase tracking-wider text-white/75 font-medium">
                      {lang === 'bn' ? 'অ্যান্ড্রয়েড অ্যাপ' : 'Android App'}
                      {appRelease.version ? ` • v${appRelease.version}` : ''}
                    </span>
                    <span className="text-xs sm:text-[13px] font-bold tracking-tight text-white whitespace-nowrap">
                      {lang === 'bn' ? 'হিসাবনেক্সা অ্যাপ ডাউনলোড' : 'Download HisabNexa App'}
                    </span>
                  </span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={async () => {
                    if (supabaseConfig.enabled) {
                      setApkNotice(
                        lang === 'bn'
                          ? 'ডাউনলোড লিংক চেক করা হচ্ছে...'
                          : 'Checking download link...'
                      );
                      try {
                        const res = await fetchLatestAppRelease(supabaseConfig);
                        if (res && isSafeHttpUrl(res.apkUrl)) {
                          setAppRelease(res);
                          setApkNotice(
                            lang === 'bn'
                              ? 'লিংক পাওয়া গেছে! এখন আবার বাটনে ক্লিক করে Google Drive থেকে ডাউনলোড করুন।'
                              : 'Link ready! Click the button again to open Google Drive.'
                          );
                          return;
                        }
                      } catch {
                        // ignore lookup failure
                      }
                    }
                    setApkNotice(
                      lang === 'bn'
                        ? 'Supabase app_settings টেবিলে এখনো কোনো পাবলিক Google Drive লিংক পাওয়া যায়নি (লিংকটি পাবলিক রিড অনুমোদিত কিনা যাচাই করুন)।'
                        : 'No public Google Drive link found in Supabase app_settings table yet (check public read access).'
                    );
                    window.setTimeout(() => setApkNotice(''), 5500);
                  }}
                  className="inline-flex items-center gap-2.5 px-4 py-2 rounded-xl bg-[#09090B] hover:bg-[#19191E] text-white border border-white/20 shadow-[0_12px_26px_-10px_rgba(0,0,0,0.72)] transition-all duration-150 hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
                >
                  <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0" aria-hidden="true">
                    <path fill="#00D2FF" d="M3.2 2.4c-.2.2-.3.6-.3 1v17.2c0 .4.1.8.3 1l.1.1 9.6-9.6v-.2L3.3 2.3l-.1.1z" />
                    <path fill="#00F076" d="M16.1 15.3l-3.2-3.2v-.2l3.2-3.2.1.1 3.8 2.2c1.1.6 1.1 1.6 0 2.2l-3.8 2.1-.1 0z" />
                    <path fill="#FFCE00" d="M16.2 15.2L12.9 12 3.2 21.6c.4.4 1 .4 1.7 0l11.3-6.4z" />
                    <path fill="#FF3A44" d="M16.2 8.8L4.9 2.4c-.7-.4-1.3-.4-1.7 0L12.9 12l3.3-3.2z" />
                  </svg>
                  <span className="flex flex-col text-left leading-tight">
                    <span className="text-[9px] uppercase tracking-wider text-white/75 font-medium">
                      {lang === 'bn' ? 'অ্যান্ড্রয়েড অ্যাপ' : 'Android App'}
                    </span>
                    <span className="text-xs sm:text-[13px] font-bold tracking-tight text-white whitespace-nowrap">
                      {lang === 'bn' ? 'হিসাবনেক্সা অ্যাপ ডাউনলোড' : 'Download HisabNexa App'}
                    </span>
                  </span>
                </button>
              )}

              {releaseNote && (
                <p className="text-[11.5px] text-rose-100/90 text-center max-w-[290px] leading-snug">
                  {releaseNote}
                </p>
              )}

              {!releaseNote && apkNotice && (
                <p className="text-[11px] text-rose-100/85 text-center max-w-[300px] leading-snug">
                  {apkNotice}
                </p>
              )}
            </div>
          </div>

          {/* RIGHT SIDE: Completely Separate Elevated Login Card floating above the red shadow */}
          <div className="lg:col-span-6 flex flex-col items-center lg:items-end">
            <div className="w-full max-w-[430px]">
              {/* Standalone Elevated White Card with Soft All-Around Floating Shadow */}
              <div className="w-full bg-white rounded-[26px] overflow-hidden shadow-[0_32px_80px_-14px_rgba(15,2,4,0.68),0_0_55px_-10px_rgba(255,216,222,0.16),0_0_0_1px_rgba(255,255,255,0.35)]">
                {/* Crisp red accent line on top of the floating card */}
                <div className="h-1.5 w-full bg-[linear-gradient(90deg,#5C060E_0%,#B81828_50%,#5C060E_100%)]" />

                <div className="px-6 py-7 sm:px-8 sm:py-8">
                  <div className="mb-6">
                    <div className="flex items-center gap-2.5 mb-3">
                      <div className="w-9 h-9 rounded-xl bg-[#FDF0F1] border border-[#EED3D5] flex items-center justify-center shrink-0">
                        <Lock className="w-4 h-4 text-[#8C0D18]" />
                      </div>
                      <div className="text-xs font-medium text-[#7D6669]">
                        <span>{lang === 'bn' ? 'অ্যাকাউন্ট লগইন' : 'Account Login'}</span>
                        <span aria-hidden="true" className="mx-1.5 text-[#C9B3B6]">·</span>
                        <span>{lang === 'bn' ? 'সুরক্ষিত প্রবেশ' : 'Secure Access'}</span>
                      </div>
                    </div>

                    <h1 className="text-[22px] sm:text-[24px] font-extrabold tracking-tight leading-tight text-[#1F1214] text-balance">
                      {lang === 'bn' ? 'ফোন নাম্বার ও পাসওয়ার্ড লগইন' : 'Phone & Password Login'}
                    </h1>
                    <p className="text-xs sm:text-[13px] text-[#6B5659] mt-1.5 leading-relaxed">
                      {lang === 'bn'
                        ? 'আপনার অ্যাকাউন্টের ফোন নাম্বার/আইডি ও পাসওয়ার্ড দিন — আপনার সব তথ্য অটোমেটিক লোড হবে।'
                        : 'Sign in with your phone/ID and password to load your business data automatically.'}
                    </p>
                  </div>

                  <div className="space-y-4">
                    {!isSupabaseConnected && (
                      <div className="p-3.5 rounded-xl bg-[#FDF2F3] border border-[#EED3D5] text-xs leading-relaxed font-medium text-[#6B151D]">
                        {lang === 'bn'
                          ? 'ব্যাকএন্ড এখনও Secrets-এ সেট করা হয়নি। AI Studio Secrets-এ SUPABASE_URL এবং SUPABASE_ANON_KEY যোগ করে রিলোড করুন।'
                          : 'Backend is not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY in Secrets to enable live login.'}
                      </div>
                    )}

                    {errorMsg && (
                      <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs sm:text-[13px] space-y-2">
                        <div className="font-semibold flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                          <span>{errorMsg}</span>
                        </div>

                        {diagnostics && (diagnostics.rpcError || typeof diagnostics.rpcRowCount === 'number') && (
                          <div className="text-[11px] text-red-700/90 bg-white/80 border border-red-100 rounded-lg px-2.5 py-1.5 font-mono-num">
                            {diagnostics.rpcError
                              ? `Lookup status: ${diagnostics.rpcError}`
                              : `Lookup active • Matched rows: ${diagnostics.rpcRowCount}`}
                          </div>
                        )}

                      </div>
                    )}

                    <form onSubmit={handleLoginSubmit} className="space-y-4">
                      <div>
                        <label className="block text-[12.5px] font-semibold text-[#2E1E20] mb-1.5">
                          {lang === 'bn' ? 'ফোন নাম্বার / আইডি *' : 'Phone Number / ID *'}
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-[#8B7275] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            autoComplete="username"
                            required
                            value={loginPhone}
                            onChange={(e) => setLoginPhone(e.target.value)}
                            placeholder={lang === 'bn' ? '01XXXXXXXXX অথবা ইমেইল আইডি' : '01XXXXXXXXX or Email ID'}
                            className="w-full pl-11 pr-4 py-3.5 rounded-xl bg-[#FCF9F9] border border-[#E0D0D2] hover:border-[#CAAEB2] text-sm text-[#1F1214] placeholder:text-[#9A8487] font-mono-num focus:outline-none focus:bg-white focus:border-[#9E1120] focus:ring-4 focus:ring-[#9E1120]/10 transition-all duration-150"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[12.5px] font-semibold text-[#2E1E20] mb-1.5">
                          {lang === 'bn' ? 'পাসওয়ার্ড *' : 'Password *'}
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-[#8B7275] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type={showPass ? 'text' : 'password'}
                            autoComplete="current-password"
                            required
                            value={loginPassword}
                            onChange={(e) => setLoginPassword(e.target.value)}
                            placeholder="••••••"
                            className="w-full pl-11 pr-11 py-3.5 rounded-xl bg-[#FCF9F9] border border-[#E0D0D2] hover:border-[#CAAEB2] text-sm text-[#1F1214] placeholder:text-[#9A8487] focus:outline-none focus:bg-white focus:border-[#9E1120] focus:ring-4 focus:ring-[#9E1120]/10 transition-all duration-150"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPass(!showPass)}
                            aria-label={showPass ? 'Hide password' : 'Show password'}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#7D6669] hover:text-[#1F1214] w-9 h-9 flex items-center justify-center rounded-lg cursor-pointer transition-colors"
                          >
                            {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      <div className="pt-1.5">
                        <button
                          type="submit"
                          disabled={loading}
                          className="w-full py-3.5 px-5 rounded-xl text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-all duration-150 active:scale-[0.99] disabled:opacity-70 disabled:cursor-not-allowed shadow-[0_12px_26px_-8px_rgba(140,13,24,0.52)] hover:shadow-[0_16px_30px_-8px_rgba(140,13,24,0.62)] hover:brightness-105 bg-[linear-gradient(135deg,#6E0812_0%,#9E1120_55%,#C01B2C_100%)]"
                        >
                          {loading ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <ArrowRight className="w-4 h-4" />
                          )}
                          <span>{lang === 'bn' ? 'লগইন করুন' : 'Login'}</span>
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              </div>

              {/* Secondary notice & action neatly beneath the separate login card */}
              <div className="mt-4 px-1 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11.5px] text-rose-100/80">
                <span className={isSupabaseConnected ? 'w-full text-center' : 'text-center sm:text-left'}>
                  {lang === 'bn'
                    ? 'নতুন অ্যাকাউন্ট কেবল মোবাইল অ্যাপ থেকেই খোলা যাবে।'
                    : 'Accounts are created in the mobile app.'}
                </span>
                {!isSupabaseConnected && (
                  <button
                    type="button"
                    onClick={onDemoAccess}
                    className="font-semibold text-white hover:text-rose-100 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {lang === 'bn' ? 'ডেমো দেখুন →' : 'Demo Preview →'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
