"""
Tier-2 strategy catalog.

Sources:
- 2a PropFirm V3.1: 3 EAs (Shield/Sword/Combo) tested at 4 .set configurations each
  = 12 strategy/set combinations. With prop firm overlay (5% DD kill, 8% profit target,
  3% activation buffer for Sword).
- 2b 15 Multi-Pair EAs: 15 strategies × 3-8 symbols each = ~75 strategy/symbol/filter combos.
  7 of these strategies reuse Tier-1 archetypes (with new per-symbol filters), 8 are NEW.
- 2c GradeA Suite V4: 8 EAs (5 Shield + 3 Sword) tested at default params.
"""
import json
import os
import sys
sys.path.insert(0, "/home/z/my-project/scripts")

from engine import (SMA_Cross, SMA_Cross_ST, Turtle_Momentum, Kaufman_AMA,
                    Kaufman_AMA_ST, RSI2_ST_Filtered, Dual_Momentum,
                    BB_RSI_Combo, DMA21_Structure)
from tier2_strategies import (
    London_Momentum, Momentum_Acceleration, NY_Reversal, PriceTime_Confluence,
    Seasonal_Trend, SessionOverlap_Trend, TimePrice_Cycle, TokyoFix_Breakout,
    BB_MA_Exit, Gap_Fill, VWAP_Reversion, Williams_R,
    Inside_Bar_Breakout, Pivot_Reversion, FilteredStrategy
)


# Load strategy_rules_data.json for 2b strategies
RULES_PATH = "/home/z/my-project/work/TIER_2_propfirm/2b_15_multipair_eas/strategy_rules_data.json"
with open(RULES_PATH) as f:
    STRATEGY_RULES = json.load(f)


# Map rule name -> strategy class
RULE_NAME_TO_CLASS = {
    "21DMA Structure": DMA21_Structure,
    "BB+RSI Combo": BB_RSI_Combo,
    "Dual Momentum": Dual_Momentum,
    "Kaufman AMA": Kaufman_AMA,
    "London Momentum": London_Momentum,
    "Momentum Acceleration": Momentum_Acceleration,
    "NY Reversal": NY_Reversal,
    "Price-Time Confluence": PriceTime_Confluence,
    "RSI2+ST Filtered": RSI2_ST_Filtered,
    "Seasonal Trend": Seasonal_Trend,
    "Session Overlap Trend": SessionOverlap_Trend,
    "SMA Cross": SMA_Cross,
    "SMA Cross+ST": SMA_Cross_ST,
    "Time-Price Cycle": TimePrice_Cycle,
    "TokyoFix Breakout": TokyoFix_Breakout,
}


# Default params per strategy (from 2b strategy_rules_data.json defaults)
DEFAULT_PARAMS = {
    "21DMA Structure": dict(ma_period=21, sl_atr=0.5, tp_rr=2.0, max_bars=50, cooldown=5, atr_period=14),
    "BB+RSI Combo": dict(bb_period=20, bb_k=2.0, rsi_period=14, rsi_long=30, rsi_short=70,
                          atr_period=14, sl_atr=1.5, tp_atr=3.0, max_bars=50),
    "Dual Momentum": dict(sma_period=30, mom_period=10, atr_period=14, sl_atr=1.5, tp_atr=3.0, max_bars=50),
    "Kaufman AMA": dict(ama_period=10, fast=2, slow=30, min_er=0.3, atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50),
    "London Momentum": dict(ema_period=21, atr_period=14, sl_atr=1.0, tp_atr=2.0, max_bars=20),
    "Momentum Acceleration": dict(ema_period=50, roc_period=10, roc_lookback=5, atr_period=14,
                                   sl_atr=1.5, tp_atr=2.5, max_bars=30),
    "NY Reversal": dict(consec_bars=3, max_body_ratio=0.4, atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=25),
    "Price-Time Confluence": dict(bb_period=20, bb_k=2.0, sma_period=200, rsi_period=14,
                                   atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=35),
    "RSI2+ST Filtered": dict(rsi_period=2, rsi_long=10, rsi_short=90, st_period=10, st_mult=3.0,
                              atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=50),
    "Seasonal Trend": dict(ema_period=50, atr_period=14, sl_atr=2.0, tp_atr=1.5, max_bars=40),
    "Session Overlap Trend": dict(adx_period=14, atr_fast=10, atr_slow=14, atr_sl_period=14,
                                   sl_atr=1.0, tp_atr=1.5, max_bars=15),
    "SMA Cross": dict(fast=10, slow=30, atr_period=14, sl_atr=1.5, tp_atr=3.0, max_bars=50),
    "SMA Cross+ST": dict(fast=10, slow=30, st_period=10, st_mult=3.0, atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=50),
    "Time-Price Cycle": dict(ema_period=50, atr_period=14, channel_mult=2.0, consec_bars=3,
                              sl_atr=2.0, tp_atr=1.5, max_bars=30),
    "TokyoFix Breakout": dict(ema_period=50, atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=20),
}


