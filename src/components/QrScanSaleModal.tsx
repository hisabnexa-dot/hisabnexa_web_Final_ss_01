import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  ScanBarcode,
  Camera,
  CameraOff,
  Plus,
  Minus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Palette,
  Volume2,
  VolumeX,
  ReceiptText,
  Search,
} from 'lucide-react';
import {
  ActiveSession,
  Customer,
  Language,
  PaymentMethod,
  Product,
  SaleInvoice,
  SaleItem,
  ShopSettings,
} from '../types';
import {
  formatCount,
  formatMoney,
  formatQtyWithUnit,
  formatShortDateTag,
  formatUnitLabel,
  roundMoney,
  roundStockQty,
} from '../data/translations';
import { generateUuid } from '../services/supabaseService';
import {
  getAllProductImeis,
  getAvailableImeisForColor,
  getEffectiveColorStockQty,
  getMergedProductColors,
  isMobileProduct,
  parseProductDisplay,
} from '../utils/productDisplay';
import { InvoicePrintFormat } from '../services/printInvoiceService';
import { ProductDeviceAvatar } from './ProductDeviceIcon';
import { ColorStockSelect } from './ColorStockSelect';

interface QrScanSaleModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  selectedDate: string;
  products: Product[];
  customers: Customer[];
  session: ActiveSession;
  shopSettings: ShopSettings;
  onCreateSale: (
    invoice: SaleInvoice,
    opts?: { invoiceFormat?: InvoicePrintFormat }
  ) => Promise<void> | void;
  onAddProductWithCode?: (code: string, codeType: 'barcode' | 'qr') => void;
}

function normalizeScanCode(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[\x00-\x1f\x7f\u200B-\u200D\uFEFF]+/g, '')
    .trim();
  const bnDigits = '০১২৩৪৫৬৭৮৯';
  let out = '';
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const idx = bnDigits.indexOf(ch);
    out += idx >= 0 ? String(idx) : ch;
  }
  return out;
}

function extractColorFromVariantStr(variantStr: string | undefined, colors: string[]): string {
  if (!variantStr || colors.length === 0) return '';
  const tokens = variantStr
    .split(/[•|,;/]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const c of colors) {
    if (tokens.includes(c.toLowerCase())) return c;
  }
  return '';
}

function buildVariantLabel(selectedColor?: string, product?: Product): string {
  const parts: string[] = [];
  const cleanColor = String(selectedColor || '').trim();
  if (cleanColor) parts.push(cleanColor);
  if (product) {
    const { ramLabel, romLabel } = parseProductDisplay(product);
    const spec = [ramLabel, romLabel].filter(Boolean).join('/');
    if (spec && !cleanColor.toLowerCase().includes(spec.toLowerCase())) {
      parts.push(spec);
    }
  }
  return parts.join(' • ');
}

let sharedAudioCtx: AudioContext | null = null;
function getAudioContext(): AudioContext | null {
  try {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedAudioCtx) sharedAudioCtx = new Ctor();
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => undefined);
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function playScanDingSound() {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    // First bright bell tone
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(1174.66, now); // D6
    osc1.frequency.exponentialRampToValueAtTime(1567.98, now + 0.055); // G6
    gain1.gain.setValueAtTime(0.001, now);
    gain1.gain.exponentialRampToValueAtTime(0.24, now + 0.012);
    gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.24);

    // Subtle harmonic shimmer ("টিং!")
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(2349.32, now + 0.02); // D7
    gain2.gain.setValueAtTime(0.001, now + 0.02);
    gain2.gain.exponentialRampToValueAtTime(0.08, now + 0.032);
    gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.02);
    osc2.stop(now + 0.22);
  } catch {
    // Ignore audio errors gracefully
  }
}

function playScanErrorSound() {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.linearRampToValueAtTime(160, now + 0.14);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  } catch {
    // Ignore audio errors gracefully
  }
}

