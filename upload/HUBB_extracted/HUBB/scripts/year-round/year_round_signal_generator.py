"""
Year-Round Investment Framework v2 — Daily Signal Generator
============================================================

Daily signal generator that evaluates all 6 strategies and outputs:
- signals/YYYY-MM-DD_signals.csv — today's signal list
- dashboard/dashboard.html — HTML dashboard with all active signals + current open positions

Usage:
    python year_round_signal_generator.py [--date YYYY-MM-DD] [--variation B1]

Default: today's date, B1 (Seasonal Rotation) variation
"""

import os
import sys
import json
import argparse
import numpy as np
import pandas as pd
from pathlib import Path
from datetime import datetime, timedelta
from dataclasses import dataclass

# Add the engine to path
sys.path.insert(0, "/home/z/my-project/scripts/investment_v2")
from importlib import import_module
engine = import_module("01_engine")
portfolios = import_module("02_portfolios")
Trade = engine.Trade
load = engine.load
FRICTION = engine.FRICTION
asset_class = engine.asset_class
compute_metrics = engine.compute_metrics
HALVING_DATES = engine.HALVING_DATES

OUT_DIR = Path("/home/z/my-project/download/investment_v2/python")
OUT_DIR.mkdir(parents=True, exist_ok=True)
SIGNALS_DIR = OUT_DIR / "signals"
DASHBOARD_DIR = OUT_DIR / "dashboard"
SIGNALS_DIR.mkdir(parents=True, exist_ok=True)
DASHBOARD_DIR.mkdir(parents=True, exist_ok=True)


# ============================================================================
# Strategy evaluation functions (today-only checks)
# ============================================================================

def evaluate_anchor_gold(today: pd.Timestamp) -> dict:
    """Check if GOLD touches 250-day anchor today."""
    df = load("GOLD")
    if df.empty:
        return {"signal": "none", "reason": "no GOLD data"}
    
    df_today = df[df.index <= today]
    if len(df_today) < 250:
        return {"signal": "none", "reason": "insufficient lookback"}
    
    anchor = df_today["low"].iloc[-250:].min()
    today_low = df_today["low"].iloc[-1]
    today_close = df_today["close"].iloc[-1]
    
    if today_low <= anchor * 1.01 and today_low > anchor * 0.97:
        return {
            "signal": "BUY",
            "symbol": "GOLD",
            "strategy": "Anchor_Gold",
            "entry_price": today_close,
            "anchor": float(anchor),
            "hold_days": 5,
            "friction_pct": FRICTION["metal"] * 100,
        }
    return {"signal": "none", "reason": f"low {today_low:.2f} not near anchor {anchor:.2f}"}


def evaluate_santa_rally(today: pd.Timestamp) -> dict:
    """Check if today is in Santa Rally entry window (Dec 1-3)."""
    if today.month == 12 and today.day <= 3:
        # Entry signal
        symbols = ["SP500", "GOLD", "META"]
        return {
            "signal": "BUY",
            "symbols": symbols,
            "strategy": "Santa_Rally",
            "hold_days": 42,
            "entry_window": "Dec 1 - Dec 3",
            "friction_per_trade_pct": 0.05,  # blended
        }
    elif today.month in (12, 1, 2):
        # In position
        return {
            "signal": "HOLD",
            "strategy": "Santa_Rally",
            "hold_until": "Feb 1 (approx)",
        }
    else:
        return {"signal": "none", "reason": f"month={today.month} not in Santa window"}


def evaluate_btc_halving(today: pd.Timestamp) -> dict:
    """Check if today is within ±180d of a halving."""
    for hd in HALVING_DATES:
        diff = abs((today - hd).days)
        if diff <= 180:
            df = load("BTC")
            price = df.loc[df.index <= today, "close"].iloc[-1] if not df.empty else 0
            return {
                "signal": "BUY",
                "symbol": "BTC",
                "strategy": "BTC_Halving",
                "halving_date": str(hd.date()),
                "days_to_halving": (hd - today).days,
                "entry_price": float(price),
                "hold_days": 360,  # full ±180d window
                "friction_pct": FRICTION["crypto"] * 100,
            }
    return {"signal": "none", "reason": "not within ±180d of any halving"}


