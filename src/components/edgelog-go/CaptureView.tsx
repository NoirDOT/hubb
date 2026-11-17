"use client";

import { useState, useRef } from "react";
import { Camera, X, Check, ShieldCheck, Sparkles } from "lucide-react";
import { motion } from "framer-motion";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { saveProcessEntry, type Playbook, EMOTIONS } from "./shared";

const SESSIONS = ["London", "New York", "Asia", "Sydney"];
const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "D1"];

export function CaptureView({
  playbooks,
  onSaved,
}: {
  playbooks: Playbook[];
  onSaved: () => void;
}) {
  const [instrument, setInstrument] = useState("");
  const [session, setSession] = useState("London");
  const [timeframe, setTimeframe] = useState("5m");
  const [setup, setSetup] = useState("");
  const [playbookId, setPlaybookId] = useState<string>("none");
  const [thoughts, setThoughts] = useState("");
  const [emotion, setEmotion] = useState("calm");
  const [futureReview, setFutureReview] = useState<"yes" | "no" | "unsure">("unsure");
  const [futureReason, setFutureReason] = useState("");
  const [ifThen, setIfThen] = useState("");
  const [preMortem, setPreMortem] = useState("");
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [signature, setSignature] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function handleScreenshot(file?: File) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setScreenshot(reader.result as string);
    reader.readAsDataURL(file);
  }

  async function pasteHandler(e: React.ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) {
          handleScreenshot(f);
          e.preventDefault();
          return;
        }
      }
    }
  }

  async function submit() {
    if (!instrument.trim() || !thoughts.trim()) return;
    setSaving(true);
    try {
      await saveProcessEntry({
        instrument: instrument.toUpperCase(),
        session,
        timeframe,
        setup: setup || null,
        playbookId: playbookId === "none" ? null : playbookId,
        thoughts,
        emotionTag: emotion,
        futureReview,
        futureReviewReason: futureReview || null,
        ifThen: ifThen || null,
        preMortem: preMortem || null,
        screenshotDataUrl: screenshot,
        declarationSigned: !!signature,
        signature: signature || null,
      });
      setDone(true);
      setTimeout(() => {
        reset();
        onSaved();
      }, 1100);
    } finally {
      setSaving(false);
    }
  }

  function reset() {
    setInstrument(""); setThoughts(""); setEmotion("calm"); setFutureReview("unsure");
    setFutureReason(""); setIfThen(""); setPreMortem(""); setScreenshot("");
    setSignature(""); setSetup(""); setPlaybookId("none"); setDone(false);
  }

  if (done) {
    return (
      <div className="fade-up flex min-h-[70vh] flex-col items-center justify-center px-6 text-center">
        <motion.div
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-[var(--primary)]/15"
        >
          <Check className="h-10 w-10 text-[var(--primary)]" />
        </motion.div>
        <h2 className="text-xl font-semibold">Captured, before the outcome.</h2>
        <p className="mt-2 max-w-xs text-sm text-[var(--muted-foreground)]">
          You signed it. Later, a calmer you can read this honestly — without rewriting the story.
        </p>
      </div>
    );
  }

  const canSubmit = instrument.trim() && thoughts.trim() && signature.trim();

  return (
    <div className="fade-up px-4 pt-6 pb-4" onPaste={pasteHandler}>
      <header className="mb-4">
        <p className="text-[11px] uppercase tracking-[0.2em] text-[var(--primary)]">Process Journal</p>
        <h1 className="mt-0.5 text-2xl font-semibold tracking-tight">Capture, before the outcome</h1>
        <p className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground)]">
          Write the thoughts of the you who doesn&apos;t know the result. Raw. Verbatim. This is the most
          valuable entry you make all day.
        </p>
      </header>

      {/* Context */}
      <Section step="1" title="Context">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Instrument">
            <Input
              value={instrument}
              onChange={(e) => setInstrument(e.target.value.toUpperCase())}
              placeholder="XAUUSD"
              className="bg-[var(--background)]"
            />
          </Field>
          <Field label="Session">
            <Select value={session} onValueChange={setSession}>
              <SelectTrigger className="bg-[var(--background)]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {SESSIONS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Timeframe">
            <Select value={timeframe} onValueChange={setTimeframe}>
              <SelectTrigger className="bg-[var(--background)]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {TIMEFRAMES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Setup (optional)">
            <Input value={setup} onChange={(e) => setSetup(e.target.value)} placeholder="London KZ sweep" className="bg-[var(--background)]" />
          </Field>
        </div>
        <Field label="Playbook (optional)" className="mt-3">
          <Select value={playbookId} onValueChange={setPlaybookId}>
            <SelectTrigger className="bg-[var(--background)]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">— none —</SelectItem>
              {playbooks.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
      </Section>

      {/* Thoughts & emotions */}
      <Section step="2" title="Thoughts & Emotions — raw, verbatim">
        <Textarea
          value={thoughts}
          onChange={(e) => setThoughts(e.target.value)}
          rows={4}
          placeholder="I lost earlier, so I want to get it back here…"
          className="bg-[var(--background)] resize-none"
        />
        <div className="mt-3">
          <Label className="text-[11px] text-[var(--muted-foreground)]">Emotion right now</Label>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {EMOTIONS.map((e) => (
              <button
                key={e.value}
                type="button"
                onClick={() => setEmotion(e.value)}
                className={cn(
                  "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition",
                  emotion === e.value
                    ? "border-[var(--primary)] bg-[var(--primary)]/10"
                    : "border-[var(--border)] text-[var(--muted-foreground)]"
                )}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: e.color }} />
                {e.label}
              </button>
            ))}
          </div>
        </div>
      </Section>

      {/* Screenshot */}
      <Section step="3" title="Screenshot — before & after">
        {screenshot ? (
          <div className="relative overflow-hidden rounded-xl border border-[var(--border)]">
            <img src={screenshot} alt="chart" className="w-full" />
            <button
              onClick={() => setScreenshot(null)}
              className="absolute right-2 top-2 rounded-full bg-black/60 p-1.5"
            >
              <X className="h-4 w-4 text-white" />
            </button>
          </div>
        ) : (
          <button
            onClick={() => fileRef.current?.click()}
            className="flex w-full flex-col items-center gap-2 rounded-xl border border-dashed border-[var(--border)] py-6 text-[var(--muted-foreground)] transition hover:border-[var(--primary)] hover:text-[var(--primary)]"
          >
            <Camera className="h-5 w-5" />
            <span className="text-xs">Tap to upload, or paste from clipboard</span>
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => handleScreenshot(e.target.files?.[0] ?? undefined)}
        />
      </Section>

      {/* Future review */}
      <Section step="4" title="Future Review">
        <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
          Without knowing the outcome at all, if you saw the exact same chart and conditions again, would you
          still want to take this trade the same way?
        </p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {([
            { v: "yes", label: "Yes", tone: "primary" },
            { v: "unsure", label: "Not sure", tone: "amber" },
            { v: "no", label: "No", tone: "danger" },
          ] as const).map((o) => (
            <button
              key={o.v}
              type="button"
              onClick={() => setFutureReview(o.v)}
              className={cn(
                "rounded-xl border py-2.5 text-sm font-medium transition",
                futureReview === o.v
                  ? o.tone === "primary"
                    ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)]"
                    : o.tone === "amber"
                    ? "border-amber-500 bg-amber-500/10 text-amber-400"
                    : "border-destructive bg-destructive/10 text-destructive"
                  : "border-[var(--border)] text-[var(--muted-foreground)]"
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
        {futureReview !== "yes" && (
          <Input
            value={futureReason}
            onChange={(e) => setFutureReason(e.target.value)}
            placeholder="One line — why not?"
            className="mt-3 bg-[var(--background)]"
          />
        )}
      </Section>

      {/* Management plan */}
      <Section step="5" title="Management plan (If-Then + Pre-mortem)">
        <Field label="If-Then">
          <Textarea
            value={ifThen}
            onChange={(e) => setIfThen(e.target.value)}
            rows={2}
            placeholder="If price fills the FVG and breaks structure, I exit at break-even."
            className="bg-[var(--background)] resize-none"
          />
        </Field>
        <Field label="Pre-mortem — what could go wrong + mitigation" className="mt-3">
          <Textarea
            value={preMortem}
            onChange={(e) => setPreMortem(e.target.value)}
            rows={2}
            placeholder="Risk: news in 20 min. Mitigation: flat before the release."
            className="bg-[var(--background)] resize-none"
          />
        </Field>
      </Section>

      {/* Declaration */}
      <Section step="6" title="Declaration — sign before the outcome">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--muted)]/30 p-3">
          <p className="text-xs italic leading-relaxed text-[var(--foreground)]/80">
            &ldquo;I will not use the result of this trade to later rewrite it as &lsquo;I should not have taken
            this trade&rsquo; just because of the outcome. I will judge this trade by the process at the moment of
            entry, not by its result.&rdquo;
          </p>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[var(--primary)]" />
          <Input
            value={signature}
            onChange={(e) => setSignature(e.target.value)}
            placeholder="Type your initials to sign"
            className="bg-[var(--background)]"
          />
        </div>
      </Section>

      <button
        onClick={submit}
        disabled={!canSubmit || saving}
        className="mt-2 flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--primary)] py-3.5 text-sm font-semibold text-[var(--primary-foreground)] transition active:scale-[0.98] disabled:opacity-40"
      >
        {saving ? (
          "Signing…"
        ) : (
          <>
            <Sparkles className="h-4 w-4" />
            Sign &amp; capture entry
          </>
        )}
      </button>
      <p className="mt-2 text-center text-[11px] text-[var(--muted-foreground)]">
        {canSubmit ? "" : "Instrument, thoughts, and your signature are required."}
      </p>
    </div>
  );
}

function Section({ step, title, children }: { step: string; title: string; children: React.ReactNode }) {
  return (
    <section className="mb-5">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--primary)]/15 text-[11px] font-semibold text-[var(--primary)]">
          {step}
        </span>
        <h2 className="text-sm font-semibold">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <Label className="mb-1.5 block text-[11px] text-[var(--muted-foreground)]">{label}</Label>
      {children}
    </div>
  );
}
