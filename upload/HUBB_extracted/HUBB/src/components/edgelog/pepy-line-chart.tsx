"use client";

import { useState, useMemo, useRef } from "react";

export interface PepySeries {
  id: string;
  label: string;
  color: string;
  points: { t: number; v: number }[];
}

interface PepyLineChartProps {
  series: PepySeries[];
  height?: number;
  yFormat?: (v: number) => string;
  xFormat?: (t: number) => string;
  hoverDecimals?: number;
  showLegend?: boolean;
  showGrid?: boolean;
  areaFill?: boolean;
  title?: string;
  subtitle?: string;
  /** Optional tab controls (range / granularity) — render as pepy.tech-style pill tabs */
  tabs?: { id: string; label: string }[];
  activeTab?: string;
  onTabChange?: (id: string) => void;
}

const W = 1000;

export function PepyLineChart({
  series,
  height = 320,
  yFormat = (v) => v.toFixed(2),
  xFormat = (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "2-digit" }),
  hoverDecimals = 2,
  showLegend = true,
  showGrid = true,
  areaFill = true,
  title,
  subtitle,
  tabs,
  activeTab,
  onTabChange,
}: PepyLineChartProps) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<{ x: number; idx: number; ts: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const PAD_L = 12;
  const PAD_R = 12;
  const PAD_T = 16;
  const PAD_B = 28;
  const H = height;
  const innerW = W - PAD_L - PAD_R;
  const innerH = H - PAD_T - PAD_B;

  // Active series (not hidden)
  const active = series.filter(s => !hidden.has(s.id));

  // Aggregate time points (union of all series timestamps)
  const allTs = useMemo(() => {
    const s = new Set<number>();
    for (const ser of series) for (const p of ser.points) s.add(p.t);
    return Array.from(s).sort((a, b) => a - b);
  }, [series]);

  // Compute min/max for visible series
  const { minV, maxV } = useMemo(() => {
    let mn = Infinity, mx = -Infinity;
    for (const ser of active) {
      for (const p of ser.points) {
        if (p.v < mn) mn = p.v;
        if (p.v > mx) mx = p.v;
      }
    }
    if (mn === Infinity) { mn = 0; mx = 1; }
    const pad = (mx - mn) * 0.1 || Math.abs(mx) * 0.1 || 1;
    return { minV: mn - pad, maxV: mx + pad };
  }, [active]);

  // X scale (over all timestamps)
  const xFor = (t: number) => {
    if (allTs.length < 2) return PAD_L + innerW / 2;
    const first = allTs[0];
    const last = allTs[allTs.length - 1];
    const ratio = (t - first) / Math.max(1, last - first);
    return PAD_L + ratio * innerW;
  };
  const yFor = (v: number) => PAD_T + (1 - (v - minV) / Math.max(0.0001, maxV - minV)) * innerH;

  // Build paths for each active series
  const paths = useMemo(() => {
    return active.map(ser => {
      const pts = ser.points.map(p => `${xFor(p.t).toFixed(1)},${yFor(p.v).toFixed(1)}`);
      const d = pts.join(" ");
      // Area path: close to bottom
      if (ser.points.length > 0) {
        const first = ser.points[0];
        const last = ser.points[ser.points.length - 1];
        const areaD = `${d} ${xFor(last.t).toFixed(1)},${(PAD_T + innerH).toFixed(1)} ${xFor(first.t).toFixed(1)},${(PAD_T + innerH).toFixed(1)} Z`;
        return { id: ser.id, color: ser.color, d, areaD };
      }
      return { id: ser.id, color: ser.color, d, areaD: "" };
    });
  }, [active, allTs, minV, maxV, innerW, innerH]);

  // Y ticks
  const yTicks = useMemo(() => {
    const ticks: number[] = [];
    const n = 5;
    for (let i = 0; i <= n; i++) {
      ticks.push(minV + ((maxV - minV) * i) / n);
    }
    return ticks;
  }, [minV, maxV]);

  // X ticks (every ~7 ticks)
  const xTicks = useMemo(() => {
    if (allTs.length === 0) return [];
    const step = Math.max(1, Math.floor(allTs.length / 7));
    const ticks: number[] = [];
    for (let i = 0; i < allTs.length; i += step) ticks.push(allTs[i]);
    if (ticks[ticks.length - 1] !== allTs[allTs.length - 1]) ticks.push(allTs[allTs.length - 1]);
    return ticks;
  }, [allTs]);

  function handleMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    if (!svgRef.current || allTs.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    const xPx = e.clientX - rect.left;
    const xScaled = (xPx / rect.width) * W;
    // Find nearest timestamp
    let bestIdx = 0;
    let bestDist = Infinity;
    allTs.forEach((t, i) => {
      const d = Math.abs(xFor(t) - xScaled);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    });
    setHover({ x: xFor(allTs[bestIdx]), idx: bestIdx, ts: allTs[bestIdx] });
  }

  // Values at hover timestamp (for tooltip)
  const hoverValues = useMemo(() => {
    if (!hover) return [];
    return active.map(ser => {
      // Find point with this timestamp (or nearest)
      const pt = ser.points.find(p => p.t === hover.ts) ||
        ser.points.reduce((best, p) =>
          Math.abs(p.t - hover.ts) < Math.abs(best.t - hover.ts) ? p : best, ser.points[0]);
      return { id: ser.id, label: ser.label, color: ser.color, v: pt?.v ?? 0 };
    });
  }, [hover, active]);

  return (
    <div className="pepy-chart-wrap">
      {/* Header with title + tabs */}
      {(title || tabs) && (
        <div className="px-4 pt-4 pb-2 flex items-center justify-between gap-3 flex-wrap">
          <div>
            {title && (
              <div
                className="text-[14px] font-semibold tracking-tight"
                style={{ fontFamily: "var(--font-newsreader)", color: "var(--text-1)" }}
              >
                {title}
              </div>
            )}
            {subtitle && (
              <div className="label-mono mt-0.5">{subtitle}</div>
            )}
          </div>
          {tabs && (
            <div className="flex items-center gap-1">
              {tabs.map(t => (
                <button
                  key={t.id}
                  className={`pepy-tab ${activeTab === t.id ? "active" : ""}`}
                  onClick={() => onTabChange?.(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Series chips (toggle) */}
      {showLegend && (
        <div className="px-4 pb-2 flex items-center gap-2 flex-wrap">
          {series.map(s => {
            const isOff = hidden.has(s.id);
            return (
              <button
                key={s.id}
                className={`pepy-series-chip ${isOff ? "off" : ""}`}
                onClick={() => {
                  setHidden(prev => {
                    const next = new Set(prev);
                    if (next.has(s.id)) next.delete(s.id);
                    else next.add(s.id);
                    return next;
                  });
                }}
              >
                <span className="dot" style={{ background: s.color }} />
                {s.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Chart */}
      <div className="relative px-2 pb-2">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full block"
          style={{ height: "auto" }}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHover(null)}
        >
          {/* Grid */}
          {showGrid && yTicks.map((v, i) => (
            <g key={i}>
              <line
                x1={PAD_L}
                x2={W - PAD_R}
                y1={yFor(v)}
                y2={yFor(v)}
                stroke="var(--grid-line)"
                strokeWidth={1}
                strokeDasharray={i === 0 ? "0" : "2,4"}
              />
              <text
                x={PAD_L + 4}
                y={yFor(v) - 4}
                fontSize={9.5}
                fontFamily='"JetBrains Mono", "SF Mono", monospace'
                fill="var(--text-3)"
              >
                {yFormat(v)}
              </text>
            </g>
          ))}

          {/* X ticks */}
          {xTicks.map((t, i) => (
            <text
              key={i}
              x={xFor(t)}
              y={H - 8}
              fontSize={9.5}
              fontFamily='"JetBrains Mono", "SF Mono", monospace'
              fill="var(--text-3)"
              textAnchor="middle"
            >
              {xFormat(t)}
            </text>
          ))}

          {/* Zero line if range crosses 0 */}
          {minV < 0 && maxV > 0 && (
            <line
              x1={PAD_L}
              x2={W - PAD_R}
              y1={yFor(0)}
              y2={yFor(0)}
              stroke="var(--text-4)"
              strokeWidth={1}
            />
          )}

          {/* Area fills (rendered in reverse order so first series is on top) */}
          {areaFill && [...paths].reverse().map(p => (
            <path
              key={`area-${p.id}`}
              d={p.areaD}
              fill={p.color}
              opacity={0.08}
            />
          ))}

          {/* Lines */}
          {paths.map(p => (
            <path
              key={`line-${p.id}`}
              d={p.d}
              fill="none"
              stroke={p.color}
              strokeWidth={1.8}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}

          {/* Hover cursor + dots */}
          {hover && (
            <g pointerEvents="none">
              <line
                x1={hover.x}
                x2={hover.x}
                y1={PAD_T}
                y2={PAD_T + innerH}
                stroke="var(--text-1)"
                strokeWidth={0.6}
                opacity={0.4}
              />
              {hoverValues.map(hv => {
                const y = yFor(hv.v);
                return (
                  <g key={hv.id}>
                    <circle cx={hover.x} cy={y} r={4} fill={hv.color} />
                    <circle cx={hover.x} cy={y} r={4} fill="none" stroke="var(--bg-2)" strokeWidth={1.5} />
                  </g>
                );
              })}
            </g>
          )}
        </svg>

        {/* Hover tooltip (HTML overlay) */}
        {hover && hoverValues.length > 0 && (
          <div
            className="absolute pointer-events-none p-2.5"
            style={{
              background: "var(--bg-3)",
              border: "1px solid var(--rule)",
              borderRadius: 0,
              left: `calc(${(hover.x / W) * 100}% + 8px)`,
              top: 8,
              minWidth: 140,
              transform: hover.x / W > 0.7 ? "translateX(-100%)" : "translateX(0)",
              marginLeft: hover.x / W > 0.7 ? -16 : 0,
            }}
          >
            <div
              className="mb-1.5"
              style={{
                fontSize: "10px",
                fontFamily: 'var(--font-geist-mono)',
                color: "var(--text-3)",
              }}
            >
              {xFormat(hover.ts)}
            </div>
            {hoverValues.map(hv => (
              <div key={hv.id} className="flex items-center justify-between gap-3 mb-0.5" style={{ fontSize: "11px" }}>
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-2 h-2"
                    style={{ background: hv.color, display: "inline-block" }}
                  />
                  <span style={{ color: "var(--text-2)" }}>{hv.label}</span>
                </div>
                <span
                  className="font-semibold"
                  style={{
                    color: "var(--text-1)",
                    fontFamily: 'var(--font-geist-mono)',
                  }}
                >
                  {hv.v.toFixed(hoverDecimals)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