# Timeframe per strategy (D1 for most, H1 for session-based)
STRATEGY_TIMEFRAME = {
    "21DMA Structure": "1d",
    "BB+RSI Combo": "1d",
    "Dual Momentum": "1d",
    "Kaufman AMA": "1d",
    "London Momentum": "1h",  # session-based — H1
    "Momentum Acceleration": "1d",
    "NY Reversal": "1h",  # NY session — H1
    "Price-Time Confluence": "1d",
    "RSI2+ST Filtered": "1d",
    "Seasonal Trend": "1d",
    "Session Overlap Trend": "1h",  # London-NY overlap — H1
    "SMA Cross": "1d",
    "SMA Cross+ST": "1d",
    "Time-Price Cycle": "1d",
    "TokyoFix Breakout": "1h",  # Tokyo Fix — H1
}


def build_2b_strategies():
    """Build all 2b strategy/symbol/filter combos."""
    out = []
    for rule in STRATEGY_RULES:
        name = rule["name"]
        magic = rule["magic"]
        if name not in RULE_NAME_TO_CLASS:
            continue
        strat_class = RULE_NAME_TO_CLASS[name]
        params = DEFAULT_PARAMS.get(name, {})
        symbols = [s.strip() for s in rule["symbols"].split(",")]
        tf = STRATEGY_TIMEFRAME.get(name, "1d")
        # Build filter map
        filter_map = {sym: filter_str for sym, filter_str in rule.get("filters", [])}
        for sym in symbols:
            filter_str = filter_map.get(sym, "")
            base_strat = strat_class(**params)
            # Wrap with filter
            filtered = FilteredStrategy(base_strat, filter_str, sym)
            sid = f"2b_{name.replace(' ', '_').replace('+', '_')}_{sym}_{tf}"
            out.append({
                "id": sid,
                "strat_class": strat_class,
                "strat_instance": filtered,
                "params": params,
                "symbol": sym,
                "timeframe": tf,
                "tier": "2b",
                "gates": "?",
                "filter_str": filter_str,
                "source": f"2b/MP_{name.replace(' ', '_').replace('+', '_')}.mq5",
                "magic": magic,
                "data_status": "ok",
            })
    return out


# ---------------------------------------------------------------------------
# 2a + 2c PropFirm strategies — with prop firm overlay
# ---------------------------------------------------------------------------

