#!/usr/bin/env python3
"""
Workspace-wide sweep: convert shadcn/ui utility classes & hardcoded colors
to pepy design system tokens.

Operates on a list of files passed as CLI args. Idempotent: re-running on an
already-swept file is a no-op.

Strategy:
  1. Replace compound patterns first (e.g. "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30" → "bg-[var(--stem)]/10 text-[var(--stem)] border-[var(--stem)]/30").
  2. Replace opacity-bearing tokens (e.g. "bg-muted/60" → "bg-[var(--paper-2)]/60") BEFORE bare tokens (e.g. "bg-muted") to avoid the bare replacement leaking into the opacity variants.
  3. Replace "bg-muted-foreground" before "bg-muted" so the bare replacement doesn't strip the "-foreground" suffix.
  4. Replace standalone tokens last via word-boundary regex.
"""
import re
import sys
from pathlib import Path

# ─────────────────────────────────────────────────────────────────────────────
# 1. Compound patterns — order matters; first match wins.
#    Each tuple is (regex, replacement). Use \b to avoid partial matches.
# ─────────────────────────────────────────────────────────────────────────────
COMPOUND = [
    # Regime pill styles (long-form dark: variants)
    (r'bg-amber-500/12\s+text-amber-700\s+dark:text-amber-400\s+border-amber-500/30',
     'bg-[var(--copper)]/10 text-[var(--copper)] border-[var(--copper)]/30'),
    (r'bg-emerald-500/12\s+text-emerald-700\s+dark:text-emerald-400\s+border-emerald-500/30',
     'bg-[var(--stem)]/10 text-[var(--stem)] border-[var(--stem)]/30'),
    (r'bg-emerald-500/15\s+text-emerald-700\s+dark:text-emerald-400',
     'bg-[var(--stem)]/15 text-[var(--stem)]'),
    (r'bg-amber-500/15\s+text-amber-700\s+dark:text-amber-400',
     'bg-[var(--copper)]/15 text-[var(--copper)]'),
    (r'bg-amber-500/20\s+text-amber-700\s+dark:text-amber-400',
     'bg-[var(--copper)]/20 text-[var(--copper)]'),
    (r'bg-emerald-500/15\s+text-emerald-700\s+dark:text-emerald-400',
     'bg-[var(--stem)]/15 text-[var(--stem)]'),
    (r'text-emerald-600\s+dark:text-emerald-400\s+border-emerald-500/40',
     'text-[var(--stem)] border-[var(--stem)]/40'),
    (r'text-amber-600\s+dark:text-amber-400',
     'text-[var(--copper)]'),
    (r'text-emerald-600\s+dark:text-emerald-400',
     'text-[var(--profit)]'),
    (r'text-emerald-700\s+dark:text-emerald-400',
     'text-[var(--profit)]'),
    (r'text-amber-700\s+dark:text-amber-400',
     'text-[var(--copper)]'),
    (r'bg-emerald-500/10\s+text-emerald-600',
     'bg-[var(--profit)]/10 text-[var(--profit)]'),
    (r'bg-amber-500/10\s+text-amber-600',
     'bg-[var(--copper)]/10 text-[var(--copper)]'),
    (r'bg-blue-500/10\s+text-blue-600',
     'bg-[var(--blue)]/10 text-[var(--blue)]'),
    (r'bg-rose-500/10\s+text-rose-600',
     'bg-[var(--loss)]/10 text-[var(--loss)]'),
    (r'bg-purple-500/10\s+text-purple-600',
     'bg-[var(--purple)]/10 text-[var(--purple)]'),
    (r'border-emerald-500/40\s+bg-emerald-500/5',
     'border-[var(--stem)]/40 bg-[var(--stem)]/5'),
    (r'border-destructive/40\s+bg-destructive/5',
     'border-[var(--loss)]/40 bg-[var(--loss)]/5'),
    (r'text-destructive\s+border-destructive/40',
     'text-[var(--loss)] border-[var(--loss)]/40'),
    (r'bg-destructive/12\s+text-destructive\s+border-destructive/30',
     'bg-[var(--loss)]/12 text-[var(--loss)] border-[var(--loss)]/30'),
]

