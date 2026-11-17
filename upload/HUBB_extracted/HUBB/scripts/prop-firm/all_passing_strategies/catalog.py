"""
Strategy catalog — every EA in TIER_1_prevalidated/1a_mt5_eas_22_standalone/
mapped to (strategy_class, params, symbol, timeframe, hypothesis).

The 1b v8 strategies and 1c Milkman strategies are also listed but marked
as `data_status="missing_external"` because they require data not in data.zip
(BTC dominance, DXY, VIX, options chain, individual stock prices).
"""
from engine import (SMA_Cross, SMA_Cross_ST, Turtle_Momentum, Kaufman_AMA,
                    Kaufman_AMA_ST, RSI2_ST_Filtered, Dual_Momentum,
                    BB_RSI_Combo, DMA21_Structure)


# 22 EA strategies — fully backtestable with the supplied OHLCV data
EA_STRATEGIES = [
    # 21DMA_Structure (XAUUSD D1 + H4)
    {"id": "21DMA_Structure_XAUUSD_D1", "strat": DMA21_Structure,
     "params": dict(ma_period=21, sl_atr=0.5, tp_rr=2.0, max_bars=50, cooldown=5, atr_period=14),
     "symbol": "XAUUSD", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},
    {"id": "21DMA_Structure_XAUUSD_H4", "strat": DMA21_Structure,
     "params": dict(ma_period=21, sl_atr=0.5, tp_rr=2.0, max_bars=50, cooldown=5, atr_period=14),
     "symbol": "XAUUSD", "timeframe": "4h", "tier": "T2", "gates": "11/12",
     "data_status": "ok"},

    # BB_RSI_Combo (US30 D1)
    {"id": "BB_RSI_Combo_US30_D1", "strat": BB_RSI_Combo,
     "params": dict(bb_period=20, bb_k=2.0, rsi_period=14, rsi_long=30, rsi_short=70,
                    atr_period=14, sl_atr=1.5, tp_atr=3.0, max_bars=50),
     "symbol": "US30", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},

    # Dual_Momentum (ETHUSD, US500, XAUUSD — all D1)
    {"id": "Dual_Momentum_ETHUSD_D1", "strat": Dual_Momentum,
     "params": dict(sma_period=30, mom_period=10, atr_period=14, sl_atr=1.5, tp_atr=3.0, max_bars=50),
     "symbol": "ETHUSD", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},
    {"id": "Dual_Momentum_US500_D1", "strat": Dual_Momentum,
     "params": dict(sma_period=30, mom_period=10, atr_period=14, sl_atr=1.5, tp_atr=3.0, max_bars=50),
     "symbol": "US500", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},
    {"id": "Dual_Momentum_XAUUSD_D1", "strat": Dual_Momentum,
     "params": dict(sma_period=30, mom_period=10, atr_period=14, sl_atr=1.5, tp_atr=3.0, max_bars=50),
     "symbol": "XAUUSD", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},

    # Kaufman_AMA_ST (5 variants)
    {"id": "Kaufman_AMA_ST_BTCUSD_H4", "strat": Kaufman_AMA_ST,
     "params": dict(ama_period=10, fast=2, slow=30, min_er=0.3, st_period=10, st_mult=3.0,
                    atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50),
     "symbol": "BTCUSD", "timeframe": "4h", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},
    {"id": "Kaufman_AMA_ST_ETHUSD_D1", "strat": Kaufman_AMA_ST,
     "params": dict(ama_period=10, fast=2, slow=30, min_er=0.3, st_period=10, st_mult=3.0,
                    atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50),
     "symbol": "ETHUSD", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},
    {"id": "Kaufman_AMA_ST_ETHUSD_H4", "strat": Kaufman_AMA_ST,
     "params": dict(ama_period=10, fast=2, slow=30, min_er=0.3, st_period=10, st_mult=3.0,
                    atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50),
     "symbol": "ETHUSD", "timeframe": "4h", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},
    {"id": "Kaufman_AMA_ST_US500_D1", "strat": Kaufman_AMA_ST,
     "params": dict(ama_period=10, fast=2, slow=30, min_er=0.3, st_period=10, st_mult=3.0,
                    atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50),
     "symbol": "US500", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},
    {"id": "Kaufman_AMA_ST_XAUUSD_H4", "strat": Kaufman_AMA_ST,
     "params": dict(ama_period=10, fast=2, slow=30, min_er=0.3, st_period=10, st_mult=3.0,
                    atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50),
     "symbol": "XAUUSD", "timeframe": "4h", "tier": "T2", "gates": "11/12",
     "data_status": "ok"},

    # Kaufman_AMA (USDJPY D1)
    {"id": "Kaufman_AMA_USDJPY_D1", "strat": Kaufman_AMA,
     "params": dict(ama_period=10, fast=2, slow=30, min_er=0.3, atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50),
     "symbol": "USDJPY", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},

    # RSI2_ST_Filtered (4 variants)
    {"id": "RSI2_ST_Filtered_ETHUSD_H4", "strat": RSI2_ST_Filtered,
     "params": dict(rsi_period=2, rsi_long=10, rsi_short=90, st_period=10, st_mult=3.0,
                    atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=50),
     "symbol": "ETHUSD", "timeframe": "4h", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},
    {"id": "RSI2_ST_Filtered_EURJPY_D1", "strat": RSI2_ST_Filtered,
     "params": dict(rsi_period=2, rsi_long=10, rsi_short=90, st_period=10, st_mult=3.0,
                    atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=50),
     "symbol": "EURJPY", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},
    {"id": "RSI2_ST_Filtered_GBPUSD_D1", "strat": RSI2_ST_Filtered,
     "params": dict(rsi_period=2, rsi_long=10, rsi_short=90, st_period=10, st_mult=3.0,
                    atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=50),
     "symbol": "GBPUSD", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},
    {"id": "RSI2_ST_Filtered_XAUUSD_D1", "strat": RSI2_ST_Filtered,
     "params": dict(rsi_period=2, rsi_long=10, rsi_short=90, st_period=10, st_mult=3.0,
                    atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=50),
     "symbol": "XAUUSD", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},

    # SMA_Cross (GBPUSD D1)
    {"id": "SMA_Cross_GBPUSD_D1", "strat": SMA_Cross,
     "params": dict(fast=10, slow=30, atr_period=14, sl_atr=1.5, tp_atr=3.0, max_bars=50),
     "symbol": "GBPUSD", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},

    # SMA_Cross_ST (XAUUSD H4)
    {"id": "SMA_Cross_ST_XAUUSD_H4", "strat": SMA_Cross_ST,
     "params": dict(fast=10, slow=30, st_period=10, st_mult=3.0, atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=50),
     "symbol": "XAUUSD", "timeframe": "4h", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},

    # Turtle_Momentum (4 variants)
    {"id": "Turtle_Momentum_BTCUSD_D1", "strat": Turtle_Momentum,
     "params": dict(breakout=120, exit_period=40, atr_period=20, atr_stop=2.0, tp_rr=2.0, max_bars=15),
     "symbol": "BTCUSD", "timeframe": "1d", "tier": "T2", "gates": "11/12",
     "data_status": "ok"},
    {"id": "Turtle_Momentum_ETHUSD_D1", "strat": Turtle_Momentum,
     "params": dict(breakout=120, exit_period=40, atr_period=20, atr_stop=2.0, tp_rr=2.0, max_bars=15),
     "symbol": "ETHUSD", "timeframe": "1d", "tier": "T2", "gates": "11/12",
     "data_status": "ok"},
    {"id": "Turtle_Momentum_USDJPY_D1", "strat": Turtle_Momentum,
     "params": dict(breakout=120, exit_period=40, atr_period=20, atr_stop=2.0, tp_rr=2.0, max_bars=15),
     "symbol": "USDJPY", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},
    {"id": "Turtle_Momentum_XAUUSD_D1", "strat": Turtle_Momentum,
     "params": dict(breakout=120, exit_period=40, atr_period=20, atr_stop=2.0, tp_rr=2.0, max_bars=15),
     "symbol": "XAUUSD", "timeframe": "1d", "tier": "T3", "gates": "10/12",
     "data_status": "ok"},
]


