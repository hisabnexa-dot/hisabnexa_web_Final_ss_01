import React, { useState } from 'react';
import { MonitorDown, CheckCircle2, Download } from 'lucide-react';
import { Language } from '../types';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface DesktopInstallCardProps {
  lang: Language;
}

export const DesktopInstallCard: React.FC<DesktopInstallCardProps> = ({ lang }) => {
  const { isInstallable, isInstalled, isInIframe, isIOS, directInstallUrl, install } =
    usePWAInstall();
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [hintMsg, setHintMsg] = useState<string | null>(null);
  const isBn = lang === 'bn';

  const handleInstallClick = async () => {
    setStatusMsg(null);
    setHintMsg(null);
    if (isInstallable) {
      const result = await install();
      if (result === 'accepted') {
        setStatusMsg(
          isBn
            ? 'HisabNexa ডেস্কটপে অ্যাপ হিসেবে ইনস্টল হয়েছে।'
            : 'HisabNexa is now installed on your desktop.'
        );
      }
      return;
    }
    if (isIOS) {
      setHintMsg('Safari → Share → Add to Home Screen');
      return;
    }
    setHintMsg(
      isBn
        ? 'ব্রাউজারের অ্যাড্রেস বারের ডান পাশে ইনস্টল (⊕) আইকনে ক্লিক করুন।'
        : 'Click the install (⊕) icon in the address bar.'
    );
  };

  return (
    <section className="bg-white border border-[#EFE3E4] rounded-3xl p-6 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 overflow-hidden shadow-xs">
            <img
              src="/pwa-192x192.png"
              alt="HisabNexa"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-[#1F1214]">
              {isBn ? 'ডেস্কটপ অ্যাপ (HisabNexa)' : 'Desktop App (HisabNexa)'}
            </h3>
            <p className="text-xs text-[#7D6669]">
              {isBn
                ? 'কম্পিউটারের ডেস্কটপে আলাদা সফটওয়্যার উইন্ডো হিসেবে ইনস্টল করুন।'
                : 'Install as a standalone desktop window with the HisabNexa icon.'}
            </p>
          </div>
        </div>

        <div className="shrink-0">
          {isInstalled ? (
            <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-bold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{isBn ? 'ইনস্টল আছে' : 'Installed'}</span>
            </div>
          ) : isInstallable ? (
            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#8C0D18] hover:bg-[#700912] text-white text-xs sm:text-sm font-bold cursor-pointer shadow-xs transition-colors"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>{isBn ? 'ডেস্কটপে ইনস্টল করুন' : 'Install on Desktop'}</span>
            </button>
          ) : isInIframe ? (
            <a
              href={directInstallUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#8C0D18] hover:bg-[#700912] text-white text-xs sm:text-sm font-bold cursor-pointer shadow-xs transition-colors"
            >
              <MonitorDown className="w-4 h-4 shrink-0" />
              <span>{isBn ? 'ডেস্কটপে ইনস্টল করুন' : 'Install on Desktop'}</span>
            </a>
          ) : (
            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#8C0D18] hover:bg-[#700912] text-white text-xs sm:text-sm font-bold cursor-pointer shadow-xs transition-colors"
            >
              <MonitorDown className="w-4 h-4 shrink-0" />
              <span>{isBn ? 'ডেস্কটপে ইনস্টল করুন' : 'Install on Desktop'}</span>
            </button>
          )}
        </div>
      </div>

      {statusMsg && (
        <div className="px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {hintMsg && !isInstalled && (
        <div className="text-xs font-semibold text-[#8C0D18]">{hintMsg}</div>
      )}
    </section>
  );
};

/**
 * Floating one-click native desktop install bar shown only when the user opens
 * `/?install=1` directly outside an iframe and the browser install prompt is ready.
 */
export const AutoInstallPromptBar: React.FC<DesktopInstallCardProps> = ({ lang }) => {
  const { isInstallable, isInstalled, isInIframe, install } = usePWAInstall();
  const [wantInstall] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('install') === '1';
  });
  const [dismissed, setDismissed] = useState(false);

  if (!wantInstall || dismissed || isInstalled || isInIframe || !isInstallable) {
    return null;
  }

  const isBn = lang === 'bn';

  const clearInstallQuery = () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('install');
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore
    }
  };

  const handleInstall = async () => {
    const result = await install();
    if (result === 'accepted' || result === 'dismissed') {
      clearInstallQuery();
      setDismissed(true);
    }
  };

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[120] w-[calc(100%-24px)] max-w-md bg-[#1F1214] text-white border border-white/15 rounded-2xl shadow-2xl px-4 py-3 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <img
          src="/pwa-192x192.png"
          alt="HisabNexa"
          className="w-10 h-10 rounded-xl shrink-0 border border-white/20"
        />
        <div className="min-w-0">
          <div className="text-sm font-extrabold truncate">HisabNexa</div>
          <div className="text-[11px] text-white/75 truncate">
            {isBn ? 'ডেস্কটপ অ্যাপ ইনস্টল করতে ক্লিক করুন' : 'Click to install Desktop App'}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={handleInstall}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#8C0D18] hover:bg-[#a6101d] text-white text-xs font-bold cursor-pointer transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{isBn ? 'ইনস্টল' : 'Install'}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            clearInstallQuery();
            setDismissed(true);
          }}
          className="px-2 py-2 rounded-xl text-white/70 hover:text-white text-xs font-bold cursor-pointer"
          aria-label="Close"
        >
          ×
        </button>
      </div>
    </div>
  );
};
