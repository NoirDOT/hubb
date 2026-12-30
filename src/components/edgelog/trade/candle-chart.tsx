"use client";

import { useRef, useEffect, useState, useCallback, useMemo } from "react";
import type { PlaybackData } from "@/lib/playback";

interface Props {
  data: PlaybackData;
  current: number;
  onSeek: (index: number) => void;
}

/* ── Chart Constants ─────────────────────────────────────────── */

const MIN_CANDLE_WIDTH = 4;
const MAX_CANDLE_WIDTH = 48;
const DEFAULT_CANDLE_WIDTH = 10;
const CANDLE_GAP = 1;
const PR = 72;   // Right margin for price axis
const PT = 20;   // Top padding  
const PB = 28;   // Bottom padding for time axis

/* ── Live Candle Animation Constants ─────────────────────────── */

const LIVE_CANDLE_PHASES = 60;
const LIVE_CANDLE_DURATION = 600; // ms to form one candle

/* ── PriceLine (module-level to satisfy react-hooks/static-components) ── */

function PriceLine({
  price,
  label,
  color,
  bgColor,
  yPos,
  drawW,
  badgeW,
  badgeH,
  fmtP,
}: {
  price: number;
  label: string;
  color: string;
  bgColor: string;
  yPos: number;
  drawW: number;
  badgeW: number;
  badgeH: number;
  fmtP: (v: number) => string;
}) {
  return (
    <g>
      <line x1={0} y1={yPos} x2={drawW} y2={yPos}
        stroke={color} strokeWidth={1} strokeDasharray="4,3" opacity={0.5} />
      <rect x={drawW + 2} y={yPos - badgeH / 2}
        width={badgeW} height={badgeH}
        fill={bgColor} rx={2} />
      <text x={drawW + 5} y={yPos + 4}
        fill={color} fontSize={9} fontFamily="Arial, sans-serif" fontWeight="500">
        {label} {fmtP(price)}
      </text>
    </g>
  );
}

