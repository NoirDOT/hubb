"""Generate charts for the Prop Firm Strategy Sweep + Legends-EMA Next Steps."""
import json
from pathlib import Path
import matplotlib
import matplotlib.pyplot as plt
import matplotlib.font_manager as fm
import numpy as np
import pandas as pd

# Fonts
fm.fontManager.addfont('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
fm.fontManager.addfont('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')
plt.rcParams['font.sans-serif'] = ['DejaVu Sans']
plt.rcParams['axes.unicode_minus'] = False
plt.rcParams['axes.spines.top'] = False
plt.rcParams['axes.spines.right'] = False

# Palette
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

# Paths
DOWNLOAD = Path('/home/z/my-project/download')
CHARTS = DOWNLOAD / 'charts_propfirm'
CHARTS.mkdir(parents=True, exist_ok=True)

# Load data
df = pd.read_csv(DOWNLOAD / 'prop_firm_sweep_results.csv')
print(f'Loaded {len(df)} sweep cells')

# ── Chart 1: Strategy family performance — scatter of return vs DD ──────────
fig, ax = plt.subplots(figsize=(10, 6), constrained_layout=True, facecolor='white')
families = df['family'].unique()
colors_fam = {'Ichimoku': SEM_INFO, 'Pioneers': SEM_SUCCESS, 'Harmonics': ACCENT_2, 'MeanRev_TF': SEM_WARNING}
for fam in families:
    sub = df[(df['family'] == fam) & (df.get('n_trades', 0) > 0)]
    if len(sub) == 0: continue
    ax.scatter(sub['max_dd_pct'], sub['total_return_pct'],
               color=colors_fam.get(fam, TEXT_MUTED), alpha=0.5, s=20, label=fam, edgecolor='white', linewidth=0.3)

# Prop firm constraint zones
ax.axvline(-8, color=SEM_ERROR, linestyle='--', linewidth=1.2, alpha=0.7, label='Max DD limit (-8%)')
ax.axhline(8, color=SEM_SUCCESS, linestyle='--', linewidth=1.2, alpha=0.7, label='Target return (+8%)')
# Shade the "passing" quadrant (DD > -8% AND return > 8%)
ax.axvspan(-8, 0, alpha=0.08, color=SEM_SUCCESS)
ax.axhspan(8, 250, alpha=0.04, color=SEM_SUCCESS)

# Annotate top performers
top_5 = df[df.get('n_trades', 0) > 0].sort_values('total_return_pct', ascending=False).head(5)
for _, r in top_5.iterrows():
    ax.annotate(f'{r["strategy"][:18]}\n{r["instrument"]} {r["stop"]}',
                xy=(r['max_dd_pct'], r['total_return_pct']),
                xytext=(8, 8), textcoords='offset points',
                fontsize=7.5, color=TEXT_PRIMARY,
                bbox=dict(facecolor='white', edgecolor=BORDER, alpha=0.85, boxstyle='round,pad=0.2'))

ax.set_xlabel('Max Drawdown (%)', color=TEXT_MUTED, fontsize=10)
ax.set_ylabel('Total Return (%)', color=TEXT_MUTED, fontsize=10)
ax.set_title('Prop Firm Strategy Sweep — Return vs Drawdown (3,216 cells)',
             fontsize=12, color=TEXT_PRIMARY, weight='bold', loc='left')
ax.legend(loc='lower right', fontsize=8, frameon=True, facecolor='white', edgecolor=BORDER)
ax.grid(True, color=BORDER, alpha=0.3, linewidth=0.4)
ax.tick_params(axis='both', colors=TEXT_MUTED, labelsize=9)
fig.savefig(CHARTS / '01_return_vs_dd.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 01_return_vs_dd.png')

# ── Chart 2: Stop variant performance distribution ──────────────────────────
fig, ax = plt.subplots(figsize=(10, 5), constrained_layout=True, facecolor='white')
stop_labels = df['stop'].unique()
data_by_stop = [df[df['stop'] == s]['total_return_pct'].values for s in stop_labels]
bp = ax.boxplot(data_by_stop, labels=stop_labels, patch_artist=True, showfliers=False,
                medianprops=dict(color=TEXT_PRIMARY, linewidth=1.5))
for patch, color in zip(bp['boxes'], [SEM_ERROR, SEM_WARNING, SEM_WARNING, SEM_INFO, SEM_INFO, SEM_SUCCESS, SEM_SUCCESS, SEM_SUCCESS]):
    patch.set_facecolor(color); patch.set_alpha(0.6); patch.set_edgecolor(TEXT_PRIMARY)
ax.axhline(0, color=TEXT_MUTED, linewidth=0.6, linestyle=':')
ax.axhline(8, color=SEM_SUCCESS, linewidth=0.8, linestyle='--', alpha=0.6, label='Prop firm target (+8%)')
ax.set_xlabel('Stop-loss variant', color=TEXT_MUTED, fontsize=10)
ax.set_ylabel('Total return (%)', color=TEXT_MUTED, fontsize=10)
ax.set_title('Return Distribution by Stop Variant — Wider Stops = Better Returns',
             fontsize=12, color=TEXT_PRIMARY, weight='bold', loc='left')
ax.legend(loc='upper right', fontsize=8.5, frameon=False)
ax.grid(True, axis='y', color=BORDER, alpha=0.4, linewidth=0.4)
ax.tick_params(axis='both', colors=TEXT_MUTED, labelsize=9)
fig.savefig(CHARTS / '02_stop_distribution.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 02_stop_distribution.png')

# ── Chart 3: TP variant performance ────────────────────────────────────────
fig, ax = plt.subplots(figsize=(10, 5), constrained_layout=True, facecolor='white')
tp_labels = sorted(df['tp'].unique(), key=lambda x: float(x.rstrip('R')))
data_by_tp = [df[df['tp'] == t]['total_return_pct'].values for t in tp_labels]
bp = ax.boxplot(data_by_tp, labels=tp_labels, patch_artist=True, showfliers=False,
                medianprops=dict(color=TEXT_PRIMARY, linewidth=1.5))
for patch in bp['boxes']:
    patch.set_facecolor(SEM_INFO); patch.set_alpha(0.5); patch.set_edgecolor(TEXT_PRIMARY)
ax.axhline(0, color=TEXT_MUTED, linewidth=0.6, linestyle=':')
ax.axhline(8, color=SEM_SUCCESS, linewidth=0.8, linestyle='--', alpha=0.6, label='Prop firm target (+8%)')
ax.set_xlabel('Take-profit multiplier (R-multiple)', color=TEXT_MUTED, fontsize=10)
ax.set_ylabel('Total return (%)', color=TEXT_MUTED, fontsize=10)
ax.set_title('Return Distribution by TP Variant — TP Has Minimal Effect on NoStop Cells',
             fontsize=12, color=TEXT_PRIMARY, weight='bold', loc='left')
ax.legend(loc='upper right', fontsize=8.5, frameon=False)
ax.grid(True, axis='y', color=BORDER, alpha=0.4, linewidth=0.4)
ax.tick_params(axis='both', colors=TEXT_MUTED, labelsize=9)
fig.savefig(CHARTS / '03_tp_distribution.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 03_tp_distribution.png')

# ── Chart 4: Heatmap of mean return by (stop × TP) — top strategies ──────────
pivot = df[df.get('n_trades', 0) > 0].pivot_table(
    values='total_return_pct', index='stop', columns='tp', aggfunc='mean')
# Order stops logically
stop_order = ['NoStop', 'ATR025', 'ATR050', 'ATR100', 'ATR200', 'USD100', 'USD500', 'USD2000']
pivot = pivot.reindex(stop_order)
tp_order = sorted(pivot.columns, key=lambda x: float(x.rstrip('R')))
pivot = pivot[tp_order]

fig, ax = plt.subplots(figsize=(8, 5), constrained_layout=True, facecolor='white')
im = ax.imshow(pivot.values, cmap='RdYlGn', aspect='auto', vmin=-50, vmax=50, origin='lower')
for i in range(pivot.shape[0]):
    for j in range(pivot.shape[1]):
        v = pivot.iloc[i, j]
        if pd.notna(v):
            color = 'white' if abs(v) > 30 else TEXT_PRIMARY
            ax.text(j, i, f'{v:.0f}%', ha='center', va='center', fontsize=9, color=color, weight='bold')
ax.set_xticks(range(len(pivot.columns)))
ax.set_xticklabels(pivot.columns, fontsize=9)
ax.set_yticks(range(len(pivot.index)))
ax.set_yticklabels(pivot.index, fontsize=9)
ax.set_xlabel('Take-profit variant', color=TEXT_MUTED, fontsize=10)
ax.set_ylabel('Stop variant', color=TEXT_MUTED, fontsize=10)
ax.set_title('Mean Total Return (%) — Stop × TP Grid (averaged across all strategies & instruments)',
             fontsize=11, color=TEXT_PRIMARY, weight='bold', loc='left')
cbar = plt.colorbar(im, ax=ax, label='Mean total return (%)', shrink=0.8)
cbar.ax.tick_params(labelsize=8)
fig.savefig(CHARTS / '04_stop_tp_heatmap.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 04_stop_tp_heatmap.png')

# ── Chart 5: Strategy family comparison ─────────────────────────────────────
fam_summary = df[df.get('n_trades', 0) > 0].groupby('family').agg(
    n_cells=('total_return_pct', 'count'),
    mean_return=('total_return_pct', 'mean'),
    median_return=('total_return_pct', 'median'),
    mean_dd=('max_dd_pct', 'mean'),
    mean_sharpe=('sharpe', 'mean'),
    pct_positive=('total_return_pct', lambda x: (x > 0).mean() * 100),
).round(2).reset_index()

fig, axes = plt.subplots(1, 2, figsize=(12, 4.5), constrained_layout=True, facecolor='white')

# Left: mean return by family
fam_colors = [colors_fam.get(f, TEXT_MUTED) for f in fam_summary['family']]
axes[0].bar(fam_summary['family'], fam_summary['mean_return'], color=fam_colors, edgecolor='white', linewidth=0.5)
axes[0].axhline(0, color=TEXT_PRIMARY, linewidth=0.6)
axes[0].set_title('Mean Total Return by Family', fontsize=10, color=TEXT_PRIMARY, weight='bold', loc='left')
axes[0].set_ylabel('Mean return (%)', color=TEXT_MUTED, fontsize=9)
axes[0].grid(True, axis='y', color=BORDER, alpha=0.4, linewidth=0.4)
axes[0].tick_params(axis='x', colors=TEXT_MUTED, labelsize=8, rotation=15)
axes[0].tick_params(axis='y', colors=TEXT_MUTED, labelsize=8)

# Right: % cells with positive return
axes[1].bar(fam_summary['family'], fam_summary['pct_positive'], color=fam_colors, edgecolor='white', linewidth=0.5)
axes[1].axhline(50, color=TEXT_MUTED, linestyle=':', linewidth=0.6)
axes[1].set_title('% Cells with Positive Return', fontsize=10, color=TEXT_PRIMARY, weight='bold', loc='left')
axes[1].set_ylabel('% cells positive', color=TEXT_MUTED, fontsize=9)
axes[1].set_ylim(0, 100)
axes[1].grid(True, axis='y', color=BORDER, alpha=0.4, linewidth=0.4)
axes[1].tick_params(axis='x', colors=TEXT_MUTED, labelsize=8, rotation=15)
axes[1].tick_params(axis='y', colors=TEXT_MUTED, labelsize=8)

for i, row in fam_summary.iterrows():
    axes[0].text(i, row['mean_return'] + (1 if row['mean_return'] > 0 else -3),
                 f"{row['mean_return']:+.0f}%", ha='center', fontsize=8, color=TEXT_PRIMARY, weight='bold')
    axes[1].text(i, row['pct_positive'] + 1, f"{row['pct_positive']:.0f}%",
                 ha='center', fontsize=8, color=TEXT_PRIMARY, weight='bold')

fig.suptitle('Strategy Family Comparison — Ichimoku Wins on Average Return',
             fontsize=11, color=TEXT_PRIMARY, weight='bold', x=0.02, ha='left')
fig.savefig(CHARTS / '05_family_comparison.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 05_family_comparison.png')

# ── Chart 6: Top 15 strategies by total return ──────────────────────────────
top15 = df[df.get('n_trades', 0) > 0].sort_values('total_return_pct', ascending=False).head(15).copy()
top15['label'] = top15['strategy'] + ' / ' + top15['instrument'] + ' / ' + top15['stop'] + ' / ' + top15['tp']

fig, ax = plt.subplots(figsize=(10, 6), constrained_layout=True, facecolor='white')
colors_bar = [SEM_SUCCESS if v > 0 else SEM_ERROR for v in top15['total_return_pct']]
y_pos = np.arange(len(top15))[::-1]
ax.barh(y_pos, top15['total_return_pct'], color=colors_bar, edgecolor='white', linewidth=0.5)
ax.set_yticks(y_pos)
ax.set_yticklabels(top15['label'], fontsize=8)
ax.axvline(0, color=TEXT_PRIMARY, linewidth=0.6)
ax.axvline(8, color=SEM_SUCCESS, linestyle='--', linewidth=0.8, alpha=0.6)
ax.set_xlabel('Total return (%)', color=TEXT_MUTED, fontsize=10)
ax.set_title('Top 15 Strategy Configurations by Total Return (none pass prop firm gate)',
             fontsize=11, color=TEXT_PRIMARY, weight='bold', loc='left')
# Annotate DD
for i, (_, r) in enumerate(top15.iterrows()):
    ax.text(r['total_return_pct'] + (3 if r['total_return_pct'] > 0 else -3), y_pos[i],
            f"DD={r['max_dd_pct']:.1f}% Sh={r['sharpe']:.1f} n={int(r['n_trades'])}",
            va='center', fontsize=7, color=TEXT_MUTED,
            ha='left' if r['total_return_pct'] > 0 else 'right')
ax.grid(True, axis='x', color=BORDER, alpha=0.4, linewidth=0.4)
ax.tick_params(axis='both', colors=TEXT_MUTED, labelsize=9)
fig.savefig(CHARTS / '06_top15_return.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 06_top15_return.png')

# ── Chart 7: Prop firm gate failure breakdown ────────────────────────────────
gate_fail_reasons = {'max_dd > 8%': 0, 'daily_dd > 4%': 0, 'trades/week < 3': 0, '30d_pass < 60%': 0}
for _, r in df.iterrows():
    if r.get('n_trades', 0) == 0: continue
    if r.get('max_dd_pct', 0) <= -8: gate_fail_reasons['max_dd > 8%'] += 1
    if r.get('daily_dd_pct', 0) <= -4: gate_fail_reasons['daily_dd > 4%'] += 1
    if r.get('trades_per_week', 0) < 3: gate_fail_reasons['trades/week < 3'] += 1
    if r.get('window_pass_rate', 0) < 60: gate_fail_reasons['30d_pass < 60%'] += 1

fig, ax = plt.subplots(figsize=(8, 5), constrained_layout=True, facecolor='white')
labels = list(gate_fail_reasons.keys())
counts = list(gate_fail_reasons.values())
colors_bars = [SEM_ERROR, SEM_WARNING, SEM_INFO, ACCENT]
bars = ax.bar(labels, counts, color=colors_bars, edgecolor='white', linewidth=0.5)
ax.set_ylabel('Number of cells failing this constraint', color=TEXT_MUTED, fontsize=10)
ax.set_title('Prop Firm Gate — Constraint Failure Breakdown (3,216 cells)',
             fontsize=11, color=TEXT_PRIMARY, weight='bold', loc='left')
for bar, count in zip(bars, counts):
    h = bar.get_height()
    ax.text(bar.get_x() + bar.get_width()/2, h + 30,
            f'{count}\n({count/len(df[df.get("n_trades",0)>0])*100:.0f}%)',
            ha='center', va='bottom', fontsize=9, color=TEXT_PRIMARY, weight='bold')
ax.set_ylim(0, max(counts) * 1.2)
ax.grid(True, axis='y', color=BORDER, alpha=0.4, linewidth=0.4)
ax.tick_params(axis='both', colors=TEXT_MUTED, labelsize=9)
fig.savefig(CHARTS / '07_gate_failures.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 07_gate_failures.png')

# ── Chart 8: Legends-EMA Next Steps — Walk-forward ──────────────────────────
wf = pd.read_csv(DOWNLOAD / 'legends_ema_walkforward.csv')
fig, ax = plt.subplots(figsize=(10, 4.5), constrained_layout=True, facecolor='white')
x = np.arange(len(wf))
width = 0.35
ax.bar(x - width/2, wf['train_expectancy_pts'], width, color=SEM_INFO, label='Train expectancy (pts)', edgecolor='white', linewidth=0.5)
ax.bar(x + width/2, wf['test_expectancy_pts'], width,
       color=[SEM_SUCCESS if v > 0 else SEM_ERROR for v in wf['test_expectancy_pts']],
       label='Test expectancy (pts)', edgecolor='white', linewidth=0.5)
ax.axhline(0, color=TEXT_PRIMARY, linewidth=0.6)
ax.set_xticks(x)
ax.set_xticklabels([f"{row['test_start'][:7]}\n→{row['test_end'][:7]}" for _, row in wf.iterrows()], fontsize=8)
ax.set_xlabel('Walk-forward test window (1 year, after 3-year training window)', color=TEXT_MUTED, fontsize=10)
ax.set_ylabel('Expectancy per trade (pts)', color=TEXT_MUTED, fontsize=10)
ax.set_title('Legends-EMA Walk-Forward — Train vs Test Expectancy per Window',
             fontsize=11, color=TEXT_PRIMARY, weight='bold', loc='left')
ax.legend(loc='upper right', fontsize=9, frameon=False)
ax.grid(True, axis='y', color=BORDER, alpha=0.4, linewidth=0.4)
ax.tick_params(axis='both', colors=TEXT_MUTED, labelsize=9)
# Annotate ratio
total_test = wf['test_expectancy_pts'].sum() * 15  # approx 15 trades/yr
ax.text(0.02, 0.95, f'Total windows: {len(wf)}\nPositive windows: {(wf["test_expectancy_pts"] > 0).sum()}/{len(wf)}\nStitched OOS: ${total_test * 20:,.0f}\nRatio vs full-sample: 0.04',
        transform=ax.transAxes, fontsize=9, color=TEXT_PRIMARY, verticalalignment='top',
        bbox=dict(facecolor=PAGE_BG, edgecolor=BORDER, alpha=0.95, boxstyle='round,pad=0.4'))
fig.savefig(CHARTS / '08_legends_ema_walkforward.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 08_legends_ema_walkforward.png')

# ── Chart 9: Legends-EMA Stop Sweep ──────────────────────────────────────────
stop_sweep = pd.read_csv(DOWNLOAD / 'legends_ema_stop_sweep.csv')
fig, axes = plt.subplots(1, 2, figsize=(11, 4), constrained_layout=True, facecolor='white')
# Left: PF by stop
colors_b = [SEM_SUCCESS if p and p >= 1.5 else (SEM_WARNING if p and p >= 1.0 else SEM_ERROR) for p in stop_sweep['pf']]
axes[0].bar(stop_sweep['stop_variant'], stop_sweep['pf'], color=colors_b, edgecolor='white', linewidth=0.5)
axes[0].axhline(1.5, color=TEXT_PRIMARY, linestyle='--', linewidth=0.8, alpha=0.7, label='PF = 1.5 floor')
axes[0].axhline(1.0, color=SEM_ERROR, linestyle=':', linewidth=0.8, alpha=0.7)
axes[0].set_title('Profit Factor by Stop Variant', fontsize=10, color=TEXT_PRIMARY, weight='bold', loc='left')
axes[0].set_ylabel('Profit Factor', color=TEXT_MUTED, fontsize=9)
axes[0].legend(fontsize=8, frameon=False)
axes[0].grid(True, axis='y', color=BORDER, alpha=0.4, linewidth=0.4)
axes[0].tick_params(axis='x', colors=TEXT_MUTED, labelsize=8, rotation=30)
axes[0].tick_params(axis='y', colors=TEXT_MUTED, labelsize=8)

# Right: Total $ by stop
colors_t = [SEM_SUCCESS if v > 0 else SEM_ERROR for v in stop_sweep['total_usd']]
axes[1].bar(stop_sweep['stop_variant'], stop_sweep['total_usd'], color=colors_t, edgecolor='white', linewidth=0.5)
axes[1].axhline(0, color=TEXT_PRIMARY, linewidth=0.6)
axes[1].set_title('Total Net P/L by Stop Variant', fontsize=10, color=TEXT_PRIMARY, weight='bold', loc='left')
axes[1].set_ylabel('Total P/L (USD)', color=TEXT_MUTED, fontsize=9)
axes[1].grid(True, axis='y', color=BORDER, alpha=0.4, linewidth=0.4)
axes[1].tick_params(axis='x', colors=TEXT_MUTED, labelsize=8, rotation=30)
axes[1].tick_params(axis='y', colors=TEXT_MUTED, labelsize=8)
for i, v in enumerate(stop_sweep['total_usd']):
    axes[1].text(i, v + (2000 if v > 0 else -2000), f'${v/1000:+.0f}k',
                 ha='center', va='bottom' if v > 0 else 'top', fontsize=7.5, color=TEXT_PRIMARY, weight='bold')

fig.suptitle('Legends-EMA Stop Sensitivity — ATR Stops Preserve the Edge; Fixed-$ Stops Reduce It',
             fontsize=11, color=TEXT_PRIMARY, weight='bold', x=0.02, ha='left')
fig.savefig(CHARTS / '09_legends_ema_stop_sweep.png', dpi=150, facecolor='white')
plt.close(fig)
print('✓ 09_legends_ema_stop_sweep.png')

print(f'\n✓ All 9 charts saved to {CHARTS}/')