# ─────────────────────────────────────────────────────────────────────────────
# 2. Single-token patterns. Word-boundary regex (\b) prevents partial matches.
#    Note: \b doesn't trigger between "-" and "5" so "bg-emerald-500" stays
#    matched as a whole; we just need to handle the prefix carefully so we
#    don't accidentally shorten "bg-muted-foreground" via the "bg-muted" rule.
# ─────────────────────────────────────────────────────────────────────────────
SINGLE = [
    # Order matters: handle -foreground variants first.
    (r'\bbg-muted-foreground\b', 'bg-[var(--ink-2)]'),
    (r'\btext-muted-foreground\b', 'text-[var(--ink-2)]'),
    (r'\bbg-card-foreground\b', 'bg-[var(--ink)]'),
    (r'\btext-card-foreground\b', 'text-[var(--ink)]'),
    (r'\bbg-popover-foreground\b', 'bg-[var(--ink)]'),
    (r'\btext-popover-foreground\b', 'text-[var(--ink)]'),
    (r'\btext-primary-foreground\b', 'text-[var(--paper)]'),
    (r'\bbg-primary-foreground\b', 'bg-[var(--paper)]'),
    (r'\bborder-primary-foreground\b', 'border-[var(--paper)]'),
    (r'\bhover:text-primary-foreground\b', 'hover:text-[var(--paper)]'),
    (r'\bhover:bg-primary-foreground\b', 'hover:bg-[var(--paper)]'),

    # Now bare shadcn tokens — safe because the -foreground variants above are gone.
    (r'\bbg-muted\b', 'bg-[var(--paper-2)]'),
    (r'\bbg-muted/', 'bg-[var(--paper-2)]/'),
    (r'\bbg-card\b', 'bg-[var(--paper)]'),
    (r'\bbg-card/', 'bg-[var(--paper)]/'),
    (r'\bbg-popover\b', 'bg-[var(--paper)]'),
    (r'\bbg-popover/', 'bg-[var(--paper)]/'),
    (r'\btext-muted\b', 'text-[var(--ink-2)]'),
    (r'\btext-muted/', 'text-[var(--ink-2)]/'),
    (r'\bborder-border\b', 'border-[var(--rule)]'),
    (r'\bborder-border/', 'border-[var(--rule)]/'),
    (r'\bborder-input\b', 'border-[var(--rule)]'),
    (r'\btext-foreground\b', 'text-[var(--ink)]'),
    (r'\btext-foreground/', 'text-[var(--ink)]/'),
    (r'\btext-card\b', 'text-[var(--paper)]'),
    (r'\bbg-foreground\b', 'bg-[var(--ink)]'),
    (r'\bbg-foreground/', 'bg-[var(--ink)]/'),
    (r'\bbg-background\b', 'bg-[var(--paper)]'),
    (r'\btext-background\b', 'text-[var(--paper)]'),
    (r'\bbg-secondary\b', 'bg-[var(--paper-2)]'),
    (r'\btext-secondary\b', 'text-[var(--ink-2)]'),
    (r'\bbg-secondary-foreground\b', 'bg-[var(--ink)]'),
    (r'\btext-secondary-foreground\b', 'text-[var(--ink)]'),
    (r'\bbg-accent\b', 'bg-[var(--paper-2)]'),
    (r'\btext-accent\b', 'text-[var(--ink-2)]'),
    (r'\bbg-accent-foreground\b', 'bg-[var(--ink)]'),
    (r'\btext-accent-foreground\b', 'text-[var(--ink)]'),

    # Primary / destructive tokens — last among shadcn tokens.
    (r'\btext-primary\b', 'text-[var(--stem)]'),
    (r'\btext-primary/', 'text-[var(--stem)]/'),
    (r'\bbg-primary\b', 'bg-[var(--stem)]'),
    (r'\bbg-primary/', 'bg-[var(--stem)]/'),
    (r'\bborder-primary\b', 'border-[var(--stem)]'),
    (r'\bborder-primary/', 'border-[var(--stem)]/'),
    (r'\bhover:text-primary\b', 'hover:text-[var(--stem)]'),
    (r'\bhover:bg-primary\b', 'hover:bg-[var(--stem)]'),
    (r'\bhover:border-primary\b', 'hover:border-[var(--stem)]'),
    (r'\bhover:text-primary/', 'hover:text-[var(--stem)]/'),
    (r'\bhover:bg-primary/', 'hover:bg-[var(--stem)]/'),
    (r'\bhover:border-primary/', 'hover:border-[var(--stem)]/'),
    (r'\btext-destructive\b', 'text-[var(--loss)]'),
    (r'\btext-destructive/', 'text-[var(--loss)]/'),
    (r'\bbg-destructive\b', 'bg-[var(--loss)]'),
    (r'\bbg-destructive/', 'bg-[var(--loss)]/'),
    (r'\bborder-destructive\b', 'border-[var(--loss)]'),
    (r'\bborder-destructive/', 'border-[var(--loss)]/'),
    (r'\bhover:text-destructive\b', 'hover:text-[var(--loss)]'),
    (r'\bhover:bg-destructive\b', 'hover:bg-[var(--loss)]'),
    (r'\bhover:border-destructive\b', 'hover:border-[var(--loss)]'),
    (r'\bfocus-visible:ring-destructive\b', 'focus-visible:ring-[var(--loss)]'),

    # Hardcoded Tailwind colors → pepy tokens (single color tokens).
    # Emerald family: 400/500 = stem (accent), 600/700 = profit (positive number).
    (r'\btext-emerald-400\b', 'text-[var(--stem)]'),
    (r'\btext-emerald-500\b', 'text-[var(--stem)]'),
    (r'\btext-emerald-600\b', 'text-[var(--profit)]'),
    (r'\btext-emerald-700\b', 'text-[var(--profit)]'),
    (r'\bbg-emerald-500\b', 'bg-[var(--profit)]'),
    (r'\bbg-emerald-400\b', 'bg-[var(--profit)]'),
    (r'\bbg-emerald-600\b', 'bg-[var(--profit)]'),
    (r'\bborder-emerald-500\b', 'border-[var(--stem)]'),
    (r'\bborder-emerald-400\b', 'border-[var(--stem)]'),
    (r'\bborder-l-emerald-500\b', 'border-l-[var(--profit)]'),
    (r'\bborder-l-emerald-400\b', 'border-l-[var(--profit)]'),
    # Amber/copper family.
    (r'\btext-amber-400\b', 'text-[var(--copper)]'),
    (r'\btext-amber-500\b', 'text-[var(--copper)]'),
    (r'\btext-amber-600\b', 'text-[var(--copper)]'),
    (r'\btext-amber-700\b', 'text-[var(--copper)]'),
    (r'\bbg-amber-500\b', 'bg-[var(--copper)]'),
    (r'\bbg-amber-400\b', 'bg-[var(--copper)]'),
    (r'\bbg-amber-600\b', 'bg-[var(--copper)]'),
    (r'\bborder-amber-500\b', 'border-[var(--copper)]'),
    (r'\bborder-amber-400\b', 'border-[var(--copper)]'),
    (r'\bborder-l-amber-500\b', 'border-l-[var(--copper)]'),
    (r'\bborder-l-amber-400\b', 'border-l-[var(--copper)]'),
    # Red/loss family.
    (r'\btext-red-400\b', 'text-[var(--loss)]'),
    (r'\btext-red-500\b', 'text-[var(--loss)]'),
    (r'\btext-red-600\b', 'text-[var(--loss)]'),
    (r'\btext-red-700\b', 'text-[var(--loss)]'),
    (r'\bbg-red-500\b', 'bg-[var(--loss)]'),
    (r'\bbg-red-400\b', 'bg-[var(--loss)]'),
    (r'\bbg-red-600\b', 'bg-[var(--loss)]'),
    (r'\bborder-red-500\b', 'border-[var(--loss)]'),
    (r'\bborder-l-red-500\b', 'border-l-[var(--loss)]'),
    (r'\bborder-l-red-400\b', 'border-l-[var(--loss)]'),
    # Rose family → loss.
    (r'\btext-rose-300\b', 'text-[var(--loss)]'),
    (r'\btext-rose-400\b', 'text-[var(--loss)]'),
    (r'\btext-rose-500\b', 'text-[var(--loss)]'),
    (r'\btext-rose-600\b', 'text-[var(--loss)]'),
    (r'\btext-rose-700\b', 'text-[var(--loss)]'),
    (r'\btext-rose-800\b', 'text-[var(--loss)]'),
    (r'\btext-rose-900\b', 'text-[var(--loss)]'),
    (r'\bbg-rose-50\b', 'bg-[var(--loss)]/10'),
    (r'\bbg-rose-100\b', 'bg-[var(--loss)]/15'),
    (r'\bbg-rose-200\b', 'bg-[var(--loss)]/20'),
    (r'\bbg-rose-500\b', 'bg-[var(--loss)]'),
    (r'\bbg-rose-600\b', 'bg-[var(--loss)]'),
    (r'\bbg-rose-400\b', 'bg-[var(--loss)]'),
    (r'\bbg-rose-950\b', 'bg-[var(--loss)]/30'),
    (r'\bborder-rose-500\b', 'border-[var(--loss)]'),
    (r'\bborder-l-rose-500\b', 'border-l-[var(--loss)]'),
    (r'\bdark:bg-rose-950/30\b', 'dark:bg-[var(--loss)]/20'),
    # Blue accent family.
    (r'\btext-blue-300\b', 'text-[var(--blue)]'),
    (r'\btext-blue-400\b', 'text-[var(--blue)]'),
    (r'\btext-blue-500\b', 'text-[var(--blue)]'),
    (r'\btext-blue-600\b', 'text-[var(--blue)]'),
    (r'\btext-blue-700\b', 'text-[var(--blue)]'),
    (r'\btext-blue-800\b', 'text-[var(--blue)]'),
    (r'\btext-blue-900\b', 'text-[var(--blue)]'),
    (r'\btext-blue-100\b', 'text-[var(--paper)]'),
    (r'\bbg-blue-50\b', 'bg-[var(--blue)]/10'),
    (r'\bbg-blue-100\b', 'bg-[var(--blue)]/15'),
    (r'\bbg-blue-200\b', 'bg-[var(--blue)]/20'),
    (r'\bbg-blue-500\b', 'bg-[var(--blue)]'),
    (r'\bbg-blue-400\b', 'bg-[var(--blue)]'),
    (r'\bbg-blue-600\b', 'bg-[var(--blue)]'),
    (r'\bbg-blue-900\b', 'bg-[var(--blue)]/40'),
    (r'\bbg-blue-950\b', 'bg-[var(--blue)]/30'),
    (r'\bborder-blue-500\b', 'border-[var(--blue)]'),
    (r'\bdark:bg-blue-900\b', 'dark:bg-[var(--blue)]/30'),
    (r'\bdark:bg-blue-950\b', 'dark:bg-[var(--blue)]/20'),
    (r'\bdark:text-blue-100\b', 'dark:text-[var(--paper)]'),
    (r'\bdark:text-blue-300\b', 'dark:text-[var(--blue)]'),
    # Purple accent family.
    (r'\btext-purple-300\b', 'text-[var(--purple)]'),
    (r'\btext-purple-400\b', 'text-[var(--purple)]'),
    (r'\btext-purple-500\b', 'text-[var(--purple)]'),
    (r'\btext-purple-600\b', 'text-[var(--purple)]'),
    (r'\btext-purple-700\b', 'text-[var(--purple)]'),
    (r'\btext-purple-800\b', 'text-[var(--purple)]'),
    (r'\btext-purple-900\b', 'text-[var(--purple)]'),
    (r'\bbg-purple-50\b', 'bg-[var(--purple)]/10'),
    (r'\bbg-purple-100\b', 'bg-[var(--purple)]/15'),
    (r'\bbg-purple-500\b', 'bg-[var(--purple)]'),
    (r'\bbg-purple-400\b', 'bg-[var(--purple)]'),
    (r'\bbg-purple-900\b', 'bg-[var(--purple)]/30'),
    (r'\bbg-purple-950\b', 'bg-[var(--purple)]/20'),
    (r'\bborder-purple-500\b', 'border-[var(--purple)]'),
    # Emerald soft bg variants.
    (r'\bbg-emerald-50\b', 'bg-[var(--profit)]/10'),
    (r'\bbg-emerald-100\b', 'bg-[var(--profit)]/15'),
    (r'\bbg-emerald-900\b', 'bg-[var(--profit)]/30'),
    (r'\bbg-emerald-950\b', 'bg-[var(--profit)]/20'),
    (r'\bdark:bg-emerald-950/30\b', 'dark:bg-[var(--profit)]/20'),
    (r'\btext-emerald-100\b', 'text-[var(--paper)]'),
    (r'\btext-emerald-300\b', 'text-[var(--stem)]'),
    (r'\btext-emerald-800\b', 'text-[var(--profit)]'),
    (r'\btext-emerald-900\b', 'text-[var(--profit)]'),
    # Amber/copper soft bg variants.
    (r'\bbg-amber-50\b', 'bg-[var(--copper)]/10'),
    (r'\bbg-amber-100\b', 'bg-[var(--copper)]/15'),
    (r'\bbg-amber-200\b', 'bg-[var(--copper)]/20'),
    (r'\bbg-amber-900\b', 'bg-[var(--copper)]/30'),
    (r'\bbg-amber-950\b', 'bg-[var(--copper)]/20'),
    (r'\bdark:bg-amber-950/30\b', 'dark:bg-[var(--copper)]/20'),
    (r'\btext-amber-100\b', 'text-[var(--paper)]'),
    (r'\btext-amber-200\b', 'text-[var(--paper)]'),
    (r'\btext-amber-300\b', 'text-[var(--copper)]'),
    (r'\btext-amber-800\b', 'text-[var(--copper)]'),
    (r'\btext-amber-900\b', 'text-[var(--copper)]'),
    (r'\bdark:text-amber-200\b', 'dark:text-[var(--copper)]'),
    (r'\bdark:text-amber-300\b', 'dark:text-[var(--copper)]'),
    (r'\bdark:text-amber-400\b', 'dark:text-[var(--copper)]'),
    # Red/loss soft bg variants.
    (r'\bbg-red-50\b', 'bg-[var(--loss)]/10'),
    (r'\bbg-red-100\b', 'bg-[var(--loss)]/15'),
    (r'\bbg-red-200\b', 'bg-[var(--loss)]/20'),
    (r'\bbg-red-900\b', 'bg-[var(--loss)]/30'),
    (r'\bbg-red-950\b', 'bg-[var(--loss)]/20'),
    (r'\bdark:bg-red-950/30\b', 'dark:bg-[var(--loss)]/20'),
    (r'\btext-red-100\b', 'text-[var(--paper)]'),
    (r'\btext-red-300\b', 'text-[var(--loss)]'),
    (r'\btext-red-800\b', 'text-[var(--loss)]'),
    (r'\btext-red-900\b', 'text-[var(--loss)]'),
    # Bare Tailwind v4 color names (e.g. text-emerald, border-blue) — these
    # resolve via @theme inline mapping in globals.css to the shadcn token
    # colors, but the user wants explicit pepy tokens. Order matters:
    # apply AFTER the suffixed variants above so we don't shadow them.
    (r'\btext-emerald(?![\w-])', 'text-[var(--stem)]'),
    (r'\bbg-emerald(?![\w-])', 'bg-[var(--stem)]'),
    (r'\bborder-emerald(?![\w-])', 'border-[var(--stem)]'),
    (r'\btext-amber(?![\w-])', 'text-[var(--copper)]'),
    (r'\bbg-amber(?![\w-])', 'bg-[var(--copper)]'),
    (r'\bborder-amber(?![\w-])', 'border-[var(--copper)]'),
    (r'\btext-red(?![\w-])', 'text-[var(--loss)]'),
    (r'\bbg-red(?![\w-])', 'bg-[var(--loss)]'),
    (r'\bborder-red(?![\w-])', 'border-[var(--loss)]'),
    (r'\btext-rose(?![\w-])', 'text-[var(--loss)]'),
    (r'\bbg-rose(?![\w-])', 'bg-[var(--loss)]'),
    (r'\bborder-rose(?![\w-])', 'border-[var(--loss)]'),
    (r'\btext-blue(?![\w-])', 'text-[var(--blue)]'),
    (r'\bbg-blue(?![\w-])', 'bg-[var(--blue)]'),
    (r'\bborder-blue(?![\w-])', 'border-[var(--blue)]'),
    (r'\btext-purple(?![\w-])', 'text-[var(--purple)]'),
    (r'\bbg-purple(?![\w-])', 'bg-[var(--purple)]'),
    (r'\bborder-purple(?![\w-])', 'border-[var(--purple)]'),
    (r'\btext-lime(?![\w-])', 'text-[var(--stem)]'),
    (r'\bbg-lime(?![\w-])', 'bg-[var(--stem)]'),
    (r'\bborder-lime(?![\w-])', 'border-[var(--stem)]'),

    # Lime → stem (BULL_LEAN).
    (r'\btext-lime-400\b', 'text-[var(--stem)]'),
    (r'\btext-lime-500\b', 'text-[var(--stem)]'),
    (r'\bborder-l-lime-500\b', 'border-l-[var(--stem)]'),
    # Gray/zinc/slate (muted neutrals) → ink-2.
    (r'\btext-gray-200\b', 'text-[var(--ink)]'),
    (r'\btext-gray-300\b', 'text-[var(--ink)]'),
    (r'\btext-gray-400\b', 'text-[var(--ink-2)]'),
    (r'\btext-gray-500\b', 'text-[var(--ink-2)]'),
    (r'\btext-gray-600\b', 'text-[var(--ink-2)]'),
    (r'\btext-gray-700\b', 'text-[var(--ink-2)]'),
    (r'\btext-zinc-400\b', 'text-[var(--ink-2)]'),
    (r'\btext-zinc-500\b', 'text-[var(--ink-2)]'),
    (r'\btext-zinc-600\b', 'text-[var(--ink-2)]'),
    (r'\btext-slate-400\b', 'text-[var(--ink-2)]'),
    (r'\btext-slate-500\b', 'text-[var(--ink-2)]'),
    (r'\btext-slate-600\b', 'text-[var(--ink-2)]'),
    (r'\btext-slate-300\b', 'text-[var(--ink)]'),
    # White / black on dark backgrounds → ink / paper.
    (r'\btext-white\b', 'text-[var(--ink)]'),
    (r'\bbg-white\b', 'bg-[var(--paper)]'),
    (r'\bbg-white/', 'bg-[var(--paper)]/'),
    (r'\bborder-white\b', 'border-[var(--rule)]'),
    (r'\bborder-white/', 'border-[var(--rule)]/'),

    # Hex colors → tokens. (Only safe inside className/style strings; we
    # accept the risk of false positives in chart color constants etc.)
    # NOTE: hex subs are skipped for .ts files (see main() guard) because
    # Python/TradingView chart color constants like { grid: "#e0e0e0" }
    # would break if turned into CSS vars.
    (r'#1c1a16\b', 'var(--paper)'),
    (r'#1C1A16\b', 'var(--paper)'),
    (r'#2a2720\b', 'var(--paper-2)'),
    (r'#2A2720\b', 'var(--paper-2)'),
    (r'#0C0D10\b', 'var(--paper)'),
    (r'#0c0d10\b', 'var(--paper)'),
    (r'#0E0E13\b', 'var(--paper)'),
    (r'#0e0e13\b', 'var(--paper)'),
    (r'#e0e0e0\b', 'var(--ink)'),
    (r'#E0E0E0\b', 'var(--ink)'),
    (r'#ffffff\b', 'var(--paper)'),
    (r'#FFFFFF\b', 'var(--paper)'),

    # Georgia serif → newsreader alias.
    (r'Georgia,\s*serif', 'var(--font-newsreader)'),

    # hsl(var(--xxx)) → var(--xxx) (pepy tokens are already raw values).
    (r'hsl\(var\(--primary\)\)', 'var(--stem)'),
    (r'hsl\(var\(--primary-foreground\)\)', 'var(--paper)'),
    (r'hsl\(var\(--destructive\)\)', 'var(--loss)'),
    (r'hsl\(var\(--foreground\)\)', 'var(--ink)'),
    (r'hsl\(var\(--background\)\)', 'var(--paper)'),
    (r'hsl\(var\(--card\)\)', 'var(--paper)'),
    (r'hsl\(var\(--card-foreground\)\)', 'var(--ink)'),
    (r'hsl\(var\(--muted\)\)', 'var(--paper-2)'),
    (r'hsl\(var\(--muted-foreground\)\)', 'var(--ink-2)'),
    (r'hsl\(var\(--border\)\)', 'var(--rule)'),
    (r'hsl\(var\(--input\)\)', 'var(--rule)'),
    (r'hsl\(var\(--accent\)\)', 'var(--paper-2)'),
    (r'hsl\(var\(--accent-foreground\)\)', 'var(--ink)'),
    (r'hsl\(var\(--secondary\)\)', 'var(--paper-2)'),
    (r'hsl\(var\(--secondary-foreground\)\)', 'var(--ink)'),
    (r'hsl\(var\(--popover\)\)', 'var(--paper)'),
    (r'hsl\(var\(--popover-foreground\)\)', 'var(--ink)'),
    (r'hsl\(var\(--ring\)\)', 'var(--stem)'),

    # font-sans on visible text — remove (body inherits Inter via globals).
    # We can't surgically detect headings, so we drop the class. Headings in
    # the swept files already use `font-serif`.
    (r'\bfont-sans\b', ''),
]