def evaluate_btcd_to_eth(today: pd.Timestamp) -> dict:
    """Check if ETH/BTC ratio is at 250-day low."""
    btc = load("BTC")
    eth = load("ETH")
    if btc.empty or eth.empty:
        return {"signal": "none", "reason": "missing data"}
    
    df = pd.concat([btc["close"].rename("BTC"), eth["close"].rename("ETH")], axis=1).dropna()
    df = df[df.index <= today]
    if len(df) < 250:
        return {"signal": "none", "reason": "insufficient lookback"}
    
    df["ratio"] = df["ETH"] / df["BTC"]
    df["ratio_min"] = df["ratio"].rolling(250, min_periods=60).min()
    df["ratio_max"] = df["ratio"].rolling(250, min_periods=60).max()
    df["ratio_pct"] = (df["ratio"] - df["ratio_min"]) / (df["ratio_max"] - df["ratio_min"])
    
    if df["ratio_pct"].iloc[-1] < 0.10:
        return {
            "signal": "BUY",
            "symbol": "ETH",
            "strategy": "BTCD_to_ETH",
            "eth_price": float(df["ETH"].iloc[-1]),
            "ratio_pct": float(df["ratio_pct"].iloc[-1]),
            "hold_days": 180,
            "friction_pct": FRICTION["crypto"] * 100,
        }
    return {"signal": "none", "reason": f"ratio_pct {df['ratio_pct'].iloc[-1]:.2f} not below 0.10"}


def evaluate_dxy_q1(today: pd.Timestamp) -> dict:
    """Check if today is DXY Q1 entry window (Jan 1-3)."""
    if today.month == 1 and today.day <= 3:
        df = load("DXY")
        price = df.loc[df.index <= today, "close"].iloc[-1] if not df.empty else 0
        return {
            "signal": "BUY",
            "symbol": "DXY",
            "strategy": "DXY_Q1",
            "entry_price": float(price),
            "hold_days": 60,
            "friction_pct": FRICTION["fx"] * 100,
        }
    elif today.month in (1, 2, 3):
        return {"signal": "HOLD", "strategy": "DXY_Q1", "hold_until": "end of Q1"}
    else:
        return {"signal": "none", "reason": f"month={today.month} not in Q1"}


# Simplified FOMC list — replace with current year's actual dates
FOMC_DATES_2026 = [
    pd.Timestamp("2026-01-28"),
    pd.Timestamp("2026-03-18"),
    pd.Timestamp("2026-04-29"),
    pd.Timestamp("2026-06-17"),
    pd.Timestamp("2026-07-29"),
    pd.Timestamp("2026-09-16"),
    pd.Timestamp("2026-10-28"),
    pd.Timestamp("2026-12-10"),
]


def evaluate_vix_preevent(today: pd.Timestamp) -> dict:
    """Check if today is within 20 days before an FOMC meeting."""
    for fomc in FOMC_DATES_2026:
        diff = (fomc - today).days
        if 5 < diff <= 20:
            df = load("VIX")
            price = df.loc[df.index <= today, "close"].iloc[-1] if not df.empty else 0
            return {
                "signal": "BUY",
                "symbol": "VIX",
                "strategy": "VIX_PreEvent",
                "fomc_date": str(fomc.date()),
                "days_to_fomc": diff,
                "entry_price": float(price),
                "hold_days": 20,
                "friction_pct": FRICTION["vol"] * 100,
            }
    return {"signal": "none", "reason": "not in 5-20d pre-FOMC window"}


# ============================================================================
# Seasonal calendar
# ============================================================================

SEASONAL_CALENDAR = {
    1:  ["Santa_Rally", "BTC_Halving", "BTCD_to_ETH"],
    2:  ["Santa_Rally", "BTC_Halving", "BTCD_to_ETH"],
    3:  ["DXY_Q1", "BTC_Halving", "BTCD_to_ETH"],
    4:  ["VIX_PreEvent", "BTC_Halving", "BTCD_to_ETH"],
    5:  ["Anchor_Gold", "BTC_Halving", "BTCD_to_ETH"],
    6:  ["Anchor_Gold", "VIX_PreEvent", "BTC_Halving", "BTCD_to_ETH"],
    7:  ["Anchor_Gold", "BTC_Halving", "BTCD_to_ETH"],
    8:  ["Anchor_Gold", "BTC_Halving", "BTCD_to_ETH"],
    9:  ["VIX_PreEvent", "BTC_Halving", "BTCD_to_ETH"],
    10: ["Anchor_Gold", "BTC_Halving", "BTCD_to_ETH"],
    11: ["Anchor_Gold", "BTC_Halving", "BTCD_to_ETH"],
    12: ["Santa_Rally", "BTC_Halving", "BTCD_to_ETH"],
}


# ============================================================================
# Main signal generation
# ============================================================================