# v8 canonical fractal strategies (1b) — require external data
V8_STRATEGIES = [
    {"id": "v8_btcd_strategy", "source": "51_v8_btcd_strategy_backtest.py",
     "data_required": "BTC dominance (BTC.D) daily series, 2017+",
     "data_status": "missing_external",
     "hypothesis": "Buy alts when BTC.D > 90%, hold 180 days. Structural: BTC dominance cycles with risk-on/off."},
    {"id": "v8_halving_strategy", "source": "52_v8_halving_strategy_backtest.py",
     "data_required": "BTC halving dates + BTC daily close, 2012+",
     "data_status": "missing_btc_halving_calendar",
     "hypothesis": "Buy BTC 180d pre-halving, sell 180d post. Structural: supply shock."},
    {"id": "v8_dxy_santa", "source": "53_v8_dxy_santa_strategy_backtest.py",
     "data_required": "DXY index daily + SPX daily, 2010+",
     "data_status": "missing_dxy_data",
     "hypothesis": "DXY presidential cycle + Santa rally seasonal patterns."},
    {"id": "v8_vix_preevent_anchor_altcoin", "source": "54_v8_vix_preevent_anchor_altcoin.py",
     "data_required": "VIX index + altcoin prices, 2018+",
     "data_status": "missing_vix_data",
     "hypothesis": "VIX pre-event decomp + anchor trade + altcoin halving composite."},
    {"id": "v8_composite_portfolio", "source": "55_v8_composite_portfolio.py",
     "data_required": "All of the above",
     "data_status": "missing_external",
     "hypothesis": "Composite portfolio of v8 strategies."},
]


