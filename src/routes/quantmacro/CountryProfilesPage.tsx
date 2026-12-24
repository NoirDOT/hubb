"use client";
import { useQuery } from "@tanstack/react-query";
import { Loader2, TrendingUp, TrendingDown, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

interface DirectionState {
  currency: string;
  stance: string;
  inflationTrend: string;
  labourTrend: string;
  changedAt: string;
  evidence: string;
  source: string;
}

interface DirectionStateData {
  states: Record<string, DirectionState>;
}

const stanceColor: Record<string, string> = {
  hawkish: "border-emerald-500/60 text-emerald-700 dark:text-emerald-400",
  neutral: "border-border text-muted-foreground",
  dovish: "border-red-500/60 text-red-700 dark:text-red-400",
};

const stanceBg: Record<string, string> = {
  hawkish: "bg-emerald-500/10",
  neutral: "bg-muted/30",
  dovish: "bg-red-500/10",
};

const stanceIcon: Record<string, React.ReactNode> = {
  hawkish: <TrendingUp size={16} className="text-emerald-600 dark:text-emerald-400" />,
  neutral: <Minus size={16} className="text-muted-foreground" />,
  dovish: <TrendingDown size={16} className="text-red-600 dark:text-red-400" />,
};

export function CountryProfilesPage() {
  const { data, isLoading, error } = useQuery<DirectionStateData>({
    queryKey: ["direction-state"],
    queryFn: async () => {
      const res = await fetch("/api/quant-macro/direction-state");
      if (!res.ok) throw new Error("Failed to fetch direction states");
      return res.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12">
        <Loader2 size={16} className="animate-spin text-muted-foreground" />
        <span className="text-sm text-muted-foreground">Loading country profiles...</span>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
        <p className="text-sm text-foreground mb-2">Failed to load country profiles</p>
      </div>
    );
  }

  const states = Object.values(data.states || {});
  const currencies = ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "CHF", "NZD", "CNY"];

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
        <h1 className="font-serif text-2xl md:text-3xl text-foreground">Country Profiles</h1>
        <p className="text-xs text-muted-foreground mt-1">
          Per-currency direction state from released Direction-setter prints
        </p>
      </div>

      {states.length === 0 && (
        <div className="border border-border bg-card p-6 text-center text-sm text-muted-foreground">
          No direction states stored yet. Run the 15m job after a high-impact release.
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {currencies.map((ccy) => {
          const st = states.find((s) => s.currency === ccy);
          if (!st) {
            return (
              <div key={ccy} className="border bg-card p-5 opacity-50">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-serif text-lg font-bold text-foreground">{ccy}</h3>
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground">No data</span>
                </div>
                <p className="text-sm text-muted-foreground">No direction state yet.</p>
              </div>
            );
          }
          return (
            <div key={ccy} className={cn("border bg-card p-5", stanceBg[st.stance])}>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <h3 className="font-serif text-lg font-bold text-foreground">{ccy}</h3>
                  {stanceIcon[st.stance]}
                </div>
                <span className={cn("text-[10px] uppercase tracking-wider px-1.5 py-0.5 border bg-background", stanceColor[st.stance])}>
                  {st.stance}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 mb-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Inflation</div>
                  <div className="text-sm text-foreground">{st.inflationTrend}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-0.5">Labour</div>
                  <div className="text-sm text-foreground">{st.labourTrend}</div>
                </div>
              </div>

              <div className="text-xs text-muted-foreground mb-2">
                <span className="font-medium">Evidence:</span> {st.evidence}
              </div>

              <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                <span>Source: {st.source}</span>
                <span>Changed: {new Date(st.changedAt).toISOString().slice(0, 16)} UTC</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default CountryProfilesPage;
