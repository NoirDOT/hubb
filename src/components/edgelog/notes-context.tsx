"use client";

import { createContext, useContext, useState, ReactNode, useEffect } from "react";

export interface Note {
  id: string;
  title: string;
  content: string;
  noteType: string;
  createdAt: string;
  updatedAt: string;
}

interface NotesContextValue {
  notes: Note[];
  refresh: () => Promise<void>;
  create: (data: { title: string; content: string; noteType?: string }) => Promise<Note>;
  update: (id: string, data: Partial<Note>) => Promise<Note>;
  remove: (id: string) => Promise<void>;
}

const NotesContext = createContext<NotesContextValue | null>(null);

export function NotesProvider({ children }: { children: ReactNode }) {
  const [notes, setNotes] = useState<Note[]>([]);

  const refresh = async () => {
    try {
      const r = await fetch("/api/edgelog/notes");
      const j = await r.json();
      setNotes(j);
    } catch (e) {}
  };

  useEffect(() => { refresh(); }, []);

  const create = async (data: { title: string; content: string; noteType?: string }) => {
    const r = await fetch("/api/edgelog/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const j = await r.json();
    await refresh();
    return j;
  };

  const update = async (id: string, data: Partial<Note>) => {
    const r = await fetch("/api/edgelog/notes", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...data }),
    });
    const j = await r.json();
    await refresh();
    return j;
  };

  const remove = async (id: string) => {
    await fetch(`/api/edgelog/notes?id=${id}`, { method: "DELETE" });
    await refresh();
  };

  return (
    <NotesContext.Provider value={{ notes, refresh, create, update, remove }}>
      {children}
    </NotesContext.Provider>
  );
}

export function useNotes() {
  const ctx = useContext(NotesContext);
  if (!ctx) throw new Error("useNotes must be used within NotesProvider");
  return ctx;
}
