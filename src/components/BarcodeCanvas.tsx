import React, { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';

interface BarcodeCanvasProps {
  value: string;
  height?: number;
  width?: number;
  fontSize?: number;
  displayValue?: boolean;
  className?: string;
}

export const BarcodeCanvas: React.FC<BarcodeCanvasProps> = ({
  value,
  height = 42,
  width = 1.6,
  fontSize = 11,
  displayValue = true,
  className = '',
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    const el = svgRef.current;
    const clean = String(value || '').trim();
    if (!el || !clean) return;
    try {
      JsBarcode(el, clean, {
        format: 'CODE128',
        lineColor: '#111111',
        background: '#FFFFFF',
        width,
        height,
        displayValue,
        fontSize,
        font: 'JetBrains Mono, ui-monospace, monospace',
        fontOptions: 'bold',
        textMargin: 3,
        margin: 4,
      });
    } catch {
      // ignore invalid interim input
    }
  }, [value, height, width, fontSize, displayValue]);

  return <svg ref={svgRef} className={`max-w-full h-auto ${className}`} />;
};
