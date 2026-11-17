"""Generate governance audit charts (PNG) for the legends-ema PDF report.

Produces 8 publication-quality charts in /home/z/my-project/download/charts/:
  01_equity_curve.png          — Cumulative $ equity curve with max DD markers
  02_yearly_returns.png         — Year-by-year P&L bar chart with regime overlay
  03_mc_drawdown_dist.png       — Monte Carlo max DD distribution histogram
  04_parameter_heatmap.png      — Parameter robustness heatmap (EMA × quantile)
  05_three_segment_split.png   — IS / OOS / Holdout cumulative equity
  06_stress_event_timeline.png  — Trades overlaid on stress event windows
  07_drawdown_curve.png         — Underwater equity curve (peak-to-trough)
  08_cost_sweep.png             — Cost sensitivity (0×–4× base cost)
"""
from __future__ import annotations
import json
from pathlib import Path

import matplotlib
import matplotlib.pyplot as plt
import matplotlib.dates as mdates
import matplotlib.font_manager as fm
import numpy as np
import pandas as pd
from datetime import date

# Font setup — report is in English, DejaVu Sans has all needed glyphs (incl. ×, ≈, etc.)
fm.fontManager.addfont('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
fm.fontManager.addfont('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')
plt.rcParams['font.sans-serif'] = ['DejaVu Sans']
plt.rcParams['axes.unicode_minus'] = False
plt.rcParams['axes.spines.top'] = False
plt.rcParams['axes.spines.right'] = False

# Palette (matches the cascade palette generated earlier)
PAGE_BG     = '#f6f5f4'
HEADER_FILL = '#514c3c'
ACCENT      = '#94761e'
ACCENT_2    = '#5934c8'
TEXT_PRIMARY = '#262523'
TEXT_MUTED   = '#87857d'
BORDER       = '#d9d3c1'
SEM_SUCCESS  = '#3e7d53'
SEM_WARNING  = '#97793e'
SEM_ERROR    = '#874a45'
SEM_INFO     = '#547799'

# ── Paths ────────────────────────────────────────────────────────────────────
PKG = Path('/home/z/my-project/upload/legends-ema-package')
OUT = Path('/home/z/my-project/download')
CHARTS = OUT / 'charts'
CHARTS.mkdir(parents=True, exist_ok=True)

PT_VALUE = 20.0

# ── Load data ─────────────────────────────────────────────────────────────────
trades = pd.read_csv(PKG / 'legends-ema-trades.csv', parse_dates=['date'])
trades['date_dt'] = trades['date'].dt.date
trades = trades.sort_values('date').reset_index(drop=True)
trades['cum_usd'] = trades['net_pts'].cumsum() * PT_VALUE
trades['peak'] = trades['cum_usd'].cummax()
trades['underwater'] = trades['cum_usd'] - trades['peak']

grid = pd.read_csv(PKG / 'parameter_robustness_grid.csv')
audit = json.load(open(OUT / 'legends_ema_audit.json'))

# ── Chart 1: Equity Curve ────────────────────────────────────────────────────
fig, ax = plt.subplots(figsize=(10, 4.5), constrained_layout=True, facecolor='white')
ax.plot(trades['date'], trades['cum_usd'], color=ACCENT, linewidth=1.6, label='Cumulative P/L (1 NQ contract)')
ax.fill_between(trades['date'], 0, trades['cum_usd'], color=ACCENT, alpha=0.10)
ax.axhline(0, color=TEXT_MUTED, linewidth=0.6, linestyle=':')

# Mark max drawdown trough
dd_idx = trades['underwater'].idxmin()
ax.scatter(trades.loc[dd_idx, 'date'], trades.loc[dd_idx, 'cum_usd'],
           color=SEM_ERROR, s=80, zorder=5, label=f"Max DD trough: ${trades.loc[dd_idx, 'cum_usd']:,.0f}")
# Mark final
ax.scatter(trades.iloc[-1]['date'], trades.iloc[-1]['cum_usd'],
           color=SEM_SUCCESS, s=80, zorder=5, label=f"Final: ${trades.iloc[-1]['cum_usd']:,.0f}")

ax.set_title("Legend's EMA — Equity Curve (270 trades, 2008–2026, 1 NQ contract)",
             fontsize=12, color=TEXT_PRIMARY, weight='bold', loc='left')
ax.set_xlabel('Trade date', color=TEXT_MUTED, fontsize=10)
ax.set_ylabel('Cumulative P/L (USD)', color=TEXT_MUTED, fontsize=10)
ax.grid(True, color=BORDER, alpha=0.4, linewidth=0.4)
ax.legend(loc='upper left', fontsize=8.5, frameon=False)
ax.xaxis.set_major_locator(mdates.YearLocator(2))
ax.xaxis.set_major_formatter(mdates.DateFormatter('%Y'))
ax.tick_params(axis='both', colors=TEXT_MUTED, labelsize=9)
fig.savefig(CHARTS / '01_equity_curve.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 01_equity_curve.png')

# ── Chart 2: Yearly Returns Bar ──────────────────────────────────────────────
yearly = pd.DataFrame(audit['year_by_year'])
yearly['net_usd'] = yearly['avg_pts'] * PT_VALUE  # use avg_pts * 20 = avg $ per trade
yearly['total_usd'] = yearly['total_usd']  # already in $
fig, ax = plt.subplots(figsize=(10, 4.5), constrained_layout=True, facecolor='white')
colors = [SEM_SUCCESS if v > 0 else SEM_ERROR for v in yearly['total_usd']]
bars = ax.bar(yearly['year'], yearly['total_usd'], color=colors, edgecolor='white', linewidth=0.5)
ax.axhline(0, color=TEXT_PRIMARY, linewidth=0.8)
for bar, val in zip(bars, yearly['total_usd']):
    h = bar.get_height()
    va = 'bottom' if h > 0 else 'top'
    off = 600 if h > 0 else -600
    ax.text(bar.get_x() + bar.get_width()/2, h + off, f"${val/1000:+.1f}k",
            ha='center', va=va, fontsize=8, color=TEXT_PRIMARY,
            weight='bold' if abs(val) > 5000 else 'normal')
# Highlight 2026 YTD red year
for i, yr in enumerate(yearly['year']):
    if yr == 2026:
        bars[i].set_edgecolor(SEM_ERROR)
        bars[i].set_linewidth(2)
ax.set_title("Year-by-Year Net P/L — 2026 YTD is the first red year since 2020",
             fontsize=12, color=TEXT_PRIMARY, weight='bold', loc='left')
ax.set_xlabel('Calendar year', color=TEXT_MUTED, fontsize=10)
ax.set_ylabel('Net P/L (USD, 1 NQ contract)', color=TEXT_MUTED, fontsize=10)
ax.grid(True, axis='y', color=BORDER, alpha=0.4, linewidth=0.4)
ax.tick_params(axis='both', colors=TEXT_MUTED, labelsize=9)
ax.set_xticks(yearly['year'])
fig.savefig(CHARTS / '02_yearly_returns.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 02_yearly_returns.png')

# ── Chart 3: MC Drawdown Distribution ────────────────────────────────────────
# Re-run MC to get the raw array (we didn't save the per-path DDs, only summary stats)
rng = np.random.default_rng(seed=42)
net_pts_arr = trades['net_pts'].values
N_MC = 1000
mc_abs_dd = np.zeros(N_MC)
mc_final_eq = np.zeros(N_MC)
for i in range(N_MC):
    perm = rng.permutation(net_pts_arr)
    eq = np.cumsum(perm)
    mc_abs_dd[i] = abs((eq - np.maximum.accumulate(eq)).min()) * PT_VALUE
    mc_final_eq[i] = eq[-1] * PT_VALUE

bt_max_dd = abs((np.cumsum(net_pts_arr) - np.maximum.accumulate(np.cumsum(net_pts_arr))).min()) * PT_VALUE

fig, ax = plt.subplots(figsize=(10, 4.5), constrained_layout=True, facecolor='white')
ax.hist(mc_abs_dd, bins=40, color=SEM_INFO, edgecolor='white', alpha=0.85, linewidth=0.6)
ax.axvline(bt_max_dd, color=SEM_WARNING, linewidth=2, linestyle='-',
           label=f'Backtest max DD: ${bt_max_dd:,.0f}')
ax.axvline(np.percentile(mc_abs_dd, 95), color=SEM_ERROR, linewidth=2, linestyle='--',
           label=f'p95 (kill switch): ${np.percentile(mc_abs_dd, 95):,.0f}')
ax.axvline(np.percentile(mc_abs_dd, 99), color=SEM_ERROR, linewidth=1.5, linestyle=':',
           label=f'p99: ${np.percentile(mc_abs_dd, 99):,.0f}')
ax.axvline(mc_abs_dd.max(), color=TEXT_MUTED, linewidth=1, linestyle='--',
           label=f'Worst path: ${mc_abs_dd.max():,.0f}')
ax.set_title('Monte Carlo Max-Drawdown Distribution (1,000 shuffled paths)',
             fontsize=12, color=TEXT_PRIMARY, weight='bold', loc='left')
ax.set_xlabel('Max drawdown (absolute USD; higher = worse)', color=TEXT_MUTED, fontsize=10)
ax.set_ylabel('Path count', color=TEXT_MUTED, fontsize=10)
ax.legend(loc='upper right', fontsize=8.5, frameon=False)
ax.grid(True, axis='y', color=BORDER, alpha=0.4, linewidth=0.4)
ax.tick_params(axis='both', colors=TEXT_MUTED, labelsize=9)
# Stats annotation
ax.text(0.02, 0.96,
        f"Median:  ${np.percentile(mc_abs_dd, 50):,.0f}\n"
        f"Mean:    ${mc_abs_dd.mean():,.0f}\n"
        f"Backtest is at the {(mc_abs_dd <= bt_max_dd).mean()*100:.0f}th percentile",
        transform=ax.transAxes, fontsize=8.5, color=TEXT_PRIMARY,
        verticalalignment='top',
        bbox=dict(facecolor=PAGE_BG, edgecolor=BORDER, alpha=0.95, boxstyle='round,pad=0.4'))
fig.savefig(CHARTS / '03_mc_drawdown_dist.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 03_mc_drawdown_dist.png')

# ── Chart 4: Parameter Robustness Heatmap ────────────────────────────────────
pivot_pf = grid.pivot(index='ema', columns='q', values='pf')
fig, ax = plt.subplots(figsize=(8, 4.5), constrained_layout=True, facecolor='white')
im = ax.imshow(pivot_pf.values, cmap='RdYlGn', vmin=0.5, vmax=3.0, aspect='auto', origin='lower')
# Annotate each cell
for i in range(pivot_pf.shape[0]):
    for j in range(pivot_pf.shape[1]):
        val = pivot_pf.iloc[i, j]
        if val is None or pd.isna(val):
            txt = '—'
            color = TEXT_MUTED
        else:
            txt = f'{val:.2f}'
            color = 'white' if (val < 1.0 or val > 2.5) else TEXT_PRIMARY
        ax.text(j, i, txt, ha='center', va='center', fontsize=10, color=color, weight='bold')
# Mark the deployed cell (EMA=20, q=0.80)
y20 = list(pivot_pf.index).index(20)
x80 = list(pivot_pf.columns).index(0.80)
ax.add_patch(plt.Rectangle((x80-0.5, y20-0.5), 1, 1, fill=False, edgecolor='black', linewidth=2.5))
ax.text(x80, y20-0.7, 'Deployed', ha='center', va='top', fontsize=8, color='black', weight='bold')

ax.set_xticks(range(len(pivot_pf.columns)))
ax.set_xticklabels([f'{q:.2f}\n(top{int((1-q)*100)}%)' for q in pivot_pf.columns], fontsize=9)
ax.set_yticks(range(len(pivot_pf.index)))
ax.set_yticklabels([f'EMA{e}' for e in pivot_pf.index], fontsize=9)
ax.set_xlabel('Trend-day quantile threshold', color=TEXT_MUTED, fontsize=10)
ax.set_ylabel('EMA period', color=TEXT_MUTED, fontsize=10)
ax.set_title('Parameter Robustness — Profit Factor across EMA × Quantile (script 03)',
             fontsize=12, color=TEXT_PRIMARY, weight='bold', loc='left')
cbar = plt.colorbar(im, ax=ax, label='Profit Factor', shrink=0.8)
cbar.ax.tick_params(labelsize=8)
fig.savefig(CHARTS / '04_parameter_heatmap.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 04_parameter_heatmap.png')

# ── Chart 5: Three-segment Split ─────────────────────────────────────────────
seg_csv = pd.read_csv(OUT / 'legends_ema_three_segment.csv', parse_dates=['date'])
fig, ax = plt.subplots(figsize=(10, 4.5), constrained_layout=True, facecolor='white')
seg_colors = {'in_sample': SEM_INFO, 'out_of_sample': SEM_SUCCESS, 'holdout': SEM_ERROR}
seg_labels = {'in_sample': 'In-sample (25%)', 'out_of_sample': 'Out-of-sample (60%)', 'holdout': 'Holdout (15%)'}
for seg in ['in_sample', 'out_of_sample', 'holdout']:
    sub = seg_csv[seg_csv['segment'] == seg].sort_values('date').copy()
    sub['cum'] = sub['net_pts'].cumsum() * PT_VALUE
    ax.plot(sub['date'], sub['cum'], color=seg_colors[seg], linewidth=1.6, label=seg_labels[seg])
    if len(sub):
        ax.scatter(sub.iloc[-1]['date'], sub.iloc[-1]['cum'], color=seg_colors[seg], s=60, zorder=5)

ax.axhline(0, color=TEXT_MUTED, linewidth=0.6, linestyle=':')
ax.set_title("3-Segment Holdout Split — IS/OOS/Holdout Cumulative Equity",
             fontsize=12, color=TEXT_PRIMARY, weight='bold', loc='left')
ax.set_xlabel('Trade date', color=TEXT_MUTED, fontsize=10)
ax.set_ylabel('Cumulative P/L (USD)', color=TEXT_MUTED, fontsize=10)
ax.grid(True, color=BORDER, alpha=0.4, linewidth=0.4)
ax.legend(loc='upper left', fontsize=8.5, frameon=False)
ax.xaxis.set_major_locator(mdates.YearLocator(2))
ax.xaxis.set_major_formatter(mdates.DateFormatter('%Y'))
ax.tick_params(axis='both', colors=TEXT_MUTED, labelsize=9)
fig.savefig(CHARTS / '05_three_segment_split.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 05_three_segment_split.png')

# ── Chart 6: Stress Event Timeline ───────────────────────────────────────────
STRESS_EVENTS = [
    ('SNB CHF unpeg',        date(2015, 1, 15),  date(2015, 1, 30)),
    ('PBOC devaluation',     date(2015, 8, 11),  date(2015, 8, 31)),
    ('US election overnight',date(2016, 11, 8),  date(2016, 11, 18)),
    ('COVID vol spike',      date(2020, 3, 1),   date(2020, 3, 31)),
    ('Gilt crisis',          date(2022, 9, 23),  date(2022, 10, 14)),
    ('Flash crash Aug 2015', date(2015, 8, 24),  date(2015, 8, 28)),
    ('Brexit vote',          date(2016, 6, 24),  date(2016, 7, 8)),
    ('VIX spike Feb 2018',   date(2018, 2, 5),   date(2018, 2, 12)),
    ('FTX collapse',         date(2022, 11, 8),  date(2022, 11, 14)),
    ('SVB collapse',         date(2023, 3, 9),   date(2023, 3, 17)),
    ('2024 Yen carry unwind',date(2024, 8, 5),  date(2024, 8, 9)),
]
fig, ax = plt.subplots(figsize=(10, 4.5), constrained_layout=True, facecolor='white')

# Plot equity curve as backdrop
ax.plot(trades['date'], trades['cum_usd'], color=BORDER, linewidth=1.0, alpha=0.6, zorder=1)

# Highlight stress windows
for name, start, end in STRESS_EVENTS:
    sub = trades[(trades['date_dt'] >= start) & (trades['date_dt'] <= end)]
    if len(sub):
        ax.scatter(sub['date'], sub['cum_usd'], color=SEM_ERROR, s=60, zorder=3,
                   edgecolor='white', linewidth=0.5)
        # Annotate the net P/L during the window
        net = sub['net_pts'].sum() * PT_VALUE
        mid_date = sub.iloc[len(sub)//2]['date']
        ax.annotate(f'{name}\n${net:+,.0f}',
                     xy=(mid_date, sub.iloc[-1]['cum_usd']),
                     xytext=(0, 18 if net > 0 else -32), textcoords='offset points',
                     fontsize=7, ha='center', color=SEM_ERROR if net < 0 else SEM_SUCCESS,
                     weight='bold', arrowprops=dict(arrowstyle='-', color=TEXT_MUTED, lw=0.4))
    # Vertical band
    ax.axvspan(pd.Timestamp(start), pd.Timestamp(end), alpha=0.12, color=SEM_WARNING, zorder=0)

ax.axhline(0, color=TEXT_MUTED, linewidth=0.6, linestyle=':')
ax.set_title('Trades During Governance-Mandated Stress Events (Ch. 13, 15)',
             fontsize=12, color=TEXT_PRIMARY, weight='bold', loc='left')
ax.set_xlabel('Trade date', color=TEXT_MUTED, fontsize=10)
ax.set_ylabel('Cumulative P/L (USD)', color=TEXT_MUTED, fontsize=10)
ax.grid(True, color=BORDER, alpha=0.3, linewidth=0.4)
ax.xaxis.set_major_locator(mdates.YearLocator(2))
ax.xaxis.set_major_formatter(mdates.DateFormatter('%Y'))
ax.tick_params(axis='both', colors=TEXT_MUTED, labelsize=9)
fig.savefig(CHARTS / '06_stress_event_timeline.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 06_stress_event_timeline.png')

# ── Chart 7: Underwater (Drawdown) Curve ────────────────────────────────────
fig, ax = plt.subplots(figsize=(10, 4.0), constrained_layout=True, facecolor='white')
ax.fill_between(trades['date'], trades['underwater'], 0, color=SEM_ERROR, alpha=0.35)
ax.plot(trades['date'], trades['underwater'], color=SEM_ERROR, linewidth=0.9)
ax.axhline(0, color=TEXT_PRIMARY, linewidth=0.6)

# Longest underwater stretch annotation
# Find longest run where underwater < 0
neg = (trades['underwater'] < 0).values
dates_arr = trades['date'].dt.strftime('%Y-%m-%d').values  # numpy datetime -> ISO string
best_len = 0
best_start = None
best_end = None
cur_start = None
cur_len = 0
for i, is_neg in enumerate(neg):
    if is_neg:
        if cur_start is None:
            cur_start = i
        cur_len = i - cur_start + 1
        if cur_len > best_len:
            best_len = cur_len
            best_start = cur_start
            best_end = i
    else:
        cur_start = None
        cur_len = 0

if best_start is not None and best_end is not None:
    ax.axvspan(trades['date'].iloc[best_start], trades['date'].iloc[best_end], alpha=0.18, color=SEM_WARNING)
    mid_idx = (best_start + best_end) // 2
    span_years = (trades['date'].iloc[best_end] - trades['date'].iloc[best_start]).days / 365.25
    ax.annotate(f'Longest underwater:\n{dates_arr[best_start]} → {dates_arr[best_end]}\n{span_years:.2f} years',
                 xy=(trades['date'].iloc[mid_idx], trades['underwater'].iloc[mid_idx]),
                 xytext=(0, 20), textcoords='offset points',
                 ha='center', fontsize=8, color=SEM_ERROR, weight='bold',
                 bbox=dict(facecolor='white', edgecolor=SEM_ERROR, alpha=0.9, boxstyle='round,pad=0.3'))

ax.set_title('Underwater Equity Curve — Longest Stretch Below Peak',
             fontsize=12, color=TEXT_PRIMARY, weight='bold', loc='left')
ax.set_xlabel('Trade date', color=TEXT_MUTED, fontsize=10)
ax.set_ylabel('Drawdown from peak (USD)', color=TEXT_MUTED, fontsize=10)
ax.grid(True, color=BORDER, alpha=0.4, linewidth=0.4)
ax.xaxis.set_major_locator(mdates.YearLocator(2))
ax.xaxis.set_major_formatter(mdates.DateFormatter('%Y'))
ax.tick_params(axis='both', colors=TEXT_MUTED, labelsize=9)
fig.savefig(CHARTS / '07_drawdown_curve.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 07_drawdown_curve.png')

# ── Chart 8: Cost Sensitivity Sweep ─────────────────────────────────────────
cost_mults = [0.0, 0.5, 1.0, 1.5, 2.0, 3.0, 4.0]
cost_pfs = []
cost_totals = []
for mult in cost_mults:
    net = trades['net_pts'].values + 1.25 * (1 - mult)
    w = net[net > 0].sum()
    l = abs(net[net <= 0].sum())
    cost_pfs.append(w / l if l > 0 else 99)
    cost_totals.append(net.sum() * PT_VALUE)

fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10, 4.0), constrained_layout=True, facecolor='white')
ax1.bar([f'{m:g}×' for m in cost_mults], cost_pfs,
         color=[SEM_SUCCESS if p >= 1.5 else (SEM_WARNING if p >= 1.0 else SEM_ERROR) for p in cost_pfs],
         edgecolor='white', linewidth=0.5)
