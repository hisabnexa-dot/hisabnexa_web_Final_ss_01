export interface AutoReportConfig {
  enabled: boolean;
  hour12: number; // 1..12
  minute: number; // 0..59
  ampm: 'AM' | 'PM';
  lastRunDateBD: string; // YYYY-MM-DD in Asia/Dhaka
  lastRunAt?: string; // ISO string
  lastPageCount?: number;
  browserNotifEnabled?: boolean;
}

export const DEFAULT_AUTO_REPORT_CONFIG: AutoReportConfig = {
  enabled: false,
  hour12: 9,
  minute: 0,
  ampm: 'PM',
  lastRunDateBD: '',
  browserNotifEnabled: false,
};

export function getAutoReportStorageKey(userId?: string): string {
  return `hn_auto_report_cfg_${userId || 'default'}`;
}

export function loadAutoReportConfig(userId?: string): AutoReportConfig {
  try {
    const raw = localStorage.getItem(getAutoReportStorageKey(userId));
    if (!raw) return { ...DEFAULT_AUTO_REPORT_CONFIG };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_AUTO_REPORT_CONFIG };
    const h = Number(parsed.hour12);
    const m = Number(parsed.minute);
    return {
      enabled: Boolean(parsed.enabled),
      hour12: Number.isFinite(h) && h >= 1 && h <= 12 ? Math.floor(h) : 9,
      minute: Number.isFinite(m) && m >= 0 && m <= 59 ? Math.floor(m) : 0,
      ampm: parsed.ampm === 'AM' ? 'AM' : 'PM',
      lastRunDateBD: typeof parsed.lastRunDateBD === 'string' ? parsed.lastRunDateBD : '',
      lastRunAt: typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : undefined,
      lastPageCount:
        typeof parsed.lastPageCount === 'number' && Number.isFinite(parsed.lastPageCount)
          ? parsed.lastPageCount
          : undefined,
      browserNotifEnabled: Boolean(parsed.browserNotifEnabled),
    };
  } catch {
    return { ...DEFAULT_AUTO_REPORT_CONFIG };
  }
}

export function saveAutoReportConfig(cfg: AutoReportConfig, userId?: string): void {
  try {
    localStorage.setItem(getAutoReportStorageKey(userId), JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

export function to24Hour(hour12: number, ampm: 'AM' | 'PM'): number {
  const h = Math.max(1, Math.min(12, Math.floor(hour12)));
  if (ampm === 'AM') return h === 12 ? 0 : h;
  return h === 12 ? 12 : h + 12;
}

export interface BangladeshNowParts {
  dateStr: string; // YYYY-MM-DD
  monthStr: string; // YYYY-MM
  hour24: number; // 0..23
  minute: number; // 0..59
  second: number; // 0..59
  hour12: number; // 1..12
  ampm: 'AM' | 'PM';
}

export function getBangladeshNowParts(now: Date = new Date()): BangladeshNowParts {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const year = map.year || String(now.getUTCFullYear());
  const month = map.month || String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = map.day || String(now.getUTCDate()).padStart(2, '0');
  const rawHour = Number(map.hour ?? 0);
  const hour24 = Number.isFinite(rawHour) ? rawHour % 24 : 0;
  const minute = Number(map.minute ?? 0) || 0;
  const second = Number(map.second ?? 0) || 0;
  const ampm: 'AM' | 'PM' = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return {
    dateStr: `${year}-${month}-${day}`,
    monthStr: `${year}-${month}`,
    hour24,
    minute,
    second,
    hour12,
    ampm,
  };
}

export function formatScheduleTimeLabel(
  cfg: Pick<AutoReportConfig, 'hour12' | 'minute' | 'ampm'>,
  lang: 'bn' | 'en'
): string {
  const h = String(cfg.hour12).padStart(2, '0');
  const m = String(cfg.minute).padStart(2, '0');
  if (lang === 'bn') {
    const bnDigits = (s: string) => s.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
    const hour24 = to24Hour(cfg.hour12, cfg.ampm);
    const periodBn =
      hour24 >= 5 && hour24 < 12
        ? 'সকাল'
        : hour24 >= 12 && hour24 < 16
        ? 'দুপুর'
        : hour24 >= 16 && hour24 < 18
        ? 'বিকাল'
        : hour24 >= 18 && hour24 < 20
        ? 'সন্ধ্যা'
        : 'রাত';
    return `${periodBn} ${bnDigits(h)}:${bnDigits(m)} ${cfg.ampm}`;
  }
  return `${h}:${m} ${cfg.ampm}`;
}

export function formatBangladeshDateTime(now: Date = new Date(), lang: 'bn' | 'en' = 'bn'): string {
  const p = getBangladeshNowParts(now);
  const timeLabel = formatScheduleTimeLabel(
    { hour12: p.hour12, minute: p.minute, ampm: p.ampm },
    lang
  );
  if (lang === 'bn') {
    const bnDate = p.dateStr.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
    return `${bnDate} · ${timeLabel} (বাংলাদেশ সময়)`;
  }
  return `${p.dateStr} · ${timeLabel} (BST)`;
}

export function shouldTriggerAutoReportNow(
  cfg: AutoReportConfig,
  now: Date = new Date()
): boolean {
  if (!cfg.enabled) return false;
  const bd = getBangladeshNowParts(now);
  if (cfg.lastRunDateBD === bd.dateStr) return false;
  const targetMinutes = to24Hour(cfg.hour12, cfg.ampm) * 60 + cfg.minute;
  const currentMinutes = bd.hour24 * 60 + bd.minute;
  return currentMinutes >= targetMinutes;
}

export async function triggerBrowserNotification(title: string, body: string): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  try {
    new Notification(title, {
      body,
      tag: 'hisabnexa-daily-report',
    });
    return true;
  } catch {
    return false;
  }
}
