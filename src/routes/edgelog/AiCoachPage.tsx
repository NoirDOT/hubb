"use client";

import { useState, useEffect, useRef } from "react";
import { Sparkles, Send, User, Bot, Clock, RefreshCw, AlertCircle } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import ReactMarkdown from "react-markdown";

const QUICK_QUESTIONS = [
 {
  q: "Analyze my overall performance",
  desc: "Get a comprehensive breakdown of your trading edge",
 },
 {
  q: "What are my biggest weaknesses right now?",
  desc: "Identify the patterns costing you money",
 },
 {
  q: "Which strategy is performing best and why?",
  desc: "Find your edge and double down on what works",
 },
 {
  q: "Am I revenge trading or tilting?",
  desc: "Psychology audit based on emotion tags and streaks",
 },
 {
  q: "What time of day am I most profitable?",
  desc: "Session and hour analysis for optimal timing",
 },
 {
  q: "How can I improve my risk management?",
  desc: "Position sizing, R-multiples, and drawdown control",
 },
];

interface Session {
 id: string;
 question: string;
 answer: string;
 createdAt: string;
}

export function AiCoachPage() {
 const [input, setInput] = useState("");
 const [loading, setLoading] = useState(false);
 const [currentAnswer, setCurrentAnswer] = useState<string | null>(null);
 const [currentQuestion, setCurrentQuestion] = useState<string | null>(null);
 const [provider, setProvider] = useState<string | null>(null);
 const [modelUsed, setModelUsed] = useState<string | null>(null);
 const [isError, setIsError] = useState(false);
 const [sessions, setSessions] = useState<Session[]>([]);
 const scrollRef = useRef<HTMLDivElement>(null);

 useEffect(() => {
  (async () => {
   try {
    const r = await fetch("/api/edgelog/ai-coach");
    const j = await r.json();
    if (r.ok && Array.isArray(j)) setSessions(j);
   } catch (e) {}
  })();
 }, []);

 useEffect(() => {
  scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
 }, [currentAnswer, loading]);

 const ask = async (question: string) => {
  if (!question.trim() || loading) return;
  setLoading(true);
  setCurrentQuestion(question);
  setCurrentAnswer(null);
  setProvider(null);
  setModelUsed(null);
  setIsError(false);
  setInput("");

  try {
   const r = await fetch("/api/edgelog/ai-coach", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question }),
   });
   const j = await r.json();
   if (j.error) {
    setCurrentAnswer(j.error);
    setIsError(true);
   } else {
    setCurrentAnswer(j.answer);
    setProvider(j.provider ?? null);
    setModelUsed(j.modelUsed ?? null);
    // Refresh sessions
    const r2 = await fetch("/api/edgelog/ai-coach");
    const j2 = await r2.json();
    if (r2.ok && Array.isArray(j2)) setSessions(j2);
   }
  } catch (e: unknown) {
   setCurrentAnswer((e instanceof Error ? e.message : String(e)) || "Failed to reach AI coach. Check your connection and try again.");
   setIsError(true);
  } finally {
   setLoading(false);
  }
 };

 return (
  <div className="p-5 md:p-8 max-w-[1400px] mx-auto">
   <PageHeader
    title="AI Coach"
    subtitle="Personalized coaching based on your trading data"
    icon={<Sparkles className="w-5 h-5" />}
    right={
     <span className="pill bg-[var(--purple-soft)] text-[var(--purple)] flex items-center gap-1">
      <Sparkles className="w-2.5 h-2.5" /> AI-Powered
     </span>
    }
   />

   <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
    {/* Main chat area */}
    <div className="lg:col-span-2 space-y-4">
     {/* Quick questions */}
     {!currentQuestion && !loading && (
      <div className="edgelog-card p-5">
       <h3 className="text-[14px] font-semibold mb-1" style={{ fontFamily: "var(--font-newsreader)" }}>
        Quick Questions
       </h3>
       <p className="text-[11px] text-[var(--text-3)] mb-4">
        Tap a question to get instant analysis
       </p>
       <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {QUICK_QUESTIONS.map((q) => (
         <button
          key={q.q}
          onClick={() => ask(q.q)}
          className="p-3 bg-[var(--bg-3)] border border-[var(--rule)] hover:border-[var(--green)] hover:bg-[var(--bg-4)] text-left transition-colors group"
         >
          <div className="text-[12px] font-semibold mb-0.5 group-hover:text-[var(--green)] transition-colors">
           {q.q}
          </div>
          <div className="text-[10px] text-[var(--text-3)]">{q.desc}</div>
         </button>
        ))}
       </div>
      </div>
     )}

     {/* Conversation */}
     {(currentQuestion || loading) && (
      <div ref={scrollRef} className="edgelog-card p-5 max-h-[600px] overflow-y-auto">
       {/* User message */}
       <div className="flex items-start gap-3 mb-5">
        <div className="w-8 h-8 rounded-full bg-[var(--bg-3)] border border-[var(--rule)] flex items-center justify-center flex-shrink-0">
         <User className="w-4 h-4 text-[var(--text-2)]" />
        </div>
        <div className="flex-1 pt-1">
         <div className="text-[10px] text-[var(--text-3)] font-serif mb-1">YOU</div>
         <div className="text-[13px] text-[var(--text-1)]">{currentQuestion}</div>
        </div>
       </div>

       {/* AI response */}
       <div className="flex items-start gap-3">
        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[var(--green)] to-[var(--blue)] flex items-center justify-center flex-shrink-0">
         <Bot className="w-4 h-4 text-[var(--bg-0)]" />
        </div>
        <div className="flex-1 pt-1 min-w-0">
         <div className="flex items-center gap-2 mb-2">
          <span className="text-[10px] text-[var(--text-3)] font-serif">EdgeLog AI</span>
          {provider && !loading && !isError && (
           <span
            className={`text-[9px] font-serif px-1.5 py-0.5 rounded border ${
              provider === "gemini"
                ? "border-[var(--blue)]/30 text-[var(--blue)] bg-[var(--blue)]/5"
                : "border-[var(--purple)]/30 text-[var(--purple)] bg-[var(--purple)]/5"
            }`}
            title={modelUsed ? `Model: ${modelUsed}` : undefined}
           >
            {provider === "gemini" ? "Gemini" : "Z-AI"}
            {modelUsed ? ` · ${modelUsed}` : ""}
           </span>
          )}
         </div>
         {loading ? (
          <div className="space-y-2">
           <div className="flex items-center gap-2 text-[12px] text-[var(--text-2)]">
            <div className="flex gap-1">
             <span className="w-1.5 h-1.5 rounded-full bg-[var(--green)] animate-bounce" style={{ animationDelay: "0ms" }}></span>
             <span className="w-1.5 h-1.5 rounded-full bg-[var(--green)] animate-bounce" style={{ animationDelay: "150ms" }}></span>
             <span className="w-1.5 h-1.5 rounded-full bg-[var(--green)] animate-bounce" style={{ animationDelay: "300ms" }}></span>
            </div>
            Analyzing your trading data...
           </div>
           <div className="skeleton h-3 w-3/4"></div>
           <div className="skeleton h-3 w-1/2"></div>
           <div className="skeleton h-3 w-2/3"></div>
          </div>
         ) : isError ? (
          <div className="space-y-3">
           <div className="flex items-start gap-2 p-3 bg-red-500/5 border border-red-500/20">
            <AlertCircle className="w-4 h-4 text-red-500 flex-shrink-0 mt-0.5" />
            <div className="text-[12.5px] text-[var(--text-1)] leading-relaxed">
              {currentAnswer}
            </div>
           </div>
           <button
            onClick={() => currentQuestion && ask(currentQuestion)}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--green)] text-[var(--bg-0)] hover:opacity-90 text-[11px] font-medium"
           >
            <RefreshCw className="w-3 h-3" />
            Retry
           </button>
          </div>
         ) : (
          <div className="prose-coach text-[13px] text-[var(--text-1)] leading-relaxed">
           <ReactMarkdown
            components={{
             h1: ({node, ...props}) => <h1 className="text-[18px] font-bold mb-3 mt-4 text-[var(--text-1)]" style={{fontFamily: "var(--font-newsreader)"}} {...props} />,
             h2: ({node, ...props}) => <h2 className="text-[15px] font-bold mb-2 mt-4 text-[var(--green)]" style={{fontFamily: "var(--font-newsreader)"}} {...props} />,
             h3: ({node, ...props}) => <h3 className="text-[13px] font-semibold mb-2 mt-3 text-[var(--text-1)]" style={{fontFamily: "var(--font-newsreader)"}} {...props} />,
             p: ({node, ...props}) => <p className="mb-3 leading-relaxed" {...props} />,
             ul: ({node, ...props}) => <ul className="list-disc list-inside mb-3 space-y-1" {...props} />,
             ol: ({node, ...props}) => <ol className="list-decimal list-inside mb-3 space-y-1" {...props} />,
             li: ({node, ...props}) => <li className="text-[12.5px] leading-relaxed" {...props} />,
             strong: ({node, ...props}) => <strong className="font-semibold text-[var(--text-1)]" {...props} />,
             code: ({node, ...props}) => <code className="px-1.5 py-0.5 rounded bg-[var(--bg-3)] text-[var(--green)] font-serif text-[11.5px]" {...props} />,
             blockquote: ({node, ...props}) => <blockquote className="border-l-2 border-[var(--green)] pl-3 my-3 italic text-[var(--text-2)]" {...props} />,
            }}
           >
            {currentAnswer ?? ""}
           </ReactMarkdown>
          </div>
         )}
        </div>
       </div>

       {!loading && !isError && (
        <div className="flex justify-end mt-4 pt-4 border-t border-[var(--rule)]">
         <button
          onClick={() => { setCurrentQuestion(null); setCurrentAnswer(null); setProvider(null); setModelUsed(null); }}
          className="px-3 py-1.5 bg-[var(--bg-3)] border border-[var(--rule)] hover:bg-[var(--bg-4)] text-[11px] font-medium"
         >
          New Question
         </button>
        </div>
       )}
      </div>
     )}

     {/* Input */}
     <div className="edgelog-card p-3">
      <div className="flex items-center gap-2">
       <input
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(input); } }}
        placeholder="Ask anything about your trading..."
        disabled={loading}
        className="flex-1 bg-transparent border-0 outline-none text-[13px] placeholder:text-[var(--text-4)]"
       />
       <button
        onClick={() => ask(input)}
        disabled={!input.trim() || loading}
        className="p-2 bg-[var(--green)] text-[var(--bg-0)] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
       >
        <Send className="w-4 h-4" />
       </button>
      </div>
     </div>
    </div>

    {/* Sidebar: Session history */}
    <div className="edgelog-card p-5">
     <h3 className="text-[14px] font-semibold mb-1" style={{ fontFamily: "var(--font-newsreader)" }}>
      Session History
     </h3>
     <p className="text-[11px] text-[var(--text-3)] mb-4">Recent conversations</p>

     <div className="space-y-2 max-h-[600px] overflow-y-auto pr-1">
      {sessions.length === 0 ? (
       <div className="text-center py-8 text-[12px] text-[var(--text-3)]">
        No conversations yet.<br />Ask your first question above.
       </div>
      ) : (
       sessions.map(s => (
        <button
         key={s.id}
         onClick={() => { setCurrentQuestion(s.question); setCurrentAnswer(s.answer); setIsError(false); setProvider(null); setModelUsed(null); }}
         className="w-full text-left p-3 bg-[var(--bg-3)] border border-[var(--rule)] hover:border-[var(--green)] hover:bg-[var(--bg-4)] transition-colors"
        >
         <div className="flex items-center gap-2 mb-1">
          <Clock className="w-2.5 h-2.5 text-[var(--text-4)]" />
          <span className="text-[9px] font-serif text-[var(--text-3)]">
           {new Date(s.createdAt).toLocaleString("en-US", {
            month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
           })}
          </span>
         </div>
         <div className="text-[11px] font-medium line-clamp-2">{s.question}</div>
        </button>
       ))
      )}
     </div>
    </div>
   </div>
  </div>
 );
}

export default AiCoachPage;
