"use client";

// ─────────────────────────────────────────────────────────────────────────────
// StrategyPage — the tested numbers behind the plan.
//
// Read-only. Every figure comes from `src/data/strategy-stats.json`, which is a
// copy of the 687-chart workbook read. No database, no network, so the page
// always shows the same numbers.
//
// The page exists so a live trade has a yardstick: 68.3% win rate, +2.49R
// expectancy, $12.50 risk per trade on the $2,500 Instant account. The limits
// card repeats the honesty ledger, because a plan without its limits lies.
// ─────────────────────────────────────────────────────────────────────────────

import { AlertTriangle, ScrollText } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import stats from "@/data/strategy-stats.json";

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="edgelog-card p-4">
      <div className="label-mono text-[var(--text-3)] mb-2">{label}</div>
      <div className="text-[26px] font-serif leading-none text-[var(--text-1)]">{value}</div>
      {note && <div className="text-[10px] text-[var(--text-3)] mt-2 leading-snug">{note}</div>}
    </div>
  );
}

function Section({ n, title, sub, children }: { n: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <div className="flex items-baseline gap-3 mb-3 border-b border-[var(--rule)] pb-2">
        <span className="label-mono text-[var(--text-4)]">{n}</span>
        <h2 className="text-[15px] font-serif font-bold text-[var(--text-1)]">{title}</h2>
        {sub && <span className="text-[10px] text-[var(--text-3)] italic">{sub}</span>}
      </div>
      {children}
    </section>
  );
}

