"use client";

import { useState } from "react";
import { Library, ShieldCheck, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { Playbook } from "./shared";

export function PlaybooksView({ playbooks }: { playbooks: Playbook[] }) {
  const [openId, setOpenId] = useState<string | null>(playbooks[0]?.id ?? null);

  return (
    <div className="fade-up px-4 pt-6 pb-4">
      <header className="mb-4">
        <div className="flex items-center gap-2">
          <Library className="h-4 w-4 text-[var(--primary)]" />
          <p className="text-[11px] uppercase tracking-[0.2em] text-[var(--primary)]">Boss Mode</p>
        </div>
        <h1 className="mt-0.5 text-2xl font-semibold tracking-tight">Playbooks</h1>
        <p className="mt-1 text-xs leading-relaxed text-[var(--muted-foreground)]">
          The written rules. Employee Mode executes these mechanically — no improvisation during market hours.
        </p>
      </header>

      <div className="space-y-2">
        {playbooks.length === 0 && (
          <div className="rounded-2xl border border-dashed border-[var(--border)] p-8 text-center text-sm text-[var(--muted-foreground)]">
            No playbooks yet. Define your A+ setups in Boss Mode.
          </div>
        )}
        {playbooks.map((p) => (
          <Collapsible
            key={p.id}
            open={openId === p.id}
            onOpenChange={(o) => setOpenId(o ? p.id : null)}
          >
            <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)]">
              <CollapsibleTrigger asChild>
                <button className="flex w-full items-center gap-3 p-3 text-left">
                  <span className="h-9 w-1.5 rounded-full" style={{ background: p.color }} />
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold">{p.name}</p>
                      {p.category && (
                        <span className="rounded-md bg-[var(--muted)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)]">
                          {p.category}
                        </span>
                      )}
                    </div>
                    {p.description && (
                      <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)] line-clamp-1">
                        {p.description}
                      </p>
                    )}
                  </div>
                  <ChevronDown
                    className={cn("h-4 w-4 text-[var(--muted-foreground)] transition", openId === p.id && "rotate-180")}
                  />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="border-t border-[var(--border)] p-3">
                  <div className="mb-2 flex items-center gap-1.5">
                    <ShieldCheck className="h-3.5 w-3.5 text-[var(--primary)]" />
                    <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
                      Execution rules
                    </p>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[var(--foreground)]/90">
                    {p.rules ?? "No rules written yet."}
                  </pre>
                </div>
              </CollapsibleContent>
            </div>
          </Collapsible>
        ))}
      </div>
    </div>
  );
}
