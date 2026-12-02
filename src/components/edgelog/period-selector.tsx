"use client";

import { ReactNode } from "react";

interface PeriodSelectorProps {
  value: number;
  onChange: (days: number) => void;
}

const OPTIONS = [
  { days: 7, label: "7D" },
  { days: 14, label: "14D" },
  { days: 30, label: "30D" },
  { days: 90, label: "90D" },
  { days: 180, label: "6M" },
  { days: 0, label: "All" },
];

export function PeriodSelector({ value, onChange }: PeriodSelectorProps) {
  return (
    <div
      className="flex items-center gap-0 p-0"
      style={{
        background: "var(--bg-2)",
        border: "1px solid var(--rule)",
        borderRadius: 0,
      }}
    >
      {OPTIONS.map((opt) => (
        <button
          key={opt.days}
          onClick={() => onChange(opt.days)}
          className="px-3 py-1.5 text-[11px] font-medium transition-colors"
          style={{
            fontFamily: 'var(--font-geist-mono)',
            borderRadius: 0,
            background: value === opt.days ? "var(--bg-3)" : "transparent",
            color: value === opt.days ? "var(--green)" : "var(--text-3)",
            borderBottom: value === opt.days ? "2px solid var(--green)" : "2px solid transparent",
            letterSpacing: "0.04em",
          }}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  icon?: ReactNode;
}

export function PageHeader({ title, subtitle, right, icon }: PageHeaderProps) {
  return (
    <div className="flex items-center justify-between mb-6 flex-wrap gap-4">
      <div className="flex items-center gap-3">
        {icon && (
          <div
            className="w-10 h-10 flex items-center justify-center"
            style={{
              background: "var(--bg-3)",
              border: "1px solid var(--rule)",
              borderRadius: "0.75rem",
              color: "var(--green)",
            }}
          >
            {icon}
          </div>
        )}
        <div>
          <h1
            className="text-[26px] font-medium tracking-tight"
            style={{ fontFamily: "var(--font-playfair), serif", color: "var(--text-1)" }}
          >
            {title}
          </h1>
          {subtitle && (
            <p
              className="text-[11px] mt-0.5"
              style={{
                color: "var(--text-3)",
                fontFamily: 'var(--font-inter), sans-serif',
                letterSpacing: '0.05em',
              }}
            >
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {right && <div className="flex items-center gap-3">{right}</div>}
    </div>
  );
}
