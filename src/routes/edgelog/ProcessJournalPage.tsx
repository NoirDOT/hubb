"use client";

import { useEffect, useState, useCallback } from "react";
import { PenLine, ShieldCheck, Check, Plus, Lock } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";

const SESSIONS = ["London", "New York", "Asia", "Sydney"];
const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "D1"];

const EMOTIONS = [
  { value: "calm", label: "Calm", color: "var(--green)" },
  { value: "focused", label: "Focused", color: "var(--blue)" },
  { value: "fomo", label: "FOMO", color: "var(--gold)" },
  { value: "revenge", label: "Revenge", color: "var(--red)" },
  { value: "fear", label: "Fear", color: "var(--purple)" },
  { value: "greed", label: "Greed", color: "var(--gold)" },
  { value: "bored", label: "Bored", color: "var(--text-3)" },
];

const FR_OPTIONS = [
  { value: "yes", label: "Yes", color: "var(--green)" },
  { value: "unsure", label: "Not sure", color: "var(--gold)" },
  { value: "no", label: "No", color: "var(--red)" },
];

interface ProcessEntry {
  id: string; date: string; instrument: string; session: string | null;
  timeframe: string | null; setup: string | null; thoughts: string;
  emotionTag: string | null; futureReview: string; futureReviewReason: string | null;
  ifThen: string | null; preMortem: string | null; declarationSigned: boolean;
  signature: string | null;
}

interface Playbook { id: string; name: string; }

