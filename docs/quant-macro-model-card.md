# Quant Macro "Genius" model — model card

## Purpose
Educational prototype that predicts next month's 10-year US yield change (basis points).
It is NOT a trading signal. Yields are close to unforecastable.

## Data
- Source: FRED (free), series THREEFYTP10 (ACM 10Y term premium), DGS10, DGS2, DGS3MO, CPIAUCSL, DCOILWTICO.
- History: 1990-01-01 onward.
- Target: next month's 10Y yield change (bp).
- Features (6): ACM 10Y term premium level; its 3-month change; 3m-2y gap (bp); CPI YoY %; CPI 3-month annualised pace; oil 3-month % change.

## Method
- Ridge regression with unpenalised intercept.
- Features scaled by train window only (mean/sd from train).
- Lambda and shrink factor chosen by expanding-window cross-validation inside train months only.
- Fixed split: train through 2022-12, test every month after. No test data touches the fit.

## Measured performance (1-month target, 2023-2026)
- R2 vs zero-change baseline: about -0.001.
- Direction hit: 61.9% (26/42). Year by year: 2023 58.3%, 2024 72.7%, 2025 60.0%, 2026 55.6%.
- Baselines: always-up 50.0%, momentum 45.2%. Model beats both but edge is small and unstable.
- Walk-forward tuned (rolling origin): 48.5% hit. Edge does not hold out of sample in rolling form.
- 3-month target: 60.0% hit (24/40), 2026 0.0%.
- Vintage (first-release) CPI: 55.8% hit.
- Spread target (2Y-10Y): 51.2% hit.
- k-NN (k=5): 40.5% hit.
- Weekly frequency: about 49.9% hit.

## Limits
- No neural network, no recursive learning, no online updates. Refits on fixed history each run.
- Free data only. No paid feeds.
- Proxy series are labelled "proxy"; never mixed with "consensus".
- R2 is about zero: the model has no reliable magnitude edge.
- Direction edge is weak and unstable by year and by target.
- Break-even round-trip cost about 3.6 bp on the 1-month signal.

## Not included
- Neural networks, deep learning, or automated recursive improvement.
- Paid data feeds.
- Live trading recommendations.