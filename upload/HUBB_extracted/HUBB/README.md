# Quant Hub — Patch (PlayTicket + 3 Sidebar Fixes)

This patch contains 5 files — the PlayTicket redesign + the original
MarketOutlook wiring + 3 Hub sidebar fixes requested by the user.

## What's in here (5 files)

### 1. `src/routes/hub/PlayTicket.tsx` (NEW)
The redesigned quant-macro setup card with instrument-aware price ladder
(2-decimal gold with "pts", 5-decimal forex with "pips", 3-decimal JPY),
spatial bar (red risk zone + green reward zone + entry tick), compact R:R
stat strip, and Track-as-paper CTA.

### 2. `src/routes/hub/MarketOutlook.tsx` (MODIFIED)
Your original 2686-line MarketOutlook with ONE change: the PotentialPlays
card JSX is replaced with a `<PlayTicket>` call. Everything else untouched.

### 3. `src/routes/HubPage.tsx` (MODIFIED)
Three changes:
- **Sidebar reordered**: RunConsole → MajorNews → Expectations → StudyGuide → NotificationSidebar (Data Checks LAST, not 2nd)
- **StudyGuidePage import + routing**: section "study-guide" renders the full StudyGuidePage
- **MacroInsightsStudyGuide**: now receives `onNavigate` prop

### 4. `src/routes/hub/MacroInsightsStudyGuide.tsx` (MODIFIED)
Two fixes:
- **Dark mode fixed**: replaced `bg-[hsl(152_55%_95%)]` (hardcoded light green that stayed white in dark mode) with `bg-[var(--paper-2)]` (dark-mode-aware token)
- **Added "Open full study guide" button**: calls `onNavigate("hub", "study-guide")` to open the full 13-module StudyGuidePage

### 5. `src/routes/hub/StudyGuidePage.tsx` (MODIFIED)
- **Dark mode fixed**: replaced `bg-[hsl(36_30%_93%)]` (hardcoded light cream for self-test section) with `bg-[var(--paper-2)] border border-[var(--rule)]`

## How to apply

```bash
unzip quant-hub-playticket-patch.zip -d /path/to/your/HUBB
```

5 files land in your project. No deps to install, no config changes.

Built with care. Set in Lagos.