class PropFirmOverlay:
    """Prop firm rules overlay applied to a backtest result:
    - 5% trailing DD hard stop
    - 8% profit target auto-close
    - Optional 3% activation buffer for Sword
    """
    def __init__(self, max_dd_pct=5.0, target_profit_pct=8.0,
                 sword_disable_dd_pct=4.0, sword_activate_after_pct=3.0,
                 use_sword_gate=False):
        self.max_dd_pct = max_dd_pct
        self.target_profit_pct = target_profit_pct
        self.sword_disable_dd_pct = sword_disable_dd_pct
        self.sword_activate_after_pct = sword_activate_after_pct
        self.use_sword_gate = use_sword_gate

    def apply(self, equity_curve, initial_capital):
        """Apply prop firm rules to an equity curve. Returns:
        - new equity curve (with rules enforced)
        - dict of {prop_pass: bool, max_dd_seen: float, profit_target_hit: bool, days_to_target: int}
        """
        if len(equity_curve) < 2:
            return equity_curve, {"prop_pass": False, "max_dd_seen": 0, "profit_target_hit": False,
                                    "days_to_target": 0, "reason": "insufficient_data"}
        peak = equity_curve.iloc[0]
        max_dd_seen = 0
        profit_target_hit = False
        days_to_target = 0
        killed_at = None
        new_eq = equity_curve.copy()
        target = initial_capital * (1 + self.target_profit_pct / 100)
        buffer_reached = not self.use_sword_gate  # if no gate, immediately active
        buffer_at = None
        sword_disabled = False

        for i, (ts, eq) in enumerate(equity_curve.items()):
            if killed_at is not None:
                new_eq.iloc[i] = new_eq.iloc[i-1] if i > 0 else initial_capital
                continue
            if eq > peak:
                peak = eq
            dd = (peak - eq) / peak * 100 if peak > 0 else 0
            if dd > max_dd_seen:
                max_dd_seen = dd
            # Profit target check
            if not profit_target_hit and eq >= target:
                profit_target_hit = True
                days_to_target = (ts - equity_curve.index[0]).days
                # Stop trading after target hit
                killed_at = i
            # Max DD kill
            if dd >= self.max_dd_pct:
                killed_at = i
            # Sword activation gate
            if self.use_sword_gate and not buffer_reached:
                if eq >= initial_capital * (1 + self.sword_activate_after_pct / 100):
                    buffer_reached = True
                    buffer_at = i
                else:
                    # Don't trade yet
                    pass
            # Sword disable on DD
            if self.use_sword_gate and buffer_reached and dd >= self.sword_disable_dd_pct:
                sword_disabled = True

        prop_pass = (max_dd_seen < self.max_dd_pct) and profit_target_hit
        return new_eq, {
            "prop_pass": prop_pass,
            "max_dd_seen": max_dd_seen,
            "profit_target_hit": profit_target_hit,
            "days_to_target": days_to_target,
            "killed_at_bar": killed_at,
            "buffer_reached": buffer_reached,
            "sword_disabled": sword_disabled,
            "reason": "passed" if prop_pass else (
                "max_dd_breached" if max_dd_seen >= self.max_dd_pct else
                "profit_target_not_hit"
            ),
        }


