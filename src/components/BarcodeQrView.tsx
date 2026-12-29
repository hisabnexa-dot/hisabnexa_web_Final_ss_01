import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ScanBarcode,
  QrCode,
  Printer,
  Share2,
  Download,
  Copy,
  Check,
  Sparkles,
  Camera,
  X,
  Plus,
  ShoppingCart,
  Edit3,
  History,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Search,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { ActiveSession, Language, Product, ShopSettings } from '../types';
import { formatCount, formatMoney, formatQtyWithUnit } from '../data/translations';
import { BarcodeCanvas } from './BarcodeCanvas';
import {
  buildLabelSheetPdfBlob,
  GeneratedCodeBatch,
  generateUniqueCodeBatch,
  LABEL_SHEET_LAYOUTS,
  LabelCodeMode,
  LabelSheetSize,
  loadBatchHistory,
  loadNextSequence,
  printLabelSheetNow,
  saveBatchHistory,
  saveNextSequence,
  triggerBlobDownload,
} from '../utils/barcodeQrGenerator';

interface BarcodeQrViewProps {
  lang: Language;
  products: Product[];
  shopSettings: ShopSettings;
  session: ActiveSession;
  onAddProductWithCode: (code: string, codeType: LabelCodeMode) => void;
  onEditProduct: (product: Product) => void;
  onOpenScanSale: () => void;
}

const QTY_PRESETS = [100, 200, 300, 400, 500];
const PREVIEW_PAGE_SIZE = 40;