export function ProcessJournalPage() {
  const [entries, setEntries] = useState<ProcessEntry[]>([]);
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const { toast } = useToast();

  // form state
  const [instrument, setInstrument] = useState("");
  const [session, setSession] = useState("London");
  const [timeframe, setTimeframe] = useState("5m");
  const [setup, setSetup] = useState("");
  const [playbookId, setPlaybookId] = useState("none");
  const [thoughts, setThoughts] = useState("");
  const [emotion, setEmotion] = useState("calm");
  const [futureReview, setFutureReview] = useState("unsure");
  const [futureReason, setFutureReason] = useState("");
  const [ifThen, setIfThen] = useState("");
  const [preMortem, setPreMortem] = useState("");
  const [signature, setSignature] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [er, pr] = await Promise.all([
        fetch("/api/edgelog/process-entries?limit=50").then(r => r.json()),
        fetch("/api/edgelog/playbooks").then(r => r.json()),
      ]);
      setEntries(er.entries || []);
      setPlaybooks(pr.playbooks || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const isValid = instrument.trim() && thoughts.trim() && signature.trim();

  async function submit() {
    if (!isValid) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/edgelog/process-entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instrument, session, timeframe, setup: setup || null,
          playbookId: playbookId === "none" ? null : playbookId,
          thoughts, emotionTag: emotion, futureReview,
          futureReviewReason: futureReason || null,
          ifThen: ifThen || null, preMortem: preMortem || null,
          declarationSigned: true, signature,
        }),
      });
      if (res.ok) {
        toast({ title: "Process entry captured — before the outcome.", duration: 2500 });
        setInstrument(""); setThoughts(""); setEmotion("calm"); setFutureReview("unsure");
        setFutureReason(""); setIfThen(""); setPreMortem(""); setSignature("");
        setSetup(""); setPlaybookId("none");
        load();
      }
    } finally {
      setSubmitting(false);
    }
  }

  const emoColor = EMOTIONS.find(e => e.value === emotion)?.color || "var(--text-3)";

  return (
    <div>
      <PageHeader
        title="Process Journal"
        subtitle="Capture the thought before the outcome exists."
        icon={<PenLine size={20} />}
        right={
          <span style={{ fontFamily: "var(--font-geist-mono)", fontSize: "11px", color: "var(--text-3)" }}>
            {entries.length} entries
          </span>
        }
      />

      {/* ── The form ── */}
      <div style={cardStyle}>
        {/* (1) Context */}
        <SectionLabel n="1" label="Context" />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
          <div>
            <LabelMini>Instrument</LabelMini>
            <Input value={instrument} onChange={e => setInstrument(e.target.value.toUpperCase())} placeholder="XAUUSD" style={inputStyle} />
          </div>
          <div>
            <LabelMini>Session</LabelMini>
            <Select value={session} onValueChange={setSession}>
              <SelectTrigger style={inputStyle}><SelectValue /></SelectTrigger>
              <SelectContent>{SESSIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div>
            <LabelMini>Timeframe</LabelMini>
            <Select value={timeframe} onValueChange={setTimeframe}>
              <SelectTrigger style={inputStyle}><SelectValue /></SelectTrigger>
              <SelectContent>{TIMEFRAMES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div>
            <LabelMini>Setup (optional)</LabelMini>
            <Input value={setup} onChange={e => setSetup(e.target.value)} placeholder="London KZ sweep" style={inputStyle} />
          </div>
        </div>
        <div>
          <LabelMini>Playbook (optional)</LabelMini>
          <Select value={playbookId} onValueChange={setPlaybookId}>
            <SelectTrigger style={inputStyle}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">— none —</SelectItem>
              {playbooks.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {/* (2) Thoughts & Emotions */}
        <SectionLabel n="2" label="Thoughts & Emotions — raw, verbatim" />
        <Textarea
          value={thoughts}
          onChange={e => setThoughts(e.target.value)}
          rows={4}
          placeholder="I lost earlier, so I want to get it back here…"
          style={{ ...inputStyle, resize: "none" }}
        />
        <LabelMini>Emotion right now</LabelMini>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
          {EMOTIONS.map(e => (
            <button
              key={e.value}
              onClick={() => setEmotion(e.value)}
              style={{
                display: "flex", alignItems: "center", gap: 6,
                padding: "6px 12px", fontSize: 12,
                border: `1px solid ${emotion === e.value ? e.color : "var(--rule)"}`,
                background: emotion === e.value ? `var(--${e.value === "calm" ? "green" : e.value === "fomo" ? "gold" : e.value === "revenge" ? "red" : e.value === "fear" ? "blue" : e.value === "greed" ? "gold" : "bg-3"})` : "transparent",
                color: emotion === e.value ? e.color : "var(--text-2)",
                cursor: "pointer", borderRadius: 0,
              }}
            >
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: e.color }} />
              {e.label}
            </button>
          ))}
        </div>

        {/* (3) Future Review */}
        <SectionLabel n="3" label="Future Review" />
        <p style={{ fontSize: 12, color: "var(--text-3)", marginBottom: 8 }}>
          Without knowing the outcome, if you saw this exact chart again, would you still take this trade the same way?
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          {FR_OPTIONS.map(o => (
            <button
              key={o.value}
              onClick={() => setFutureReview(o.value)}
              style={{
                padding: "10px", fontSize: 13, fontWeight: 500,
                border: `1px solid ${futureReview === o.value ? o.color : "var(--rule)"}`,
                background: futureReview === o.value ? `var(--${o.value === "yes" ? "green" : o.value === "unsure" ? "gold" : "red"}-soft)` : "transparent",
                color: futureReview === o.value ? o.color : "var(--text-2)",
                cursor: "pointer", borderRadius: 0,
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
        {futureReview !== "yes" && (
          <Input
            value={futureReason}
            onChange={e => setFutureReason(e.target.value)}
            placeholder="One line — why not?"
            style={{ ...inputStyle, marginTop: 8 }}
          />
        )}

        {/* (4) If-Then + Pre-mortem */}
        <SectionLabel n="4" label="Management plan — If-Then + Pre-mortem" />
        <LabelMini>If-Then</LabelMini>
        <Textarea value={ifThen} onChange={e => setIfThen(e.target.value)} rows={2}
          placeholder="If price fills the FVG and breaks structure, I exit at break-even."
          style={{ ...inputStyle, resize: "none" }} />
        <LabelMini style={{ marginTop: 10 }}>Pre-mortem — what could go wrong + mitigation</LabelMini>
        <Textarea value={preMortem} onChange={e => setPreMortem(e.target.value)} rows={2}
          placeholder="Risk: news in 20 min. Mitigation: flat before the release."
          style={{ ...inputStyle, resize: "none" }} />

        {/* (5) Declaration */}
        <SectionLabel n="5" label="Declaration — sign before the outcome" />
        <div style={{
          border: "1px solid var(--rule)", background: "var(--paper-2)",
          padding: 12, marginBottom: 10,
        }}>
          <p style={{ fontSize: 12, fontStyle: "italic", lineHeight: 1.6, color: "var(--text-2)" }}>
            &ldquo;I will not use the result of this trade to later rewrite it as &lsquo;I should not have taken this trade&rsquo; just because of the outcome. I will judge this trade by the process at the moment of entry, not by its result.&rdquo;
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <ShieldCheck size={18} style={{ color: "var(--green)" }} />
          <Input
            value={signature}
            onChange={e => setSignature(e.target.value)}
            placeholder="Type your initials to sign"
            style={inputStyle}
          />
        </div>

        <Button
          onClick={submit}
          disabled={!isValid || submitting}
          style={{
            width: "100%", marginTop: 16, borderRadius: 0,
            background: "var(--green)", color: "var(--paper)",
            opacity: (!isValid || submitting) ? 0.4 : 1,
          }}
        >
          {submitting ? "Signing…" : "Sign & capture entry"}
        </Button>
        {!isValid && (
          <p style={{ textAlign: "center", fontSize: 11, color: "var(--text-3)", marginTop: 6 }}>
            Instrument, thoughts, and your signature are required.
          </p>
        )}
      </div>

      {/* ── Recent entries ── */}
      <h2 style={{ fontSize: 14, fontWeight: 600, color: "var(--text-1)", margin: "24px 0 12px" }}>
        Recent Entries
      </h2>
      {loading ? (
        <div style={{ textAlign: "center", padding: 32, color: "var(--text-3)", fontSize: 13 }}>Loading…</div>
      ) : entries.length === 0 ? (
        <div style={{ ...cardStyle, textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
          No entries yet. Capture your first pre-trade thought above.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {entries.map(e => {
            const emo = EMOTIONS.find(em => em.value === e.emotionTag);
            const fr = FR_OPTIONS.find(o => o.value === e.futureReview);
            return (
              <div key={e.id} style={cardStyle}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontFamily: "var(--font-geist-mono)", fontWeight: 700, fontSize: 14 }}>{e.instrument}</span>
                    {e.session && <Pill>{e.session}</Pill>}
                    {e.timeframe && <span style={{ fontSize: 11, color: "var(--text-3)" }}>{e.timeframe}</span>}
                  </div>
                  <span style={{ fontSize: 10, color: "var(--text-3)", fontFamily: "var(--font-geist-mono)" }}>
                    {new Date(e.date).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}
                  </span>
                </div>
                {emo && (
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6 }}>
                    <span style={{ width: 6, height: 6, borderRadius: "50%", background: emo.color }} />
                    <span style={{ fontSize: 11, color: "var(--text-3)" }}>{emo.label}</span>
                  </div>
                )}
                <p style={{ fontSize: 13, lineHeight: 1.5, color: "var(--text-1)", margin: "8px 0 0", overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical" }}>
                  {e.thoughts}
                </p>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
                  {fr && (
                    <span style={{
                      padding: "2px 8px", fontSize: 10, fontWeight: 500,
                      background: `var(--${fr.value === "yes" ? "green" : fr.value === "unsure" ? "gold" : "red"}-soft)`,
                      color: fr.color,
                    }}>
                      {fr.label}
                    </span>
                  )}
                  {e.declarationSigned && (
                    <span style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 10, color: "var(--text-3)" }}>
                      <Lock size={10} /> signed {e.signature}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── helpers ──
const cardStyle: React.CSSProperties = {
  background: "var(--paper)", border: "1px solid var(--rule)",
  padding: 16, marginBottom: 12, borderRadius: 0,
};
const inputStyle: React.CSSProperties = {
  background: "var(--paper-2)", border: "1px solid var(--rule)",
  borderRadius: 0, fontFamily: "var(--font-geist-mono)", fontSize: 13,
};
function LabelMini({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return <Label style={{ display: "block", marginBottom: 4, fontSize: 11, color: "var(--text-3)", ...style }}>{children}</Label>;
}
function SectionLabel({ n, label }: { n: string; label: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "16px 0 8px" }}>
      <span style={{
        display: "flex", alignItems: "center", justifyContent: "center",
        width: 18, height: 18, fontSize: 10, fontWeight: 700,
        background: "var(--green-soft)", color: "var(--green)", borderRadius: "50%",
      }}>{n}</span>
      <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-1)" }}>{label}</span>
    </div>
  );
}
function Pill({ children }: { children: React.ReactNode }) {
  return <span style={{ padding: "1px 6px", fontSize: 10, background: "var(--bg-3)", color: "var(--text-3)" }}>{children}</span>;
}

export default ProcessJournalPage;
