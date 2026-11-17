"use client";

// ═══════════════════════════════════════════════════════════════════════════
// FollowUpQuestion — Hub-side follow-up Q&A box, mounted inside the
// FullAiBrief section in MarketOutlook.tsx right after the SOURCES line.
// ═══════════════════════════════════════════════════════════════════════════
//
// Lets the user ask follow-up questions about a generated AI brief WITHOUT
// re-running the full 5-pass pipeline. The server route
//   POST /api/quant-macro/ai-brief-followup { question, briefingId }
// reloads the persisted briefing (rawContext + regime + patterns + setups
// + briefing markdown + prior followup turns) and threads the new question
// through buildFollowupSystemPrompt() → callLLM, returning the assistant
// reply in the same cream/Fraunces house style.
//
// State:
//   • The conversation lives in component state (resets when `briefingId`
//     changes — see the useEffect below). The user sees their prior Q&A
//     pairs from this session; the server also persists turns server-side
//     so the next session can still see them (the LLM gets the full
//     conversation context, the UI just shows this session's turns).
//   • Loading state: spinner + "Thinking…" label on the Ask button.
//   • Error state: copper-bordered hint box with the error message —
//     includes a "Set GEMINI_API_KEY" hint when the server returns 503
//     (no Gemini key configured).
//
// Theme: matches the cream/Fraunces look used by FullAiBrief — paper bg,
// dashed rule dividers, Fraunces italic for assistant answers, Geist
// mono labels for metadata.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2, Send } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

interface Turn {
  role: "user" | "assistant";
  content: string;
  at: string;
}

interface FollowUpQuestionProps {
  /** The persisted briefing id. When this changes (the user generates a
   *  new brief or switches to a different brief), the conversation resets
   *  to an empty thread. */
  briefingId?: string | null;
}

const MAX_QUESTION_LEN = 600;