# Milkman deployed strategies (1c) — HTML/markdown descriptions, no executable code
MILKMAN_STRATEGIES = [
    {"id": "atr_premium_selling", "source": "atr-premium-selling/content.md",
     "data_required": "SPXW weekly option chain + SPX OHLC, 2020+",
     "data_status": "missing_options_data",
     "hypothesis": "Weekly put credit spread at -1 ATR level, Monday open. PF 2.09, 95.3% win rate (per study)."},
    {"id": "bilbo_box_options_v2", "source": "bilbo-box-options-v2/content.md",
     "data_required": "Equity + ETF options chain, multi-asset",
     "data_status": "missing_options_data",
     "hypothesis": "Box breakout options strategy v2 with trail exits, 4% sizing."},
    {"id": "bilbo_daily", "source": "bilbo-daily/content.md",
     "data_required": "30 liquid US stock daily OHLC + 21EMA + 50EMA",
     "data_status": "missing_individual_stock_data",
     "hypothesis": "Daily Bilbo box breakout on liquid US names; compression box + buy-stop at box high above 21EMA."},
    {"id": "swing_gg_stocks", "source": "swing-gg-stocks/content.md",
     "data_required": "17 large-cap stock monthly OHLC + monthly ATR",
     "data_status": "missing_individual_stock_data",
     "hypothesis": "Monthly-ATR Golden Gate swing trade on 17 stocks; only short rule survived all tests."},
]


# CFD strategies — get the extra risk-method sweep per user request
# CFD = BTCUSD, ETHUSD, XAUUSD, US30, US500, USTEC, USDJPY (indices & metals & crypto)
def is_cfd(symbol: str) -> bool:
    return symbol.upper() in ("BTCUSD", "ETHUSD", "XAUUSD", "US30", "US500", "USTEC", "USDJPY")


# Sizing scenarios to test side-by-side
SIZING_SCENARIOS = [
    {"name": "small_retail",  "initial_capital": 10_000,  "risk_pct": 1.0, "portfolio_heat_pct": 3.0,
     "label": "$10k / 1% risk"},
    {"name": "mid_retail",    "initial_capital": 25_000,  "risk_pct": 0.5, "portfolio_heat_pct": 4.0,
     "label": "$25k / 0.5% risk"},
    {"name": "larger_book",   "initial_capital": 100_000, "risk_pct": 0.2, "portfolio_heat_pct": 5.0,
     "label": "$100k / 0.2% risk"},
]


# Cost scenarios — all three computed per Ch. 15
COST_SCENARIOS = ["optimistic", "realistic", "pessimistic"]


# CFD risk-method sweep — fixed %, ATR SL, no-SL+max-risk with TP variations
CFD_RISK_METHODS = [
    {"name": "fixed_pct_0_5",  "sizing_mode": "FIXED_PCT", "risk_pct": 0.5, "label": "Fixed 0.5% / ATR SL"},
    {"name": "fixed_pct_1",    "sizing_mode": "FIXED_PCT", "risk_pct": 1.0, "label": "Fixed 1% / ATR SL"},
    {"name": "fixed_pct_2",    "sizing_mode": "FIXED_PCT", "risk_pct": 2.0, "label": "Fixed 2% / ATR SL"},
    {"name": "atr_sl_1_5",     "sizing_mode": "ATR_SL",    "risk_pct": 1.0, "label": "ATR SL 1.5x"},
    {"# no-SL methods with TP variations": "——"},
    {"name": "no_sl_tp_1r",    "sizing_mode": "NO_SL_MAX_RISK_FIXED_TP", "risk_pct": 1.0, "tp_rr": 1.0, "label": "No SL / TP 1R"},
    {"name": "no_sl_tp_1_5r",  "sizing_mode": "NO_SL_MAX_RISK_FIXED_TP", "risk_pct": 1.0, "tp_rr": 1.5, "label": "No SL / TP 1.5R"},
    {"name": "no_sl_tp_2r",    "sizing_mode": "NO_SL_MAX_RISK_FIXED_TP", "risk_pct": 1.0, "tp_rr": 2.0, "label": "No SL / TP 2R"},
    {"name": "no_sl_tp_2_5r",  "sizing_mode": "NO_SL_MAX_RISK_FIXED_TP", "risk_pct": 1.0, "tp_rr": 2.5, "label": "No SL / TP 2.5R"},
    {"name": "no_sl_tp_3r",    "sizing_mode": "NO_SL_MAX_RISK_FIXED_TP", "risk_pct": 1.0, "tp_rr": 3.0, "label": "No SL / TP 3R"},
]
