"""Prop Firm Strategy Sweep — runner. Uses prop_firm_engine module."""
from __future__ import annotations
import json, sys, time
from pathlib import Path

sys.path.insert(0, '/home/z/my-project/scripts')
import prop_firm_engine as eng

OUT_DIR = Path('/home/z/my-project/download')
WORK_DIR = Path('/home/z/my-project/work/prop_firm_sweep')
WORK_DIR.mkdir(parents=True, exist_ok=True)
RESULTS_JSONL = WORK_DIR / 'results.jsonl'

def load_done_keys():
    if not RESULTS_JSONL.exists(): return set()
    keys = set()
    with open(RESULTS_JSONL) as f:
        for line in f:
            try:
                r = json.loads(line)
                keys.add(f"{r['strategy']}|{r['instrument']}|{r['stop']}|{r['tp']}")
            except: pass
    return keys

def main():
    print('Loading instruments...')
    instruments = {sym: eng.load_instrument(sym) for sym in eng.INSTRUMENTS}
    for sym, df in instruments.items():
        print(f'  {sym}: {len(df):,} bars ({df.index.min().date()} → {df.index.max().date()})')

    done_keys = load_done_keys()
    print(f'Resuming: {len(done_keys)} cells already done')

    total_cells = len(eng.STRATEGIES) * len(eng.INSTRUMENTS) * len(eng.STOP_VARIANTS) * len(eng.TP_VARIANTS)
    print(f'Total cells: {total_cells}')
    print('Starting sweep...')
    print()

    t0 = time.time()
    n_done = 0; n_passed_gate = 0
    fh = open(RESULTS_JSONL, 'a')

    try:
        for family, name, fn in eng.STRATEGIES:
            for sym in eng.INSTRUMENTS:
                df = instruments[sym]
                # Compute signal once per (strat × instrument)
                try:
                    signal = fn(df)
                except Exception as e:
                    print(f'  SKIP {name}/{sym}: signal error {e}')
                    continue
                n_signals = int((signal != 0).sum())
                if n_signals == 0:
                    # Skip silently
                    continue
                for stop_label, stop_kind, stop_val in eng.STOP_VARIANTS:
                    for tp_mult in eng.TP_VARIANTS:
                        key = f'{name}|{sym}|{stop_label}|{tp_mult}'
                        if key in done_keys:
                            n_done += 1
                            continue
                        try:
                            trades, _ = eng.simulate(df, signal, stop_label, stop_kind, stop_val, tp_mult)
                        except Exception as e:
                            rec = {'strategy': name, 'family': family, 'instrument': sym,
                                   'stop': stop_label, 'tp': f'{tp_mult}R', 'tp_mult': tp_mult,
                                   'n_signals': n_signals, 'error': str(e)[:200],
                                   'passes_gate': False, 'passes': False}
                            fh.write(json.dumps(rec, default=str) + '\n'); fh.flush()
                            n_done += 1; continue
                        if not trades:
                            rec = {'strategy': name, 'family': family, 'instrument': sym,
                                   'stop': stop_label, 'tp': f'{tp_mult}R', 'tp_mult': tp_mult,
                                   'n_signals': n_signals, 'n_trades': 0,
                                   'passes_gate': False, 'passes': False, 'reason': 'no_trades_fired'}
                            fh.write(json.dumps(rec, default=str) + '\n'); fh.flush()
                            n_done += 1; continue
                        metrics = eng.compute_metrics(trades)
                        gate = eng.prop_firm_gate(trades)
                        rec = {'strategy': name, 'family': family, 'instrument': sym,
                               'stop': stop_label, 'tp': f'{tp_mult}R', 'tp_mult': tp_mult,
                               'n_signals': n_signals, **metrics, **gate,
                               'passes_gate': bool(gate['passes'])}
                        fh.write(json.dumps(rec, default=str) + '\n'); fh.flush()
                        if gate['passes']: n_passed_gate += 1
                        n_done += 1
                        if n_done % 50 == 0:
                            elapsed = time.time() - t0
                            rate = n_done / elapsed if elapsed > 0 else 0
                            eta = (total_cells - n_done) / rate if rate > 0 else 0
                            print(f'  [{n_done:>4}/{total_cells}] pass={n_passed_gate:>2} | {rate:.1f}/s | ETA {eta:.0f}s | '
                                  f'{family[:5]}/{name[:18]} {sym} {stop_label} {tp_mult}R')
    finally:
        fh.close()

    elapsed = time.time() - t0
    print(f'\n✓ Sweep complete in {elapsed:.0f}s ({n_done} cells, {n_passed_gate} passed gate)')

    # Convert to CSV
    records = []
    with open(RESULTS_JSONL) as f:
        for line in f:
            try: records.append(json.loads(line))
            except: pass
    import pandas as pd
    df_out = pd.DataFrame(records)
    df_out.to_csv(OUT_DIR / 'prop_firm_sweep_results.csv', index=False)
    print(f'  CSV: {OUT_DIR / "prop_firm_sweep_results.csv"} ({len(df_out)} rows)')

    # Summary
    if 'passes' in df_out.columns:
        passed = df_out[df_out['passes'] == True]
        print(f'\n─── SUMMARY ───')
        print(f'  Total strategies tested: {len(df_out)}')
        print(f'  Passed prop firm gate: {len(passed)} ({len(passed)/len(df_out)*100:.1f}%)')
        if len(passed) > 0:
            print(f'\n  Top 15 by total_return_pct (passed gate only):')
            top = passed.sort_values('total_return_pct', ascending=False).head(15)
            for _, r in top.iterrows():
                print(f'    {r["strategy"]:<25} {r["instrument"]} {r["stop"]:<8} {r["tp"]:<5} '
                      f'ret={r["total_return_pct"]:+.1f}% DD={r["max_dd_pct"]:.1f}% '
                      f'PF={r["pf"]} Sharpe={r["sharpe"]} n={r["n_trades"]}')

if __name__ == '__main__':
    main()