ax1.axhline(1.5, color=TEXT_PRIMARY, linestyle='--', linewidth=0.8, alpha=0.7, label='PF = 1.5 (handbook floor)')
ax1.axhline(1.0, color=SEM_ERROR, linestyle=':', linewidth=0.8, alpha=0.7, label='PF = 1.0 (break-even)')
ax1.set_title('Profit Factor vs Cost Multiple', fontsize=10, color=TEXT_PRIMARY, weight='bold', loc='left')
ax1.set_xlabel('Cost multiplier (1× = 1.25 pts RT realistic)', color=TEXT_MUTED, fontsize=9)
ax1.set_ylabel('Profit Factor', color=TEXT_MUTED, fontsize=9)
ax1.legend(fontsize=7.5, frameon=False)
ax1.grid(True, axis='y', color=BORDER, alpha=0.4, linewidth=0.4)
ax1.tick_params(axis='both', colors=TEXT_MUTED, labelsize=8)

ax2.bar([f'{m:g}×' for m in cost_mults], cost_totals,
         color=[SEM_SUCCESS if v > 0 else SEM_ERROR for v in cost_totals],
         edgecolor='white', linewidth=0.5)
ax2.axhline(0, color=TEXT_PRIMARY, linewidth=0.6)
ax2.set_title('Total Net P/L vs Cost Multiple', fontsize=10, color=TEXT_PRIMARY, weight='bold', loc='left')
ax2.set_xlabel('Cost multiplier (1× = 1.25 pts RT realistic)', color=TEXT_MUTED, fontsize=9)
ax2.set_ylabel('Total Net P/L (USD)', color=TEXT_MUTED, fontsize=9)
ax2.grid(True, axis='y', color=BORDER, alpha=0.4, linewidth=0.4)
ax2.tick_params(axis='both', colors=TEXT_MUTED, labelsize=8)
for i, v in enumerate(cost_totals):
    ax2.text(i, v + (3000 if v > 0 else -3000), f'${v/1000:+.1f}k',
             ha='center', va='bottom' if v > 0 else 'top', fontsize=8, color=TEXT_PRIMARY, weight='bold')

fig.suptitle('Cost Sensitivity Sweep — Strategy Survives Pessimistic (2×) Cost',
             fontsize=11, color=TEXT_PRIMARY, weight='bold', x=0.02, ha='left')
fig.savefig(CHARTS / '08_cost_sweep.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 08_cost_sweep.png')

print(f'\n✓ All 8 charts saved to {CHARTS}/')