def generate_signals(today: pd.Timestamp, variation: str = "B1") -> dict:
    """Generate today's signals for the specified variation."""
    
    # Evaluate each strategy
    signals = {
        "Anchor_Gold": evaluate_anchor_gold(today),
        "Santa_Rally": evaluate_santa_rally(today),
        "BTC_Halving": evaluate_btc_halving(today),
        "BTCD_to_ETH": evaluate_btcd_to_eth(today),
        "DXY_Q1": evaluate_dxy_q1(today),
        "VIX_PreEvent": evaluate_vix_preevent(today),
    }
    
    # Apply variation-specific filtering
    month = today.month
    active_strategies = SEASONAL_CALENDAR.get(month, [])
    
    if variation.startswith("A"):
        # Equal weight — all strategies always active
        filtered = signals
    elif variation.startswith("B"):
        # Seasonal rotation — only in-season strategies
        filtered = {k: v for k, v in signals.items() if k in active_strategies}
    elif variation.startswith("C"):
        # Risk parity — same as A but different sizing
        filtered = signals
    else:
        filtered = signals
    
    # Money-flow filter
    if variation.endswith("2"):  # A2, B2, C2
        for s_name, sig in filtered.items():
            if sig.get("signal") == "BUY" and "symbol" in sig:
                mf = compute_money_flow(sig["symbol"], today)
                if mf < 0:
                    sig["signal"] = "SKIP"
                    sig["reason"] = f"money flow negative ({mf})"
    
    return {
        "date": str(today.date()),
        "variation": variation,
        "month_active_strategies": active_strategies,
        "signals": filtered,
    }


def compute_money_flow(symbol: str, today: pd.Timestamp) -> int:
    """Compute money flow signal for a symbol."""
    df = load(symbol)
    if df.empty:
        return 0
    
    df_today = df[df.index <= today].tail(60)
    if len(df_today) < 20:
        return 0
    
    tp = (df_today["high"] + df_today["low"] + df_today["close"]) / 3
    vol = df_today["volume"]
    if vol.sum() == 0:
        return 0
    
    vwap = (tp * vol).sum() / vol.sum()
    price = df_today["close"].iloc[-1]
    
    # OBV direction (20-bar)
    obv = 0
    for i in range(1, min(21, len(df_today))):
        diff = df_today["close"].iloc[i] - df_today["close"].iloc[i-1]
        if diff > 0:
            obv += vol.iloc[i]
        elif diff < 0:
            obv -= vol.iloc[i]
    
    return 1 if (price > vwap and obv > 0) else -1


# ============================================================================
# Dashboard HTML generation
# ============================================================================

