import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Calendar,
  ChevronDown,
  Smartphone,
  Search,
  Check,
  QrCode,
  ScanBarcode,
  Sparkles,
  Camera,
  Loader2,
  Plus,
  User,
  Phone,
  Hash,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { BarcodeCanvas } from './BarcodeCanvas';
import { Language, PaymentMethod, Product, ProductCategoryId } from '../types';
import {
  BRANDS_BY_CATEGORY,
  COLOR_OPTIONS,
  MODELS_BY_BRAND_AND_CATEGORY,
  PRODUCT_CATEGORIES,
  RAM_OPTIONS,
  ROM_OPTIONS,
} from '../data/electronicsCatalog';
import { formatCount, formatMoney, getTodayISO, roundMoney, roundStockQty } from '../data/translations';
import { ensureUuid } from '../services/supabaseService';
import {
  getColorSwatchClass,
  getMergedProductColors,
  normalizeColorImeisMap,
  parseProductDisplay,
} from '../utils/productDisplay';

export interface ProductPaymentInfo {
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  paymentMethod: PaymentMethod;
}

interface AddProductModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (product: Product, paymentInfo?: ProductPaymentInfo) => Promise<boolean | void> | void;
  lang: Language;
  editProduct?: Product | null;
  defaultLowStock?: number;
  existingProducts?: Product[];
  initialBarcode?: string;
  initialCodeType?: 'barcode' | 'qr';
}