export const QrScanSaleModal: React.FC<QrScanSaleModalProps> = ({
  isOpen,
  onClose,
  lang,
  selectedDate,
  products,
  customers,
  session,
  shopSettings,
  onCreateSale,
  onAddProductWithCode,
}) => {
  const isBn = lang === 'bn';

  // Completely independent cart for QR/Barcode scan sales
  const [scanCart, setScanCart] = useState<SaleItem[]>([]);
  const [scanInput, setScanInput] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
    unknownCode?: string;
    unknownCodeType?: 'barcode' | 'qr';
  } | null>(null);
  const [lastAddedItemId, setLastAddedItemId] = useState<string | null>(null);
  const [colorErrorItemIds, setColorErrorItemIds] = useState<string[]>([]);

  // Right-side full cash memo billing fields
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [discount, setDiscount] = useState('');
  const [vatMode, setVatMode] = useState<'percent' | 'fixed'>('percent');
  const [vatInput, setVatInput] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [invoiceFormat, setInvoiceFormat] = useState<InvoicePrintFormat>('80mm');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastScannedAtRef = useRef<{ code: string; ts: number }>({ code: '', ts: 0 });
  const handleScanRef = useRef<(raw: string) => void>(() => {});
  const inputBurstRef = useRef<{ lastTs: number; fastStreak: number; timer: number | null }>({
    lastTs: 0,
    fastStreak: 0,
    timer: null,
  });

  useEffect(() => {
    return () => {
      if (inputBurstRef.current.timer !== null) {
        window.clearTimeout(inputBurstRef.current.timer);
      }
    };
  }, []);

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    products.forEach((p) => map.set(p.id, p));
    return map;
  }, [products]);

  // Reset modal state on open
  useEffect(() => {
    if (!isOpen) return;
    setScanCart([]);
    setScanInput('');
    setCameraOpen(false);
    setCameraError('');
    setFeedback(null);
    setLastAddedItemId(null);
    setColorErrorItemIds([]);
    setCustomerName('');
    setCustomerPhone('');
    setCustomerAddress('');
    setNotes('');
    setDiscount('');
    setVatMode('percent');
    setVatInput('');
    setPaidAmount('');
    setPaymentMethod('CASH');
    setIsSubmitting(false);
    window.setTimeout(() => scanInputRef.current?.focus(), 60);
  }, [isOpen]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 3000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  useEffect(() => {
    if (!lastAddedItemId) return;
    const timer = window.setTimeout(() => setLastAddedItemId(null), 900);
    return () => window.clearTimeout(timer);
  }, [lastAddedItemId]);

  // Quick live search suggestions when typing manually
  const quickSuggestions = useMemo(() => {
    const q = normalizeScanCode(scanInput).toLowerCase();
    if (!q || q.length < 2) return [];
    return products
      .filter((p) => {
        const colors = getMergedProductColors(p).join(' ');
        const hay = `${p.name} ${p.brand} ${p.model} ${p.sku || ''} ${p.barcode || ''} ${
          p.imeiOrSerial || ''
        } ${colors}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 6);
  }, [products, scanInput]);

  const getCartQtyForProduct = (productId: string, list: SaleItem[] = scanCart): number =>
    roundStockQty(
      list
        .filter((it) => it.productId === productId)
        .reduce((sum, it) => sum + Number(it.qty || 0), 0)
    );

  const findProductByScannedCode = (raw: string): Product | undefined => {
    const normalized = normalizeScanCode(raw);
    const code = normalized.toLowerCase();
    if (!code) return undefined;

    const candidatesFromRaw = new Set<string>([code]);
    // Support JSON QR payloads like {"sku":"...","id":"...","barcode":"..."}
    if (normalized.startsWith('{') && normalized.endsWith('}')) {
      try {
        const obj = JSON.parse(normalized);
        ['barcode', 'sku', 'code', 'imei', 'imeiOrSerial', 'serial', 'id'].forEach((k) => {
          const val = obj?.[k];
          if (val !== undefined && val !== null) {
            const s = normalizeScanCode(String(val)).toLowerCase();
            if (s) candidatesFromRaw.add(s);
          }
        });
      } catch {
        // Not valid JSON
      }
    }
    // Support "SKU:ABC" / "CODE:123" / trailing URL segment
    const colonMatch = normalized.match(/(?:sku|code|barcode|imei|id)\s*[:=]\s*([^\s,;|]+)/i);
    if (colonMatch?.[1]) candidatesFromRaw.add(normalizeScanCode(colonMatch[1]).toLowerCase());
    if (normalized.includes('/')) {
      const lastSeg = normalized.split('/').filter(Boolean).pop();
      if (lastSeg) candidatesFromRaw.add(lastSeg.toLowerCase());
    }

    const stripLeadingZeros = (s: string) => (/^\d{8,}$/.test(s) ? s.replace(/^0+/, '') : s);
    const normalizedCandidates = new Set(
      Array.from(candidatesFromRaw).map((c) => stripLeadingZeros(c))
    );

    // 1. Exact code match (barcode, sku, imeiOrSerial, id) including EAN-13/UPC leading-zero match
    const exact = products.find((p) => {
      const splitImeis = p.imeiOrSerial
        ? String(p.imeiOrSerial)
            .split(/[,;\n]+/)
            .map((v) => v.trim())
            .filter(Boolean)
        : [];
      const fields = [p.barcode, p.sku, ...splitImeis, p.id]
        .filter(Boolean)
        .map((v) => normalizeScanCode(String(v)).toLowerCase());
      return fields.some(
        (f) => candidatesFromRaw.has(f) || normalizedCandidates.has(stripLeadingZeros(f))
      );
    });
    if (exact) return exact;

    // 2. Color-specific IMEI match
    const byColorImei = products.find((p) => {
      if (!p.colorImeis) return false;
      return Object.values(p.colorImeis).some(
        (list) =>
          Array.isArray(list) &&
          list.some((im) => {
            const norm = normalizeScanCode(String(im)).toLowerCase();
            return candidatesFromRaw.has(norm) || normalizedCandidates.has(stripLeadingZeros(norm));
          })
      );
    });
    if (byColorImei) return byColorImei;

    // 3. Exact product name match
    const byName = products.find(
      (p) => normalizeScanCode(p.name).toLowerCase() === code
    );
    if (byName) return byName;

    // 4. Single partial match fallback
    const partials = products.filter((p) =>
      `${p.name} ${p.sku || ''} ${p.barcode || ''} ${p.imeiOrSerial || ''}`
        .toLowerCase()
        .includes(code)
    );
    if (partials.length === 1) return partials[0];

    return undefined;
  };

  const addProductToScanCart = (product: Product, rawCodeForImei?: string) => {
    if (product.stockQty <= 0) {
      if (soundEnabled) playScanErrorSound();
      setFeedback({
        type: 'error',
        message: isBn
          ? `"${product.name}" এর স্টক শেষ!`
          : `"${product.name}" is out of stock!`,
      });
      return;
    }

    const totalInCart = getCartQtyForProduct(product.id);
    if (totalInCart >= product.stockQty) {
      if (soundEnabled) playScanErrorSound();
      setFeedback({
        type: 'error',
        message: isBn
          ? `"${product.name}" এর সবগুলো স্টক (${formatQtyWithUnit(
              product.stockQty,
              product.unit,
              lang
            )}) ইতিমধ্যেই যোগ হয়েছে!`
          : `All available stock for "${product.name}" is already added!`,
      });
      return;
    }

    const colors = getMergedProductColors(product);
    let autoColor = '';
    if (rawCodeForImei && product.colorImeis) {
      const target = normalizeScanCode(rawCodeForImei).toLowerCase();
      for (const [colorName, list] of Object.entries(product.colorImeis)) {
        if (
          Array.isArray(list) &&
          list.some((im) => normalizeScanCode(String(im)).toLowerCase() === target)
        ) {
          autoColor = colorName;
          break;
        }
      }
    }
    if (!autoColor && colors.length === 1) {
      const onlyQty = getEffectiveColorStockQty(product, colors[0], colors);
      if (onlyQty === undefined || onlyQty > 0) {
        autoColor = colors[0];
      }
    }

    const parsedSpec = parseProductDisplay(product);
    const variantLabel = buildVariantLabel(autoColor, product);
    let targetItemId = '';

    setScanCart((prev) => {
      const existing = prev.find(
        (it) =>
          it.productId === product.id &&
          String(it.variant || '').trim().toLowerCase() === variantLabel.trim().toLowerCase()
      );
      if (existing) {
        targetItemId = existing.id;
        const nextQty = roundStockQty(
          Math.min(product.stockQty - (getCartQtyForProduct(product.id, prev) - existing.qty), existing.qty + 1)
        );
        return prev.map((it) =>
          it.id === existing.id
            ? { ...it, qty: nextQty, totalPrice: roundMoney(nextQty * it.unitPrice) }
            : it
        );
      }
      const newId = generateUuid();
      targetItemId = newId;
      const autoImei = (() => {
        if (!isMobileProduct(product)) return undefined;
        if (rawCodeForImei) {
          const allKnown = getAllProductImeis(product);
          const scannedMatch = allKnown.find(
            (im) => normalizeScanCode(im).toLowerCase() === normalizeScanCode(rawCodeForImei).toLowerCase()
          );
          if (scannedMatch) return scannedMatch;
        }
        if (!autoColor.trim()) return undefined;
        const avail = getAvailableImeisForColor(product, autoColor);
        return avail[0] || undefined;
      })();
      return [
        ...prev,
        {
          id: newId,
          productId: product.id,
          name: product.name,
          brand: product.brand,
          model: product.model,
          variant: variantLabel || undefined,
          color: autoColor || undefined,
          ram: parsedSpec.ramLabel || undefined,
          rom: parsedSpec.romLabel || undefined,
          imeiOrSerial: autoImei,
          unit: product.unit || 'piece',
          qty: Math.min(1, roundStockQty(product.stockQty - totalInCart)),
          unitPrice: product.sellingPrice,
          purchasePrice: product.purchasePrice,
          totalPrice: roundMoney(
            product.sellingPrice * Math.min(1, roundStockQty(product.stockQty - totalInCart))
          ),
        },
      ];
    });

    if (targetItemId) setLastAddedItemId(targetItemId);
    if (soundEnabled) playScanDingSound();
    setFeedback({
      type: 'success',
      message: isBn
        ? `টিং! যোগ হয়েছে: ${product.name}${autoColor ? ` [${autoColor}]` : ''} · ${formatMoney(
            product.sellingPrice,
            lang
          )}`
        : `Added: ${product.name}${autoColor ? ` [${autoColor}]` : ''} · ${formatMoney(
            product.sellingPrice,
            lang
          )}`,
    });
    setScanInput('');
    window.setTimeout(() => scanInputRef.current?.focus(), 10);
  };

  const handleScanCode = (rawVal: string) => {
    const clean = normalizeScanCode(rawVal);
    if (!clean) return;
    const match = findProductByScannedCode(clean);
    if (!match) {
      if (soundEnabled) playScanErrorSound();
      setFeedback({
        type: 'error',
        message: isBn
          ? `"${clean}" কোডের কোনো পণ্য স্টকে পাওয়া যায়নি`
          : `No product found for code "${clean}"`,
        unknownCode: clean,
        unknownCodeType: clean.toUpperCase().startsWith('QR') ? 'qr' : 'barcode',
      });
      setScanInput('');
      window.setTimeout(() => scanInputRef.current?.focus(), 10);
      return;
    }
    addProductToScanCart(match, clean);
  };

  handleScanRef.current = handleScanCode;

  // Global keyboard-wedge scanner listener active whenever modal is open (even if not focused)
  useEffect(() => {
    if (!isOpen) return;
    let buffer = '';
    let lastTs = 0;
    let fastStreak = 0;
    let idleTimer: number | null = null;

    const reset = () => {
      buffer = '';
      fastStreak = 0;
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;

      const target = e.target as HTMLElement | null;
      const isScanField = target === scanInputRef.current;
      const isOtherEditable =
        target &&
        !isScanField &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isScanField || isOtherEditable) return;

      const now = Date.now();
      const gap = lastTs ? now - lastTs : Infinity;

      if (e.key === 'Enter' || e.key === 'Tab') {
        if (buffer.length >= 2 && gap <= 220) {
          e.preventDefault();
          const code = buffer;
          reset();
          handleScanRef.current(code);
        } else {
          reset();
        }
        return;
      }

      if (e.key.length !== 1) return;
      if (gap > 160) {
        buffer = e.key;
        fastStreak = 1;
      } else {
        buffer += e.key;
        if (gap <= 100) fastStreak += 1;
      }
      lastTs = now;

      if (idleTimer !== null) window.clearTimeout(idleTimer);
      if (fastStreak >= 3 && buffer.length >= 3) {
        idleTimer = window.setTimeout(() => {
          const code = buffer;
          reset();
          handleScanRef.current(code);
        }, 180);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      reset();
    };
  }, [isOpen, onClose]);

  // Camera barcode/QR scanner inside modal
  useEffect(() => {
    if (!isOpen || !cameraOpen) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;

    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setCameraError(
            isBn
              ? 'এই ডিভাইসে ক্যামেরা পাওয়া যায়নি। USB/Bluetooth স্ক্যানার ব্যবহার করুন।'
              : 'Camera unavailable. Use a USB/Bluetooth scanner.'
          );
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        const DetectorCtor = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => { detect: (el: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>> } }).BarcodeDetector;
        if (!DetectorCtor) {
          setCameraError(
            isBn
              ? 'এই ব্রাউজারে অটো ক্যামেরা স্ক্যান সাপোর্ট নেই। USB/Bluetooth স্ক্যানার বা উপরের সার্চ বক্স ব্যবহার করুন।'
              : 'Browser lacks BarcodeDetector API. Use USB/Bluetooth scanner or input box above.'
          );
          return;
        }
        const detector = new DetectorCtor({
          formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'upc_e'],
        });
        const tick = async () => {
          if (cancelled) return;
          try {
            const v = videoRef.current;
            if (v && v.readyState >= 2) {
              const found = await detector.detect(v);
              if (found && found.length > 0 && found[0].rawValue) {
                const rawVal = String(found[0].rawValue).trim();
                const now = Date.now();
                if (
                  lastScannedAtRef.current.code !== rawVal ||
                  now - lastScannedAtRef.current.ts > 1400
                ) {
                  lastScannedAtRef.current = { code: rawVal, ts: now };
                  handleScanRef.current(rawVal);
                }
              }
            }
          } catch {
            // ignore detection frame errors
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch {
        setCameraError(
          isBn
            ? 'ক্যামেরার অনুমতি পাওয়া যায়নি। ব্রাউজার পারমিশন দিন অথবা USB স্ক্যানার ব্যবহার করুন।'
            : 'Camera permission denied. Allow access or use USB scanner.'
        );
      }
    };

    void start();
    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) stream.getTracks().forEach((tr) => tr.stop());
    };
  }, [isOpen, cameraOpen, isBn]);

  const totals = useMemo(() => {
    const totalQty = roundStockQty(scanCart.reduce((s, it) => s + Number(it.qty || 0), 0));
    const subtotal = roundMoney(scanCart.reduce((s, it) => s + it.totalPrice, 0));
    const totalCost = roundMoney(scanCart.reduce((s, it) => s + it.purchasePrice * it.qty, 0));
    const discountVal = Math.max(0, Math.min(subtotal, roundMoney(Number(discount) || 0)));
    const afterDiscount = Math.max(0, roundMoney(subtotal - discountVal));
    const rawVat = Math.max(0, Number(vatInput) || 0);
    const vatAmount =
      vatMode === 'percent'
        ? roundMoney((afterDiscount * rawVat) / 100)
        : roundMoney(rawVat);
    const grandTotal = roundMoney(afterDiscount + vatAmount);
    const paidVal =
      paidAmount === '' ? grandTotal : Math.max(0, roundMoney(Number(paidAmount) || 0));
    const dueVal = Math.max(0, roundMoney(grandTotal - paidVal));
    const profit = roundMoney(afterDiscount - totalCost);
    return {
      totalQty,
      subtotal,
      totalCost,
      discountVal,
      vatAmount,
      rawVat,
      grandTotal,
      paidVal,
      dueVal,
      profit,
    };
  }, [scanCart, discount, vatMode, vatInput, paidAmount]);

  if (!isOpen) return null;

  const updateItemQty = (id: string, delta: number) => {
    setScanCart((prev) =>
      prev
        .map((it) => {
          if (it.id !== id) return it;
          const prod = it.productId ? productById.get(it.productId) : null;
          const otherQty = it.productId
            ? roundStockQty(
                prev
                  .filter((x) => x.id !== id && x.productId === it.productId)
                  .reduce((s, x) => s + x.qty, 0)
              )
            : 0;
          const maxQty = prod ? Math.max(0, roundStockQty(prod.stockQty - otherQty)) : 99999;
          const nextQty = roundStockQty(Math.min(maxQty, it.qty + delta));
          if (nextQty <= 0) return null;
          return { ...it, qty: nextQty, totalPrice: roundMoney(nextQty * it.unitPrice) };
        })
        .filter(Boolean) as SaleItem[]
    );
  };

  const updateItemPrice = (id: string, rawPrice: number) => {
    const clean = Math.max(0, Number.isFinite(rawPrice) ? rawPrice : 0);
    setScanCart((prev) =>
      prev.map((it) =>
        it.id === id ? { ...it, unitPrice: clean, totalPrice: roundMoney(clean * it.qty) } : it
      )
    );
  };

  const updateItemColor = (id: string, nextColor: string, strictStockBlock = false) => {
    const existingItem = scanCart.find((it) => it.id === id);
    const existingProd = existingItem?.productId
      ? productById.get(existingItem.productId)
      : undefined;
    if (strictStockBlock && nextColor.trim() && existingProd) {
      const colors = getMergedProductColors(existingProd);
      const colorQty = getEffectiveColorStockQty(existingProd, nextColor.trim(), colors);
      if (colorQty !== undefined && colorQty <= 0) {
        if (soundEnabled) playScanErrorSound();
        setFeedback({
          type: 'error',
          message: isBn
            ? `"${nextColor.trim()}" কালারের স্টক নেই (০), এটি সিলেক্ট করা যাবে না!`
            : `"${nextColor.trim()}" is out of stock (0) and cannot be selected!`,
        });
        return;
      }
    }
    if (nextColor.trim()) {
      setColorErrorItemIds((prev) => prev.filter((x) => x !== id));
    }
    setScanCart((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        const prod = it.productId ? productById.get(it.productId) : undefined;
        const trimmedColor = nextColor.trim();
        const nextImei = (() => {
          if (!isMobileProduct(prod)) return it.imeiOrSerial;
          if (!trimmedColor) {
            const current = String(it.imeiOrSerial || '').trim();
            if (!current) return undefined;
            const allKnown = getAllProductImeis(prod).map((s) => s.toLowerCase());
            if (allKnown.includes(current.toLowerCase())) return undefined;
            return current;
          }
          const colors = prod ? getMergedProductColors(prod) : [];
          const colorQty = getEffectiveColorStockQty(prod, trimmedColor, colors);
          if (colorQty !== undefined && colorQty <= 0) {
            const current = String(it.imeiOrSerial || '').trim();
            if (!current) return undefined;
            const allKnown = getAllProductImeis(prod).map((s) => s.toLowerCase());
            if (allKnown.includes(current.toLowerCase())) return undefined;
            return current;
          }
          const colorImeis = getAvailableImeisForColor(prod, trimmedColor);
          if (colorImeis.length > 0) return colorImeis[0];
          const current = String(it.imeiOrSerial || '').trim();
          if (!current) return undefined;
          const allKnown = getAllProductImeis(prod).map((s) => s.toLowerCase());
          if (allKnown.includes(current.toLowerCase())) return undefined;
          return current;
        })();
        return {
          ...it,
          color: nextColor,
          variant: buildVariantLabel(trimmedColor, prod) || undefined,
          imeiOrSerial: nextImei,
        };
      })
    );
  };

  const updateItemImei = (id: string, nextImei: string) => {
    setScanCart((prev) =>
      prev.map((it) => (it.id === id ? { ...it, imeiOrSerial: nextImei } : it))
    );
  };

  const removeItem = (id: string) => {
    setScanCart((prev) => prev.filter((it) => it.id !== id));
    setColorErrorItemIds((prev) => prev.filter((x) => x !== id));
  };

  const handleSubmit = async () => {
    if (scanCart.length === 0 || isSubmitting) return;

    const missingColors = scanCart.filter((it) => {
      const prod = it.productId ? productById.get(it.productId) : undefined;
      const colors = prod ? getMergedProductColors(prod) : [];
      const resolved = String(it.color || extractColorFromVariantStr(it.variant, colors) || '').trim();
      return !resolved;
    });
    if (missingColors.length > 0) {
      setColorErrorItemIds(missingColors.map((it) => it.id));
      if (soundEnabled) playScanErrorSound();
      setFeedback({
        type: 'error',
        message: isBn
          ? 'বিল করার আগে প্রতিটি পণ্যের কালার সিলেক্ট করুন অথবা হাতে লিখে দিন!'
          : 'Please select or type a color for every item before billing!',
      });
      return;
    }

    const outOfStockColors = scanCart.filter((it) => {
      const prod = it.productId ? productById.get(it.productId) : undefined;
      if (!prod) return false;
      const colors = getMergedProductColors(prod);
      const resolved = String(it.color || extractColorFromVariantStr(it.variant, colors) || '').trim();
      if (!resolved) return false;
      const colorQty = getEffectiveColorStockQty(prod, resolved, colors);
      return colorQty !== undefined && colorQty <= 0;
    });
    if (outOfStockColors.length > 0) {
      setColorErrorItemIds(outOfStockColors.map((it) => it.id));
      if (soundEnabled) playScanErrorSound();
      setFeedback({
        type: 'error',
        message: isBn
          ? 'স্টক শেষ (০) এমন কালার দিয়ে বিল করা যাবে না — অন্য কালার বেছে নিন!'
          : 'Cannot bill an out-of-stock (0) color — please choose another!',
      });
      return;
    }

    setColorErrorItemIds([]);
    setIsSubmitting(true);
    try {
      const dateStamp = selectedDate.replace(/-/g, '').slice(2);
      const randCode = Math.random().toString(16).slice(2, 7).toUpperCase();
      const invoiceNo = `HN-${dateStamp}-${randCode}`;

      const matchedCust = customers.find(
        (c) => customerPhone.trim() && c.phone === customerPhone.trim()
      );

      const noteParts: string[] = [];
      if (totals.vatAmount > 0) {
        noteParts.push(
          vatMode === 'percent'
            ? `VAT/Tax: ${formatMoney(totals.vatAmount, lang)} (${totals.rawVat}%)`
            : `VAT/Tax: ${formatMoney(totals.vatAmount, lang)}`
        );
      }
      if (notes.trim()) noteParts.push(notes.trim());

      const newInvoice: SaleInvoice = {
        id: generateUuid(),
        invoiceNo,
        saleDate: selectedDate,
        createdAt: new Date().toISOString(),
        customerId: matchedCust?.id || null,
        customerName: customerName.trim() || (isBn ? 'নগদ কাস্টমার' : 'Walk-in Customer'),
        customerPhone: customerPhone.trim(),
        customerAddress: customerAddress.trim(),
        items: scanCart.map((it) => ({
          ...it,
          color: it.color ? it.color.trim() || undefined : undefined,
          imeiOrSerial: it.imeiOrSerial ? it.imeiOrSerial.trim() || undefined : undefined,
        })),
        subtotal: totals.subtotal,
        discount: totals.discountVal,
        grandTotal: totals.grandTotal,
        paidAmount: totals.paidVal,
        dueAmount: totals.dueVal,
        paymentMethod: totals.dueVal > 0 && totals.paidVal === 0 ? 'DUE' : paymentMethod,
        totalCost: totals.totalCost,
        profit: totals.profit,
        notes: noteParts.join(' · ') || undefined,
        salesmanId: session.salesmanId || null,
        salesmanName: session.displayName,
      };

      await onCreateSale(newInvoice, { invoiceFormat });
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-3"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[98vw] h-[calc(100vh-16px)] sm:h-[calc(100vh-24px)] max-h-[calc(100vh-16px)] sm:max-h-[calc(100vh-24px)] bg-white rounded-2xl sm:rounded-3xl border border-[#E6D2D4] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Shop-branded Cash Memo Header */}
        <div className="px-4 sm:px-6 py-3 bg-gradient-to-r from-[#52050B] via-[#7A0A14] to-[#8C0D18] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0 overflow-hidden">
              {shopSettings.logoUrl ? (
                <img
                  src={shopSettings.logoUrl}
                  alt={shopSettings.shopName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <ScanBarcode className="w-5 h-5 text-white" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-sm sm:text-base font-extrabold truncate">
                {shopSettings.shopName} —{' '}
                {isBn ? 'কিউআর/বারকোড স্ক্যান ক্যাশ মেমো' : 'QR/Barcode Scan Cash Memo'}
              </div>
              <div className="text-[11px] text-white/80 truncate tabular-nums">
                {shopSettings.phone ? `${shopSettings.phone} · ` : ''}
                {formatShortDateTag(selectedDate, lang)} ·{' '}
                {isBn
                  ? 'স্ক্যান করার সাথে সাথে অটো যুক্ত হবে'
                  : 'Items auto-add instantly on scan'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              className="p-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 cursor-pointer"
              title={
                soundEnabled
                  ? isBn
                    ? 'শব্দ বন্ধ করুন'
                    : 'Mute beep'
                  : isBn
                  ? 'শব্দ চালু করুন'
                  : 'Enable beep'
              }
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/15 hover:bg-white/25 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Full-Height Split Body: Left Scanned Product List | Right Cash Memo Summary */}
        <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 overflow-hidden">
          {/* LEFT: Auto Scan Bar + Scanned Items List */}
          <div className="lg:col-span-7 flex flex-col min-h-0 border-b lg:border-b-0 lg:border-r border-[#EFE3E4] bg-[#FCF9F9]">
            {/* Scan Input & Camera Toggle */}
            <div className="p-3 sm:p-4 border-b border-[#EFE3E4] bg-white space-y-2.5 shrink-0">
              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <ScanBarcode className="w-4.5 h-4.5 text-[#8C0D18] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={scanInputRef}
                    type="text"
                    value={scanInput}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setScanInput(nextVal);
                      const now = Date.now();
                      const gap = inputBurstRef.current.lastTs
                        ? now - inputBurstRef.current.lastTs
                        : Infinity;
                      inputBurstRef.current.lastTs = now;
                      if (gap <= 75 && nextVal.length >= 2) {
                        inputBurstRef.current.fastStreak += 1;
                      } else {
                        inputBurstRef.current.fastStreak = 1;
                      }
                      if (inputBurstRef.current.timer !== null) {
                        window.clearTimeout(inputBurstRef.current.timer);
                        inputBurstRef.current.timer = null;
                      }
                      // Auto-submit USB HID barcode/QR scanner burst even if scanner omits Enter/Tab
                      if (inputBurstRef.current.fastStreak >= 4 && nextVal.trim().length >= 4) {
                        const codeToSubmit = nextVal;
                        inputBurstRef.current.timer = window.setTimeout(() => {
                          inputBurstRef.current.fastStreak = 0;
                          inputBurstRef.current.timer = null;
                          handleScanRef.current(codeToSubmit);
                        }, 180);
                      }
                    }}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === 'Tab') && scanInput.trim()) {
                        e.preventDefault();
                        if (inputBurstRef.current.timer !== null) {
                          window.clearTimeout(inputBurstRef.current.timer);
                          inputBurstRef.current.timer = null;
                        }
                        inputBurstRef.current.fastStreak = 0;
                        handleScanCode(scanInput);
                      }
                    }}
                    placeholder={
                      isBn
                        ? 'USB বারকোড/কিউআর স্ক্যানার মেশিন দিয়ে স্ক্যান করুন অথবা লিখুন...'
                        : 'Scan with USB Barcode/QR scanner or type code...'
                    }
                    className="w-full pl-10 pr-8 py-2.5 rounded-xl bg-[#FCF8F8] border-2 border-[#8C0D18]/35 focus:border-[#8C0D18] text-sm font-semibold focus:outline-none"
                    autoFocus
                  />
                  {scanInput && (
                    <button
                      type="button"
                      onClick={() => {
                        setScanInput('');
                        scanInputRef.current?.focus();
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8C7577] hover:text-[#8C0D18] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}

                  {/* Quick type-ahead suggestions */}
                  {quickSuggestions.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-[#E5D6D7] rounded-xl shadow-lg overflow-hidden divide-y divide-[#F3E9EA]">
                      {quickSuggestions.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => addProductToScanCart(p)}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-[#FDF0F1] text-left cursor-pointer text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-[#1F1214] truncate">{p.name}</div>
                            <div className="text-[11px] text-[#7D6669] truncate">
                              {[p.sku, p.barcode, p.imeiOrSerial].filter(Boolean).join(' · ') ||
                                p.brand}
                              {' · '}
                              {isBn ? 'স্টক:' : 'Stock:'}{' '}
                              {formatQtyWithUnit(p.stockQty, p.unit, lang)}
                            </div>
                          </div>
                          <span className="font-extrabold text-[#8C0D18] tabular-nums shrink-0">
                            {formatMoney(p.sellingPrice, lang)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setCameraError('');
                    setCameraOpen((v) => !v);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                    cameraOpen
                      ? 'bg-[#1F1214] text-white'
                      : 'bg-[#8C0D18] hover:bg-[#700912] text-white'
                  }`}
                >
                  {cameraOpen ? <CameraOff className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
                  <span>
                    {cameraOpen
                      ? isBn
                        ? 'বন্ধ'
                        : 'Stop'
                      : isBn
                      ? 'ক্যামেরা স্ক্যান'
                      : 'Camera'}
                  </span>
                </button>
              </div>

              {cameraOpen && (
                <div className="rounded-xl bg-black/95 p-2 space-y-1.5 text-white">
                  <video
                    ref={videoRef}
                    muted
                    playsInline
                    className="w-full max-h-44 rounded-lg object-cover bg-black"
                  />
                  {cameraError ? (
                    <div className="text-[11px] text-amber-300 px-1">{cameraError}</div>
                  ) : (
                    <div className="text-[11px] text-white/75 text-center">
                      {isBn
                        ? 'ক্যামেরার সামনে কিউআর বা বারকোড ধরুন — অটো "টিং!" শব্দ করে লিস্টে যুক্ত হবে'
                        : 'Point camera at QR/barcode — auto-adds with a ding!'}
                    </div>
                  )}
                </div>
              )}

              {feedback && (
                <div
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold flex flex-wrap items-center justify-between gap-2 ${
                    feedback.type === 'success'
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border border-red-200 text-red-700'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {feedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span className="truncate">{feedback.message}</span>
                  </div>
                  {feedback.unknownCode && onAddProductWithCode && (
                    <button
                      type="button"
                      onClick={() => {
                        onAddProductWithCode(
                          feedback.unknownCode!,
                          feedback.unknownCodeType || 'barcode'
                        );
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#8C0D18] text-white text-[11px] font-bold cursor-pointer shrink-0 hover:bg-[#700912]"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{isBn ? 'স্টকে যোগ করুন' : 'Add to Stock'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Scanned Items List */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2 min-h-[180px]">
              <div className="flex items-center justify-between text-xs font-bold text-[#6B5B5D] px-1">
                <span className="inline-flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5 text-[#8C0D18]" />
                  {isBn
                    ? `স্ক্যান করা পণ্যের তালিকা (${formatCount(scanCart.length, lang)} আইটেম · ${formatCount(
                        totals.totalQty,
                        lang
                      )} পরিমাণ)`
                    : `Scanned Products (${scanCart.length} items · ${totals.totalQty} qty)`}
                </span>
                {scanCart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setScanCart([])}
                    className="text-red-600 hover:underline cursor-pointer"
                  >
                    {isBn ? 'সব মুছুন' : 'Clear all'}
                  </button>
                )}
              </div>

              {scanCart.length === 0 ? (
                <div className="h-[260px] flex flex-col items-center justify-center text-center border-2 border-dashed border-[#E5D4D6] rounded-2xl bg-white px-6">
                  <div className="w-12 h-12 rounded-2xl bg-[#FDF0F1] text-[#8C0D18] flex items-center justify-center mb-3">
                    <ScanBarcode className="w-6 h-6" />
                  </div>
                  <div className="text-sm font-bold text-[#1F1214]">
                    {isBn
                      ? 'প্রোডাক্ট স্ক্যান করতে প্রস্তুত'
                      : 'Ready to scan products'}
                  </div>
                  <p className="text-xs text-[#7D6669] mt-1 max-w-xs">
                    {isBn
                      ? 'বারকোড/কিউআর স্ক্যানার দিয়ে স্ক্যান করুন অথবা ক্যামেরা চালু করুন। স্ক্যান করার সাথে সাথে "টিং!" শব্দ হয়ে এখানে অটো যুক্ত হবে।'
                      : 'Scan with a barcode/QR scanner or open camera. Each scanned item will ding and appear here automatically.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {scanCart.map((item, idx) => {
                    const prod = item.productId ? productById.get(item.productId) : undefined;
                    const colors = prod ? getMergedProductColors(prod) : [];
                    const resolvedColor = String(
                      item.color || extractColorFromVariantStr(item.variant, colors) || ''
                    );
                    const matchedColorKey =
                      colors.find(
                        (c) => c.trim().toLowerCase() === resolvedColor.trim().toLowerCase()
                      ) || '';
                    const selectColorVal = (() => {
                      if (!matchedColorKey) return '';
                      const qty = getEffectiveColorStockQty(prod, matchedColorKey, colors);
                      return qty !== undefined && qty <= 0 ? '' : matchedColorKey;
                    })();
                    const resolvedColorStock = resolvedColor.trim()
                      ? getEffectiveColorStockQty(prod, resolvedColor.trim(), colors)
                      : undefined;
                    const isColorOutOfStock =
                      resolvedColorStock !== undefined && resolvedColorStock <= 0;
                    const needsColor = !resolvedColor.trim();
                    const isErr = colorErrorItemIds.includes(item.id);
                    const justAdded = lastAddedItemId === item.id;
                    const unitShort = formatUnitLabel(item.unit, lang);

                    return (
                      <div
                        key={item.id}
                        className={`rounded-2xl border p-3 transition-all ${
                          justAdded
                            ? 'bg-emerald-50 border-emerald-400 ring-2 ring-emerald-200'
                            : isErr
                            ? 'bg-red-50 border-red-400'
                            : 'bg-white border-[#EAE0E1]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span className="text-xs font-extrabold text-[#8C0D18] tabular-nums w-5 pt-1 shrink-0">
                              {formatCount(idx + 1, lang)}.
                            </span>
                            {prod && (
                              <ProductDeviceAvatar
                                product={prod}
                                sizeClass="w-9 h-9"
                                iconClass="w-4 h-4"
                                roundedClass="rounded-lg"
                              />
                            )}
                            <div className="min-w-0 space-y-1">
                              <div className="text-sm font-extrabold text-[#1F1214] leading-snug">
                                {item.name}{' '}
                                <span className="text-xs font-normal text-[#7D6669]">
                                  ({unitShort})
                                </span>
                              </div>
                              <div className="space-y-1.5 pt-0.5 text-[11px]">
                                {(item.ram || item.rom) && (
                                  <div className="font-semibold text-[#5E4B4D]">
                                    {[item.ram, item.rom].filter(Boolean).join('/')}
                                  </div>
                                )}

                                <div className="grid grid-cols-[42px_minmax(0,1fr)_minmax(0,1fr)] gap-1.5 items-center max-w-[400px]">
                                  <span
                                    className={`inline-flex items-center gap-0.5 font-bold ${
                                      needsColor || isColorOutOfStock
                                        ? 'text-red-700'
                                        : 'text-[#8C0D18]'
                                    }`}
                                  >
                                    <Palette className="w-3 h-3 shrink-0" />
                                    <span className="truncate">
                                      {isBn ? 'রং' : 'Clr'}
                                    </span>
                                  </span>

                                  {colors.length > 0 ? (
                                    <ColorStockSelect
                                      lang={lang}
                                      product={prod}
                                      colors={colors}
                                      value={selectColorVal}
                                      missingError={needsColor || isColorOutOfStock}
                                      onChange={(color) => updateItemColor(item.id, color, true)}
                                    />
                                  ) : (
                                    <div className="h-[30px] px-2 rounded border border-dashed border-[#E5D4D6] bg-[#FAF7F7] text-[#9B8587] text-[10px] font-semibold flex items-center truncate">
                                      {isBn ? 'লিস্ট নেই' : 'No list'}
                                    </div>
                                  )}

                                  <input
                                    type="text"
                                    value={resolvedColor}
                                    onChange={(e) => updateItemColor(item.id, e.target.value, false)}
                                    placeholder={
                                      isBn ? 'হাতে কালার লিখুন *' : 'Type color *'
                                    }
                                    className={`w-full h-[30px] px-2 rounded border text-[11px] font-semibold focus:outline-none ${
                                      needsColor || isColorOutOfStock
                                        ? isErr || isColorOutOfStock
                                          ? 'bg-red-50 border-red-500 text-red-700 placeholder:text-red-400 ring-1 ring-red-300'
                                          : 'bg-white border-red-300 text-[#1F1214] placeholder:text-red-400'
                                        : 'bg-white border-[#EED3D5] text-[#1F1214] focus:border-[#8C0D18]'
                                    }`}
                                  />
                                </div>

                                {isErr && needsColor && (
                                  <div className="text-[10px] font-extrabold text-red-700">
                                    {isBn ? 'কালার বাধ্যতামূলক!' : 'Required!'}
                                  </div>
                                )}
                                {isColorOutOfStock && (
                                  <div className="text-[10px] font-extrabold text-red-700">
                                    {isBn
                                      ? 'এই কালারের স্টক নেই (০) — অন্য কালার বেছে নিন!'
                                      : 'This color is out of stock (0)!'}
                                  </div>
                                )}

                                {isMobileProduct(prod) && (() => {
                                  const hasValidColor =
                                    Boolean(resolvedColor.trim()) && !isColorOutOfStock;
                                  const imeiOptions = hasValidColor
                                    ? getAvailableImeisForColor(prod, resolvedColor.trim())
                                    : [];
                                  const currentImei = String(item.imeiOrSerial || '');
                                  const matchedDropdownImei = imeiOptions.includes(currentImei.trim())
                                    ? currentImei.trim()
                                    : '';
                                  return (
                                    <div className="grid grid-cols-[42px_minmax(0,1fr)_minmax(0,1fr)] gap-1.5 items-center max-w-[400px]">
                                      <span className="font-bold text-[#6B5B5D] truncate">
                                        IMEI:
                                      </span>
                                      <select
                                        value={matchedDropdownImei}
                                        disabled={!hasValidColor || imeiOptions.length === 0}
                                        onChange={(e) => updateItemImei(item.id, e.target.value)}
                                        className={`w-full h-[30px] px-2 rounded border text-[11px] font-mono-num font-bold focus:outline-none truncate ${
                                          !hasValidColor || imeiOptions.length === 0
                                            ? 'bg-zinc-50 border-zinc-200 text-zinc-400 cursor-not-allowed'
                                            : 'border-[#EED3D5] bg-[#FDF0F1] text-[#8C0D18] cursor-pointer focus:border-[#8C0D18]'
                                        }`}
                                      >
                                        <option value="">
                                          {isBn ? '-- IMEI বেছে নিন --' : '-- Pick IMEI --'}
                                        </option>
                                        {imeiOptions.map((im) => (
                                          <option key={im} value={im}>
                                            {im}
                                          </option>
                                        ))}
                                      </select>
                                      <input
                                        type="text"
                                        value={currentImei}
                                        onChange={(e) => updateItemImei(item.id, e.target.value)}
                                        placeholder={
                                          isBn ? 'হাতে IMEI লিখুন' : 'Type IMEI'
                                        }
                                        className="w-full h-[30px] px-2 rounded border border-[#EED3D5] bg-white text-[#1F1214] text-[11px] font-mono-num font-semibold focus:outline-none focus:border-[#8C0D18]"
                                      />
                                    </div>
                                  );
                                })()}
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => removeItem(item.id)}
                            className="p-1.5 rounded-lg text-[#9B8587] hover:text-red-600 hover:bg-red-50 cursor-pointer shrink-0"
                            aria-label="Remove item"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="mt-2.5 pt-2 border-t border-[#F3E9EA] flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => updateItemQty(item.id, item.qty > 1 ? -1 : -0.5)}
                              className="w-7 h-7 rounded-lg bg-[#FDF0F1] border border-[#EED3D5] text-[#8C0D18] flex items-center justify-center cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-9 text-center text-sm font-extrabold tabular-nums">
                              {formatCount(item.qty, lang)}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateItemQty(item.id, 1)}
                              className="w-7 h-7 rounded-lg bg-[#8C0D18] text-white flex items-center justify-center cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <label className="flex items-center gap-1 text-xs">
                            <span className="text-[#7D6669] font-semibold">
                              {isBn ? 'দর:' : 'Rate:'}
                            </span>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={item.unitPrice}
                              onChange={(e) => updateItemPrice(item.id, Number(e.target.value))}
                              className="w-22 px-2 py-1 rounded-lg bg-[#FCF9F9] border border-[#E3CFD1] text-right font-bold tabular-nums text-xs"
                            />
                          </label>

                          <div className="text-sm font-extrabold text-[#8C0D18] tabular-nums">
                            {formatMoney(item.totalPrice, lang)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: Full-Height Cash Memo Totals, VAT/Tax, Discount & Customer Info */}
          <div className="lg:col-span-5 flex flex-col min-h-0 bg-white overflow-y-auto p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between border-b border-[#EFE3E4] pb-2.5">
              <div className="inline-flex items-center gap-2 text-sm font-extrabold text-[#1F1214]">
                <ReceiptText className="w-4 h-4 text-[#8C0D18]" />
                <span>{isBn ? 'ক্যাশ মেমো হিসাব ও কাস্টমার' : 'Cash Memo & Customer'}</span>
              </div>
              <span className="text-[11px] font-bold text-[#8C0D18] tabular-nums">
                {formatCount(totals.totalQty, lang)} {isBn ? 'পরিমাণ' : 'qty'}
              </span>
            </div>

            {/* Customer Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-[#6B5B5D] mb-1">
                  {isBn ? 'কাস্টমারের নাম' : 'Customer Name'}
                </label>
                <input
                  type="text"
                  list="hn-qr-customers-list"
                  value={customerName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomerName(val);
                    const found = customers.find(
                      (c) => c.name.trim().toLowerCase() === val.trim().toLowerCase()
                    );
                    if (found) {
                      if (found.phone && found.phone !== '-') setCustomerPhone(found.phone);
                      if (found.address) setCustomerAddress(found.address);
                    }
                  }}
                  placeholder={isBn ? 'নগদ কাস্টমার' : 'Walk-in Customer'}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5D6D7] text-xs sm:text-sm focus:outline-none focus:border-[#8C0D18]"
                />
                <datalist id="hn-qr-customers-list">
                  {customers.map((c) => (
                    <option key={c.id} value={c.name} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#6B5B5D] mb-1">
                  {isBn ? 'মোবাইল নম্বর' : 'Phone Number'}
                </label>
                <input
                  type="tel"
                  value={customerPhone}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomerPhone(val);
                    const found = customers.find((c) => c.phone === val.trim());
                    if (found && !customerName) setCustomerName(found.name);
                    if (found && found.address && !customerAddress)
                      setCustomerAddress(found.address);
                  }}
                  placeholder="01XXXXXXXXX"
                  className="w-full px-3 py-2 rounded-xl border border-[#E5D6D7] text-xs sm:text-sm font-mono-num focus:outline-none focus:border-[#8C0D18]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#6B5B5D] mb-1">
                  {isBn ? 'ঠিকানা (ঐচ্ছিক)' : 'Address (Optional)'}
                </label>
                <input
                  type="text"
                  value={customerAddress}
                  onChange={(e) => setCustomerAddress(e.target.value)}
                  placeholder={isBn ? 'ঠিকানা' : 'Address'}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5D6D7] text-xs sm:text-sm focus:outline-none focus:border-[#8C0D18]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#6B5B5D] mb-1">
                  {isBn ? 'নোট (ঐচ্ছিক)' : 'Note (Optional)'}
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={isBn ? 'ওয়ারেন্টি / মন্তব্য' : 'Warranty / note'}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5D6D7] text-xs sm:text-sm focus:outline-none focus:border-[#8C0D18]"
                />
              </div>
            </div>

            {/* Pricing Breakdown: Subtotal, Discount, VAT/Tax, Grand Total */}
            <div className="rounded-2xl bg-[#FCF9F9] border border-[#EFE3E4] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-sm">
                <span className="text-[#5E4B4D] font-semibold">
                  {isBn ? 'মোট মূল্য' : 'Subtotal'}
                </span>
                <span className="font-extrabold text-[#1F1214] tabular-nums">
                  {formatMoney(totals.subtotal, lang)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="text-[#5E4B4D] font-semibold">
                  {isBn ? 'ছাড় / ডিসকাউন্ট (৳)' : 'Discount (৳)'}
                </span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  placeholder="0"
                  className="w-28 px-2.5 py-1 rounded-lg bg-white border border-[#E5D6D7] text-right font-bold tabular-nums text-sm focus:outline-none focus:border-[#8C0D18]"
                />
              </div>

              <div className="flex items-center justify-between gap-2 text-sm">
                <div className="flex items-center gap-1.5">
                  <span className="text-[#5E4B4D] font-semibold">
                    {isBn ? 'ভ্যাট / ট্যাক্স' : 'VAT / Tax'}
                  </span>
                  <div className="inline-flex rounded-lg border border-[#E5D6D7] overflow-hidden text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setVatMode('percent')}
                      className={`px-2 py-0.5 cursor-pointer ${
                        vatMode === 'percent'
                          ? 'bg-[#8C0D18] text-white'
                          : 'bg-white text-[#5E4B4D]'
                      }`}
                    >
                      %
                    </button>
                    <button
                      type="button"
                      onClick={() => setVatMode('fixed')}
                      className={`px-2 py-0.5 cursor-pointer ${
                        vatMode === 'fixed'
                          ? 'bg-[#8C0D18] text-white'
                          : 'bg-white text-[#5E4B4D]'
                      }`}
                    >
                      ৳
                    </button>
                  </div>
                </div>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={vatInput}
                  onChange={(e) => setVatInput(e.target.value)}
                  placeholder="0"
                  className="w-28 px-2.5 py-1 rounded-lg bg-white border border-[#E5D6D7] text-right font-bold tabular-nums text-sm focus:outline-none focus:border-[#8C0D18]"
                />
              </div>

              {totals.vatAmount > 0 && (
                <div className="flex items-center justify-between text-xs text-[#6B5B5D] tabular-nums">
                  <span>{isBn ? 'ভ্যাট পরিমাণ' : 'VAT Amount'}</span>
                  <span className="font-bold">+{formatMoney(totals.vatAmount, lang)}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-[#E6D6D8] text-[#8C0D18]">
                <span className="text-base font-extrabold">
                  {isBn ? 'সর্বমোট বিল' : 'Grand Total'}
                </span>
                <span className="text-2xl font-extrabold tabular-nums">
                  {formatMoney(totals.grandTotal, lang)}
                </span>
              </div>
            </div>

            {/* Payment Method */}
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-[#4B393B]">
                {isBn ? 'পেমেন্ট মাধ্যম' : 'Payment Method'}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'CASH', bn: 'ক্যাশ', en: 'Cash' },
                    { id: 'BKASH', bn: 'বিকাশ', en: 'bKash' },
                    { id: 'NAGAD', bn: 'নগদ', en: 'Nagad' },
                    { id: 'CARD', bn: 'কার্ড', en: 'Card' },
                    { id: 'BANK', bn: 'ব্যাংক', en: 'Bank' },
                    { id: 'DUE', bn: 'বাকি', en: 'Due' },
                  ] as { id: PaymentMethod; bn: string; en: string }[]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setPaymentMethod(m.id);
                      if (m.id === 'DUE') setPaidAmount('0');
                      else if (paidAmount === '0') setPaidAmount('');
                    }}
                    className={`py-1.5 px-2 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                      paymentMethod === m.id
                        ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                        : 'bg-white text-[#4B393B] border-[#E5D6D7] hover:bg-[#FDF0F1]'
                    }`}
                  >
                    {isBn ? m.bn : m.en}
                  </button>
                ))}
              </div>
            </div>

            {/* Paid & Due */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-[#4B393B]">
                    {isBn ? 'পরিশোধ (৳)' : 'Paid (৳)'}
                  </label>
                  {scanCart.length > 0 && paidAmount !== '' && (
                    <button
                      type="button"
                      onClick={() => setPaidAmount('')}
                      className="text-[10px] font-bold text-[#8C0D18] underline cursor-pointer"
                    >
                      {isBn ? 'সম্পূর্ণ' : 'Full'}
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={paidAmount}
                  onChange={(e) => setPaidAmount(e.target.value)}
                  placeholder={String(totals.grandTotal)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5D6D7] font-extrabold tabular-nums text-sm text-emerald-700 focus:outline-none focus:border-[#8C0D18]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#4B393B] mb-1">
                  {isBn ? 'বাকি (৳)' : 'Due (৳)'}
                </label>
                <div
                  className={`w-full px-3 py-2 rounded-xl border font-extrabold tabular-nums text-sm ${
                    totals.dueVal > 0
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : 'bg-[#FAF7F7] border-[#EFE3E4] text-[#4B393B]'
                  }`}
                >
                  {formatMoney(totals.dueVal, lang)}
                </div>
              </div>
            </div>

            {/* Invoice Print Format Selector (80mm / A4 / A5) */}
            <div className="space-y-1.5 pt-1">
              <div className="text-xs font-bold text-[#4B393B]">
                {isBn ? 'ইনভয়েস ফরম্যাট' : 'Invoice Format'}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: '80mm', bn: 'রসিদ (৮০মিমি)', en: 'Receipt (80mm)' },
                    { id: 'a4', bn: 'A4 ইনভয়েস', en: 'A4 Invoice' },
                    { id: 'a5', bn: 'A5 ইনভয়েস', en: 'A5 Invoice' },
                  ] as { id: InvoicePrintFormat; bn: string; en: string }[]
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => setInvoiceFormat(fmt.id)}
                    className={`py-2 px-1.5 rounded-xl text-[11px] sm:text-xs font-bold border cursor-pointer transition-colors whitespace-nowrap ${
                      invoiceFormat === fmt.id
                        ? 'bg-[#8C0D18] text-white border-[#8C0D18] shadow-xs'
                        : 'bg-white text-[#4B393B] border-[#E5D6D7] hover:bg-[#FDF0F1]'
                    }`}
                  >
                    {isBn ? fmt.bn : fmt.en}
                  </button>
                ))}
              </div>
            </div>

            {/* Submit Button pinned to bottom of right panel */}
            <div className="pt-1 mt-auto">
              <button
                type="button"
                disabled={scanCart.length === 0 || isSubmitting}
                onClick={handleSubmit}
                className="w-full py-3.5 px-5 rounded-2xl bg-[#8C0D18] hover:bg-[#700912] disabled:bg-gray-300 disabled:cursor-not-allowed text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-sm"
              >
                <ReceiptText className="w-4 h-4" />
                <span>
                  {isSubmitting
                    ? isBn
                      ? 'রিসিভ হচ্ছে...'
                      : 'Processing...'
                    : isBn
                    ? 'রিসিভ ও ক্যাশ মেমো তৈরি করুন'
                    : 'Receive & Create Cash Memo'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