def generate_dashboard_html(signal_data: dict, out_path: Path):
    """Generate HTML dashboard showing today's signals."""
    
    today_str = signal_data["date"]
    variation = signal_data["variation"]
    signals = signal_data["signals"]
    
    buy_signals = [s for s in signals.values() if s.get("signal") == "BUY"]
    hold_signals = [s for s in signals.values() if s.get("signal") == "HOLD"]
    none_signals = [s for s in signals.values() if s.get("signal") == "none"]
    skip_signals = [s for s in signals.values() if s.get("signal") == "SKIP"]
    
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Year-Round Investment v2 — Signals for {today_str}</title>
<style>
  body {{
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif;
    margin: 0; padding: 30px; background: #f5f5f4; color: #20201d;
    line-height: 1.6;
  }}
  .header {{
    border-left: 6px solid #94771d;
    padding: 10px 20px;
    background: #e9e7e2;
    margin-bottom: 30px;
  }}
  .header h1 {{ margin: 0 0 5px 0; font-size: 24px; color: #20201d; }}
  .header .meta {{ color: #838079; font-size: 14px; }}
  .section {{
    background: white; padding: 20px; margin-bottom: 20px;
    border-radius: 4px; box-shadow: 0 1px 3px rgba(0,0,0,0.08);
  }}
  .section h2 {{ color: #94771d; margin-top: 0; font-size: 18px; }}
  .signal-card {{
    border-left: 4px solid #94771d;
    padding: 12px 16px;
    background: #f5f4f3;
    margin-bottom: 10px;
  }}
  .signal-card.buy {{ border-left-color: #458c5d; background: #f0f7f1; }}
  .signal-card.hold {{ border-left-color: #9f8550; background: #fbf6e8; }}
  .signal-card.skip {{ border-left-color: #934d46; background: #fbf0ef; }}
  .signal-card.none {{ border-left-color: #c2bdae; background: #f5f5f4; }}
  .signal-card .strategy {{ font-weight: bold; font-size: 16px; }}
  .signal-card .symbol {{ color: #94771d; font-weight: bold; }}
  .signal-card .reason {{ color: #838079; font-size: 13px; margin-top: 4px; }}
  .stat-grid {{
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 15px;
    margin-bottom: 20px;
  }}
  .stat {{
    background: white;
    padding: 15px;
    border-left: 3px solid #94771d;
    border-radius: 4px;
  }}
  .stat .value {{ font-size: 28px; font-weight: bold; color: #20201d; }}
  .stat .label {{ font-size: 11px; color: #838079; text-transform: uppercase; letter-spacing: 1px; }}
  table {{ width: 100%; border-collapse: collapse; }}
  th {{ background: #6f6549; color: white; padding: 8px; text-align: left; font-size: 13px; }}
  td {{ padding: 8px; border-bottom: 1px solid #c2bdae; font-size: 13px; }}
  tr:nth-child(even) {{ background: #f5f4f3; }}
  .calendar {{
    display: grid;
    grid-template-columns: repeat(12, 1fr);
    gap: 5px;
    margin-top: 10px;
  }}
  .month {{
    padding: 10px 5px;
    background: #f5f4f3;
    border-radius: 3px;
    text-align: center;
    font-size: 11px;
  }}
  .month.active {{ background: #94771d; color: white; }}
  .month .name {{ font-weight: bold; display: block; margin-bottom: 4px; }}
  .month .strats {{ font-size: 9px; opacity: 0.8; }}
</style>
</head>
<body>
<div class="header">
  <h1>Year-Round Investment Framework v2 — Signal Dashboard</h1>
  <div class="meta">Date: <strong>{today_str}</strong> &nbsp;·&nbsp; Variation: <strong>{variation}</strong> &nbsp;·&nbsp; Active strategies this month: {', '.join(signal_data['month_active_strategies'])}</div>
</div>

<div class="stat-grid">
  <div class="stat">
    <div class="value">{len(buy_signals)}</div>
    <div class="label">Buy signals</div>
  </div>
  <div class="stat">
    <div class="value">{len(hold_signals)}</div>
    <div class="label">Hold positions</div>
  </div>
  <div class="stat">
    <div class="value">{len(skip_signals)}</div>
    <div class="label">Skipped (MF filter)</div>
  </div>
  <div class="stat">
    <div class="value">{len(none_signals)}</div>
    <div class="label">No signal</div>
  </div>
</div>
"""
    
    if buy_signals:
        html += '<div class="section"><h2>Buy Signals — Action Required</h2>\n'
        for sig in buy_signals:
            html += '<div class="signal-card buy">\n'
            html += f'  <div class="strategy">{sig["strategy"]}</div>\n'
            if "symbol" in sig:
                html += f'  <div>Symbol: <span class="symbol">{sig["symbol"]}</span> &nbsp;·&nbsp; Entry: ${sig.get("entry_price", 0):.2f}</div>\n'
            elif "symbols" in sig:
                html += f'  <div>Symbols: <span class="symbol">{", ".join(sig["symbols"])}</span></div>\n'
            html += f'  <div>Hold: {sig.get("hold_days", 0)} days &nbsp;·&nbsp; Friction: {sig.get("friction_pct", 0):.2f}%</div>\n'
            if "halving_date" in sig:
                html += f'  <div>Halving date: {sig["halving_date"]} ({sig["days_to_halving"]:+d}d)</div>\n'
            if "fomc_date" in sig:
                html += f'  <div>FOMC date: {sig["fomc_date"]} ({sig["days_to_fomc"]:+d}d)</div>\n'
            html += '</div>\n'
        html += '</div>\n'
    
    if hold_signals:
        html += '<div class="section"><h2>Hold Positions — In Progress</h2>\n'
        for sig in hold_signals:
            html += '<div class="signal-card hold">\n'
            html += f'  <div class="strategy">{sig["strategy"]}</div>\n'
            html += f'  <div class="reason">Hold until: {sig.get("hold_until", "exit signal")}</div>\n'
            html += '</div>\n'
        html += '</div>\n'
    
    if skip_signals:
        html += '<div class="section"><h2>Skipped — Money Flow Filter</h2>\n'
        for sig in skip_signals:
            html += '<div class="signal-card skip">\n'
            html += f'  <div class="strategy">{sig["strategy"]}</div>\n'
            html += f'  <div class="reason">{sig.get("reason", "money flow negative")}</div>\n'
            html += '</div>\n'
        html += '</div>\n'
    
    # Calendar
    html += '<div class="section"><h2>Seasonal Calendar</h2>\n'
    html += '<div class="calendar">\n'
    month_names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    for m in range(1, 13):
        active = "active" if m == signal_data["date_parsed"].month else ""
        strats = ", ".join(SEASONAL_CALENDAR.get(m, []).copy())[:30]
        html += f'<div class="month {active}"><span class="name">{month_names[m-1]}</span><span class="strats">{strats}</span></div>\n'
    html += '</div>\n</div>\n'
    
    # No signals
    if none_signals:
        html += '<div class="section"><h2>No Active Signal — Strategy Status</h2>\n'
        html += '<table><thead><tr><th>Strategy</th><th>Status</th><th>Reason</th></tr></thead><tbody>\n'
        for s_name, sig in signals.items():
            if sig.get("signal") == "none":
                html += f'<tr><td><strong>{s_name}</strong></td><td>None</td><td>{sig.get("reason", "")}</td></tr>\n'
        html += '</tbody></table>\n</div>\n'
    
    html += """
<div class="section">
  <h2>Disclaimer</h2>
  <p style="font-size: 12px; color: #838079;">
  This signal generator produces mechanical signals from the v2 backtest framework. 
  All signals are <strong>educational</strong> and should not be construed as investment advice. 
  Past performance is not indicative of future results. Always conduct your own due diligence 
  before deploying capital.
  </p>
</div>
</body>
</html>
"""
    
    out_path.write_text(html, encoding="utf-8")
    print(f"✅ Dashboard saved: {out_path}")


# ============================================================================
# CSV signal output
# ============================================================================

def generate_signals_csv(signal_data: dict, out_path: Path):
    """Generate CSV of today's signals."""
    rows = []
    for s_name, sig in signal_data["signals"].items():
        row = {
            "date": signal_data["date"],
            "variation": signal_data["variation"],
            "strategy": s_name,
            "signal": sig.get("signal", ""),
            "symbol": sig.get("symbol", sig.get("symbols", "")),
            "entry_price": sig.get("entry_price", ""),
            "hold_days": sig.get("hold_days", ""),
            "friction_pct": sig.get("friction_pct", ""),
            "reason": sig.get("reason", ""),
        }
        rows.append(row)
    
    df = pd.DataFrame(rows)
    df.to_csv(out_path, index=False)
    print(f"✅ Signals CSV saved: {out_path}")


# ============================================================================
# Main
# ============================================================================

def main():
    parser = argparse.ArgumentParser(description="Year-Round Investment v2 Daily Signal Generator")
    parser.add_argument("--date", type=str, default=None,
                        help="Date YYYY-MM-DD (default: today)")
    parser.add_argument("--variation", type=str, default="B1",
                        choices=["A1", "A2", "B1", "B2", "C1", "C2"],
                        help="Portfolio variation (default: B1)")
    args = parser.parse_args()
    
    if args.date:
        today = pd.Timestamp(args.date)
    else:
        today = pd.Timestamp.now().normalize()
    
    print(f"=" * 60)
    print(f"Year-Round Investment v2 — Daily Signal Generator")
    print(f"=" * 60)
    print(f"Date: {today.date()}")
    print(f"Variation: {args.variation}")
    print()
    
    # Generate signals
    signal_data = generate_signals(today, args.variation)
    signal_data["date_parsed"] = today
    
    # Print summary
    print(f"Active strategies this month: {', '.join(signal_data['month_active_strategies'])}")
    print()
    print("Signals:")
    for s_name, sig in signal_data["signals"].items():
        status = sig.get("signal", "none")
        symbol = sig.get("symbol", sig.get("symbols", ""))
        reason = sig.get("reason", "")
        print(f"  [{status:>5}] {s_name:20s} {symbol:20s} {reason}")
    
    # Save outputs
    csv_path = SIGNALS_DIR / f"{today.date()}_signals.csv"
    json_path = SIGNALS_DIR / f"{today.date()}_signals.json"
    html_path = DASHBOARD_DIR / "dashboard.html"
    
    generate_signals_csv(signal_data, csv_path)
    
    # Save JSON (without the parsed date)
    json_data = {k: v for k, v in signal_data.items() if k != "date_parsed"}
    with open(json_path, "w") as f:
        json.dump(json_data, f, indent=2, default=str)
    print(f"✅ Signals JSON saved: {json_path}")
    
    generate_dashboard_html(signal_data, html_path)


if __name__ == "__main__":
    main()
