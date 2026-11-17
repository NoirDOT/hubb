"use client";

// ═══════════════════════════════════════════════════════════════════════════
// CommandBar — fake terminal prompt + keyboard-first chrome bar
// ═══════════════════════════════════════════════════════════════════════════
// Renders `quant@hub:~$` (emerald prompt) + a free-text input + `GO ⏎` kbd
// badge. The input has best-effort command parsing — it's not a real shell,
// but it sets the terminal tone and routes a few common commands:
//
//   run macro            → onRunMacro()
//   explain {PAIR} 15m   → onJumpToExplain(pair)
//   jump {TICKER}        → onJumpToExplain(ticker)  (alias for explain)
//   brief week           → onBriefWeek()
//   anything else        → just clear the input
//
// Theme: same cream strip as TapeTicker — `hsl(36 30% 88%)` background.
// Font: JetBrains Mono, 12px.
// ═══════════════════════════════════════════════════════════════════════════

import { useState } from "react";

export interface CommandBarHandlers {
  /** Fire the macro pipeline (same as RunConsole's macro button). */
  onRunMacro: () => void;
  /** Scroll to / focus the Explain Move panel with a pre-filled pair. */
  onJumpToExplain: (symbol: string) => void;
  /** Trigger the AI Briefing pipeline (weekly lens). */
  onBriefWeek?: () => void;
}

export function CommandBar(handlers: CommandBarHandlers) {
  const [cmd, setCmd] = useState("");

  const handleSubmit = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    const c = cmd.toLowerCase().trim();
    if (!c) return;

    if (c.startsWith("run macro") || c === "macro" || c === "rm") {
      handlers.onRunMacro();
    } else if (c.startsWith("explain") || c.startsWith("jump")) {
      // Parse "explain XAUUSD 15m" or "jump GER40" → first token after the
      // command verb, uppercased. Strips trailing punctuation.
      const m = c.match(/(?:explain|jump)\s+([a-z0-9/]+)/i);
      if (m) handlers.onJumpToExplain(m[1].toUpperCase());
    } else if (c.startsWith("brief")) {
      handlers.onBriefWeek?.();
    }
    setCmd("");
  };

  return (
    <div
      className="flex items-center gap-2.5 px-5 py-2 border-b border-[var(--rule)] bg-[hsl(36_30%_88%)]"
      role="searchbox"
      aria-label="Quant command bar"
    >
      <span
        className="text-[11px] whitespace-nowrap"
        style={{
          fontFamily: "var(--font-geist-mono), monospace",
          color: "var(--stem)",
          fontWeight: 600,
          letterSpacing: "0.04em",
        }}
        aria-hidden
      >
        quant@hub:~$
      </span>
      <input
        type="text"
        value={cmd}
        onChange={(e) => setCmd(e.target.value)}
        onKeyDown={handleSubmit}
        placeholder="explain XAUUSD 15m · run macro · jump GER40 · brief week …"
        className="flex-1 bg-transparent border-0 outline-none text-[12px] tracking-wider placeholder:opacity-60"
        style={{
          fontFamily: "var(--font-geist-mono), monospace",
          color: "var(--ink)",
          caretColor: "var(--stem)",
        }}
        aria-label="Command"
        spellCheck={false}
        autoComplete="off"
      />
      <kbd
        className="text-[9.5px] border border-[var(--rule)] rounded px-2 py-1"
        style={{
          fontFamily: "var(--font-geist-mono), monospace",
          color: "var(--copper)",
          letterSpacing: "0.08em",
          background: "var(--paper)",
        }}
      >
        GO ⏎
      </kbd>
    </div>
  );
}

export default CommandBar;
