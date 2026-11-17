"use client";

import { Home, PenLine, ListChecks, NotebookPen, Library } from "lucide-react";
import { cn } from "@/lib/utils";

export type View = "today" | "capture" | "log" | "review" | "playbooks";

const ITEMS: { id: View; label: string; icon: typeof Home }[] = [
  { id: "today", label: "Today", icon: Home },
  { id: "capture", label: "Capture", icon: PenLine },
  { id: "log", label: "Log", icon: ListChecks },
  { id: "review", label: "Review", icon: NotebookPen },
  { id: "playbooks", label: "Playbooks", icon: Library },
];

export function BottomNav({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  return (
    <nav
      className="fixed bottom-0 inset-x-0 z-40 border-t border-[var(--border)] bg-[var(--card)]/95 backdrop-blur-md pb-safe"
      aria-label="Primary"
    >
      <ul className="mx-auto flex max-w-md items-stretch justify-between px-2 pt-1.5">
        {ITEMS.map((it) => {
          const active = view === it.id;
          const Icon = it.icon;
          return (
            <li key={it.id} className="flex-1">
              <button
                onClick={() => onChange(it.id)}
                className={cn(
                  "flex w-full flex-col items-center gap-1 rounded-xl py-2 transition-colors",
                  active ? "text-[var(--primary)]" : "text-[var(--muted-foreground)]"
                )}
                aria-current={active ? "page" : undefined}
              >
                <Icon className={cn("h-5 w-5", active && "scale-110")} strokeWidth={active ? 2.4 : 2} />
                <span className="text-[10px] font-medium tracking-wide">{it.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
