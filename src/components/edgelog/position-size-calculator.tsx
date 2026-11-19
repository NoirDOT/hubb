"use client";

import { useState } from "react";
import { Calculator } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { detectInstrument } from "@/lib/edgelog/compute";

// Position Size Calculator — instrument-aware.
// Enter balance, risk %, entry, SL → computes exact lot size.
export function PositionSizeCalculator() {
  const [balance, setBalance] = useState("10000");
  const [riskPct, setRiskPct] = useState("1");
  const [symbol, setSymbol] = useState("EURUSD");
  const [entry, setEntry] = useState("");
  const [sl, setSl] = useState("");

  const bal = parseFloat(balance) || 0;
  const risk = parseFloat(riskPct) || 0;
  const e = parseFloat(entry);
  const s = parseFloat(sl);

  let result: { lots: number; riskAmount: number; pipValue: number; label: string } | null = null;
  if (bal > 0 && risk > 0 && isFinite(e) && isFinite(s) && e !== s) {
    const meta = detectInstrument(symbol);
    const riskAmount = bal * (risk / 100);
    const dist = Math.abs(e - s);
    if (meta.kind === "metal") {
      // Gold: 1 lot = 100 oz. $/lot per $1 move = 100. So lots = riskAmount / (dist * 100)
      const lots = riskAmount / (dist * 100);
      result = { lots, riskAmount, pipValue: 100, label: meta.label };
    } else {
      const pips = dist / meta.pipSize;
      const lots = riskAmount / (pips * meta.pipValuePerLot);
      result = { lots, riskAmount, pipValue: meta.pipValuePerLot, label: meta.label };
    }
  }

  return (
    <div className="edgelog-card p-4">
      <div className="flex items-center gap-2 mb-3">
        <Calculator className="w-4 h-4 text-[var(--green)]" />
        <h3 className="text-sm font-semibold text-[var(--text-1)]">Position Size Calculator</h3>
      </div>
      <div className="grid grid-cols-2 gap-3 mb-3">
        <div>
          <Label className="text-[11px] text-[var(--text-3)]">Account balance ($)</Label>
          <Input value={balance} onChange={e => setBalance(e.target.value)} type="number"
            className="bg-[var(--bg-3)] text-[12px] font-mono h-8" />
        </div>
        <div>
          <Label className="text-[11px] text-[var(--text-3)]">Risk per trade (%)</Label>
          <Input value={riskPct} onChange={e => setRiskPct(e.target.value)} type="number" step="0.1"
            className="bg-[var(--bg-3)] text-[12px] font-mono h-8" />
        </div>
        <div>
          <Label className="text-[11px] text-[var(--text-3)]">Symbol</Label>
          <Input value={symbol} onChange={e => setSymbol(e.target.value.toUpperCase())}
            className="bg-[var(--bg-3)] text-[12px] font-mono h-8" />
        </div>
        <div></div>
        <div>
          <Label className="text-[11px] text-[var(--text-3)]">Entry price</Label>
          <Input value={entry} onChange={e => setEntry(e.target.value)} type="number" step="0.00001"
            className="bg-[var(--bg-3)] text-[12px] font-mono h-8" />
        </div>
        <div>
          <Label className="text-[11px] text-[var(--text-3)]">Stop loss</Label>
          <Input value={sl} onChange={e => setSl(e.target.value)} type="number" step="0.00001"
            className="bg-[var(--bg-3)] text-[12px] font-mono h-8" />
        </div>
      </div>
      {result && (
        <div className="bg-[var(--bg-3)] p-3 border border-[var(--rule)]">
          <div className="grid grid-cols-2 gap-2 text-[12px] font-mono">
            <div>
              <span className="text-[var(--text-3)] text-[10px] uppercase">Lot size</span>
              <p className="text-[var(--green)] text-[16px] font-bold">{result.lots.toFixed(2)}</p>
            </div>
            <div>
              <span className="text-[var(--text-3)] text-[10px] uppercase">$ at risk</span>
              <p className="text-[var(--text-1)] text-[16px] font-bold">${result.riskAmount.toFixed(2)}</p>
            </div>
            <div>
              <span className="text-[var(--text-3)] text-[10px] uppercase">Pip value/lot</span>
              <p className="text-[var(--text-2)]">${result.pipValue.toFixed(2)}</p>
            </div>
            <div>
              <span className="text-[var(--text-3)] text-[10px] uppercase">Unit</span>
              <p className="text-[var(--text-2)]">{result.label}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
