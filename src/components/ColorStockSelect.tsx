import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check } from 'lucide-react';
import { Language, Product } from '../types';
import { formatCount } from '../data/translations';
import { getColorSwatchClass, getEffectiveColorStockQty } from '../utils/productDisplay';

interface ColorStockSelectProps {
  lang: Language;
  product: Product | undefined;
  colors: string[];
  value: string;
  onChange: (color: string) => void;
  missingError?: boolean;
  placeholder?: string;
  className?: string;
}

export const ColorStockSelect: React.FC<ColorStockSelectProps> = ({
  lang,
  product,
  colors,
  value,
  onChange,
  missingError = false,
  placeholder,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const [hoveredColor, setHoveredColor] = useState<string | null>(null);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
  }>({ top: 0, left: 0, width: 200, openUp: false });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const isBn = lang === 'bn';
  const defaultPlaceholder = placeholder || (isBn ? '-- কালার সিলেক্ট --' : '-- Select color --');

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const estimatedHeight = Math.min(280, (colors.length + 2) * 34 + 34);
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const openUp = spaceBelow < estimatedHeight && rect.top > estimatedHeight;
    const width = Math.max(rect.width, 200);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    setCoords({
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      left,
      width,
      openUp,
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, colors.length]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
        setHoveredColor(null);
      }
    };
    const onScrollOrResize = () => updatePosition();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setHoveredColor(null);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selectedQty = value ? getEffectiveColorStockQty(product, value, colors) : undefined;
  const hoveredQty = hoveredColor
    ? getEffectiveColorStockQty(product, hoveredColor, colors)
    : undefined;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={
          value && selectedQty !== undefined
            ? isBn
              ? `${value} — স্টক: ${formatCount(selectedQty, lang)}`
              : `${value} — Stock: ${selectedQty}`
            : undefined
        }
        className={`w-full h-[30px] px-2 rounded border text-[11px] font-bold flex items-center justify-between gap-1.5 cursor-pointer transition-colors focus:outline-none ${
          missingError
            ? 'bg-red-50 border-red-400 text-red-700 ring-1 ring-red-300'
            : value
            ? 'bg-[#FDF0F1] border-[#EED3D5] text-[#8C0D18] hover:border-[#8C0D18]/50'
            : 'bg-white border-[#EED3D5] text-[#6B5B5D] hover:border-[#8C0D18]/40'
        } ${className}`}
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          {value && (
            <span
              className={`w-2.5 h-2.5 rounded-full border border-black/20 shrink-0 ${getColorSwatchClass(
                value
              )}`}
            />
          )}
          <span className="truncate">{value || defaultPlaceholder}</span>
        </span>
        <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              position: 'fixed',
              left: coords.left,
              width: coords.width,
              ...(coords.openUp
                ? { bottom: window.innerHeight - coords.top }
                : { top: coords.top }),
              zIndex: 9999,
            }}
            className="bg-white border border-[#E5D4D6] rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[280px]"
          >
            <div className="overflow-y-auto py-1 divide-y divide-[#F6EEEE]">
              <button
                type="button"
                role="option"
                aria-selected={!value}
                onMouseEnter={() => setHoveredColor(null)}
                onClick={() => {
                  onChange('');
                  setOpen(false);
                  setHoveredColor(null);
                }}
                className={`w-full px-2.5 py-1.5 text-left text-[11px] font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  !value
                    ? 'bg-[#FDF0F1] text-[#8C0D18]'
                    : 'text-[#6B5B5D] hover:bg-[#FAF6F6]'
                }`}
              >
                <span className="truncate">{defaultPlaceholder}</span>
                {!value && <Check className="w-3 h-3 shrink-0 text-[#8C0D18]" />}
              </button>

              {colors.map((color) => {
                const qty = getEffectiveColorStockQty(product, color, colors);
                const isOut = qty !== undefined && qty <= 0;
                const isSelected = value.trim().toLowerCase() === color.trim().toLowerCase();
                const isHovered = hoveredColor === color;
                const stockLabel =
                  qty !== undefined
                    ? isBn
                      ? `স্টক: ${formatCount(qty, lang)}`
                      : `Stock: ${qty}`
                    : isBn
                    ? 'স্টকে আছে'
                    : 'In stock';

                return (
                  <div
                    key={color}
                    title={
                      isOut
                        ? isBn
                          ? `${color} — স্টক: ০ (সিলেক্ট করা যাবে না)`
                          : `${color} — Stock: 0 (Out of stock)`
                        : `${color} — ${stockLabel}`
                    }
                    onMouseEnter={() => setHoveredColor(color)}
                    onMouseLeave={() => setHoveredColor(null)}
                  >
                    <button
                      type="button"
                      role="option"
                      disabled={isOut}
                      aria-disabled={isOut}
                      aria-selected={isSelected}
                      onClick={() => {
                        if (isOut) return;
                        onChange(color);
                        setOpen(false);
                        setHoveredColor(null);
                      }}
                      className={`w-full px-2.5 py-1.5 text-left text-[11px] flex items-center justify-between gap-2 transition-colors ${
                        isOut
                          ? 'bg-zinc-50/70 text-zinc-400 cursor-not-allowed opacity-60'
                          : isSelected
                          ? 'bg-[#FDF0F1] text-[#8C0D18] font-bold cursor-pointer'
                          : 'text-[#1F1214] font-semibold hover:bg-[#FCF3F4] cursor-pointer'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0 truncate">
                        <span
                          className={`w-2.5 h-2.5 rounded-full border shrink-0 ${
                            isOut
                              ? 'border-zinc-300 opacity-45'
                              : 'border-black/20'
                          } ${getColorSwatchClass(color)}`}
                        />
                        <span className="truncate">{color}</span>
                      </span>

                      <span className="flex items-center gap-1 shrink-0">
                        {qty !== undefined && (
                          <span
                            className={`inline-flex items-center justify-center min-w-[20px] px-1.5 py-0.5 rounded-full text-[10px] font-extrabold tabular-nums transition-colors ${
                              isOut
                                ? 'bg-zinc-200/80 text-zinc-500'
                                : isHovered || isSelected
                                ? 'bg-[#8C0D18] text-white'
                                : 'bg-[#FBECEE] text-[#8C0D18]'
                            }`}
                          >
                            {isHovered
                              ? stockLabel
                              : formatCount(qty, lang)}
                          </span>
                        )}
                        {isSelected && !isOut && (
                          <Check className="w-3 h-3 shrink-0 text-[#8C0D18]" />
                        )}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="px-2.5 py-1.5 bg-[#FCF8F8] border-t border-[#EFE3E4] text-[10px] font-bold flex items-center justify-between gap-2 shrink-0">
              {hoveredColor ? (
                <>
                  <span className="truncate text-[#4B393B]">{hoveredColor}</span>
                  <span
                    className={`shrink-0 tabular-nums ${
                      hoveredQty !== undefined && hoveredQty <= 0
                        ? 'text-red-500'
                        : 'text-[#8C0D18]'
                    }`}
                  >
                    {hoveredQty !== undefined
                      ? hoveredQty <= 0
                        ? isBn
                          ? `স্টক: ${formatCount(0, lang)} (শেষ)`
                          : 'Stock: 0 (Out)'
                        : isBn
                        ? `স্টক: ${formatCount(hoveredQty, lang)}`
                        : `Stock: ${hoveredQty}`
                      : isBn
                      ? 'স্টকে আছে'
                      : 'In stock'}
                  </span>
                </>
              ) : (
                <span className="text-[#7D6669]">
                  {isBn
                    ? 'কালারে মাউস রাখলে স্টক দেখা যাবে'
                    : 'Hover a color to see stock'}
                </span>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