export function CandleChart({ data, current, onSeek }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 480 });
  
  // Zoom & Pan state
  const [candleWidth, setCandleWidth] = useState(DEFAULT_CANDLE_WIDTH);
  const [scrollOffset, setScrollOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState(0);
  const [dragStartScroll, setDragStartScroll] = useState(0);
  const [hoveredCandle, setHoveredCandle] = useState<number | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);

  // ── LIVE CANDLE FORMATION STATE ──
  const [livePhase, setLivePhase] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const animationRef = useRef<number | null>(null);
  const lastFrameTime = useRef<number>(0);
  const phaseStartTime = useRef<number>(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { 
      mountedRef.current = false;
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, []);

  // Listen for external zoom events
  useEffect(() => {
    const handleZoomEvent = (e: Event) => {
      const customEvent = e as CustomEvent<{ zoom: number }>;
      if (customEvent.detail?.zoom) {
        setCandleWidth(customEvent.detail.zoom);
      }
    };
    window.addEventListener('chartZoom', handleZoomEvent);
    return () => window.removeEventListener('chartZoom', handleZoomEvent);
  }, []);

  // Listen for play/pause events from parent
  useEffect(() => {
    const handlePlayState = (e: Event) => {
      const customEvent = e as CustomEvent<{ playing: boolean }>;
      setIsPlaying(customEvent.detail?.playing ?? true);
      if (customEvent.detail?.playing) {
        phaseStartTime.current = performance.now();
      }
    };
    window.addEventListener('playbackState', handlePlayState);
    return () => window.removeEventListener('playbackState', handlePlayState);
  }, []);

  // Resize observer
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((e) => {
      const { width, height } = e[0].contentRect;
      if (width > 0 && height > 0 && mountedRef.current) {
        setSize({ w: Math.floor(width), h: Math.floor(height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { candles, meta } = data;

  const drawW = size.w - PR;
  const drawH = size.h - PT - PB;
  const slotSize = candleWidth + CANDLE_GAP;
  const totalWidth = candles.length * slotSize;
  const maxScroll = Math.max(0, totalWidth - drawW);

  // Auto-scroll to keep current candle in view
  useEffect(() => {
    if (isDragging) return;
    
    const targetX = current * slotSize;
    const viewCenter = drawW / 2;
    const idealScroll = Math.max(0, Math.min(maxScroll, targetX - viewCenter));
    
    // eslint-disable-OFF-next-line react-hooks/set-state-in-effect
    setScrollOffset(prev => {
      const diff = idealScroll - prev;
      if (Math.abs(diff) < 5) return idealScroll;
      return prev + diff * 0.25;
    });
  }, [current, slotSize, drawW, maxScroll, isDragging]);

  const clampedScroll = Math.max(0, Math.min(scrollOffset, maxScroll));
  
  // Calculate visible range
  const startIdx = Math.max(0, Math.floor(clampedScroll / slotSize));
  const endIdx = Math.min(candles.length, Math.ceil((clampedScroll + drawW) / slotSize) + 1);
  const view = candles.slice(startIdx, endIdx);

  // Price calculations — only bars up to the replay cursor. Future bars must
  // not set the scale (or the trader can infer where price went).
  const prices: number[] = [];
  const shown = candles.slice(0, Math.min(candles.length, current + 1));
  for (const c of shown) { prices.push(c.h, c.l); }
  prices.push(meta.entryPrice);
  if (meta.slPrice != null) prices.push(meta.slPrice);
  if (meta.tpPrice != null) prices.push(meta.tpPrice);
  if (current >= meta.exitIndex) prices.push(meta.exitPrice);

  const pMin = Math.min(...prices);
  const pMax = Math.max(...prices);
  const pPad = (pMax - pMin) * 0.1 || pMin * 0.005 || 1;
  const yLo = pMin - pPad;
  const yHi = pMax + pPad;
  const yRng = yHi - yLo;

  const y = (p: number) => PT + drawH * (1 - (p - yLo) / yRng);
  const x = (i: number) => i * slotSize - clampedScroll + slotSize / 2;

  const dec = meta.pipSize >= 1 ? 2 : meta.pipSize >= 0.01 ? 4 : 5;
  const fmtP = (v: number) => v.toFixed(dec);
  const fmtT = (ts: number) => {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };

  const cur = candles[Math.min(current, candles.length - 1)];
  const livePnl = cur ? (cur.c - meta.entryPrice) * meta.pnlPerPriceUnit : 0;
  const isProfit = livePnl >= 0;

  const entryVI = meta.entryIndex - startIdx;
  const exitVI = meta.exitIndex - startIdx;

  /* ── LIVE CANDLE FORMATION ANIMATION ───────────────────────── */
  
  const getLiveCandle = useCallback((candleIdx: number, phase: number) => {
    if (candleIdx !== current || phase <= 0) return null;
    
    const c = candles[candleIdx];
    if (!c) return null;
    
    const progress = Math.min(1, phase / LIVE_CANDLE_PHASES);
    const totalRange = c.h - c.l;
    
    let currentHigh = c.o;
    let currentLow = c.o;
    let currentClose = c.o;
    
    // Realistic price formation: O -> H -> L -> C pattern
    if (progress < 0.3) {
      const p = progress / 0.3;
      currentClose = c.o + (c.h - c.o) * p * 0.8;
      currentHigh = Math.max(c.o, currentClose);
      currentLow = c.o;
    } else if (progress < 0.6) {
      const p = (progress - 0.3) / 0.3;
      currentClose = c.h - (c.h - c.l) * p * 0.5;
      currentHigh = c.h;
      currentLow = Math.min(c.l, currentClose);
    } else {
      const p = (progress - 0.6) / 0.4;
      currentClose = c.l + (c.c - c.l) * p;
      currentHigh = c.h;
      currentLow = c.l;
    }
    
    // Subtle tick movement
    const tickNoise = Math.sin(phase * 0.8) * totalRange * 0.03 * (1 - progress);
    currentClose += tickNoise;
    
    return { o: c.o, h: currentHigh, l: currentLow, c: currentClose, progress };
  }, [current, candles]);

  // Animation loop
  useEffect(() => {
    if (!isPlaying || !cur) {
      // eslint-disable-OFF-next-line react-hooks/set-state-in-effect
      setLivePhase(LIVE_CANDLE_PHASES);
      return;
    }

    const animate = (time: number) => {
      if (!mountedRef.current) return;
      
      const elapsed = time - phaseStartTime.current;
      const newPhase = Math.floor((elapsed % LIVE_CANDLE_DURATION) / LIVE_CANDLE_DURATION * LIVE_CANDLE_PHASES);
      
      setLivePhase(newPhase);
      animationRef.current = requestAnimationFrame(animate);
    };

    animationRef.current = requestAnimationFrame(animate);

    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [isPlaying, current, cur]);

  // Reset phase when candle changes
  useEffect(() => {
    phaseStartTime.current = performance.now();
     
    setLivePhase(0);
  }, [current]);

  /* ── Mouse Handlers ───────────────────────────────────────── */

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -1 : 1;
    const oldSlotSize = slotSize;
    const newCandleWidth = Math.max(MIN_CANDLE_WIDTH, Math.min(MAX_CANDLE_WIDTH, candleWidth + delta * 2));
    const newSlotSize = newCandleWidth + CANDLE_GAP;
    
    setCandleWidth(newCandleWidth);

    if (ref.current) {
      const rect = ref.current.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const ratio = mouseX / drawW;
      
      setScrollOffset(prev => {
        return Math.max(0, prev * (oldSlotSize / newSlotSize) + ratio * drawW * (1 - oldSlotSize / newSlotSize));
      });
    }
  }, [drawW, slotSize, candleWidth]);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (e.clientX - rect.left > drawW) return;
    
    setIsDragging(true);
    setDragStart(e.clientX);
    setDragStartScroll(clampedScroll);
    e.preventDefault();
  }, [drawW, clampedScroll]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    
    setMousePos({ x: mouseX, y: mouseY });
    
    if (mouseX <= drawW && !isDragging) {
      const idx = Math.round((mouseX + clampedScroll - slotSize / 2) / slotSize);
      if (idx >= 0 && idx < candles.length) {
        setHoveredCandle(idx);
      } else {
        setHoveredCandle(null);
      }
    }
    
    if (isDragging) {
      const dx = e.clientX - dragStart;
      const newScroll = Math.max(0, Math.min(maxScroll, dragStartScroll - dx));
      setScrollOffset(newScroll);
    }
  }, [isDragging, dragStart, dragStartScroll, clampedScroll, maxScroll, drawW, slotSize, candles.length]);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
  }, []);

  const handleClick = useCallback((e: React.MouseEvent) => {
    if (isDragging) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    if (cx > drawW) return;
    
    const idx = Math.round((cx + clampedScroll - slotSize / 2) / slotSize);
    if (idx >= 0 && idx < candles.length) {
      onSeek(idx);
    }
  }, [isDragging, drawW, clampedScroll, slotSize, candles.length, onSeek]);

  const zoomIn = useCallback(() => setCandleWidth(prev => Math.min(MAX_CANDLE_WIDTH, prev + 4)), []);
  const zoomOut = useCallback(() => setCandleWidth(prev => Math.max(MIN_CANDLE_WIDTH, prev - 4)), []);
  const resetZoom = useCallback(() => { setCandleWidth(DEFAULT_CANDLE_WIDTH); setScrollOffset(0); }, []);

  // Early return AFTER all hooks — preserves original "no data" behavior.
  if (!candles.length) return null;
  if (!view.length) return <div ref={ref} style={{ width: "100%", height: size.h }} />;

  /* ── Grid & Ticks ─────────────────────────────────────────── */

  const gridN = 8;
  const yTicks = Array.from({ length: gridN + 1 }, (_, i) => {
    const frac = i / gridN;
    const val = yHi - frac * yRng;
    return { val, yp: y(val) };
  });

  const tStep = Math.max(1, Math.floor(view.length / 8));

  const badgeW = PR - 8;
  const badgeH = 16;

  /* ── Render ───────────────────────────────────────────────── */

  const liveCandleData = getLiveCandle(current, livePhase);
  const displayPrice = liveCandleData?.c ?? cur?.c;

  // Symbol watermark text
  const symbolLabel = data.trade.symbol || "PRICE";

  return (
    <div ref={ref} style={{ 
      width: "100%", 
      height: size.h, 
      background: "var(--background)", 
      position: "relative", 
      overflow: "hidden", 
      cursor: isDragging ? "grabbing" : "crosshair", 
      userSelect: "none",
      borderRadius: "var(--radius-lg, 0.75rem)",
      border: "1px solid var(--border, #e0e0e0)"
    }}>
      
      {/* ── Zoom Controls ── */}
      <div className="absolute top-2 right-[PR+6px] z-10 flex items-center gap-0.5">
        <button onClick={zoomOut}
          className="w-5 h-5 flex items-center justify-center rounded-sm bg-popover border border-border text-muted-foreground hover:bg-accent text-xs font-bold transition"
          title="Zoom out">−</button>
        <button onClick={resetZoom}
          className="px-1.5 h-5 flex items-center justify-center rounded-sm bg-popover border border-border text-[9px] font-serif text-muted-foreground hover:bg-accent"
          title="Reset zoom">{Math.round(candleWidth)}</button>
        <button onClick={zoomIn}
          className="w-5 h-5 flex items-center justify-center rounded-sm bg-popover border border-border text-muted-foreground hover:bg-accent text-xs font-bold transition"
          title="Zoom in">+</button>
      </div>

      {/* ── Main SVG Canvas ── */}
      <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`}
        style={{ display: "block" }}
        className="cursor-crosshair bg-muted/30"
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => { setIsDragging(false); setHoveredCandle(null); setMousePos(null); }}
        onClick={handleClick}
      >
        <defs>
          <clipPath id="chartArea">
            <rect x={0} y={0} width={drawW} height={size.h} />
          </clipPath>
        </defs>

        {/* Background */}
        <rect x={0} y={0} width={size.w} height={size.h} fill="var(--background)" />
        
        {/* Price axis background */}
        <rect x={drawW} y={0} width={PR} height={size.h} fill="var(--muted, #f5f5f5)" />

        {/* Grid lines - horizontal */}
        {yTicks.map((t, i) => (
          <g key={`hgrid-${i}`}>
            <line x1={0} y1={t.yp} x2={drawW} y2={t.yp}
              stroke="var(--border, #e8e8e8)" strokeWidth={0.5} />
            <text x={drawW + 4} y={t.yp + 3.5} fill="var(--muted-foreground, #888)" fontSize={9} fontFamily="var(--font-serif), monospace">
              {fmtP(t.val)}
            </text>
          </g>
        ))}

        {/* Vertical grid at time intervals */}
        {view.filter((_, i) => i % tStep === 0).map((_, i) => {
          const vi = i * tStep;
          const xPos = x(vi);
          if (xPos < 0 || xPos > drawW) return null;

          return (
            <line key={`vgrid-${i}`} x1={xPos} y1={PT} x2={xPos} y2={size.h - PB}
              stroke="var(--border, #ececec)" strokeWidth={0.5} />
          );
        })}

        {/* Symbol label — small, top-left, non-obstructive */}
        <text x={8} y={14} textAnchor="start"
          fill="var(--muted-foreground, #888)" fontSize={10} fontFamily="var(--font-serif), monospace" fontWeight="500"
          opacity={0.7}>
          {symbolLabel} · {meta.timeframe || "1h"}
        </text>

        {/* ── ★ CANDLES ★ ── */}
        <g clipPath="url(#chartArea)">
          {view.map((c, i) => {
            const globalIdx = startIdx + i;
            // True replay: bars after the cursor are not drawn at all.
            if (globalIdx > current) return null;
            const cx = x(i);
            const isCur = globalIdx === current;
            const isEntry = globalIdx === meta.entryIndex;
            const isExit = globalIdx === meta.exitIndex && current >= meta.exitIndex;
            const isHovered = globalIdx === hoveredCandle;
            const isPast = globalIdx < current;

            // Use live candle data for current candle
            let o = c.o, h = c.h, l = c.l, cl = c.c;
            let isLiveForming = false;
            
            if (isCur && liveCandleData) {
              o = liveCandleData.o;
              h = liveCandleData.h;
              l = liveCandleData.l;
              cl = liveCandleData.c;
              isLiveForming = livePhase < LIVE_CANDLE_PHASES;
            }

            const bull = cl >= o;
            
            // TradingView-style colors
            const bodyColor = bull ? "#ffffff" : "#1a1a1a";
            const borderColor = bull ? "#26a69a" : "#ef5350";
            const wickColor = bull ? "#26a69a" : "#ef5350";
            
            const bodyTop = y(Math.max(o, cl));
            const bodyBot = y(Math.min(o, cl));
            const bodyH = Math.max(1, bodyBot - bodyTop);
            
            const wickWidth = Math.max(0.5, 1);
            const bodyStrokeWidth = Math.max(0.5, 1);

            // Opacity based on state
            let opacity = isPast ? 1 : (isCur ? 1 : 0.35);
            if (isHovered) opacity = 1;

            return (
              <g key={i}>
                {/* Upper wick */}
                <line 
                  x1={cx} y1={bodyTop} x2={cx} y2={y(h)}
                  stroke={wickColor} strokeWidth={wickWidth} opacity={opacity} />
                
                {/* Lower wick */}
                <line 
                  x1={cx} y1={bodyBot} x2={cx} y2={y(l)}
                  stroke={wickColor} strokeWidth={wickWidth} opacity={opacity} />
                
                {/* Body */}
                <rect 
                  x={cx - candleWidth / 2 + 0.5} 
                  y={bodyTop} 
                  width={Math.max(1, candleWidth - 1)} 
                  height={bodyH}
                  fill={bodyColor} 
                  stroke={borderColor} 
                  strokeWidth={bodyStrokeWidth}
                  opacity={opacity}
                />

                {/* Entry marker triangle */}
                {isEntry && (
                  <g>
                    <polygon points={`${cx},${y(meta.entryPrice)-7} ${cx+4},${y(meta.entryPrice)} ${cx-4},${y(meta.entryPrice)}`}
                      fill="#ff9800" opacity={0.95} />
                  </g>
                )}

                {/* Exit marker triangle */}
                {isExit && (
                  <g>
                    <polygon points={`${cx},${y(meta.exitPrice)+7} ${cx+4},${y(meta.exitPrice)} ${cx-4},${y(meta.exitPrice)}`}
                      fill={isProfit ? "#26a69a" : "#ef5350"} opacity={0.95} />
                  </g>
                )}

                {/* Current candle highlight */}
                {isCur && (
                  <rect 
                    x={cx - candleWidth / 2 - 1} 
                    y={bodyTop - 1} 
                    width={candleWidth + 2} 
                    height={bodyH + 2}
                    fill="none" 
                    stroke="#2196F3" 
                    strokeWidth={1} 
                    opacity={0.8}
                  />
                )}
                
                {/* Hover highlight */}
                {isHovered && !isCur && (
                  <rect 
                    x={cx - candleWidth / 2 - 1} 
                    y={bodyTop - 1} 
                    width={candleWidth + 2} 
                    height={bodyH + 1}
                    fill="none" 
                    stroke="#999" 
                    strokeWidth={0.5} 
                  />
                )}
                
                {/* Live forming indicator */}
                {isLiveForming && (
                  <circle cx={cx} cy={y(cl)} r={2} fill="#2196F3" opacity={0.9}>
                    <animate attributeName="r" values="1.5;2.5;1.5" dur="0.4s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.9;0.5;0.9" dur="0.4s" repeatCount="indefinite" />
                  </circle>
                )}
              </g>
            );
          })}
        </g>

        {/* ── Price Levels ── */}
        <PriceLine price={meta.entryPrice} label="ENTRY"
          color="#ff9800" bgColor="rgba(255,152,0,0.12)" yPos={y(meta.entryPrice)}
          drawW={drawW} badgeW={badgeW} badgeH={badgeH} fmtP={fmtP} />
        
        {meta.slPrice != null && (
          <PriceLine price={meta.slPrice} label="SL"
            color="#ef5350" bgColor="rgba(239,83,80,0.08)" yPos={y(meta.slPrice)}
            drawW={drawW} badgeW={badgeW} badgeH={badgeH} fmtP={fmtP} />
        )}
        
        {meta.tpPrice != null && (
          <PriceLine price={meta.tpPrice} label="TP"
            color="#26a69a" bgColor="rgba(38,166,154,0.08)" yPos={y(meta.tpPrice)}
            drawW={drawW} badgeW={badgeW} badgeH={badgeH} fmtP={fmtP} />
        )}
        
        {current >= meta.exitIndex && (
          <PriceLine price={meta.exitPrice} label="EXIT"
            color={isProfit ? "#26a69a" : "#ef5350"}
            bgColor={isProfit ? "rgba(38,166,154,0.08)" : "rgba(239,83,80,0.08)"} yPos={y(meta.exitPrice)}
            drawW={drawW} badgeW={badgeW} badgeH={badgeH} fmtP={fmtP} />
        )}

        {/* Current price line */}
        {displayPrice != null && current >= meta.entryIndex && (
          <g>
            <line x1={0} y1={y(displayPrice)} x2={drawW} y2={y(displayPrice)}
              stroke={isProfit ? "#26a69a" : "#ef5350"} strokeWidth={1} strokeDasharray="3,3" opacity={0.6} />
            <rect x={drawW + 2} y={y(displayPrice) - badgeH/2} width={badgeW} height={badgeH}
              fill={isProfit ? "#26a69a" : "#ef5350"} opacity={0.9} rx={2} />
            <text x={drawW + 5} y={y(displayPrice) + 4} fill="white" fontSize={9} fontFamily="Arial, sans-serif" fontWeight="500">
              {fmtP(displayPrice)}
            </text>
          </g>
        )}

        {/* P&L Label */}
        {current >= meta.entryIndex && displayPrice != null && (() => {
          const pnl = (displayPrice - meta.entryPrice) * meta.pnlPerPriceUnit;
          const pnlStr = (pnl >= 0 ? "+" : "") + pnl.toFixed(2);
          const midY = (y(meta.entryPrice) + y(displayPrice)) / 2;
          const labelW = pnlStr.length * 6 + 24;
          
          return (
            <g>
              <rect x={drawW - labelW - 10} y={midY - 10} width={labelW} height={20}
                fill="white" stroke={isProfit ? "#26a69a" : "#ef5350"} strokeWidth={1}
                opacity={0.95} rx={3} />
              <text x={drawW - labelW - 4} y={midY + 4}
                fill={isProfit ? "#26a69a" : "#ef5350"} fontSize={10} fontFamily="Arial, sans-serif" fontWeight="600">
                {pnlStr}
              </text>
            </g>
          );
        })()}

        {/* Time axis */}
        {view.filter((_, i) => i % tStep === 0).map((c, i) => {
          const vi = i * tStep;
          const xPos = x(vi);
          if (xPos < -20 || xPos > drawW + 20) return null;
          // Skip timestamps that would overflow the left edge (fixes clipping)
          const anchor = xPos < 20 ? "start" : xPos > drawW - 20 ? "end" : "middle";
          return (
            <text key={i} x={xPos} y={size.h - 8} textAnchor={anchor}
              fill="var(--muted-foreground, #888)" fontSize={9} fontFamily="var(--font-serif), monospace">{fmtT(c.t)}</text>
          );
        })}

        {/* Crosshair */}
        {mousePos && hoveredCandle !== null && hoveredCandle >= startIdx && hoveredCandle < endIdx && (
          <g pointerEvents="none">
            <line x1={0} y1={mousePos.y} x2={drawW} y2={mousePos.y}
              stroke="#999" strokeWidth={0.5} strokeDasharray="2,2" opacity={0.5} />
            <line x1={mousePos.x} y1={PT} x2={mousePos.x} y2={size.h - PB}
              stroke="#999" strokeWidth={0.5} strokeDasharray="2,2" opacity={0.5} />
            {/* Crosshair price label */}
            <rect x={drawW + 2} y={mousePos.y - 8} width={PR - 4} height={16}
              fill="#666" rx={2} opacity={0.9} />
            <text x={drawW + PR / 2 + 2} y={mousePos.y + 4} textAnchor="middle"
              fill="white" fontSize={9} fontFamily="monospace">
              {fmtP(yLo + (1 - (mousePos.y - PT) / drawH) * yRng)}
            </text>
          </g>
        )}
      </svg>

      {/* ── Hover Tooltip ── */}
      {hoveredCandle !== null && hoveredCandle >= startIdx && hoveredCandle < endIdx && mousePos && mousePos.x <= drawW && (() => {
        const hc = candles[hoveredCandle];
        if (!hc) return null;
        const isHoverCurrent = hoveredCandle === current;
        return (
          <div className="absolute pointer-events-none z-20"
            style={{ left: Math.min(mousePos.x + 12, size.w - 140), top: Math.max(mousePos.y - 70, 10) }}>
            <div className="bg-popover border border-border shadow-soft-lg rounded-lg px-2.5 py-2 min-w-[120px]">
              <div className="text-[9px] font-serif text-muted-foreground mb-1 flex items-center justify-between">
                <span>{new Date(hc.t).toLocaleDateString()} {fmtT(hc.t)}</span>
                <span className={`px-1 py-0.5 rounded text-[8px] font-medium ${
                  hoveredCandle <= current ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'
                }`}>{hoveredCandle <= current ? 'CLOSED' : 'FUTURE'}</span>
              </div>
              <div className="space-y-0.5 text-[11px] font-serif">
                <div className="flex justify-between gap-4"><span className="text-muted-foreground">O</span><span>{fmtP(hc.o)}</span></div>
                <div className="flex justify-between gap-4"><span className="text-muted-foreground">H</span><span className="text-emerald-600 dark:text-emerald-400">{fmtP(hc.h)}</span></div>
                <div className="flex justify-between gap-4"><span className="text-muted-foreground">L</span><span className="text-red-500">{fmtP(hc.l)}</span></div>
                <div className="flex justify-between gap-4"><span className="text-muted-foreground">C</span><span className={hc.c >= hc.o ? "text-emerald-600 dark:text-emerald-400" : "text-red-500"}>{fmtP(hc.c)}</span></div>
              </div>
              {hoveredCandle >= meta.entryIndex && (
                <div className="mt-1 pt-1 border-t border-border text-[10px] font-serif">
                  <span className="text-muted-foreground">P&L: </span>
                  <span className={(hc.c - meta.entryPrice) * meta.pnlPerPriceUnit >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-500"}>
                    {((hc.c - meta.entryPrice) * meta.pnlPerPriceUnit >= 0 ? "+" : "")}{((hc.c - meta.entryPrice) * meta.pnlPerPriceUnit).toFixed(2)}
                  </span>
                </div>
              )}
              {isHoverCurrent && livePhase < LIVE_CANDLE_PHASES && (
                <div className="mt-1 pt-1 border-t border-border text-[9px] font-serif text-blue-500 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                  Forming...
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Data source indicator */}
      {(data as any)._meta?.source === "real" && (
        <div className="absolute bottom-1 right-2 z-10 flex items-center gap-1 text-[8px] font-serif text-teal-600 opacity-70">
          <span className="w-1.5 h-1.5 rounded-full bg-teal-500 animate-pulse" />
          REAL DATA
        </div>
      )}

      {/* Instructions */}
      <div className="absolute bottom-1 left-2 text-[8px] font-serif text-muted-foreground opacity-50 pointer-events-none">
        Scroll: Zoom · Drag: Pan · Click: Seek
      </div>
    </div>
  );
}
