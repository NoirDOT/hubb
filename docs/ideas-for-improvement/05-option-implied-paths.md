# Option-implied FX paths

Source: @donnelly_brent, https://x.com/donnelly_brent/status/2135751167791538287
(a chart of option-implied FX paths to 2027).

## The idea

The option market prices a range for a currency, not one point. From option
prices you get:

- the implied path (the forward)
- the spread of outcomes (implied vol)
- the lean of the market (risk reversals)

That gives a fair band. If spot sits outside the band, the market has moved
faster than the option market expected.

## Why we cannot build it now

- We need implied vol per pair and tenor. Free feeds give no clean FX vol.
- Risk reversals are paid data.
- Realised vol is not the same as implied vol. A band built from realised vol
  looks similar and is wrong in the way that matters: it says nothing about
  what traders paid for.

## A cheap stand-in we could test later

Store the daily range of each pair. Then compare today's move with the recent
average range. Large move against a small average range = a surprise day. This
is honest if we label it "range surprise", not "option-implied".

## Decision

Do not build the full model. Build the stand-in only if the surprise index
shows a real edge. Then the label must never say "implied".

## Free-source research (completed)

We searched for free sources of implied vol / forward paths for EUR/GBP/JPY.
Result: no free API exists for OTC FX implied volatility surfaces.

- CME FX Options Vol Converter: browser-based, covers EUR/USD, GBP/USD,
  JPY/USD (inverted). No API. Does not cover EUR/GBP cross.
- BlueGamma FX forward curve API: free trial only, not permanently free.
- ECB/BoE/JMoF yield curves: free official rate curves, but you must
  compute theoretical forwards from interest-rate parity yourself.
  These are rate curves, not quoted FX forward curves.
- Eurostat, ONS, e-Stat: free official GDP estimates for EU/UK/Japan.

Conclusion: keep using the SOFR futures proxy (USD only) and label it as a
proxy. For EUR/GBP/JPY, the composite uses the realised policy path only.

Update (28 Dec 2026): the BoE leg is now built — `boe-ois.ts` reads the
official Bank of England SONIA OIS curve (free daily zip) and reports the
implied Bank Rate change at +3m/+6m/+12m on the Advisor. That covers
policy-path pricing for GBP, not FX option vol. ECB and BoJ still have no
confirmed free machine-readable OIS endpoint, so EUR/JPY paths stay blocked.

Update (29 Dec 2026): ECB curve implemented as a labelled proxy —
`ecb-curve.ts` reads the official ECB SDMX YC dataset (AAA govt spot
curve, keyless JSON) and reports curve-implied changes vs 3M spot. It is
explicitly **not** €STR OIS. BoJ remains blocked (no official OIS curve;
call-rate fixings only).