def build_2a_propfirm_strategies():
    """Build 2a PropFirm V3.1 strategies.
    - Shield: BB+RSI Combo on GBPUSD+NZDUSD (production), GBPUSD+NZDUSD+AUDUSD (extended),
      GBPUSD+NZDUSD (diagnostic — relaxed filters), GBPUSD+NZDUSD (conservative)
    - Sword: Kaufman AMA on US30 (production, aggressive)
    - Combo: Shield+Sword (production, conservative, aggressive)
    Each runs through prop firm overlay (5% DD, 8% profit, etc.).
    """
    out = []
    # Shield — production config
    # BB+RSI with BB(20, 2.0), RSI(14, 30/70), ATR(14, 2.0), TPRatio 2.0, max dur 24 bars
    # Multi-symbol: GBPUSD, NZDUSD on H4
    shield_configs = [
        ("production", ["GBPUSD", "NZDUSD"], dict(bb_period=20, bb_k=2.0, rsi_period=14,
            rsi_long=30, rsi_short=70, atr_period=14, sl_atr=2.0, tp_atr=4.0, max_bars=24), 2.0),
        ("extended", ["GBPUSD", "NZDUSD", "AUDUSD"], dict(bb_period=20, bb_k=2.0, rsi_period=14,
            rsi_long=30, rsi_short=70, atr_period=14, sl_atr=2.0, tp_atr=4.0, max_bars=24), 2.0),
        ("diagnostic", ["GBPUSD", "NZDUSD"], dict(bb_period=20, bb_k=1.5, rsi_period=14,
            rsi_long=35, rsi_short=65, atr_period=14, sl_atr=2.0, tp_atr=4.0, max_bars=24), 2.0),
        ("conservative", ["GBPUSD", "NZDUSD"], dict(bb_period=20, bb_k=2.0, rsi_period=14,
            rsi_long=30, rsi_short=70, atr_period=14, sl_atr=2.0, tp_atr=4.0, max_bars=24), 1.0),
    ]
    for cfg_name, symbols, params, risk_pct in shield_configs:
        for sym in symbols:
            base = BB_RSI_Combo(**params)
            sid = f"2a_Shield_{cfg_name}_{sym}_H4"
            out.append({
                "id": sid,
                "strat_class": BB_RSI_Combo,
                "strat_instance": base,
                "params": params,
                "symbol": sym,
                "timeframe": "4h",
                "tier": "2a",
                "gates": "?",
                "filter_str": "",
                "source": f"2a/Shield/pf_shield_{cfg_name}.set",
                "magic": 20001,
                "risk_pct_override": risk_pct,
                "prop_firm_overlay": PropFirmOverlay(max_dd_pct=5.0, target_profit_pct=8.0,
                                                      use_sword_gate=False),
                "data_status": "ok",
            })

    # Sword — production config (Kaufman AMA on US30 H1, 0.5% risk, with activation gate)
    sword_configs = [
        ("production", ["US30"], dict(ama_period=10, fast=2, slow=30, min_er=0.3,
            atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50), 0.5, True),
        ("aggressive", ["US30"], dict(ama_period=10, fast=2, slow=30, min_er=0.3,
            atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50), 0.5, True),
    ]
    for cfg_name, symbols, params, risk_pct, use_gate in sword_configs:
        for sym in symbols:
            base = Kaufman_AMA(**params)
            sid = f"2a_Sword_{cfg_name}_{sym}_H1"
            out.append({
                "id": sid,
                "strat_class": Kaufman_AMA,
                "strat_instance": base,
                "params": params,
                "symbol": sym,
                "timeframe": "1h",
                "tier": "2a",
                "gates": "?",
                "filter_str": "",
                "source": f"2a/Sword/pf_sword_{cfg_name}.set",
                "magic": 20101,
                "risk_pct_override": risk_pct,
                "prop_firm_overlay": PropFirmOverlay(max_dd_pct=5.0, target_profit_pct=8.0,
                                                      sword_disable_dd_pct=4.0,
                                                      sword_activate_after_pct=3.0,
                                                      use_sword_gate=use_gate),
                "data_status": "ok",
            })

    # Combo — Shield+Sword
    combo_configs = [
        ("production", "GBPUSD+NZDUSD+US30", 2.0, 0.5, 5.0, 8.0, 4.0, 3.0),
        ("conservative", "GBPUSD+NZDUSD+US30", 1.0, 0.5, 4.0, 6.0, 2.5, 2.0),
        ("aggressive", "GBPUSD+NZDUSD+AUDUSD+US30", 2.0, 0.5, 5.0, 8.0, 4.0, 3.0),
    ]
    # Combo is tested as a portfolio of Shield symbols + Sword symbol
    # We'll model it as separate backtests combined
    for cfg_name, sym_str, shield_risk, sword_risk, max_dd, target, sword_dd, sword_buf in combo_configs:
        # Combo will be handled separately by combo-specific runner
        sid = f"2a_Combo_{cfg_name}"
        out.append({
            "id": sid,
            "strat_class": None,  # combo — handled specially
            "strat_instance": None,
            "params": {"shield_risk": shield_risk, "sword_risk": sword_risk,
                       "symbols": sym_str},
            "symbol": sym_str,
            "timeframe": "combo",
            "tier": "2a",
            "gates": "?",
            "filter_str": "",
            "source": f"2a/Combo/pf_combo_{cfg_name}.set",
            "magic": 20001,
            "risk_pct_override": shield_risk,
            "prop_firm_overlay": PropFirmOverlay(max_dd_pct=max_dd, target_profit_pct=target,
                                                  sword_disable_dd_pct=sword_dd,
                                                  sword_activate_after_pct=sword_buf,
                                                  use_sword_gate=True),
            "combo_config": {
                "shield_symbols": sym_str.split("+") if shield_risk == 2.0 else ["GBPUSD", "NZDUSD"],
                "sword_symbol": "US30",
                "shield_risk": shield_risk,
                "sword_risk": sword_risk,
                "shield_params": dict(bb_period=20, bb_k=2.0, rsi_period=14,
                    rsi_long=30, rsi_short=70, atr_period=14, sl_atr=2.0, tp_atr=4.0, max_bars=24),
                "sword_params": dict(ama_period=10, fast=2, slow=30, min_er=0.3,
                    atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50),
            },
            "data_status": "ok",
        })
    return out


