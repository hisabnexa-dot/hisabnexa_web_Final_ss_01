import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

// Module-level singleton so we capture `beforeinstallprompt` as soon as the app boots,
// even before the user navigates into Settings.
let globalDeferredPrompt: BeforeInstallPromptEvent | null = null;
let globalListenersBound = false;
const subscribers = new Set<() => void>();

function notifySubscribers() {
  subscribers.forEach((cb) => cb());
}

export function initPWAInstallListener() {
  if (typeof window === 'undefined' || globalListenersBound) return;
  globalListenersBound = true;

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    globalDeferredPrompt = e as BeforeInstallPromptEvent;
    notifySubscribers();
  });

  window.addEventListener('appinstalled', () => {
    globalDeferredPrompt = null;
    notifySubscribers();
  });
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function detectInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function usePWAInstall() {
  const [hasPrompt, setHasPrompt] = useState<boolean>(() => Boolean(globalDeferredPrompt));
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectStandalone());
  const [isInIframe] = useState<boolean>(() => detectInIframe());
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    initPWAInstallListener();

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));
    setIsInstalled(detectStandalone());
    setHasPrompt(Boolean(globalDeferredPrompt));

    const handleSync = () => {
      setHasPrompt(Boolean(globalDeferredPrompt));
      setIsInstalled(detectStandalone());
    };

    const handleInstalled = () => {
      setIsInstalled(true);
      setHasPrompt(false);
    };

    subscribers.add(handleSync);
    window.addEventListener('appinstalled', handleInstalled);

    const media = window.matchMedia('(display-mode: standalone)');
    const onMediaChange = () => setIsInstalled(detectStandalone());
    media.addEventListener?.('change', onMediaChange);

    return () => {
      subscribers.delete(handleSync);
      window.removeEventListener('appinstalled', handleInstalled);
      media.removeEventListener?.('change', onMediaChange);
    };
  }, []);

  const install = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = globalDeferredPrompt;
    if (!promptEvent) return 'unavailable';
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        globalDeferredPrompt = null;
        setHasPrompt(false);
        setIsInstalled(true);
        notifySubscribers();
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      return 'unavailable';
    }
  };

  const directInstallUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/?install=1` : '/?install=1';

  return {
    isInstallable: hasPrompt,
    isInstalled,
    isInIframe,
    isIOS,
    directInstallUrl,
    install,
  };
}