export const BarcodeQrView: React.FC<BarcodeQrViewProps> = ({
  lang,
  products,
  shopSettings,
  session,
  onAddProductWithCode,
  onEditProduct,
  onOpenScanSale,
}) => {
  const isBn = lang === 'bn';
  const userId = session.userId;

  const [mode, setMode] = useState<LabelCodeMode>('barcode');
  const [countInput, setCountInput] = useState<string>('100');
  const [prefixInput, setPrefixInput] = useState<string>('HN');
  const [startNumInput, setStartNumInput] = useState<string>(() =>
    String(loadNextSequence('barcode', userId))
  );
  const [sheetSize, setSheetSize] = useState<LabelSheetSize>('medium');
  const [showShopName, setShowShopName] = useState<boolean>(true);

  const [currentBatch, setCurrentBatch] = useState<GeneratedCodeBatch | null>(null);
  const [history, setHistory] = useState<GeneratedCodeBatch[]>(() => loadBatchHistory(userId));
  const [showHistory, setShowHistory] = useState<boolean>(false);
  const [previewPage, setPreviewPage] = useState<number>(1);

  const [busyAction, setBusyAction] = useState<'print' | 'pdf' | 'share' | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [copiedAll, setCopiedAll] = useState<boolean>(false);

  // Quick Scan Lookup (for Stock / Sale verification)
  const [scanInput, setScanInput] = useState<string>('');
  const [lastScanned, setLastScanned] = useState<{
    code: string;
    codeType: LabelCodeMode;
    product: Product | null;
  } | null>(null);
  const [cameraOpen, setCameraOpen] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string>('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanInputRef = useRef<HTMLInputElement | null>(null);

  // Update prefix & next sequence when switching Barcode <-> QR tab
  const handleSwitchMode = (nextMode: LabelCodeMode) => {
    setMode(nextMode);
    setPrefixInput(nextMode === 'barcode' ? 'HN' : 'QR');
    setStartNumInput(String(loadNextSequence(nextMode, userId)));
    setNotice(null);
  };

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const existingCodeSet = useMemo(() => {
    const s = new Set<string>();
    products.forEach((p) => {
      if (p.barcode) s.add(p.barcode.trim().toLowerCase());
      if (p.sku) s.add(p.sku.trim().toLowerCase());
      if (p.imeiOrSerial) s.add(p.imeiOrSerial.trim().toLowerCase());
    });
    history.forEach((b) => {
      b.codes.forEach((c) => s.add(c.trim().toLowerCase()));
    });
    return s;
  }, [products, history]);

  const productByCodeMap = useMemo(() => {
    const map = new Map<string, Product>();
    products.forEach((p) => {
      [p.barcode, p.sku, p.imeiOrSerial, p.id].forEach((val) => {
        const clean = String(val || '').trim().toLowerCase();
        if (clean && !map.has(clean)) map.set(clean, p);
      });
    });
    return map;
  }, [products]);

  const handleGenerate = (overrideCount?: number) => {
    const rawCount = overrideCount ?? Number(countInput);
    const parsedCount = Math.floor(rawCount);
    if (!Number.isFinite(parsedCount) || parsedCount < 1) {
      setNotice({
        tone: 'error',
        text: isBn
          ? 'অনুগ্রহ করে ১ থেকে ১০০০ এর মধ্যে সংখ্যা লিখুন।'
          : 'Please enter a number between 1 and 1000.',
      });
      return;
    }
    const safeCount = Math.min(1000, parsedCount);
    if (overrideCount !== undefined) {
      setCountInput(String(safeCount));
    }

    const startNum = Math.max(1, Math.floor(Number(startNumInput) || loadNextSequence(mode, userId)));
    const { codes, nextStartNumber, cleanPrefix } = generateUniqueCodeBatch({
      mode,
      prefix: prefixInput,
      startNumber: startNum,
      count: safeCount,
      existingCodes: existingCodeSet,
    });

    const newBatch: GeneratedCodeBatch = {
      id: `batch-${Date.now()}`,
      mode,
      prefix: cleanPrefix,
      startNumber: startNum,
      count: codes.length,
      codes,
      createdAt: new Date().toISOString(),
      showShopName,
      sheetSize,
    };

    saveNextSequence(mode, nextStartNumber, userId);
    setStartNumInput(String(nextStartNumber));
    setCurrentBatch(newBatch);
    setPreviewPage(1);

    const nextHistory = [newBatch, ...history].slice(0, 10);
    setHistory(nextHistory);
    saveBatchHistory(nextHistory, userId);

    setNotice({
      tone: 'success',
      text: isBn
        ? `${formatCount(codes.length, lang)}টি আলাদা ${
            mode === 'qr' ? 'কিউআর কোড' : 'বারকোড'
          } তৈরি হয়েছে!`
        : `Generated ${codes.length} unique ${mode === 'qr' ? 'QR codes' : 'barcodes'}!`,
    });
  };

  const handlePrint = () => {
    if (!currentBatch || currentBatch.codes.length === 0 || busyAction) return;
    try {
      printLabelSheetNow({
        codes: currentBatch.codes,
        mode: currentBatch.mode,
        sheetSize,
        shopSettings,
        displayLang: lang,
        showShopName,
        onDownloadPdf: handleDownloadPdf,
      });
    } catch {
      setNotice({
        tone: 'error',
        text: isBn
          ? 'প্রিন্ট শুরু করতে সমস্যা হয়েছে। PDF ডাউনলোড করে প্রিন্ট করুন।'
          : 'Could not open print preview. Try downloading PDF.',
      });
    }
  };

  const handleDownloadPdf = async () => {
    if (!currentBatch || currentBatch.codes.length === 0 || busyAction) return;
    setBusyAction('pdf');
    setProgress({ done: 0, total: currentBatch.codes.length });
    try {
      const blob = await buildLabelSheetPdfBlob({
        codes: currentBatch.codes,
        mode: currentBatch.mode,
        sheetSize,
        shopName: shopSettings.shopName,
        showShopName,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      const fileName = `HisabNexa-${
        currentBatch.mode === 'qr' ? 'QRCodes' : 'Barcodes'
      }-${currentBatch.count}.pdf`;
      triggerBlobDownload(blob, fileName);
      setNotice({
        tone: 'success',
        text: isBn ? 'PDF ডাউনলোড সম্পন্ন হয়েছে!' : 'PDF downloaded!',
      });
    } catch {
      setNotice({
        tone: 'error',
        text: isBn ? 'PDF তৈরি করতে সমস্যা হয়েছে।' : 'Failed to build PDF.',
      });
    } finally {
      setBusyAction(null);
      setProgress(null);
    }
  };

  const handleShare = async () => {
    if (!currentBatch || currentBatch.codes.length === 0 || busyAction) return;
    setBusyAction('share');
    setProgress({ done: 0, total: currentBatch.codes.length });
    try {
      const blob = await buildLabelSheetPdfBlob({
        codes: currentBatch.codes,
        mode: currentBatch.mode,
        sheetSize,
        shopName: shopSettings.shopName,
        showShopName,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      const fileName = `HisabNexa-${
        currentBatch.mode === 'qr' ? 'QRCodes' : 'Barcodes'
      }-${currentBatch.count}.pdf`;
      const file = new File([blob], fileName, { type: 'application/pdf' });

      if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({
          files: [file],
          title: isBn
            ? `${currentBatch.count}টি ${currentBatch.mode === 'qr' ? 'কিউআর কোড' : 'বারকোড'}`
            : `${currentBatch.count} ${currentBatch.mode === 'qr' ? 'QR Codes' : 'Barcodes'}`,
          text: isBn
            ? `${shopSettings.shopName || 'দোকান'} — ${currentBatch.codes[0]} থেকে ${
                currentBatch.codes[currentBatch.codes.length - 1]
              }`
            : `${currentBatch.codes[0]} - ${currentBatch.codes[currentBatch.codes.length - 1]}`,
        });
        setNotice({
          tone: 'success',
          text: isBn ? 'সফলভাবে শেয়ার করা হয়েছে।' : 'Shared successfully.',
        });
      } else {
        triggerBlobDownload(blob, fileName);
        try {
          await navigator.clipboard.writeText(currentBatch.codes.join('\n'));
        } catch {
          // ignore clipboard denial
        }
        setNotice({
          tone: 'success',
          text: isBn
            ? 'সরাসরি শেয়ার সাপোর্ট না থাকায় PDF ডাউনলোড ও কোডগুলো কপি করা হয়েছে।'
            : 'PDF downloaded and codes copied for easy sharing.',
        });
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setNotice({
          tone: 'error',
          text: isBn ? 'শেয়ার করা যায়নি।' : 'Could not share labels.',
        });
      }
    } finally {
      setBusyAction(null);
      setProgress(null);
    }
  };

  const handleCopyAll = async () => {
    if (!currentBatch) return;
    try {
      await navigator.clipboard.writeText(currentBatch.codes.join('\n'));
      setCopiedAll(true);
      setNotice({
        tone: 'success',
        text: isBn
          ? `${formatCount(currentBatch.codes.length, lang)}টি কোড কপি হয়েছে!`
          : `Copied ${currentBatch.codes.length} codes!`,
      });
      window.setTimeout(() => setCopiedAll(false), 1800);
    } catch {
      setNotice({
        tone: 'error',
        text: isBn ? 'কপি করা যায়নি।' : 'Copy failed.',
      });
    }
  };

  const handleLookupCode = (rawVal: string, detectedType?: LabelCodeMode) => {
    const clean = String(rawVal || '').replace(/[\r\n\t]+/g, '').trim();
    if (!clean) return;
    const found = productByCodeMap.get(clean.toLowerCase()) || null;
    const inferredType: LabelCodeMode =
      detectedType ||
      (clean.toUpperCase().startsWith('QR') ? 'qr' : mode);
    setLastScanned({
      code: clean,
      codeType: inferredType,
      product: found,
    });
    setScanInput('');
  };

  // Camera Scanner using native BarcodeDetector
  useEffect(() => {
    if (!cameraOpen) return;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let active = true;

    const startCamera = async () => {
      setCameraError('');
      try {
        const DetectorCtor = (window as any).BarcodeDetector;
        if (!DetectorCtor) {
          setCameraError(
            isBn
              ? 'এই ব্রাউজারে ক্যামেরা স্ক্যান সাপোর্ট নেই। USB/Bluetooth স্ক্যানার দিয়ে নিচের বক্সে স্ক্যান করুন।'
              : 'Camera scanner is not supported in this browser. Use a USB/Bluetooth scanner in the input box.'
          );
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const detector = new DetectorCtor({
          formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'upc_e'],
        });
        const tick = async () => {
          if (!active) return;
          try {
            if (videoRef.current && videoRef.current.readyState >= 2) {
              const found = await detector.detect(videoRef.current);
              if (found && found.length > 0 && found[0].rawValue) {
                const rawVal = String(found[0].rawValue).trim();
                const fmt = String(found[0].format || '').toLowerCase();
                handleLookupCode(rawVal, fmt.includes('qr') ? 'qr' : 'barcode');
                setCameraOpen(false);
                return;
              }
            }
          } catch {
            // keep scanning
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch {
        setCameraError(
          isBn
            ? 'ক্যামেরা চালু করা যায়নি। অনুমতি দিয়ে আবার চেষ্টা করুন।'
            : 'Unable to access camera. Check permissions and try again.'
        );
      }
    };

    startCamera();
    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) stream.getTracks().forEach((tr) => tr.stop());
    };
  }, [cameraOpen]);

  const totalPreviewPages = currentBatch
    ? Math.max(1, Math.ceil(currentBatch.codes.length / PREVIEW_PAGE_SIZE))
    : 1;
  const safePreviewPage = Math.min(previewPage, totalPreviewPages);
  const visibleCodes = useMemo(() => {
    if (!currentBatch) return [];
    const start = (safePreviewPage - 1) * PREVIEW_PAGE_SIZE;
    return currentBatch.codes.slice(start, start + PREVIEW_PAGE_SIZE);
  }, [currentBatch, safePreviewPage]);

  const handleDeleteBatch = (batchId: string) => {
    const next = history.filter((b) => b.id !== batchId);
    setHistory(next);
    saveBatchHistory(next, userId);
    if (currentBatch?.id === batchId) {
      setCurrentBatch(next[0] || null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-4 sm:space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-[#1F1214] flex items-center gap-2">
            <ScanBarcode className="w-6 h-6 text-[#8C0D18]" />
            <span>{isBn ? 'বারকোড ও কিউআর কোড' : 'Barcode & QR Codes'}</span>
          </h2>
          <p className="text-xs sm:text-sm text-[#7D6669] mt-0.5">
            {isBn
              ? '১০০–৫০০+ আলাদা বারকোড বা কিউআর কোড তৈরি, প্রিন্ট, শেয়ার ও স্ক্যান করে স্টক ও বিক্রি করুন।'
              : 'Generate, print, share, and scan unique barcodes or QR codes for stock & sales.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setCameraOpen(true);
              scanInputRef.current?.focus();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#8C0D18] bg-white hover:bg-[#FDF0F1] text-[#8C0D18] text-xs sm:text-sm font-bold cursor-pointer transition-colors"
          >
            <Camera className="w-4 h-4" />
            <span>{isBn ? 'স্ক্যান করে স্টক' : 'Scan for Stock'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenScanSale}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#8C0D18] hover:bg-[#700912] text-white text-xs sm:text-sm font-bold cursor-pointer transition-colors shadow-xs"
          >
            <ShoppingCart className="w-4 h-4" />
            <span>{isBn ? 'স্ক্যান করে বিক্রি' : 'Scan to Sell'}</span>
          </button>
        </div>
      </div>

      {/* Inline Feedback Notice */}
      {notice && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-between gap-2 ${
            notice.tone === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-0.5 cursor-pointer opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Quick Scan Lookup Card */}
      <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs sm:text-sm font-bold text-[#1F1214] flex items-center gap-2">
            <Search className="w-4 h-4 text-[#8C0D18]" />
            <span>
              {isBn
                ? 'প্রিন্ট করা বারকোড / কিউআর কোড স্ক্যান করে স্টক বা বিক্রি করুন'
                : 'Scan a printed barcode / QR code to stock or sell'}
            </span>
          </div>
          {cameraOpen && (
            <button
              type="button"
              onClick={() => setCameraOpen(false)}
              className="text-xs font-bold text-red-600 hover:underline cursor-pointer inline-flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" />
              <span>{isBn ? 'ক্যামেরা বন্ধ' : 'Close camera'}</span>
            </button>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleLookupCode(scanInput);
          }}
          className="flex flex-wrap sm:flex-nowrap items-center gap-2"
        >
          <input
            ref={scanInputRef}
            type="text"
            value={scanInput}
            onChange={(e) => setScanInput(e.target.value)}
            placeholder={
              isBn
                ? 'বারকোড বা QR কোড স্ক্যান করুন অথবা লিখে Enter চাপুন...'
                : 'Scan barcode or QR code, or type and press Enter...'
            }
            className="flex-1 min-w-[200px] px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#EFE3E4] text-sm font-mono-num focus:outline-none focus:border-[#8C0D18]"
          />
          <button
            type="button"
            onClick={() => setCameraOpen((v) => !v)}
            className="px-3.5 py-2.5 rounded-xl border border-[#E7D7D8] bg-[#FAF5F5] hover:bg-[#FDF0F1] text-[#8C0D18] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Camera className="w-4 h-4" />
            <span>{isBn ? 'ক্যামেরা' : 'Camera'}</span>
          </button>
          <button
            type="submit"
            className="px-4 py-2.5 rounded-xl bg-[#8C0D18] hover:bg-[#700912] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            {isBn ? 'চেক করুন' : 'Lookup'}
          </button>
        </form>

        {cameraOpen && (
          <div className="rounded-xl overflow-hidden border border-[#E7D7D8] bg-black relative">
            <video ref={videoRef} className="w-full max-h-[240px] object-cover" muted playsInline />
            {cameraError ? (
              <div className="p-3 bg-red-50 text-red-700 text-xs font-semibold">
                {cameraError}
              </div>
            ) : (
              <div className="py-1.5 text-center text-[11px] font-semibold text-white bg-black/70">
                {isBn
                  ? 'ক্যামেরার সামনে বারকোড বা কিউআর কোড ধরুন'
                  : 'Hold Barcode or QR code in front of the camera'}
              </div>
            )}
          </div>
        )}

        {lastScanned && (
          <div
            className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
              lastScanned.product
                ? 'bg-emerald-50/70 border-emerald-200'
                : 'bg-[#FDF6F6] border-[#E7D7D8]'
            }`}
          >
            {lastScanned.product ? (
              <>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-emerald-800">
                    {isBn ? 'স্টকে পাওয়া গেছে' : 'Found in Stock'}:{' '}
                    <span className="font-mono-num">{lastScanned.code}</span>
                  </div>
                  <div className="text-sm font-extrabold text-[#1F1214] truncate">
                    {lastScanned.product.name}
                  </div>
                  <div className="text-xs text-[#4B393B] tabular-nums">
                    {isBn ? 'স্টক:' : 'Stock:'}{' '}
                    {formatQtyWithUnit(lastScanned.product.stockQty, lastScanned.product.unit, lang)} ·{' '}
                    {isBn ? 'বিক্রয় মূল্য:' : 'Price:'}{' '}
                    {formatMoney(lastScanned.product.sellingPrice, lang)}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onEditProduct(lastScanned.product!)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#8C0D18] bg-white hover:bg-[#FDF0F1] text-[#8C0D18] text-xs font-bold cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>{isBn ? 'স্টক বাড়ান / এডিট' : 'Update Stock'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenScanSale}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#8C0D18] hover:bg-[#700912] text-white text-xs font-bold cursor-pointer"
                  >
                    <ShoppingCart className="w-3.5 h-3.5" />
                    <span>{isBn ? 'বিক্রি করুন' : 'Sell'}</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#8C0D18]">
                    {isBn ? 'নতুন কোড — এখনো কোনো পণ্যে যুক্ত হয়নি' : 'Unassigned Code'}
                  </div>
                  <div className="text-sm font-extrabold font-mono-num text-[#1F1214]">
                    {lastScanned.code}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onAddProductWithCode(lastScanned.code, lastScanned.codeType)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#8C0D18] hover:bg-[#700912] text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>{isBn ? 'এই কোড দিয়ে স্টক যোগ করুন' : 'Add Product with Code'}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Generator Card */}
      <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4 sm:p-5 space-y-4">
        {/* Mode Tabs: Barcode / QR */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex p-1 bg-[#FAF5F5] border border-[#EFE3E4] rounded-xl gap-1">
            <button
              type="button"
              onClick={() => handleSwitchMode('barcode')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition-colors ${
                mode === 'barcode'
                  ? 'bg-[#8C0D18] text-white shadow-xs'
                  : 'text-[#4B393B] hover:bg-white'
              }`}
            >
              <ScanBarcode className="w-4 h-4" />
              <span>{isBn ? 'বারকোড তৈরি করুন' : 'Generate Barcodes'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode('qr')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition-colors ${
                mode === 'qr'
                  ? 'bg-[#8C0D18] text-white shadow-xs'
                  : 'text-[#4B393B] hover:bg-white'
              }`}
            >
              <QrCode className="w-4 h-4" />
              <span>{isBn ? 'কিউআর কোড তৈরি করুন' : 'Generate QR Codes'}</span>
            </button>
          </div>

          {history.length > 0 && (
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E7D7D8] bg-[#FCF9F9] hover:bg-[#FDF0F1] text-xs font-bold text-[#4B393B] cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-[#8C0D18]" />
              <span>
                {isBn
                  ? `পূর্ববর্তী ব্যাচ (${formatCount(history.length, lang)})`
                  : `History (${history.length})`}
              </span>
            </button>
          )}
        </div>

        {/* Quantity Quick Presets (100, 200, 300, 400, 500) */}
        <div className="space-y-2">
          <div className="text-xs font-bold text-[#4B393B]">
            {isBn
              ? `কতগুলো ${mode === 'qr' ? 'কিউআর কোড' : 'বারকোড'} তৈরি করবেন?`
              : `How many ${mode === 'qr' ? 'QR codes' : 'barcodes'} to generate?`}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {QTY_PRESETS.map((preset) => {
              const active = Number(countInput) === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setCountInput(String(preset))}
                  className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold border tabular-nums cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#8C0D18] text-white border-[#8C0D18] shadow-xs'
                      : 'bg-[#FCF9F9] text-[#1F1214] border-[#E7D7D8] hover:border-[#8C0D18] hover:bg-[#FDF0F1]'
                  }`}
                >
                  {formatCount(preset, lang)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Input Controls Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-bold text-[#4B393B] mb-1">
              {isBn ? 'সংখ্যা লিখুন (১–১০০০)' : 'Quantity (1–1000)'}
            </label>
            <input
              type="number"
              min={1}
              max={1000}
              value={countInput}
              onChange={(e) => setCountInput(e.target.value)}
              placeholder="100"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#EFE3E4] text-sm font-bold tabular-nums focus:outline-none focus:border-[#8C0D18]"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-[#4B393B] mb-1">
              {isBn ? 'কোডের শুরু (Prefix)' : 'Code Prefix'}
            </label>
            <input
              type="text"
              maxLength={8}
              value={prefixInput}
              onChange={(e) => setPrefixInput(e.target.value.toUpperCase())}
              placeholder={mode === 'barcode' ? 'HN' : 'QR'}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#EFE3E4] text-sm font-mono-num font-bold uppercase focus:outline-none focus:border-[#8C0D18]"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-[#4B393B] mb-1">
              {isBn ? 'শুরুর সিরিয়াল নং' : 'Start Sequence'}
            </label>
            <input
              type="number"
              min={1}
              value={startNumInput}
              onChange={(e) => setStartNumInput(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#EFE3E4] text-sm font-mono-num font-bold focus:outline-none focus:border-[#8C0D18]"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-[#4B393B] mb-1">
              {isBn ? 'স্টিকার সাইজ (A4 প্রিন্ট)' : 'Label Size (A4)'}
            </label>
            <select
              value={sheetSize}
              onChange={(e) => setSheetSize(e.target.value as LabelSheetSize)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FCF9F9] border border-[#EFE3E4] text-sm font-semibold focus:outline-none focus:border-[#8C0D18]"
            >
              {Object.values(LABEL_SHEET_LAYOUTS).map((spec) => (
                <option key={spec.id} value={spec.id}>
                  {isBn ? spec.labelBn : spec.labelEn}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Footer options + Generate Button */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#4B393B] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showShopName}
              onChange={(e) => setShowShopName(e.target.checked)}
              className="w-4 h-4 accent-[#8C0D18] rounded cursor-pointer"
            />
            <span>
              {isBn ? 'স্টিকারে দোকানের নাম দেখান' : 'Show shop name on labels'}
              {shopSettings.shopName ? ` (${shopSettings.shopName})` : ''}
            </span>
          </label>

          <button
            type="button"
            onClick={() => handleGenerate()}
            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-[#8C0D18] hover:bg-[#700912] text-white text-sm font-extrabold cursor-pointer shadow-sm transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            <span>
              {isBn
                ? `${formatCount(Math.min(1000, Math.max(1, Number(countInput) || 0)), lang)}টি ${
                    mode === 'qr' ? 'কিউআর কোড' : 'বারকোড'
                  } তৈরি করুন`
                : `Generate ${Math.min(1000, Math.max(1, Number(countInput) || 0))} ${
                    mode === 'qr' ? 'QR Codes' : 'Barcodes'
                  }`}
            </span>
          </button>
        </div>

        {/* Collapsible Batch History */}
        {showHistory && history.length > 0 && (
          <div className="pt-3 border-t border-[#EFE3E4] space-y-2">
            <div className="text-xs font-bold text-[#7D6669]">
              {isBn ? 'আগের তৈরি করা ব্যাচসমূহ (ক্লিক করে খুলুন)' : 'Recent Generated Batches'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {history.map((b) => (
                <div
                  key={b.id}
                  className="p-2.5 rounded-xl border border-[#EFE3E4] bg-[#FCF9F9] flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentBatch(b);
                      setMode(b.mode);
                      setSheetSize(b.sheetSize || 'medium');
                      setShowShopName(b.showShopName);
                      setPreviewPage(1);
                      setShowHistory(false);
                    }}
                    className="min-w-0 text-left cursor-pointer flex-1"
                  >
                    <div className="text-xs font-bold text-[#1F1214] truncate">
                      {b.mode === 'qr' ? 'QR' : 'Barcode'} · {formatCount(b.count, lang)}{' '}
                      {isBn ? 'টি' : 'pcs'}
                    </div>
                    <div className="text-[11px] font-mono-num text-[#7D6669] truncate">
                      {b.codes[0]} – {b.codes[b.codes.length - 1]}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteBatch(b.id)}
                    className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer shrink-0"
                    title={isBn ? 'মুছুন' : 'Delete'}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Generated Batch Output & Actions */}
      {currentBatch && currentBatch.codes.length > 0 && (
        <div className="bg-white border border-[#EFE3E4] rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#EFE3E4]">
            <div>
              <div className="text-sm sm:text-base font-extrabold text-[#1F1214]">
                {isBn
                  ? `মোট ${formatCount(currentBatch.codes.length, lang)}টি আলাদা ${
                      currentBatch.mode === 'qr' ? 'কিউআর কোড' : 'বারকোড'
                    } তৈরি`
                  : `${currentBatch.codes.length} Unique ${
                      currentBatch.mode === 'qr' ? 'QR Codes' : 'Barcodes'
                    } Ready`}
              </div>
              <div className="text-xs font-mono-num text-[#7D6669] mt-0.5">
                {currentBatch.codes[0]} → {currentBatch.codes[currentBatch.codes.length - 1]}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#8C0D18] hover:bg-[#700912] disabled:opacity-60 text-white text-xs sm:text-sm font-bold cursor-pointer shadow-xs"
              >
                {busyAction === 'print' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Printer className="w-4 h-4" />
                )}
                <span>{isBn ? 'প্রিন্ট করুন' : 'Print'}</span>
              </button>

              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={handleDownloadPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#8C0D18] bg-white hover:bg-[#FDF0F1] disabled:opacity-60 text-[#8C0D18] text-xs sm:text-sm font-bold cursor-pointer"
              >
                {busyAction === 'pdf' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>{isBn ? 'PDF ডাউনলোড' : 'Download PDF'}</span>
              </button>

              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={handleShare}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E7D7D8] bg-[#FCF9F9] hover:bg-[#FDF0F1] disabled:opacity-60 text-[#1F1214] text-xs sm:text-sm font-bold cursor-pointer"
              >
                {busyAction === 'share' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Share2 className="w-4 h-4 text-[#8C0D18]" />
                )}
                <span>{isBn ? 'শেয়ার করুন' : 'Share'}</span>
              </button>

              <button
                type="button"
                onClick={handleCopyAll}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E7D7D8] bg-[#FCF9F9] hover:bg-[#FDF0F1] text-[#4B393B] text-xs font-bold cursor-pointer"
              >
                {copiedAll ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{isBn ? 'কোড কপি' : 'Copy'}</span>
              </button>
            </div>
          </div>

          {progress && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-[#4B393B] tabular-nums">
                <span>
                  {isBn ? 'প্রিন্ট/PDF প্রস্তুত হচ্ছে...' : 'Preparing print/PDF sheet...'}
                </span>
                <span>
                  {formatCount(progress.done, lang)} / {formatCount(progress.total, lang)}
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#F3E9EA] overflow-hidden">
                <div
                  className="h-full bg-[#8C0D18] transition-all duration-150"
                  style={{
                    width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Label Preview Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5">
            {visibleCodes.map((code) => {
              const linked = productByCodeMap.get(code.toLowerCase());
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() =>
                    linked
                      ? onEditProduct(linked)
                      : onAddProductWithCode(code, currentBatch.mode)
                  }
                  className={`rounded-xl border border-dashed p-2.5 flex flex-col items-center justify-between gap-1.5 bg-white hover:border-[#8C0D18] hover:bg-[#FFF9F9] transition-colors cursor-pointer text-center ${
                    linked ? 'border-emerald-300 bg-emerald-50/20' : 'border-[#D8C5C7]'
                  }`}
                  title={
                    linked
                      ? isBn
                        ? `যুক্ত: ${linked.name} (ক্লিক করে এডিট করুন)`
                        : `Linked: ${linked.name}`
                      : isBn
                      ? 'ক্লিক করে এই কোডে নতুন স্টক যোগ করুন'
                      : 'Click to add stock with this code'
                  }
                >
                  {showShopName && shopSettings.shopName && (
                    <div className="text-[10px] font-bold text-[#8C0D18] truncate max-w-full leading-none">
                      {shopSettings.shopName}
                    </div>
                  )}

                  {currentBatch.mode === 'qr' ? (
                    <div className="p-1 bg-white">
                      <QRCodeSVG value={code} size={78} level="M" />
                    </div>
                  ) : (
                    <div className="w-full flex items-center justify-center overflow-hidden">
                      <BarcodeCanvas value={code} height={38} width={1.3} fontSize={10} />
                    </div>
                  )}

                  {currentBatch.mode === 'qr' && (
                    <div className="text-[10.5px] font-mono-num font-bold text-[#1F1214] leading-none">
                      {code}
                    </div>
                  )}

                  <div
                    className={`text-[9.5px] font-bold leading-none ${
                      linked ? 'text-emerald-700' : 'text-[#8C7577]'
                    }`}
                  >
                    {linked
                      ? linked.name.slice(0, 18)
                      : isBn
                      ? '+ স্টকে যোগ করুন'
                      : '+ Add to Stock'}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Preview Pagination */}
          {totalPreviewPages > 1 && (
            <div className="flex items-center justify-between pt-2 border-t border-[#F3E9EA] text-xs font-bold text-[#4B393B]">
              <span>
                {isBn
                  ? `পৃষ্ঠা ${formatCount(safePreviewPage, lang)} / ${formatCount(
                      totalPreviewPages,
                      lang
                    )} (প্রিন্ট/PDF এ সব ${formatCount(currentBatch.codes.length, lang)}টি থাকবে)`
                  : `Page ${safePreviewPage} / ${totalPreviewPages} (Print/PDF includes all ${currentBatch.codes.length})`}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePreviewPage <= 1}
                  onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded-lg border border-[#E7D7D8] disabled:opacity-40 cursor-pointer hover:bg-[#FAF5F5]"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={safePreviewPage >= totalPreviewPages}
                  onClick={() => setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))}
                  className="p-1.5 rounded-lg border border-[#E7D7D8] disabled:opacity-40 cursor-pointer hover:bg-[#FAF5F5]"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