export const AddProductModal: React.FC<AddProductModalProps> = ({
  isOpen,
  onClose,
  onSave,
  lang,
  editProduct,
  defaultLowStock = 5,
  existingProducts = [],
  initialBarcode,
  initialCodeType,
}) => {
  const today = getTodayISO();

  const [category, setCategory] = useState<ProductCategoryId>('mobile');
  const [entryDate, setEntryDate] = useState<string>(today);
  const [brand, setBrand] = useState<string>('');
  const [model, setModel] = useState<string>('');
  const [ram, setRam] = useState<string>('');
  const [rom, setRom] = useState<string>('');
  const [colors, setColors] = useState<string[]>(['Black']);
  const [colorStocks, setColorStocks] = useState<Record<string, string>>({ Black: '1' });
  const [colorImeis, setColorImeis] = useState<Record<string, string[]>>({});
  const [expandedImeiColors, setExpandedImeiColors] = useState<Record<string, boolean>>({});
  const [supplierName, setSupplierName] = useState<string>('');
  const [supplierPhone, setSupplierPhone] = useState<string>('');
  const [customColorInput, setCustomColorInput] = useState<string>('');
  const [customName, setCustomName] = useState<string>('');
  const [customNameEdited, setCustomNameEdited] = useState<boolean>(false);
  const [purchasePrice, setPurchasePrice] = useState<string>('');
  const [sellingPrice, setSellingPrice] = useState<string>('');
  const [stockQty, setStockQty] = useState<string>('1');
  const [paidInput, setPaidInput] = useState<string>('');
  const [paidManuallyEdited, setPaidManuallyEdited] = useState<boolean>(false);
  const [paidWarning, setPaidWarning] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [lowStockThreshold, setLowStockThreshold] = useState<string>(String(defaultLowStock));
  const [imeiOrSerial, setImeiOrSerial] = useState<string>('');
  const [codeType, setCodeType] = useState<'none' | 'barcode' | 'qr'>('none');
  const [barcode, setBarcode] = useState<string>('');
  const [imageUrl, setImageUrl] = useState<string>('');
  const [issue, setIssue] = useState<string>('');
  const [customIssueInput, setCustomIssueInput] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Camera & USB HID Scanner state
  const [scannerOpen, setScannerOpen] = useState(false);
  const [imeiScanTarget, setImeiScanTarget] = useState<{ color: string; index: number } | null>(null);
  const [scannerError, setScannerError] = useState('');
  const [scanNotice, setScanNotice] = useState<{
    type: 'success' | 'warning';
    message: string;
  } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const imeiInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const handleBarcodeScannedRef = useRef<(raw: string) => void>(() => {});
  const imeiScanTargetRef = useRef<{ color: string; index: number } | null>(null);
  imeiScanTargetRef.current = imeiScanTarget;

  // Pickers (Screenshot 8 style)
  const [brandPickerOpen, setBrandPickerOpen] = useState(false);
  const [brandSearch, setBrandSearch] = useState('');
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    if (editProduct) {
      const parsed = parseProductDisplay(editProduct);
      const allKnownBrands = Array.from(
        new Set([
          ...(BRANDS_BY_CATEGORY[editProduct.category] || []),
          ...Object.values(BRANDS_BY_CATEGORY).flat(),
        ])
      ).sort((a, b) => b.length - a.length);

      const rawBrand = (editProduct.brand || '').trim();
      const rawModel = (editProduct.model || '').trim();
      const cleanDisplay = (parsed.displayName || editProduct.name || '').trim();

      const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      let resolvedBrand = rawBrand;
      if (!resolvedBrand && cleanDisplay) {
        const matchedBrand = allKnownBrands.find((b) =>
          new RegExp(`^${escapeRegExp(b)}(?:\\s|$|[-–—/])`, 'i').test(cleanDisplay)
        );
        if (matchedBrand) {
          resolvedBrand = matchedBrand;
        } else {
          const words = cleanDisplay.split(/\s+/).filter(Boolean);
          if (words.length >= 2 && /[a-zA-Z\u0980-\u09FF]/.test(words[0])) {
            resolvedBrand = words[0];
          }
        }
      }

      let resolvedModel = rawModel;
      if (!resolvedModel && cleanDisplay) {
        resolvedModel = cleanDisplay;
      }
      if (resolvedBrand && resolvedModel) {
        const brandPrefixRe = new RegExp(`^${escapeRegExp(resolvedBrand)}(?:\\s*[-–—:/|]?\\s+)`, 'i');
        if (brandPrefixRe.test(resolvedModel)) {
          const stripped = resolvedModel.replace(brandPrefixRe, '').trim();
          if (stripped) resolvedModel = stripped;
        }
      }
      if (resolvedModel) {
        const parsedModel = parseProductDisplay({
          name: resolvedModel,
          ram: editProduct.ram || parsed.ramLabel,
          rom: editProduct.rom || parsed.romLabel,
          colors: editProduct.colors,
        });
        if (parsedModel.displayName) {
          resolvedModel = parsedModel.displayName;
        }
      }

      const mergedColors = getMergedProductColors(editProduct);
      const initialColors = mergedColors.length > 0 ? mergedColors : ['Black'];

      setCategory(editProduct.category);
      setEntryDate(editProduct.entryDate || today);
      setBrand(resolvedBrand);
      setModel(resolvedModel);
      setRam(editProduct.ram || parsed.ramLabel || '');
      setRom(editProduct.rom || parsed.romLabel || '');
      setColors(initialColors);
      const nextMap: Record<string, string> = {};
      if (editProduct.colorStocks && Object.keys(editProduct.colorStocks).length > 0) {
        initialColors.forEach((clr) => {
          const matchKey = Object.keys(editProduct.colorStocks || {}).find(
            (k) => k.trim().toLowerCase() === clr.trim().toLowerCase()
          );
          nextMap[clr] = matchKey !== undefined ? String(editProduct.colorStocks![matchKey]) : '0';
        });
      } else if (initialColors.length === 1) {
        nextMap[initialColors[0]] = String(editProduct.stockQty);
      } else {
        initialColors.forEach((clr) => {
          nextMap[clr] = '';
        });
      }
      setColorStocks(nextMap);
      const normalizedImeis = normalizeColorImeisMap(editProduct.colorImeis) || {};
      const nextImeis: Record<string, string[]> = {};
      const nextExpanded: Record<string, boolean> = {};
      initialColors.forEach((clr) => {
        const matchKey = Object.keys(normalizedImeis).find(
          (k) => k.trim().toLowerCase() === clr.trim().toLowerCase()
        );
        if (matchKey && normalizedImeis[matchKey].length > 0) {
          nextImeis[clr] = [...normalizedImeis[matchKey]];
          nextExpanded[clr] = true;
        }
      });
      setColorImeis(nextImeis);
      setExpandedImeiColors(nextExpanded);
      setSupplierName(editProduct.supplierName || '');
      setSupplierPhone(editProduct.supplierPhone || '');
      setCustomColorInput('');
      setCustomName(
        editProduct.name || [resolvedBrand, resolvedModel].filter(Boolean).join(' ').trim()
      );
      setCustomNameEdited(false);
      setPurchasePrice(String(editProduct.purchasePrice));
      setSellingPrice(String(editProduct.sellingPrice));
      setStockQty(String(editProduct.stockQty));
      setPaidInput('');
      setPaidManuallyEdited(false);
      setPaidWarning('');
      setPaymentMethod('CASH');
      setLowStockThreshold(String(editProduct.lowStockThreshold || defaultLowStock));
      setImeiOrSerial(editProduct.imeiOrSerial || '');
      setCodeType(editProduct.codeType || (editProduct.barcode ? 'barcode' : 'none'));
      setBarcode(editProduct.barcode || '');
      setImageUrl(editProduct.imageUrl || '');
      setIssue(editProduct.issue || '');
      setCustomIssueInput('');
    } else {
      setCategory('mobile');
      setEntryDate(today);
      setBrand('');
      setModel('');
      setRam('');
      setRom('');
      setColors(['Black']);
      setColorStocks({ Black: '1' });
      setColorImeis({});
      setExpandedImeiColors({});
      setSupplierName('');
      setSupplierPhone('');
      setCustomColorInput('');
      setCustomName('');
      setCustomNameEdited(false);
      setPurchasePrice('');
      setSellingPrice('');
      setStockQty('1');
      setPaidInput('');
      setPaidManuallyEdited(false);
      setPaidWarning('');
      setPaymentMethod('CASH');
      setLowStockThreshold(String(defaultLowStock));
      setImeiOrSerial('');
      setCodeType(
        initialBarcode
          ? initialCodeType || (initialBarcode.toUpperCase().startsWith('QR') ? 'qr' : 'barcode')
          : 'none'
      );
      setBarcode(initialBarcode || '');
      setImageUrl('');
      setIssue('');
      setCustomIssueInput('');
    }
    setErrorMsg('');
    setIsSaving(false);
    setScannerOpen(false);
    setImeiScanTarget(null);
    setScannerError('');
    setScanNotice(null);
  }, [isOpen, editProduct, today, defaultLowStock, initialBarcode, initialCodeType]);

  const normalizeScanCode = (raw: string): string => {
    const cleaned = String(raw || '')
      .replace(/[\r\n\t]+/g, '')
      .trim();
    const bnDigits = '০১২৩৪৫৬৭৮৯';
    let out = '';
    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      const idx = bnDigits.indexOf(ch);
      out += idx >= 0 ? String(idx) : ch;
    }
    return out;
  };

  const handleBarcodeScanned = (raw: string) => {
    const normalized = normalizeScanCode(raw);
    if (!normalized) return;

    setCodeType((prev) => (prev === 'qr' ? 'qr' : 'barcode'));
    setBarcode(normalized);

    const needle = normalized.toLowerCase();
    const matchedExisting = existingProducts.find((p) => {
      if (editProduct && p.id === editProduct.id) return false;
      const candidates = [p.barcode, p.sku, p.imeiOrSerial]
        .filter(Boolean)
        .map((v) => normalizeScanCode(String(v)).toLowerCase());
      return candidates.includes(needle);
    });

    if (matchedExisting) {
      setScanNotice({
        type: 'warning',
        message:
          lang === 'bn'
            ? `এই বারকোডটি ইতিমধ্যেই "${matchedExisting.name}" পণ্যে আছে (স্টক: ${matchedExisting.stockQty})।`
            : `This barcode already exists on "${matchedExisting.name}" (Stock: ${matchedExisting.stockQty}).`,
      });
    } else {
      setScanNotice({
        type: 'success',
        message:
          lang === 'bn'
            ? `বারকোড স্ক্যান হয়েছে: ${normalized}`
            : `Barcode scanned: ${normalized}`,
      });
    }
  };

  handleBarcodeScannedRef.current = handleBarcodeScanned;

  // Global USB HID keyboard-wedge scanner listener while modal is open
  useEffect(() => {
    if (!isOpen) return;
    let buffer = '';
    let lastKeyTs = 0;
    let fastStreak = 0;
    let idleTimer: number | null = null;

    const resetBuffer = () => {
      buffer = '';
      fastStreak = 0;
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target.isContentEditable
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.target === barcodeInputRef.current) return;
      if (isEditableTarget(e.target)) return;

      const now = Date.now();
      const gap = lastKeyTs ? now - lastKeyTs : Infinity;

      if (e.key === 'Enter' || e.key === 'Tab') {
        if (buffer.length >= 3 && gap <= 150) {
          e.preventDefault();
          const code = buffer;
          resetBuffer();
          handleBarcodeScannedRef.current(code);
        } else {
          resetBuffer();
        }
        return;
      }

      if (e.key.length !== 1) return;

      if (gap > 120) {
        buffer = e.key;
        fastStreak = 1;
      } else {
        buffer += e.key;
        if (gap <= 80) {
          fastStreak += 1;
        }
      }
      lastKeyTs = now;

      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }

      if (fastStreak >= 4 && buffer.length >= 4) {
        idleTimer = window.setTimeout(() => {
          const code = buffer;
          resetBuffer();
          handleBarcodeScannedRef.current(code);
        }, 200);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      resetBuffer();
    };
  }, [isOpen]);

  // Camera Barcode/QR Scanner loop
  useEffect(() => {
    if (!scannerOpen) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;

    const startCamera = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setScannerError(
            lang === 'bn'
              ? 'এই ব্রাউজারে ক্যামেরা অ্যাক্সেস পাওয়া যায়নি। USB স্ক্যানার দিয়ে স্ক্যান করুন বা কোড লিখুন।'
              : 'Camera access is not available here. Use a USB scanner or type the code.'
          );
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }

        const DetectorCtor = (window as any).BarcodeDetector;
        if (!DetectorCtor) {
          setScannerError(
            lang === 'bn'
              ? 'ব্রাউজারের অটো-ক্যামেরা ডিটেক্টর নেই। USB/Bluetooth স্ক্যানার দিয়ে ইনপুট বক্সে স্ক্যান করুন।'
              : 'Camera BarcodeDetector is unsupported in this browser. Use a USB/Bluetooth scanner in the box.'
          );
          return;
        }

        const detector = new DetectorCtor({
          formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'upc_e'],
        });

        const scanTick = async () => {
          if (cancelled) return;
          try {
            if (videoRef.current && videoRef.current.readyState >= 2) {
              const found = await detector.detect(videoRef.current);
              if (found && found.length > 0 && found[0].rawValue) {
                const rawVal = normalizeScanCode(String(found[0].rawValue).trim());
                const fmt = String(found[0].format || '').toLowerCase();
                const target = imeiScanTargetRef.current;
                if (target && rawVal) {
                  setColorImeis((prev) => {
                    const nextArr = [...(prev[target.color] || [])];
                    while (nextArr.length <= target.index) nextArr.push('');
                    nextArr[target.index] = rawVal;
                    return { ...prev, [target.color]: nextArr };
                  });
                  setImeiScanTarget(null);
                  setScannerOpen(false);
                  return;
                }
                setBarcode(rawVal);
                setCodeType(fmt.includes('qr') ? 'qr' : 'barcode');
                setScannerOpen(false);
                return;
              }
            }
          } catch {
            // ignore frame detection errors
          }
          rafId = requestAnimationFrame(scanTick);
        };
        rafId = requestAnimationFrame(scanTick);
      } catch {
        setScannerError(
          lang === 'bn'
            ? 'ক্যামেরার অনুমতি পাওয়া যায়নি। ব্রাউজার পারমিশন দিন অথবা USB স্ক্যানার ব্যবহার করুন।'
            : 'Camera permission denied. Allow camera access or use a USB scanner.'
        );
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [scannerOpen, lang]);

  const activeCategoryMeta = useMemo(
    () => PRODUCT_CATEGORIES.find((c) => c.id === category) || PRODUCT_CATEGORIES[0],
    [category]
  );

  const availableBrands = useMemo(() => {
    const list = BRANDS_BY_CATEGORY[category] || [];
    if (!brandSearch.trim()) return list;
    const q = brandSearch.toLowerCase();
    return list.filter((b) => b.toLowerCase().includes(q));
  }, [category, brandSearch]);

  const availableModels = useMemo(() => {
    const catModels = MODELS_BY_BRAND_AND_CATEGORY[category] || {};
    const list = catModels[brand] || [];
    if (!modelSearch.trim()) return list;
    const q = modelSearch.toLowerCase();
    return list.filter((m) => m.toLowerCase().includes(q));
  }, [category, brand, modelSearch]);

  const syncTotalFromColorStocks = (nextColors: string[], nextMap: Record<string, string>) => {
    if (nextColors.length === 0) return;
    const hasAnyValue = nextColors.some((c) => String(nextMap[c] ?? '').trim() !== '');
    if (!hasAnyValue) return;
    const sum = nextColors.reduce((acc, c) => {
      const n = Number(nextMap[c]);
      return acc + (Number.isFinite(n) && n > 0 ? n : 0);
    }, 0);
    setStockQty(String(roundStockQty(sum)));
  };

  const toggleColor = (colorId: string) => {
    const targetLow = colorId.trim().toLowerCase();
    setColors((prev) => {
      const matchedKey = prev.find((c) => c.trim().toLowerCase() === targetLow);
      const exists = Boolean(matchedKey);
      const keyToRemove = matchedKey || colorId;
      const nextColors = exists
        ? prev.filter((c) => c.trim().toLowerCase() !== targetLow)
        : [...prev, colorId];
      setColorStocks((prevMap) => {
        const nextMap = { ...prevMap };
        if (exists) {
          delete nextMap[keyToRemove];
        } else if (nextMap[colorId] === undefined) {
          nextMap[colorId] = '1';
        }
        syncTotalFromColorStocks(nextColors, nextMap);
        return nextMap;
      });
      if (exists) {
        setColorImeis((prevImeis) => {
          if (!(keyToRemove in prevImeis)) return prevImeis;
          const nextImeis = { ...prevImeis };
          delete nextImeis[keyToRemove];
          return nextImeis;
        });
        setExpandedImeiColors((prevExp) => {
          if (!(keyToRemove in prevExp)) return prevExp;
          const nextExp = { ...prevExp };
          delete nextExp[keyToRemove];
          return nextExp;
        });
      }
      return nextColors;
    });
  };

  const handleAddCustomColor = () => {
    const clean = customColorInput.trim();
    if (!clean) return;
    if (!colors.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      const nextColors = [...colors, clean];
      setColors(nextColors);
      setColorStocks((prevMap) => {
        const nextMap = { ...prevMap, [clean]: prevMap[clean] ?? '1' };
        syncTotalFromColorStocks(nextColors, nextMap);
        return nextMap;
      });
    }
    setCustomColorInput('');
  };

  const handleColorStockChange = (colorId: string, val: string) => {
    setColorStocks((prevMap) => {
      const nextMap = { ...prevMap, [colorId]: val };
      syncTotalFromColorStocks(colors, nextMap);
      return nextMap;
    });
  };

  const getColorImeiSlotCount = (colorId: string): number => {
    const n = Math.floor(Number(colorStocks[colorId]));
    if (!Number.isFinite(n) || n <= 0) return 1;
    return Math.min(100, n);
  };

  const handleColorImeiChange = (colorId: string, index: number, val: string) => {
    setColorImeis((prev) => {
      const nextArr = [...(prev[colorId] || [])];
      while (nextArr.length <= index) nextArr.push('');
      nextArr[index] = val;
      return { ...prev, [colorId]: nextArr };
    });
  };

  const toggleColorImeiPanel = (colorId: string) => {
    setExpandedImeiColors((prev) => ({
      ...prev,
      [colorId]: !prev[colorId],
    }));
  };

  const openImeiScanner = (colorId: string, index: number) => {
    setScannerError('');
    setImeiScanTarget({ color: colorId, index });
    setScannerOpen(true);
  };

  const issueList = useMemo(
    () =>
      issue
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    [issue]
  );

  const toggleIssueTag = (tag: string) => {
    const exists = issueList.some((t) => t.toLowerCase() === tag.toLowerCase());
    const next = exists
      ? issueList.filter((t) => t.toLowerCase() !== tag.toLowerCase())
      : [...issueList, tag];
    setIssue(next.join(', '));
  };

  const handleAddCustomIssue = () => {
    const clean = customIssueInput.trim();
    if (!clean) return;
    if (!issueList.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setIssue([...issueList, clean].join(', '));
    }
    setCustomIssueInput('');
  };

  const generatedName = useMemo(() => {
    return [brand, model].filter(Boolean).join(' ').trim();
  }, [brand, model]);

  const handleBrandChange = (nextBrand: string, nextModelOverride?: string) => {
    const resolvedModel = nextModelOverride !== undefined ? nextModelOverride : model;
    setBrand(nextBrand);
    if (nextModelOverride !== undefined) setModel(nextModelOverride);
    if (!customNameEdited) {
      setCustomName([nextBrand.trim(), resolvedModel.trim()].filter(Boolean).join(' ').trim());
    }
  };

  const handleModelChange = (nextModel: string) => {
    setModel(nextModel);
    if (!customNameEdited) {
      setCustomName([brand.trim(), nextModel.trim()].filter(Boolean).join(' ').trim());
    }
  };

  // Live billing calculation (always in pieces)
  const numericBuyPrice = Math.max(0, Number(purchasePrice) || 0);
  const numericStockQty = Math.max(0, roundStockQty(Number(stockQty) || 0));
  const billedQty = editProduct
    ? Math.max(0, roundStockQty(numericStockQty - (editProduct.stockQty || 0)))
    : numericStockQty;
  const calculatedTotal = roundMoney(numericBuyPrice * billedQty);

  const effectivePaidAmount = useMemo(() => {
    if (calculatedTotal <= 0) return 0;
    if (!paidManuallyEdited) return calculatedTotal;
    if (paidInput.trim() === '') return 0;
    const n = roundMoney(Number(paidInput));
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(calculatedTotal, n);
  }, [calculatedTotal, paidManuallyEdited, paidInput]);

  const effectiveDueAmount = roundMoney(Math.max(0, calculatedTotal - effectivePaidAmount));

  // Keep paid input in sync while not manually edited or clamp when total drops
  useEffect(() => {
    if (!paidManuallyEdited) {
      setPaidWarning('');
      return;
    }
    if (paidInput.trim() === '') return;
    const n = Number(paidInput);
    if (Number.isFinite(n) && n > calculatedTotal) {
      setPaidInput(calculatedTotal > 0 ? String(calculatedTotal) : '');
      setPaidWarning('');
    }
  }, [calculatedTotal, paidManuallyEdited, paidInput]);

  const handlePaidInputChange = (raw: string) => {
    if (raw === '') {
      setPaidManuallyEdited(true);
      setPaidInput('');
      setPaidWarning('');
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    if (n < 0) {
      setPaidManuallyEdited(true);
      setPaidInput('0');
      setPaidWarning('');
      return;
    }
    if (n > calculatedTotal) {
      setPaidWarning(
        lang === 'bn'
          ? `মোট ক্রয়মূল্যের (${formatMoney(calculatedTotal, lang)}) বেশি টাকা নেওয়া হবে না।`
          : `Amount cannot exceed total purchase price (${formatMoney(calculatedTotal, lang)}).`
      );
      return;
    }
    setPaidWarning('');
    setPaidManuallyEdited(true);
    setPaidInput(raw);
  };

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const finalBrand = brand.trim();
    const finalModel = model.trim();
    const finalName = (customName.trim() || generatedName || `${finalBrand} ${finalModel}`).trim();

    const showValidationError = (msg: string) => {
      setErrorMsg(msg);
      formRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    };

    if (!finalBrand) {
      showValidationError(lang === 'bn' ? 'কোম্পানির নাম নির্বাচন করুন।' : 'Please select a brand/company.');
      return;
    }
    if (!finalModel && !finalName) {
      showValidationError(lang === 'bn' ? 'মডেল নির্বাচন বা লিখুন।' : 'Please select or enter a model.');
      return;
    }

    const pPrice = Number(purchasePrice) || 0;
    const sPrice = Number(sellingPrice) || 0;
    const qty = Math.max(0, roundStockQty(Number(stockQty) || 0));

    if (pPrice < 0 || (pPrice <= 0 && (!editProduct || editProduct.purchasePrice > 0))) {
      showValidationError(
        lang === 'bn'
          ? 'সঠিক ক্রয় মূল্য (কেনা দাম) দিন।'
          : 'Please enter a valid purchase/buy price.'
      );
      return;
    }
    if (sPrice <= 0) {
      showValidationError(lang === 'bn' ? 'সঠিক বিক্রয় মূল্য দিন।' : 'Please enter a valid selling price.');
      return;
    }

    const allColors = [...colors];
    const extraColor = customColorInput.trim();
    if (extraColor && !allColors.some((c) => c.toLowerCase() === extraColor.toLowerCase())) {
      allColors.push(extraColor);
    }

    const finalColorStocks: Record<string, number> = {};
    let hasPerColorStock = false;
    allColors.forEach((clr) => {
      const raw = colorStocks[clr];
      if (raw !== undefined && String(raw).trim() !== '') {
        const n = Math.max(0, roundStockQty(Number(raw) || 0));
        finalColorStocks[clr] = n;
        hasPerColorStock = true;
      }
    });
    if (allColors.length === 1 && !hasPerColorStock && qty > 0) {
      finalColorStocks[allColors[0]] = qty;
      hasPerColorStock = true;
    }

    const finalQty = hasPerColorStock
      ? Math.max(
          0,
          roundStockQty(Object.values(finalColorStocks).reduce((s, n) => s + (Number(n) || 0), 0))
        )
      : qty;

    const finalIssues = [...issueList];
    const pendingIssue = customIssueInput.trim();
    if (pendingIssue && !finalIssues.some((t) => t.toLowerCase() === pendingIssue.toLowerCase())) {
      finalIssues.push(pendingIssue);
    }

    const trimmedCode = barcode.trim();
    const generatedFallbackCode =
      codeType !== 'none' && !trimmedCode
        ? `HN${entryDate.replace(/-/g, '').slice(2)}${Math.floor(1000 + Math.random() * 9000)}`
        : trimmedCode;

    // Collect per-color IMEIs cleanly (optional) and merge into imeiOrSerial for cross-device sync
    const finalColorImeis: Record<string, string[]> = {};
    const collectedImeis: string[] = [];
    const seenImeis = new Set<string>();
    const addUniqueImei = (raw: string) => {
      const clean = raw.trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seenImeis.has(key)) return;
      seenImeis.add(key);
      collectedImeis.push(clean);
    };
    imeiOrSerial
      .split(/[,;\n]+/)
      .forEach((part) => addUniqueImei(part));

    allColors.forEach((clr) => {
      const rawList = colorImeis[clr];
      if (!Array.isArray(rawList) || rawList.length === 0) return;
      const slotLimit = getColorImeiSlotCount(clr);
      const cleaned = rawList
        .slice(0, Math.max(slotLimit, rawList.length))
        .map((v) => String(v || '').trim())
        .filter(Boolean);
      if (cleaned.length > 0) {
        const deduped = Array.from(new Set(cleaned));
        finalColorImeis[clr] = deduped;
        deduped.forEach(addUniqueImei);
      }
    });
    const hasColorImeis = Object.keys(finalColorImeis).length > 0;

    const product: Product = {
      id: ensureUuid(editProduct?.id),
      sku:
        editProduct?.sku ||
        (generatedFallbackCode || `STK-${entryDate.replace(/-/g, '').slice(2)}-${Math.floor(100 + Math.random() * 900)}`),
      codeType,
      barcode: codeType === 'none' ? undefined : generatedFallbackCode || undefined,
      category,
      brand: finalBrand,
      model: finalModel || finalName,
      name: finalName,
      unit: 'piece',
      ram: ram || undefined,
      rom: rom || undefined,
      colors: allColors.length > 0 ? allColors : ['Black'],
      colorStocks: hasPerColorStock ? finalColorStocks : undefined,
      colorImeis: hasColorImeis ? finalColorImeis : undefined,
      supplierName: supplierName.trim() || undefined,
      supplierPhone: supplierPhone.trim() || undefined,
      imeiOrSerial: collectedImeis.join(', ') || undefined,
      purchasePrice: pPrice,
      sellingPrice: sPrice,
      stockQty: finalQty,
      lowStockThreshold: Math.max(0, roundStockQty(Number(lowStockThreshold) || defaultLowStock)),
      entryDate,
      imageUrl: imageUrl.trim() || undefined,
      issue: finalIssues.join(', ') || undefined,
      createdAt: editProduct?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const submitBilledQty = editProduct
      ? Math.max(0, roundStockQty(finalQty - (editProduct.stockQty || 0)))
      : finalQty;
    const submitTotal = roundMoney(pPrice * submitBilledQty);
    const submitPaid =
      submitTotal <= 0
        ? 0
        : !paidManuallyEdited
        ? submitTotal
        : paidInput.trim() === ''
        ? 0
        : Math.max(0, Math.min(submitTotal, roundMoney(Number(paidInput) || 0)));
    const submitDue = roundMoney(Math.max(0, submitTotal - submitPaid));
    const paymentInfo: ProductPaymentInfo | undefined =
      submitBilledQty > 0 && submitTotal > 0
        ? {
            totalAmount: submitTotal,
            paidAmount: submitPaid,
            dueAmount: submitDue,
            paymentMethod: submitDue > 0 && submitPaid === 0 ? 'DUE' : paymentMethod,
          }
        : undefined;

    setIsSaving(true);
    setErrorMsg('');
    try {
      const result = await onSave(product, paymentInfo);
      if (result === false) {
        setErrorMsg(
          lang === 'bn'
            ? 'Supabase-এ সিঙ্ক করতে সমস্যা হয়েছে। উপরের নোটিশ দেখুন অথবা আবার চেষ্টা করুন।'
            : 'Failed to sync product to Supabase. Please check the connection notice and try again.'
        );
        return;
      }
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-[#FDF8F8] w-full max-w-2xl max-h-[92vh] rounded-3xl shadow-2xl border border-[#EFE3E4] flex flex-col overflow-hidden">
        {/* Header (Screenshot 2 style) */}
        <div className="px-6 py-3.5 bg-white border-b border-[#EFE3E4] flex items-center justify-between shrink-0">
          <h2 className="text-lg font-bold text-[#8C0D18]">
            {editProduct
              ? lang === 'bn'
                ? 'পণ্য সম্পাদনা করুন'
                : 'Edit Product'
              : lang === 'bn'
              ? 'নতুন পণ্য যোগ করুন'
              : 'Add New Product'}
          </h2>
          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-[#FAF0F1] text-[#3D2C2E] cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form ref={formRef} onSubmit={handleSubmit} noValidate className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {errorMsg && (
            <div className="px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-medium">
              {errorMsg}
            </div>
          )}

          {/* Category Tabs (পণ্যের ধরন) */}
          <div>
            <label className="block text-sm font-bold text-[#1F1214] mb-2">
              {lang === 'bn' ? 'পণ্যের ধরন' : 'Product Category'}
            </label>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {PRODUCT_CATEGORIES.map((cat) => {
                const active = category === cat.id;
                return (
                  <button
                    type="button"
                    key={cat.id}
                    onClick={() => {
                      setCategory(cat.id);
                      if (!editProduct) {
                        setBrand('');
                        setModel('');
                      }
                    }}
                    className={`px-4 py-2 rounded-full text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                      active
                        ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                        : 'bg-white text-[#3D2C2E] border-[#E7D7D8] hover:bg-[#FAF0F1]'
                    }`}
                  >
                    {lang === 'bn' ? cat.bn : cat.en}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Entry Date Card (এন্ট্রি তারিখ *) — single clean clickable date picker */}
          <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 text-sm font-bold text-[#1F1214]">
              <Calendar className="w-4 h-4 text-[#8C0D18]" />
              <span>{lang === 'bn' ? 'এন্ট্রি তারিখ *' : 'Entry Date *'}</span>
            </div>
            <label className="relative inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#E7D7D8] bg-[#FCF7F7] hover:border-[#8C0D18] text-sm font-bold text-[#1F1214] cursor-pointer transition-colors">
              <Calendar className="w-4 h-4 text-[#8C0D18] shrink-0" />
              <span className="tabular-nums">{entryDate}</span>
              <input
                type="date"
                value={entryDate}
                onChange={(e) => e.target.value && setEntryDate(e.target.value)}
                className="absolute inset-0 opacity-0 cursor-pointer"
              />
            </label>
          </div>

          {/* Optional Supplier Name & Phone Card */}
          <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[#1F1214]">
                <User className="w-4 h-4 text-[#8C0D18]" />
                <span>
                  {lang === 'bn'
                    ? 'সাপ্লায়ারের তথ্য (ঐচ্ছিক)'
                    : 'Supplier Details (Optional)'}
                </span>
              </div>
              <span className="text-[11px] font-medium text-[#7D6669]">
                {lang === 'bn' ? 'না দিলেও চলবে' : 'Optional'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="relative">
                <User className="w-3.5 h-3.5 text-[#8C7577] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder={
                    lang === 'bn'
                      ? 'সাপ্লায়ারের নাম লিখুন...'
                      : 'Supplier name...'
                  }
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#FCF9F9] border border-[#EFE3E4] text-sm focus:outline-none focus:border-[#8C0D18]"
                />
              </div>
              <div className="relative">
                <Phone className="w-3.5 h-3.5 text-[#8C7577] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="tel"
                  value={supplierPhone}
                  onChange={(e) => setSupplierPhone(e.target.value)}
                  placeholder={
                    lang === 'bn'
                      ? 'সাপ্লায়ারের ফোন নম্বর...'
                      : 'Supplier phone number...'
                  }
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#FCF9F9] border border-[#EFE3E4] text-sm font-mono-num focus:outline-none focus:border-[#8C0D18]"
                />
              </div>
            </div>
          </div>

          {/* Brand / Company Selector (কোম্পানির নাম লিখুন বা লিস্ট থেকে বেছে নিন *) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white border border-[#EFE3E4] focus-within:border-[#8C0D18] rounded-2xl px-4 py-2.5 flex items-center justify-between gap-2 transition-colors">
              <div className="min-w-0 flex-1">
                <label className="block text-[11px] font-medium text-[#7D6669]">
                  {lang === 'bn' ? 'কোম্পানির নাম (লিখুন বা সিলেক্ট) *' : 'Brand / Company (Type or Select) *'}
                </label>
                <input
                  type="text"
                  value={brand}
                  onChange={(e) => handleBrandChange(e.target.value)}
                  placeholder={lang === 'bn' ? 'যেমন: Samsung, Apple...' : 'e.g. Samsung, Apple...'}
                  className="w-full text-sm font-bold text-[#1F1214] placeholder:text-[#9B8587] bg-transparent focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setBrandPickerOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#FDF0F1] border border-[#EED3D5] text-xs font-bold text-[#8C0D18] hover:bg-[#FBE4E6] shrink-0 cursor-pointer"
                title={lang === 'bn' ? 'লিস্ট থেকে বেছে নিন' : 'Choose from list'}
              >
                <ChevronDown className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'লিস্ট' : 'List'}</span>
              </button>
            </div>

            {/* Model Input & Picker (মডেল লিখুন বা সিলেক্ট করুন *) */}
            <div className="bg-white border border-[#EFE3E4] focus-within:border-[#8C0D18] rounded-2xl px-4 py-2.5 flex items-center justify-between gap-2 transition-colors">
              <div className="min-w-0 flex-1">
                <label className="block text-[11px] font-medium text-[#7D6669]">
                  {lang === 'bn' ? 'মডেল (লিখুন বা সিলেক্ট) *' : 'Model (Type or Select) *'}
                </label>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => handleModelChange(e.target.value)}
                  placeholder={lang === 'bn' ? 'যেমন: Galaxy A55, iPhone 15...' : 'e.g. Galaxy A55, iPhone 15...'}
                  className="w-full text-sm font-bold text-[#1F1214] placeholder:text-[#9B8587] bg-transparent focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setModelPickerOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#FDF0F1] border border-[#EED3D5] text-xs font-bold text-[#8C0D18] hover:bg-[#FBE4E6] shrink-0 cursor-pointer"
                title={lang === 'bn' ? 'মডেল লিস্ট থেকে বেছে নিন' : 'Choose model from list'}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'লিস্ট' : 'List'}</span>
              </button>
            </div>
          </div>

          {/* RAM & ROM Options (When applicable) */}
          {activeCategoryMeta.hasRamRom && (
            <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4 space-y-3">
              <div>
                <div className="text-xs font-bold text-[#4B393B] mb-2">
                  {lang === 'bn' ? 'র‍্যাম (RAM)' : 'RAM'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {RAM_OPTIONS.map((r) => (
                    <button
                      type="button"
                      key={r}
                      onClick={() => setRam(ram === r ? '' : r)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer border ${
                        ram === r
                          ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                          : 'bg-[#FAF7F7] text-[#3D2C2E] border-[#E7D7D8] hover:bg-[#FDF0F1]'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs font-bold text-[#4B393B] mb-2">
                  {lang === 'bn' ? 'রম / স্টোরেজ (ROM)' : 'ROM / Storage'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {ROM_OPTIONS.map((r) => (
                    <button
                      type="button"
                      key={r}
                      onClick={() => setRom(rom === r ? '' : r)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer border ${
                        rom === r
                          ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                          : 'bg-[#FAF7F7] text-[#3D2C2E] border-[#E7D7D8] hover:bg-[#FDF0F1]'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Colors Multi-Select + Per-Color Stock Inputs */}
          <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4 space-y-3">
            <label className="block text-sm font-bold text-[#1F1214]">
              {lang === 'bn'
                ? 'কালার / রঙ সিলেক্ট করুন * (একাধিক কালার দিতে পারবেন)'
                : 'Select Color(s) * (Multi-select supported)'}
            </label>
            <div className="flex flex-wrap gap-2">
              {COLOR_OPTIONS.map((c) => {
                const selected = colors.some(
                  (clr) => clr.trim().toLowerCase() === c.id.toLowerCase()
                );
                return (
                  <button
                    type="button"
                    key={c.id}
                    onClick={() => toggleColor(c.id)}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer border transition-colors ${
                      selected
                        ? 'bg-[#FDF0F1] border-[#8C0D18] text-[#8C0D18]'
                        : 'bg-[#FAF7F7] border-[#E7D7D8] text-[#3D2C2E] hover:bg-[#FDF0F1]'
                    }`}
                  >
                    <span
                      className={`w-3 h-3 rounded-full border border-black/15 shrink-0 ${getColorSwatchClass(c.id)}`}
                    />
                    <span>{lang === 'bn' ? c.label : c.en}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={customColorInput}
                onChange={(e) => setCustomColorInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomColor();
                  }
                }}
                placeholder={
                  lang === 'bn'
                    ? 'অন্যান্য কালার / রঙ লিখুন (ঐচ্ছিক)'
                    : 'Custom color (optional)'
                }
                className="flex-1 px-3.5 py-2 rounded-xl bg-[#FCF9F9] border border-[#EFE3E4] text-sm focus:outline-none focus:border-[#8C0D18]"
              />
              <button
                type="button"
                onClick={handleAddCustomColor}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#8C0D18] hover:bg-[#700912] text-white text-xs font-bold cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'যোগ' : 'Add'}</span>
              </button>
            </div>

            {/* Per-Color Stock Quantity List (with expandable optional IMEI slots + scanner) */}
            {colors.length > 0 && (
              <div className="pt-2 border-t border-[#F3E9EA] space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#4B393B]">
                    {lang === 'bn'
                      ? 'প্রতিটি কালারের স্টক পরিমাণ লিখুন'
                      : 'Enter stock quantity per color'}
                  </span>
                  <span className="font-bold text-[#8C0D18] tabular-nums">
                    {lang === 'bn' ? 'মোট:' : 'Total:'} {stockQty || '0'}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {colors.map((clr) => {
                    const meta = COLOR_OPTIONS.find(
                      (c) => c.id.toLowerCase() === clr.toLowerCase()
                    );
                    const isExpanded = Boolean(expandedImeiColors[clr]);
                    const slotCount = getColorImeiSlotCount(clr);
                    const currentImeis = colorImeis[clr] || [];
                    const filledCount = currentImeis
                      .slice(0, slotCount)
                      .filter((v) => String(v || '').trim() !== '').length;
                    return (
                      <div
                        key={clr}
                        className="rounded-xl bg-[#FCF8F8] border border-[#EFE3E4] overflow-hidden"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-3.5 h-3.5 rounded-full border border-black/15 shrink-0 ${getColorSwatchClass(clr)}`}
                            />
                            <span className="text-xs sm:text-sm font-bold text-[#1F1214] truncate">
                              {meta ? (lang === 'bn' ? meta.label : meta.en) : clr}
                            </span>
                            {filledCount > 0 && (
                              <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-full tabular-nums">
                                {lang === 'bn'
                                  ? `IMEI: ${formatCount(filledCount, lang)}`
                                  : `IMEI: ${filledCount}`}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[11px] font-semibold text-[#7D6669]">
                              {lang === 'bn' ? 'স্টক:' : 'Qty:'}
                            </span>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={colorStocks[clr] ?? ''}
                              onChange={(e) => handleColorStockChange(clr, e.target.value)}
                              placeholder="0"
                              className="w-16 px-2 py-1 rounded-lg bg-white border border-[#E7D7D8] text-xs font-extrabold text-center tabular-nums focus:outline-none focus:border-[#8C0D18]"
                            />
                            <button
                              type="button"
                              onClick={() => toggleColorImeiPanel(clr)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                                isExpanded
                                  ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                                  : 'bg-white text-[#8C0D18] border-[#EED3D5] hover:bg-[#FDF0F1]'
                              }`}
                            >
                              <Hash className="w-3 h-3" />
                              <span>{lang === 'bn' ? 'IMEI যোগ করুন' : 'Add IMEI'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleColor(clr)}
                              className="p-1 rounded-md text-[#8C7577] hover:text-red-600 hover:bg-red-50 cursor-pointer"
                              aria-label="Remove color"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="px-3 pb-3 pt-2 border-t border-[#EFE3E4] bg-white space-y-2">
                            <div className="flex items-center justify-between text-[11px] text-[#7D6669]">
                              <span className="font-semibold">
                                {lang === 'bn'
                                  ? `${formatCount(slotCount, lang)}টি IMEI / সিরিয়াল বক্স (ঐচ্ছিক — স্ক্যানার বা টাইপ করুন)`
                                  : `${slotCount} IMEI / Serial slot(s) (Optional — scan or type)`}
                              </span>
                            </div>
                            <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
                              {Array.from({ length: slotCount }).map((_, idx) => {
                                const refKey = `${clr}__${idx}`;
                                const isActiveScan =
                                  scannerOpen &&
                                  imeiScanTarget?.color === clr &&
                                  imeiScanTarget?.index === idx;
                                return (
                                  <div key={refKey} className="flex items-center gap-2">
                                    <span className="w-6 text-right text-[11px] font-bold text-[#8C0D18] tabular-nums shrink-0">
                                      {formatCount(idx + 1, lang)}.
                                    </span>
                                    <input
                                      ref={(el) => {
                                        imeiInputRefs.current[refKey] = el;
                                      }}
                                      type="text"
                                      value={currentImeis[idx] ?? ''}
                                      onChange={(e) => handleColorImeiChange(clr, idx, e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          const nextKey = `${clr}__${idx + 1}`;
                                          const nextEl = imeiInputRefs.current[nextKey];
                                          if (nextEl) {
                                            nextEl.focus();
                                          }
                                        }
                                      }}
                                      placeholder={
                                        lang === 'bn'
                                          ? `IMEI / সিরিয়াল #${formatCount(idx + 1, lang)}`
                                          : `IMEI / Serial #${idx + 1}`
                                      }
                                      className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#FCF9F9] border border-[#E7D7D8] text-xs font-mono-num font-semibold text-[#1F1214] focus:outline-none focus:border-[#8C0D18]"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (isActiveScan) {
                                          setScannerOpen(false);
                                          setImeiScanTarget(null);
                                        } else {
                                          openImeiScanner(clr, idx);
                                        }
                                      }}
                                      className={`p-1.5 rounded-lg border cursor-pointer shrink-0 transition-colors ${
                                        isActiveScan
                                          ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                                          : 'bg-[#FDF0F1] text-[#8C0D18] border-[#EED3D5] hover:bg-[#FBE4E6]'
                                      }`}
                                      title={lang === 'bn' ? 'বারকোড স্ক্যান করুন' : 'Scan Barcode'}
                                      aria-label={lang === 'bn' ? 'বারকোড স্ক্যান করুন' : 'Scan Barcode'}
                                    >
                                      <ScanBarcode className="w-4 h-4" />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Pricing & Quantity (Pieces Only) */}
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#4B393B] mb-1">
                  {lang === 'bn' ? 'ক্রয় মূল্য (৳ / পিস) *' : 'Purchase Price (৳ / pcs) *'}
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={purchasePrice}
                  onChange={(e) => setPurchasePrice(e.target.value)}
                  placeholder="0"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#EFE3E4] text-sm font-bold tabular-nums focus:outline-none focus:border-[#8C0D18]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4B393B] mb-1">
                  {lang === 'bn' ? 'বিক্রয় মূল্য (৳ / পিস) *' : 'Selling Price (৳ / pcs) *'}
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={sellingPrice}
                  onChange={(e) => setSellingPrice(e.target.value)}
                  placeholder="0"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#EFE3E4] text-sm font-bold tabular-nums focus:outline-none focus:border-[#8C0D18]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4B393B] mb-1">
                  {lang === 'bn' ? 'স্টক পরিমাণ (পিস) *' : 'Stock Quantity (pcs) *'}
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={stockQty}
                    onChange={(e) => setStockQty(e.target.value)}
                    required
                    className="w-full pl-3.5 pr-12 py-2.5 rounded-xl bg-white border border-[#EFE3E4] text-sm font-bold tabular-nums focus:outline-none focus:border-[#8C0D18]"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#8C0D18] pointer-events-none">
                    {lang === 'bn' ? 'পিস' : 'pcs'}
                  </span>
                </div>
              </div>
            </div>

            {/* Auto-Calculated Total Price & Side-by-Side Due Box */}
            {billedQty > 0 && numericBuyPrice > 0 && (
              <div className="bg-white border-2 border-[#EED3D5] rounded-2xl p-4 space-y-3 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F3E9EA] pb-2.5">
                  <div className="text-xs font-bold text-[#4B393B]">
                    {editProduct
                      ? lang === 'bn'
                        ? `নতুন যোগ করা ${formatCount(billedQty, lang)} পিসের মোট ক্রয়মূল্য`
                        : `Added ${billedQty} pcs Total Purchase Price`
                      : lang === 'bn'
                      ? 'হিসাবকৃত মোট ক্রয়মূল্য'
                      : 'Calculated Total Price'}
                  </div>
                  <div className="text-sm font-extrabold text-[#8C0D18] tabular-nums">
                    {formatMoney(numericBuyPrice, lang)} × {formatCount(billedQty, lang)}{' '}
                    {lang === 'bn' ? 'পিস' : 'pcs'} = {formatMoney(calculatedTotal, lang)}
                  </div>
                </div>

                {/* Side-by-side: Editable Total Paid vs Live Due */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-bold text-[#1F1214]">
                        {lang === 'bn' ? 'মোট প্রাইস / নগদ (৳)' : 'Total Paid / Cash (৳)'}
                      </label>
                      <div className="flex items-center gap-2 text-[11px] font-bold">
                        <button
                          type="button"
                          onClick={() => {
                            setPaidManuallyEdited(false);
                            setPaidInput('');
                            setPaidWarning('');
                          }}
                          className="text-emerald-700 hover:underline cursor-pointer"
                        >
                          {lang === 'bn' ? 'পূর্ণ নগদ' : 'Full Paid'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPaidManuallyEdited(true);
                            setPaidInput('0');
                            setPaidWarning('');
                          }}
                          className="text-red-600 hover:underline cursor-pointer"
                        >
                          {lang === 'bn' ? 'সব বাকি' : 'All Due'}
                        </button>
                      </div>
                    </div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      max={calculatedTotal}
                      value={paidManuallyEdited ? paidInput : String(calculatedTotal)}
                      onChange={(e) => handlePaidInputChange(e.target.value)}
                      placeholder={String(calculatedTotal)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#DFCBCD] text-base font-extrabold text-[#1F1214] tabular-nums focus:outline-none focus:border-[#8C0D18]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#1F1214] mb-1">
                      {lang === 'bn' ? 'বাকি (Due)' : 'Due Amount'}
                    </label>
                    <div
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-base font-extrabold tabular-nums flex items-center justify-between ${
                        effectiveDueAmount > 0
                          ? 'bg-red-50 border-red-300 text-red-700'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      }`}
                    >
                      <span>{formatMoney(effectiveDueAmount, lang)}</span>
                      <span className="text-[11px] font-bold">
                        {effectiveDueAmount > 0
                          ? lang === 'bn'
                            ? 'বাকি থাকবে'
                            : 'Due'
                          : lang === 'bn'
                          ? 'নগদ পরিশোধিত'
                          : 'Paid'}
                      </span>
                    </div>
                  </div>
                </div>

                {paidWarning && (
                  <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold">
                    {paidWarning}
                  </div>
                )}

                {effectivePaidAmount > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[11px] font-bold text-[#5A4044] mr-1">
                      {lang === 'bn' ? 'পেমেন্ট মাধ্যম:' : 'Method:'}
                    </span>
                    {(['CASH', 'BKASH', 'NAGAD', 'BANK', 'CARD'] as PaymentMethod[]).map((pm) => (
                      <button
                        type="button"
                        key={pm}
                        onClick={() => setPaymentMethod(pm)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                          paymentMethod === pm
                            ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                            : 'bg-white text-[#4B393B] border-[#E7D7D8]'
                        }`}
                      >
                        {pm}
                      </button>
                    ))}
                  </div>
                )}

                {effectiveDueAmount > 0 && (
                  <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold">
                    {lang === 'bn'
                      ? `সাপ্লায়ার: ${supplierName.trim() || 'নিজস্ব স্টক এন্ট্রি'} · নগদ: ${formatMoney(
                          effectivePaidAmount,
                          lang
                        )} · বাকি: ${formatMoney(
                          effectiveDueAmount,
                          lang
                        )} · তারিখ: ${entryDate} — সেভ করলে বাকি লিস্ট ও ইনভয়েসে সাথে সাথে চলে যাবে।`
                      : `Supplier: ${
                          supplierName.trim() || 'Direct Stock Entry'
                        } · Paid: ${formatMoney(effectivePaidAmount, lang)} · Due: ${formatMoney(
                          effectiveDueAmount,
                          lang
                        )} · Date: ${entryDate} — will be added to Due List & invoice automatically.`}
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-[#4B393B] mb-1">
              {lang === 'bn' ? 'পণ্যের পূর্ণ নাম (স্বয়ংক্রিয়)' : 'Full Display Name'}
            </label>
            <input
              type="text"
              value={customName}
              onChange={(e) => {
                setCustomName(e.target.value);
                setCustomNameEdited(e.target.value.trim().length > 0);
              }}
              placeholder={generatedName || 'e.g. Oppo Reno 12'}
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#EFE3E4] text-sm focus:outline-none focus:border-[#8C0D18]"
            />
          </div>

          {/* Barcode or QR Code Selection & Live Preview */}
          <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-[#4B393B]">
                {lang === 'bn'
                  ? 'বারকোড / QR কোড নির্বাচন করুন'
                  : 'Select Barcode / QR Code Option'}
              </label>
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: 'none', bn: 'কোনোটিই নয়', en: 'None' },
                    { id: 'barcode', bn: 'বারকোড', en: 'Barcode' },
                    { id: 'qr', bn: 'QR কোড', en: 'QR Code' },
                  ] as const
                ).map((opt) => (
                  <button
                    type="button"
                    key={opt.id}
                    onClick={() => {
                      setCodeType(opt.id);
                      if (opt.id !== 'none' && !barcode.trim()) {
                        setBarcode(
                          `HN${entryDate.replace(/-/g, '').slice(2)}${Math.floor(1000 + Math.random() * 9000)}`
                        );
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer border transition-colors ${
                      codeType === opt.id
                        ? 'bg-[#8C0D18] text-white border-[#8C0D18]'
                        : 'bg-[#FAF7F7] text-[#3D2C2E] border-[#E7D7D8] hover:bg-[#FDF0F1]'
                    }`}
                  >
                    {opt.id === 'barcode' && <ScanBarcode className="w-3.5 h-3.5" />}
                    {opt.id === 'qr' && <QrCode className="w-3.5 h-3.5" />}
                    <span>{lang === 'bn' ? opt.bn : opt.en}</span>
                  </button>
                ))}
              </div>
            </div>

            {codeType !== 'none' && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={barcodeInputRef}
                    type="text"
                    value={barcode}
                    onChange={(e) => {
                      setBarcode(e.target.value);
                      if (scanNotice) setScanNotice(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === 'Tab') {
                        if (e.key === 'Enter') e.preventDefault();
                        if (barcode.trim()) {
                          handleBarcodeScanned(barcode);
                        }
                      }
                    }}
                    placeholder={
                      codeType === 'qr'
                        ? lang === 'bn'
                          ? 'QR কোড স্ক্যান বা লিখুন...'
                          : 'Scan or enter QR code...'
                        : lang === 'bn'
                        ? 'বারকোড নম্বর স্ক্যান বা লিখুন...'
                        : 'Scan or enter barcode number...'
                    }
                    className="flex-1 min-w-[180px] px-3.5 py-2 rounded-xl bg-[#FCF9F9] border border-[#E7D7D8] text-sm font-mono-num font-semibold focus:outline-none focus:border-[#8C0D18]"
                  />

                  <button
                    type="button"
                    onClick={() =>
                      setBarcode(
                        `HN${entryDate.replace(/-/g, '').slice(2)}${Math.floor(1000 + Math.random() * 9000)}`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#FDF0F1] border border-[#EED3D5] text-[#8C0D18] text-xs font-bold hover:bg-[#FBE4E6] cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'অটো কোড' : 'Auto Code'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setScannerError('');
                      setImeiScanTarget(null);
                      setScannerOpen((v) => !v);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#8C0D18] text-white text-xs font-bold hover:bg-[#700912] cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'ক্যামেরা স্ক্যান' : 'Scan Cam'}</span>
                  </button>
                </div>

                {scanNotice && (
                  <div
                    className={`px-3 py-2 rounded-xl text-xs font-bold border ${
                      scanNotice.type === 'warning'
                        ? 'bg-amber-50 border-amber-300 text-amber-900'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    }`}
                  >
                    {scanNotice.message}
                  </div>
                )}

                {scannerOpen && !imeiScanTarget && (
                  <div className="rounded-xl border border-[#EFE3E4] bg-black/90 p-3 space-y-2 text-white">
                    <div className="flex items-center justify-between text-xs">
                      <span>
                        {lang === 'bn'
                          ? 'ক্যামেরার সামনে বারকোড বা QR কোড ধরুন'
                          : 'Hold Barcode or QR code in front of camera'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setScannerOpen(false)}
                        className="px-2 py-0.5 rounded bg-white/15 hover:bg-white/25 cursor-pointer"
                      >
                        {lang === 'bn' ? 'বন্ধ' : 'Close'}
                      </button>
                    </div>
                    <video
                      ref={videoRef}
                      muted
                      playsInline
                      className="w-full max-h-44 rounded-lg object-cover bg-black"
                    />
                    {scannerError && (
                      <div className="text-[11px] text-amber-300">{scannerError}</div>
                    )}
                  </div>
                )}

                {barcode.trim() && (
                  <div className="flex items-center justify-between gap-4 p-3 rounded-xl bg-[#FAF7F7] border border-[#EFE3E4]">
                    <div className="text-xs space-y-0.5 min-w-0">
                      <div className="font-bold text-[#8C0D18]">
                        {codeType === 'qr'
                          ? lang === 'bn'
                            ? 'QR কোড প্রিভিউ'
                            : 'QR Code Preview'
                          : lang === 'bn'
                          ? 'বারকোড প্রিভিউ'
                          : 'Barcode Preview'}
                      </div>
                      <div className="font-mono-num text-[#1F1214] font-semibold truncate">
                        {barcode.trim()}
                      </div>
                      <div className="text-[11px] text-[#7D6669]">
                        {lang === 'bn'
                          ? 'বিক্রির পেজে স্ক্যান করলেই সরাসরি কার্টে যোগ হবে'
                          : 'Scanning this in POS adds directly to cart'}
                      </div>
                    </div>

                    {codeType === 'qr' ? (
                      <div className="p-1.5 bg-white rounded-lg border border-[#E7D7D8] shrink-0">
                        <QRCodeSVG value={barcode.trim()} size={64} level="M" />
                      </div>
                    ) : (
                      <div className="px-2.5 py-2 bg-white rounded-lg border border-[#E7D7D8] shrink-0 flex flex-col items-center">
                        <BarcodeCanvas value={barcode.trim()} height={36} width={1.35} fontSize={10} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Product Issue / Condition Field (Quick chips + Custom Issue Add) */}
          <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4 space-y-2.5">
            <label className="block text-xs font-bold text-[#4B393B]">
              {lang === 'bn'
                ? 'পণ্যের সমস্যা / ইস্যু (যদি থাকে)'
                : 'Product Issue / Condition (Optional)'}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {(lang === 'bn'
                ? ['বক্স নেই', 'ডিসপ্লে ইস্যু', 'ব্যাটারি ইস্যু', 'স্ক্র্যাচ / দাগ', 'ওয়ারেন্টি ক্লেইম', 'চার্জার নেই']
                : ['No Box', 'Display Issue', 'Battery Issue', 'Scratch / Dent', 'Warranty Claim', 'No Charger']
              ).map((tag) => {
                const selected = issueList.some((t) => t.toLowerCase() === tag.toLowerCase());
                return (
                  <button
                    type="button"
                    key={tag}
                    onClick={() => toggleIssueTag(tag)}
                    className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer border ${
                      selected
                        ? 'bg-amber-100 border-amber-400 text-amber-900'
                        : 'bg-[#FAF7F7] border-[#E7D7D8] text-[#4B393B] hover:bg-[#FDF0F1]'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>

            {issueList.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {issueList.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold"
                  >
                    <span>{tag}</span>
                    <button
                      type="button"
                      onClick={() => toggleIssueTag(tag)}
                      className="text-amber-700 hover:text-red-600 cursor-pointer"
                      aria-label="Remove issue"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={customIssueInput}
                onChange={(e) => setCustomIssueInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomIssue();
                  }
                }}
                placeholder={
                  lang === 'bn'
                    ? 'অন্য কোনো সমস্যা লিখুন ও যোগ করুন...'
                    : 'Type a custom issue and add...'
                }
                className="flex-1 px-3.5 py-2 rounded-xl bg-[#FCF9F9] border border-[#EFE3E4] text-sm focus:outline-none focus:border-[#8C0D18]"
              />
              <button
                type="button"
                onClick={handleAddCustomIssue}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'যোগ করুন' : 'Add'}</span>
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-medium">
              {errorMsg}
            </div>
          )}

          {/* Footer Buttons */}
          <div className="pt-2 flex items-center gap-3">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="flex-1 py-3 px-4 rounded-full bg-white border border-[#E7D7D8] text-[#8C0D18] font-bold text-sm hover:bg-[#FAF0F1] disabled:opacity-50 cursor-pointer transition-colors"
            >
              {lang === 'bn' ? 'বাতিল' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex-[1.6] py-3 px-4 rounded-full bg-[#8C0D18] hover:bg-[#700912] disabled:opacity-70 text-white font-bold text-sm cursor-pointer transition-colors shadow-sm inline-flex items-center justify-center gap-2"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{lang === 'bn' ? 'দ্রুত সিঙ্ক হচ্ছে...' : 'Syncing...'}</span>
                </>
              ) : (
                <span>
                  {editProduct
                    ? lang === 'bn'
                      ? 'আপডেট সেভ করুন'
                      : 'Save Changes'
                    : lang === 'bn'
                    ? 'পণ্য সেভ করুন'
                    : 'Save Product'}
                </span>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Brand Picker Nested Modal (Screenshot 8 exact style!) */}
      {brandPickerOpen && (
        <div className="fixed inset-0 z-[60] bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md max-h-[82vh] rounded-3xl shadow-2xl border border-[#EFE3E4] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-[#F3E9EA] flex items-center justify-between">
              <h3 className="text-base font-bold text-[#8C0D18]">
                {lang === 'bn' ? 'কোম্পানি / ব্র্যান্ড নির্বাচন করুন' : 'Select Company / Brand'}
              </h3>
              <button
                type="button"
                onClick={() => setBrandPickerOpen(false)}
                className="p-1.5 rounded-full hover:bg-[#FAF0F1] text-[#3D2C2E] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-[#F3E9EA]">
              <div className="relative">
                <Search className="w-4 h-4 text-[#8C7577] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={brandSearch}
                  onChange={(e) => setBrandSearch(e.target.value)}
                  placeholder={
                    lang === 'bn'
                      ? 'কোম্পানির নাম লিখুন বা সার্চ করুন...'
                      : 'Type or search brand name...'
                  }
                  autoFocus
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#E7D7D8] text-sm focus:outline-none focus:border-[#8C0D18]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {brandSearch.trim() &&
                !availableBrands.some(
                  (b) => b.toLowerCase() === brandSearch.trim().toLowerCase()
                ) && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextBrand = brandSearch.trim();
                      handleBrandChange(nextBrand, nextBrand.toLowerCase() === brand.toLowerCase() ? model : '');
                      setBrandPickerOpen(false);
                      setBrandSearch('');
                    }}
                    className="w-full px-4 py-3 rounded-xl bg-[#FDF0F1] text-[#8C0D18] text-sm font-bold text-left hover:bg-[#FBE4E6] cursor-pointer"
                  >
                    + "{brandSearch.trim()}" {lang === 'bn' ? 'ব্যবহার করুন' : 'Use custom brand'}
                  </button>
                )}

              {availableBrands.map((b) => (
                <button
                  type="button"
                  key={b}
                  onClick={() => {
                    handleBrandChange(b, b.toLowerCase() === brand.toLowerCase() ? model : '');
                    setBrandPickerOpen(false);
                    setBrandSearch('');
                  }}
                  className={`w-full px-4 py-3 rounded-xl text-sm font-semibold text-left flex items-center justify-between cursor-pointer transition-colors ${
                    brand === b
                      ? 'bg-[#8C0D18] text-white'
                      : 'bg-[#FCF8F8] text-[#1F1214] hover:bg-[#FDF0F1]'
                  }`}
                >
                  <span>{b}</span>
                  {brand === b && <Check className="w-4 h-4" />}
                </button>
              ))}
            </div>

            <div className="p-3 border-t border-[#F3E9EA] flex justify-end">
              <button
                type="button"
                onClick={() => setBrandPickerOpen(false)}
                className="px-5 py-2 rounded-full border border-[#E7D7D8] text-xs font-bold text-[#8C0D18] hover:bg-[#FAF0F1] cursor-pointer"
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Model Picker Nested Modal */}
      {modelPickerOpen && (
        <div className="fixed inset-0 z-[60] bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md max-h-[82vh] rounded-3xl shadow-2xl border border-[#EFE3E4] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-[#F3E9EA] flex items-center justify-between">
              <h3 className="text-base font-bold text-[#8C0D18]">
                {brand
                  ? `${brand} ${lang === 'bn' ? 'মডেল নির্বাচন করুন' : 'Select Model'}`
                  : lang === 'bn'
                  ? 'মডেল নির্বাচন করুন'
                  : 'Select Model'}
              </h3>
              <button
                type="button"
                onClick={() => setModelPickerOpen(false)}
                className="p-1.5 rounded-full hover:bg-[#FAF0F1] text-[#3D2C2E] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-[#F3E9EA]">
              <div className="relative">
                <Search className="w-4 h-4 text-[#8C7577] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder={
                    lang === 'bn'
                      ? 'মডেলের নাম লিখুন বা সার্চ করুন...'
                      : 'Type or search model name...'
                  }
                  autoFocus
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#E7D7D8] text-sm focus:outline-none focus:border-[#8C0D18]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {modelSearch.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    handleModelChange(modelSearch.trim());
                    setModelPickerOpen(false);
                    setModelSearch('');
                  }}
                  className="w-full px-4 py-3 rounded-xl bg-[#FDF0F1] text-[#8C0D18] text-sm font-bold text-left hover:bg-[#FBE4E6] cursor-pointer"
                >
                  + "{modelSearch.trim()}" {lang === 'bn' ? 'মডেল হিসেবে ব্যবহার করুন' : 'Use custom model'}
                </button>
              )}

              {availableModels.length === 0 && !modelSearch.trim() && (
                <div className="py-8 text-center text-xs text-[#7D6669]">
                  {brand
                    ? lang === 'bn'
                      ? 'উপরে মডেলের নাম লিখে সরাসরি যোগ করুন।'
                      : 'Type the model name above to add it.'
                    : lang === 'bn'
                    ? 'প্রথমে কোম্পানি নির্বাচন করুন অথবা উপরে মডেলের নাম লিখুন।'
                    : 'Select a brand first or type a custom model above.'}
                </div>
              )}

              {availableModels.map((m) => (
                <button
                  type="button"
                  key={m}
                  onClick={() => {
                    handleModelChange(m);
                    setModelPickerOpen(false);
                    setModelSearch('');
                  }}
                  className={`w-full px-4 py-3 rounded-xl text-sm font-semibold text-left flex items-center justify-between cursor-pointer transition-colors ${
                    model === m
                      ? 'bg-[#8C0D18] text-white'
                      : 'bg-[#FCF8F8] text-[#1F1214] hover:bg-[#FDF0F1]'
                  }`}
                >
                  <span>{m}</span>
                  {model === m && <Check className="w-4 h-4" />}
                </button>
              ))}
            </div>

            <div className="p-3 border-t border-[#F3E9EA] flex justify-end">
              <button
                type="button"
                onClick={() => setModelPickerOpen(false)}
                className="px-5 py-2 rounded-full border border-[#E7D7D8] text-xs font-bold text-[#8C0D18] hover:bg-[#FAF0F1] cursor-pointer"
              >
                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Camera Scanner Modal for Per-Color IMEI Barcode Scanning */}
      {scannerOpen && imeiScanTarget && (
        <div className="fixed inset-0 z-[70] bg-black/70 flex items-center justify-center p-4">
          <div className="bg-[#1A1213] text-white w-full max-w-md rounded-2xl border border-white/15 shadow-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold truncate">
                {lang === 'bn'
                  ? `IMEI স্ক্যান করুন — ${imeiScanTarget.color} #${formatCount(imeiScanTarget.index + 1, lang)}`
                  : `Scan IMEI — ${imeiScanTarget.color} #${imeiScanTarget.index + 1}`}
              </div>
              <button
                type="button"
                onClick={() => {
                  setScannerOpen(false);
                  setImeiScanTarget(null);
                }}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 cursor-pointer"
                aria-label="Close scanner"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <video
              ref={videoRef}
              muted
              playsInline
              className="w-full max-h-60 rounded-xl object-cover bg-black"
            />
            <div className="text-[11px] text-white/75">
              {scannerError ||
                (lang === 'bn'
                  ? 'ক্যামেরার সামনে IMEI বারকোডটি ধরুন। স্ক্যান হলে স্বয়ংক্রিয়ভাবে বসে যাবে।'
                  : 'Hold the IMEI barcode in front of the camera. It will auto-fill when detected.')}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