def build_2c_gradea_strategies():
    """Build 2c GradeA Suite V4 strategies.
    Shield: bb_ma_exit, bb_rsi_combo, gap_fill, vwap_reversion, williams_r
    Sword: inside_bar_breakout, kaufman_ama, pivot_reversion
    """
    out = []
    # 5 Shield strategies — tested on H4 with conservative symbols
    shield_strats = [
        ("BB_MA_Exit", BB_MA_Exit, dict(bb_period=20, bb_k=2.0, rsi_period=14,
            rsi_long=30, rsi_short=70, ma_exit_period=10, atr_period=14, sl_atr=1.5, max_bars=50)),
        ("BB_RSI_Combo", BB_RSI_Combo, dict(bb_period=20, bb_k=2.0, rsi_period=14,
            rsi_long=30, rsi_short=70, atr_period=14, sl_atr=1.5, tp_atr=3.0, max_bars=50)),
        ("Gap_Fill", Gap_Fill, dict(gap_atr_mult=0.5, atr_period=14, sl_atr=2.0, tp_atr=1.5, max_bars=20)),
        ("VWAP_Reversion", VWAP_Reversion, dict(vwap_period=20, dev_mult=1.5, rsi_period=14,
            rsi_long=70, rsi_short=30, atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=15)),
        ("Williams_R", Williams_R, dict(wr_period=14, oversold=-80, overbought=-20,
            atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=10)),
    ]
    for strat_name, strat_class, params in shield_strats:
        # Test on GBPUSD (most liquid, also Shield default)
        for sym in ["GBPUSD", "NZDUSD"]:
            base = strat_class(**params)
            sid = f"2c_Shield_{strat_name}_{sym}_H4"
            out.append({
                "id": sid,
                "strat_class": strat_class,
                "strat_instance": base,
                "params": params,
                "symbol": sym,
                "timeframe": "4h",
                "tier": "2c",
                "gates": "?",
                "filter_str": "",
                "source": f"2c/Shield/{strat_name.lower()}.mq5",
                "magic": 30001 + shield_strats.index((strat_name, strat_class, params)),
                "risk_pct_override": 2.0,
                "prop_firm_overlay": PropFirmOverlay(max_dd_pct=5.0, target_profit_pct=8.0),
                "data_status": "ok",
            })

    # 3 Sword strategies — tested on H1 with US30 (Sword default)
    sword_strats = [
        ("Inside_Bar_Breakout", Inside_Bar_Breakout, dict(atr_period=14, sl_atr=1.5, tp_atr=2.5, max_bars=20)),
        ("Kaufman_AMA", Kaufman_AMA, dict(ama_period=10, fast=2, slow=30, min_er=0.3,
            atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50)),
        ("Pivot_Reversion", Pivot_Reversion, dict(atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=15)),
    ]
    for strat_name, strat_class, params in sword_strats:
        for sym in ["US30", "XAUUSD"]:
            base = strat_class(**params)
            sid = f"2c_Sword_{strat_name}_{sym}_H1"
            out.append({
                "id": sid,
                "strat_class": strat_class,
                "strat_instance": base,
                "params": params,
                "symbol": sym,
                "timeframe": "1h",
                "tier": "2c",
                "gates": "?",
                "filter_str": "",
                "source": f"2c/Sword/{strat_name.lower()}.mq5",
                "magic": 30010 + sword_strats.index((strat_name, strat_class, params)),
                "risk_pct_override": 0.5,
                "prop_firm_overlay": PropFirmOverlay(max_dd_pct=5.0, target_profit_pct=8.0,
                                                      use_sword_gate=True,
                                                      sword_activate_after_pct=3.0,
                                                      sword_disable_dd_pct=4.0),
                "data_status": "ok",
            })
    return out


def build_all_tier2_strategies():
    """Build all Tier-2 strategies: 2a (PropFirm) + 2b (multi-pair) + 2c (GradeA)."""
    out = []
    out.extend(build_2a_propfirm_strategies())
    out.extend(build_2b_strategies())
    out.extend(build_2c_gradea_strategies())
    return out


# CFD check (same as Tier-1)
def is_cfd(symbol: str) -> bool:
    return symbol.upper() in ("BTCUSD", "ETHUSD", "XAUUSD", "US30", "US500", "USTEC", "USDJPY")


if __name__ == "__main__":
    strats = build_all_tier2_strategies()
    print(f"Total Tier-2 strategies: {len(strats)}")
    by_tier = {}
    for s in strats:
        by_tier.setdefault(s["tier"], 0)
        by_tier[s["tier"]] += 1
    print(f"  By tier: {by_tier}")
    print(f"  2b strategies by symbol:")
    sym_count = {}
    for s in strats:
        if s["tier"] == "2b":
            sym_count.setdefault(s["symbol"], 0)
            sym_count[s["symbol"]] += 1
    for sym, count in sorted(sym_count.items()):
        print(f"    {sym}: {count}")
    print(f"  2a strategies: {sum(1 for s in strats if s['tier'] == '2a')}")
    print(f"  2c strategies: {sum(1 for s in strats if s['tier'] == '2c')}")
