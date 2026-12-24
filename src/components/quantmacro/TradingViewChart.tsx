"use client";
import { useEffect, useMemo, useRef } from "react";

interface TradingViewChartProps {
  symbol: string;
  interval?: string;
  height?: number;
}

export function TradingViewChart({ symbol, interval = "60", height = 400 }: TradingViewChartProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const src = useMemo(() => {
    const options = {
      autosize: true,
      symbol,
      interval,
      timezone: "Etc/UTC",
      theme: "dark",
      style: "1",
      locale: "en",
      toolbar_bg: "#1a1a2e",
      enable_publishing: false,
      allow_symbol_change: true,
    };
    const encoded = encodeURIComponent(JSON.stringify(options));
    return `https://s.tradingview.com/embed-widget/advanced-chart/?locale=en#${encoded}`;
  }, [symbol, interval]);

  useEffect(() => {
    if (iframeRef.current) {
      iframeRef.current.src = src;
    }
  }, [src]);

  return (
    <iframe
      ref={iframeRef}
      src={src}
      style={{ width: "100%", height }}
      frameBorder="0"
      allowTransparency
      scrolling="no"
      title={`TradingView chart: ${symbol}`}
    />
  );
}
