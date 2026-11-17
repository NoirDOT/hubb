// ─────────────────────────────────────────────────────────────────────────────
// store.ts — minimal shared Zustand store.
//
// The original 400-line QuantForge store was removed when that workspace was
// trimmed. This minimal version keeps only the fields actually consumed by
// the remaining EdgeLog + Quant Macro surfaces (SentimentPanel, OnchainPanel):
//   • selectedSymbol — the symbol currently in focus
//   • alpacaApiKey / alpacaApiSecret — broker creds (read from env elsewhere)
//   • setError — global error sink
// ─────────────────────────────────────────────────────────────────────────────

import { create } from "zustand";

interface AppState {
  selectedSymbol: string;
  alpacaApiKey: string;
  alpacaApiSecret: string;
  error: string | null;
  setSelectedSymbol: (s: string) => void;
  setAlpacaApiKey: (k: string) => void;
  setAlpacaApiSecret: (s: string) => void;
  setError: (e: string | null) => void;
}

export const useAppStore = create<AppState>()((set) => ({
  selectedSymbol: "EURUSD",
  alpacaApiKey: "",
  alpacaApiSecret: "",
  error: null,
  setSelectedSymbol: (s) => set({ selectedSymbol: s }),
  setAlpacaApiKey: (k) => set({ alpacaApiKey: k }),
  setAlpacaApiSecret: (s) => set({ alpacaApiSecret: s }),
  setError: (e) => set({ error: e }),
}));