export function FollowUpQuestion({ briefingId }: FollowUpQuestionProps) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modelUsed, setModelUsed] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);

  // Reset the conversation + clear error state whenever the briefingId
  // changes. The user explicitly asked for this — the conversation "resets
  // when the brief changes" so a new brief starts a fresh Q&A thread.
  useEffect(() => {
    setTurns([]);
    setError(null);
    setModelUsed(null);
    setQuestion("");
  }, [briefingId]);

  // Auto-scroll the conversation thread to the bottom whenever a new turn
  // is added (so the latest answer is always visible).
  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [turns, loading]);

  const canSubmit =
    !!briefingId && !loading && question.trim().length > 0 && question.length <= MAX_QUESTION_LEN;

  const handleSubmit = async () => {
    if (!briefingId) {
      setError("No briefing loaded — generate or refresh the AI brief first.");
      return;
    }
    if (!canSubmit) return;
    const userMsg = question.trim();
    const now = new Date().toISOString();

    // Optimistically add the user's turn to the thread so they see it
    // immediately. We'll append the assistant turn on success or roll
    // back the user turn on error.
    setTurns((prev) => [...prev, { role: "user", content: userMsg, at: now }]);
    setQuestion("");
    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/quant-macro/ai-brief-followup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: userMsg, briefingId }),
      });
      const data = await res.json().catch(() => ({}) as any);
      if (!res.ok) {
        // Roll back the optimistic user turn — the conversation thread
        // only shows successful Q&A pairs.
        setTurns((prev) => prev.filter((t) => !(t.role === "user" && t.content === userMsg)));
        // Surface the server's error message. For 503 (no GEMINI_API_KEY)
        // and 429 (rate limit), the message is already user-actionable.
        const msg =
          (typeof data?.error === "string" && data.error) ||
          `Follow-up failed (HTTP ${res.status})`;
        setError(msg);
        return;
      }
      const answer: string = typeof data?.answer === "string" ? data.answer : "";
      const model: string = typeof data?.modelUsed === "string" ? data.modelUsed : "";
      if (!answer) {
        setTurns((prev) => prev.filter((t) => !(t.role === "user" && t.content === userMsg)));
        setError("The model returned an empty response. Retry shortly.");
        return;
      }
      setTurns((prev) => [
        ...prev,
        { role: "assistant", content: answer, at: new Date().toISOString() },
      ]);
      if (model) setModelUsed(model);
    } catch (e: unknown) {
      setTurns((prev) => prev.filter((t) => !(t.role === "user" && t.content === userMsg)));
      setError(e instanceof Error ? e.message : "Network error — check your connection.");
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Cmd/Ctrl+Enter submits; Shift+Enter inserts a newline (default).
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSubmit();
    }
  };

  // When there's no briefing yet, don't render the box at all — the
  // parent (FullAiBrief in MarketOutlook.tsx) gates this with a truthy
  // briefingId check, but guard here too for safety.
  if (!briefingId) return null;

  return (
    <div
      className="rounded-lg border border-[var(--rule)] bg-[var(--paper)]"
      style={{ marginTop: "1.25rem" }}
    >
      {/* Header label */}
      <div
        className="flex items-baseline justify-between px-4 pt-3 pb-2"
        style={{ borderBottom: "1px dashed var(--rule)" }}
      >
        <div className="pepy-label">Ask a follow-up</div>
        <div
          className="text-[10px]"
          style={{
            fontFamily: "var(--font-geist-mono), monospace",
            letterSpacing: "0.06em",
            color: "var(--ink-2)",
          }}
        >
          {turns.length > 0
            ? `${turns.length} MESSAGE${turns.length === 1 ? "" : "S"} THIS SESSION`
            : "FULL CONTEXT RETAINED"}
          {modelUsed ? ` · ${modelUsed}` : ""}
        </div>
      </div>

      {/* Conversation thread (scrollable, max height) */}
      {turns.length > 0 && (
        <div
          ref={threadRef}
          className="px-4 py-3 space-y-3 max-h-72 overflow-y-auto"
          style={{
            borderBottom: "1px dashed var(--rule)",
            scrollbarWidth: "thin",
            scrollbarColor: "var(--rule) transparent",
          }}
        >
          {turns.map((t, i) => (
            <div
              key={i}
              className={cn(
                "rounded-md px-3 py-2",
                t.role === "user"
                  ? "border border-[var(--rule)] bg-[var(--paper)]"
                  : "border border-[var(--rule)] bg-[var(--cream-2,#f3ece0)]"
              )}
            >
              <div
                className="text-[10px] mb-1"
                style={{
                  fontFamily: "var(--font-geist-mono), monospace",
                  letterSpacing: "0.1em",
                  textTransform: "uppercase",
                  color: t.role === "user" ? "var(--copper)" : "var(--stem)",
                }}
              >
                {t.role === "user" ? "You" : "Analyst"}{" "}
                <span style={{ color: "var(--ink-2)", fontWeight: 400 }}>
                  · {new Date(t.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </span>
              </div>
              {t.role === "assistant" ? (
                <div
                  className="pepy-body-serif"
                  style={{
                    fontStyle: "italic",
                    fontSize: "14.5px",
                    lineHeight: 1.6,
                    color: "var(--ink)",
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {t.content}
                </div>
              ) : (
                <div
                  className="text-[14px]"
                  style={{
                    fontFamily: "var(--font-geist-mono), monospace",
                    color: "var(--ink)",
                    whiteSpace: "pre-wrap",
                    lineHeight: 1.55,
                  }}
                >
                  {t.content}
                </div>
              )}
            </div>
          ))}
          {loading && (
            <div
              className="rounded-md px-3 py-2 border border-[var(--rule)] bg-[var(--paper)]"
              style={{ opacity: 0.8 }}
            >
              <div
                className="text-[10px] mb-1 inline-flex items-center gap-1.5"
                style={{
                  fontFamily: "var(--font-geist-mono), monospace",
                  letterSpacing: "0.1em",
                  textTransform: "uppercase",
                  color: "var(--copper)",
                }}
              >
                <Loader2 size={11} className="animate-spin" /> Analyst thinking
              </div>
              <div
                className="text-[13px]"
                style={{
                  fontFamily: "var(--font-geist-mono), monospace",
                  color: "var(--ink-2)",
                  letterSpacing: "0.06em",
                }}
              >
                · · ·
              </div>
            </div>
          )}
        </div>
      )}

      {/* Error / hint banner */}
      {error && (
        <div
          className="mx-4 mt-3 rounded-md px-3 py-2.5 flex items-start gap-2"
          style={{
            background: "var(--paper)",
            border: "1px solid var(--copper)",
            color: "var(--ink)",
          }}
          role="alert"
        >
          <AlertCircle size={14} style={{ color: "var(--copper)", marginTop: 2, flexShrink: 0 }} />
          <div style={{ flex: 1 }}>
            <div
              className="text-[10px] mb-0.5"
              style={{
                fontFamily: "var(--font-geist-mono), monospace",
                letterSpacing: "0.1em",
                textTransform: "uppercase",
                color: "var(--copper)",
              }}
            >
              Follow-up unavailable
            </div>
            <div
              className="text-[13px]"
              style={{
                fontFamily: "var(--font-geist-mono), monospace",
                color: "var(--ink-2)",
                lineHeight: 1.5,
              }}
            >
              {error}
            </div>
          </div>
        </div>
      )}

      {/* Input row */}
      <div className="px-4 py-3 space-y-2">
        <Textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value.slice(0, MAX_QUESTION_LEN))}
          onKeyDown={handleKeyDown}
          placeholder="Ask a follow-up — e.g. why did you say RISK_ON? What about JPY positioning?"
          disabled={loading}
          rows={2}
          className="text-[13px] resize-none"
          style={{
            background: "var(--paper)",
            borderColor: "var(--rule)",
            color: "var(--ink)",
            fontFamily: "var(--font-geist-mono), monospace",
            lineHeight: 1.55,
            minHeight: "3.25rem",
          }}
        />
        <div className="flex items-center justify-between gap-3">
          <div
            className="text-[10px]"
            style={{
              fontFamily: "var(--font-geist-mono), monospace",
              letterSpacing: "0.06em",
              color: "var(--ink-2)",
            }}
          >
            {question.length}/{MAX_QUESTION_LEN} · ⌘/⌃ + ENTER TO SEND
          </div>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            className={cn("pepy-btn-primary", (!canSubmit) && "opacity-50 cursor-not-allowed")}
            style={{ height: "2.25rem", padding: "0 1rem" }}
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
            <span>{loading ? "Thinking…" : "Ask"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