def sweep_file(path: Path) -> tuple[int, int]:
    """Return (lines_changed, total_replacements)."""
    src = path.read_text(encoding='utf-8')
    original = src
    total = 0
    is_ts = path.suffix == '.ts'
    for pattern, repl in COMPOUND:
        src, n = re.subn(pattern, repl, src)
        total += n
    for pattern, repl in SINGLE:
        # Skip hex-color subs for .ts files — they're often chart color
        # constants that won't work with CSS vars.
        if is_ts and pattern.startswith('#'):
            continue
        src, n = re.subn(pattern, repl, src)
        total += n
    # Trim trailing spaces on each line (artifacts from removing `font-sans`
    # at end-of-class, etc). Do NOT collapse multiple leading spaces — that
    # would destroy JSX/Python indentation.
    src = '\n'.join(line.rstrip() for line in src.split('\n'))
    if src != original:
        path.write_text(src, encoding='utf-8')
    lines_changed = sum(1 for o, n in zip(original.split('\n'), src.split('\n')) if o != n)
    return lines_changed, total


def main():
    if len(sys.argv) < 2:
        print("usage: sweep_pepy.py FILE [FILE ...]", file=sys.stderr)
        sys.exit(1)
    grand_total = 0
    files_changed = 0
    for arg in sys.argv[1:]:
        p = Path(arg)
        if not p.exists():
            print(f"  SKIP {arg} (not found)")
            continue
        lines, n = sweep_file(p)
        grand_total += n
        if n > 0:
            files_changed += 1
            print(f"  {arg}: {n} replacements across {lines} lines")
        else:
            print(f"  {arg}: clean (no changes)")
    print(f"\nTotal: {grand_total} replacements across {files_changed} files")


if __name__ == '__main__':
    main()