export function StrategyPage() {
  const h = stats.headline;
  const acct = stats.account;
  const at05 = stats.riskMath.at05pct;
  const at1 = stats.riskMath.at1pct;

  return (
    <div className="max-w-[1200px]">
      <PageHeader
        title="Strategy Stats"
        subtitle={`${h.charts} charts, ${h.scoredCharts} scored. Source: ${stats.source}. As of ${stats.asOf}.`}
        icon={<ScrollText className="w-5 h-5" />}
      />

      {/* Headline */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <Tile label="WIN RATE" value={`${h.winRatePct}%`} note="Journal figure, not the chart read" />
        <Tile label="EXPECTANCY" value={`+${h.expectancyR}R`} note="Per trade, after costs" />
        <Tile label="TOTAL R" value={`+${h.totalR}R`} note={`${h.scoredCharts} scored charts`} />
        <Tile label="PACE" value={`+${h.rPerMonth}R`} note={`${h.trades} trades per month`} />
        <Tile label="MAX LOSS STREAK" value={`${h.maxLossStreak}`} note="Five in a row is normal" />
        <Tile
          label="RISK PER TRADE"
          value={`$${acct.riskPerTradeUsd.toFixed(2)}`}
          note={`${acct.riskPerTradePct}% of $${acct.size.toLocaleString()}`}
        />
      </div>

      {/* Pairs */}
      <Section n="01" title="Per pair" sub="win rate and net R from the workbook">
        <div className="edgelog-card overflow-x-auto">
          <table className="w-full text-[12px] font-serif">
            <thead>
              <tr className="label-mono text-[var(--text-3)] text-left border-b border-[var(--rule)]">
                <th className="px-4 py-2">PAIR</th>
                <th className="px-4 py-2 text-right">CHARTS</th>
                <th className="px-4 py-2">WIN RATE</th>
                <th className="px-4 py-2 text-right">NET R</th>
                <th className="px-4 py-2 text-right">AVG R</th>
                <th className="px-4 py-2 text-right">STREAK</th>
                <th className="px-4 py-2">USE</th>
              </tr>
            </thead>
            <tbody>
              {stats.instruments.map((p) => (
                <tr key={p.pair} className="border-b border-[var(--rule)] last:border-0">
                  <td className="px-4 py-2.5 font-bold">{p.pair}</td>
                  <td className="px-4 py-2.5 text-right text-[var(--text-2)]">{p.charts}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 bg-[var(--bg-3)] w-24">
                        <div className="h-1.5 bg-[var(--green)]" style={{ width: `${p.winRatePct}%` }} />
                      </div>
                      <span className="text-[11px] text-[var(--text-2)]">{p.winRatePct}%</span>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right text-[var(--green)]">+{p.netR}R</td>
                  <td className="px-4 py-2.5 text-right text-[var(--text-2)]">+{p.avgR}R</td>
                  <td className="px-4 py-2.5 text-right text-[var(--text-3)]">{p.maxLossStreak}</td>
                  <td className="px-4 py-2.5">
                    <span className="pill text-[9px] bg-[var(--bg-3)] text-[var(--text-2)] border border-[var(--rule)]">{p.code}</span>
                    {"note" in p && p.note && (
                      <span className="text-[10px] text-[var(--text-3)] ml-2 italic">{p.note}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {/* Edge + timing */}
      <Section n="02" title="Where the edge lives" sub="segments and timing">
        <div className="grid md:grid-cols-2 gap-3">
          <div className="edgelog-card p-4">
            <div className="label-mono text-[var(--text-3)] mb-3">SEGMENTS</div>
            <ul className="space-y-2 text-[12px] font-serif">
              <li className="flex justify-between border-b border-[var(--rule)] pb-2">
                <span>Short setups</span>
                <span className="text-[var(--green)]">{stats.segments.shortSetupWinRatePct}%</span>
              </li>
              <li className="flex justify-between border-b border-[var(--rule)] pb-2">
                <span>Asia session</span>
                <span className="text-[var(--green)]">{stats.segments.asiaSessionWinRatePct}%</span>
              </li>
              <li className="flex justify-between border-b border-[var(--rule)] pb-2">
                <span>4h entries</span>
                <span className="text-[var(--green)]">+{stats.segments.fourHourEntryAvgR}R</span>
              </li>
              <li className="flex justify-between">
                <span>Room winners had</span>
                <span className="text-[var(--text-2)]">+{stats.segments.winnerRoomMfeR}R</span>
              </li>
            </ul>
          </div>

          <div className="edgelog-card p-4">
            <div className="label-mono text-[var(--text-3)] mb-3">TIMING AND TARGETS</div>
            <ul className="space-y-2 text-[12px] font-serif">
              <li className="flex justify-between border-b border-[var(--rule)] pb-2">
                <span>Best day</span>
                <span className="text-[var(--green)]">{stats.timing.bestWeekday} +{stats.timing.bestWeekdayAvgR}R</span>
              </li>
              <li className="flex justify-between border-b border-[var(--rule)] pb-2">
                <span>Target split</span>
                <span className="text-[var(--text-2)]">
                  {stats.timing.targetsR.map((t) => `${t.r}R ${t.sharePct}%`).join(" · ")}
                </span>
              </li>
              <li className="flex justify-between border-b border-[var(--rule)] pb-2">
                <span>Winner hold</span>
                <span className="text-[var(--text-2)]">{stats.timing.winnerHoldDaysMedian} days median</span>
              </li>
              <li className="flex justify-between">
                <span>Months that pay</span>
                <span className="text-[var(--text-2)]">
                  {stats.timing.profitableMonthsPct}% · best +{stats.timing.bestMonthR}R · worst {stats.timing.worstMonthR}R
                </span>
              </li>
            </ul>
          </div>
        </div>
      </Section>

      {/* Honesty ledger */}
      <Section n="03" title="Limits of the numbers" sub="what could break this">
        <div className="edgelog-card p-4 border-l-2 border-l-[var(--gold)]">
          <div className="flex items-start gap-3 mb-3">
            <AlertTriangle className="w-4 h-4 text-[var(--gold)] mt-0.5 shrink-0" />
            <p className="text-[11px] font-serif text-[var(--text-2)]">
              These figures are hypothetical. Fix the targets, keep the limits in view, and plan on the lower win rate.
            </p>
          </div>
          <div className="space-y-2">
            {stats.honestyLedger.map((row) => (
              <div key={row.issue} className="grid grid-cols-[140px_80px_1fr] gap-3 text-[11px] font-serif border-t border-[var(--rule)] pt-2">
                <span className="text-[var(--text-1)] font-bold">{row.issue}</span>
                <span className="text-[var(--gold)]">{row.size}</span>
                <span className="text-[var(--text-2)]">{row.handling}</span>
              </div>
            ))}
          </div>
        </div>
      </Section>

      {/* Account rules */}
      <Section n="04" title="Account rules" sub={`${acct.firm}, $${acct.size.toLocaleString()}`}>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
          {[
            { label: "DAILY LOSS", value: `${stats.accountRules.dailyLossPct}%`, note: `$${stats.accountRules.dailyLossUsd}` },
            { label: "MAX LOSS (TRAILING)", value: `${stats.accountRules.maxLossTrailingPct}%`, note: `$${stats.accountRules.maxLossTrailingUsd}` },
            { label: "PER TRADE CAP", value: `${stats.accountRules.perTradeCapPct}%`, note: `$${stats.accountRules.perTradeCapUsd}` },
            { label: "PROFIT SPLIT", value: `${stats.accountRules.profitSplitPct}%`, note: "Every 14 days" },
            { label: "CONSISTENCY", value: `${stats.accountRules.consistencyCapPct}%`, note: "Largest day cap" },
          ].map((r) => (
            <div key={r.label} className="edgelog-card p-4">
              <div className="label-mono text-[var(--text-3)] mb-2">{r.label}</div>
              <div className="text-[22px] font-serif text-[var(--text-1)] leading-none">{r.value}</div>
              <div className="text-[10px] text-[var(--text-3)] mt-2">{r.note}</div>
            </div>
          ))}
        </div>
        <div className="edgelog-card p-4 mt-3 text-[11px] font-serif text-[var(--text-2)] flex flex-wrap gap-x-6 gap-y-1">
          <span>Safety buffer {stats.accountRules.safetyBufferPct}%</span>
          <span>Min {stats.accountRules.minTradeDays} trade days</span>
          <span>Min {stats.accountRules.minAvgHoldHours}h average hold</span>
          <span>Flat {stats.accountRules.newsBlackoutMinutes} min around high-impact news</span>
          <span>{stats.accountRules.weekendFlat ? "Flat by Friday close" : "Weekend hold allowed"}</span>
        </div>
      </Section>

      {/* Risk math */}
      <Section n="05" title="Why 0.5% is the ceiling" sub="the hard caps mapped onto one trade">
        <div className="edgelog-card overflow-x-auto">
          <table className="w-full text-[12px] font-serif">
            <thead>
              <tr className="label-mono text-[var(--text-3)] text-left border-b border-[var(--rule)]">
                <th className="px-4 py-2">SCENARIO</th>
                <th className="px-4 py-2 text-right">AT 1% (${at1.riskUsd})</th>
                <th className="px-4 py-2 text-right">AT 0.5% (${at05.riskUsd})</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-[var(--rule)]">
                <td className="px-4 py-2.5">Five losses in a row</td>
                <td className="px-4 py-2.5 text-right text-[var(--red)]">{at1.fiveLossStreakR}R / −${Math.abs(at1.fiveLossStreakUsd)}</td>
                <td className="px-4 py-2.5 text-right text-[var(--green)]">{at05.fiveLossStreakR}R / −${Math.abs(at05.fiveLossStreakUsd)}</td>
              </tr>
              <tr className="border-b border-[var(--rule)]">
                <td className="px-4 py-2.5">Two-loss day</td>
                <td className="px-4 py-2.5 text-right text-[var(--red)]">−${Math.abs(at1.twoLossDayUsd)} = {at1.twoLossDayOfDailyPct}% of daily</td>
                <td className="px-4 py-2.5 text-right text-[var(--green)]">−${Math.abs(at05.twoLossDayUsd)} = {at05.twoLossDayOfDailyPct}% of daily</td>
              </tr>
              <tr className="border-b border-[var(--rule)]">
                <td className="px-4 py-2.5">Biggest loss on record</td>
                <td className="px-4 py-2.5 text-right text-[var(--red)]">{at1.biggestLossR}R / −${Math.abs(at1.biggestLossUsd)}</td>
                <td className="px-4 py-2.5 text-right text-[var(--green)]">{at05.biggestLossR}R / −${Math.abs(at05.biggestLossUsd)}</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5">1R day against a $250 base</td>
                <td className="px-4 py-2.5 text-right text-[var(--red)]">Hits the gate</td>
                <td className="px-4 py-2.5 text-right text-[var(--green)]">Waits for the base</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-[11px] font-serif text-[var(--text-3)] mt-2 italic">
          After two losses in a session, stop for the day. Resume the next session at half risk until you are back in profit.
        </p>
      </Section>

      {/* Weekly rhythm */}
      <Section n="06" title="Weekly rhythm" sub="five steps">
        <div className="grid md:grid-cols-5 gap-3">
          {stats.weeklyRhythm.map((step, i) => (
            <div key={i} className="edgelog-card p-4">
              <div className="label-mono text-[var(--green)] mb-2">{String(i + 1).padStart(2, "0")}</div>
              <p className="text-[11px] font-serif text-[var(--text-2)] leading-relaxed">{step}</p>
            </div>
          ))}
        </div>
      </Section>

      <p className="text-[10px] text-[var(--text-4)] mt-8 font-serif italic">
        Source: {stats.source}. Hypothetical results. Not financial advice.
      </p>
    </div>
  );
}

export default StrategyPage;
