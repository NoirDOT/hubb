# Alpha Engine Architecture Reference
> Extracted from Ruuj's "How to Use Loop and Graph Engineering to Build an Alpha Engine"
> and D. Martin's robustness testing workflow.
> This document defines the TARGET architecture for the QuantLoop pipeline.

## The 5 Stages of Every Alpha Signal
1. **Discovery** — hypothesis generation (QuantMind crawl → LLM extraction)
2. **Validation** — robustness testing battery (THE GAP — currently just Sharpe check)
3. **Deployment** — paper trading → live (QuantForge execution)
4. **Decay** — edge compression over time (monitoring layer — THE GAP)
5. **Retirement** — kill switch fires → back to research (THE GAP)

## 3 Forces That Drive Decay (all invisible in backtests)
1. **Crowding** — more participants = compressed edge
2. **Regime change** — statistical environment shifts
3. **Capacity constraint** — position size degrades own fills

## The Research Loop (verifier = the entire loop)
4 structural properties enforced in code:
1. **OOS lockbox** — sealed before iteration 1, architecturally
2. **Deflated Sharpe Ratio** — exit gate (accounts for trials, skew, kurtosis)
   - DSR = Φ[(SR_obs - SR_max) × √(T-1) / √(1 - γ₃×SR_obs + ((γ₄-1)/4)×SR_obs²)]
3. **Walk-forward** — 3 consecutive OOS windows minimum
4. **Multiple testing correction** — Holm-Bonferroni tightens threshold per trial

## The Signal Graph (5 nodes, directional edges)
```
Research → Risk → Sizing → Execution
    ↑                        ↓
    └── Monitoring ←─────────┘
```
- **Research Node**: generates candidates, writes to registry, reads monitoring flags
- **Risk Node**: factor orthogonality check, hard veto, writes APPROVED/REJECTED
- **Sizing Node**: calibrates position size vs risk budget
- **Execution Node**: reads only SIZED signals, deploys
- **Monitoring Node**: full read access, writes FLAG records back to research

Access enforced at data level (READ/WRITE permissions per node).

## Monitoring Layer (3 dimensions)
1. **Signal Decay**: rolling Sharpe with temporal persistence
   - Not one bad window = variance. 5 consecutive = signal.
   - Fires on sustained directional deterioration
2. **Regime Divergence**: 2-state HMM + rolling correlation check
   - HMM forward algorithm, trained at validation time
   - Secondary: rolling corr between signal returns and vol measure
3. **Capacity Pressure**: ADV fraction + spread widening + crowding proxy
   - Position size / ADV watched continuously
   - Spread widening from deployment baseline
   - Crowding: rolling corr with known crowded factor basket

## D. Martin's 7-Layer Robustness Gauntlet
1. **Sequential Optimization** — vary one param at a time, check stability
2. **Filter Validation** — filters add value, not just reduce trades
3. **Monte Carlo Stress** — perturb spreads, slippage, execution, params
4. **System Parameter Permutation (SPP)** — test all combos, look at median not best
5. **Walk Forward Analysis** — IS→OOS→slide→repeat, stitch OOS equity curve
6. **Monte Carlo Permutation Test (MCPT)** — randomize returns 10,000x, strategy must sit in tail
7. **Final OOS Holdout** — untouched data, one shot, no second chances

## What Your Platform Has vs What's Missing

| Component | Status | Gap |
|---|---|---|
| Discovery (crawl + LLM) | ✅ Working | — |
| Hypothesis generation | ✅ Working | — |
| Backtest engine | ✅ Working (TS + Python) | — |
| AST gate (code validation) | ✅ Working | — |
| Thompson sampler (memory) | ✅ Working | — |
| Failure log (learning) | ✅ Working | — |
| Meta-critic (evaluation) | ⚠️ Partial | Needs DSR as exit gate |
| Auto-run 24/7 | ✅ Working (30min scheduler) | — |
| OOS lockbox | ❌ Missing | Architectural, not convention |
| Walk-forward (3 windows) | ❌ Missing | Python exists, not wired |
| Multiple testing correction | ❌ Missing | Holm-Bonferroni |
| Monte Carlo simulation | ❌ Missing | Trade order shuffle |
| MCPT (permutation test) | ❌ Missing | 10,000x return randomization |
| SPP (parameter permutation) | ❌ Missing | Median not best |
| Parameter plateau test | ❌ Missing | Surface plot, plateau vs spike |
| Cost stress (3 scenarios) | ❌ Missing | Optimistic/realistic/2× realistic |
| Historical stress replay | ❌ Missing | SNB/PBOC/COVID/gilt |
| Signal decay monitoring | ❌ Missing | Rolling Sharpe + temporal persistence |
| Regime divergence (HMM) | ❌ Missing | 2-state HMM forward algorithm |
| Capacity pressure | ❌ Missing | ADV fraction + spread + crowding |
| Factor orthogonality | ❌ Missing | Cross-sectional check at risk node |
| Kill switch (3 thresholds) | ❌ Missing | 95th-pct DD, 1.5× recovery, regime flag |
| Risk of ruin calculation | ❌ Missing | P(ruin) = ((1-edge)/(1+edge))^units |
| Portfolio heat ceiling | ❌ Missing | 3-5% of book, hard override |
| Correlation budgeting | ❌ Missing | <0.3 independent, 0.3-0.6 haircut, >0.6 drop |
