"use client";

import { useState } from "react";
import { StickyNote, Plus, X, Save, Trash2, Edit3, Search } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { useNotes, NotesProvider } from "@/components/edgelog/notes-context";
import { useToast } from "@/hooks/use-toast";

const NOTE_TYPES = [
 { value: "pre-market", label: "Pre-Market", color: "var(--blue)" },
 { value: "eod", label: "End of Day", color: "var(--green)" },
 { value: "weekly", label: "Weekly Review", color: "var(--purple)" },
 { value: "general", label: "General", color: "var(--gold)" },
];

export function NotesPage() {
 return (
  <NotesProvider>
   <NotesPageInner />
  </NotesProvider>
 );
}

function NotesPageInner() {
 const { notes, create, update, remove } = useNotes();
 const [showEditor, setShowEditor] = useState(false);
 const [editing, setEditing] = useState<any>(null);
 const [filter, setFilter] = useState<string>("all");
 // BATCH-EDGELOG-UX: client-side search over title + content.
 const [search, setSearch] = useState("");
 const { toast } = useToast();

 const startCreate = () => {
  setEditing(null);
  setShowEditor(true);
 };

 const startEdit = (note: any) => {
  setEditing(note);
  setShowEditor(true);
 };

 const handleSave = async (data: any) => {
  try {
   if (editing) {
    await update(editing.id, data);
    toast({ title: "Note updated", duration: 2000 });
   } else {
    await create(data);
    toast({ title: "Note created", duration: 2000 });
   }
   setShowEditor(false);
   setEditing(null);
  } catch (e) {
   toast({ title: "Error", variant: "destructive" });
  }
 };

 const handleDelete = async (id: string) => {
  if (!confirm("Delete this note?")) return;
  await remove(id);
  toast({ title: "Deleted", duration: 2000 });
 };

 // Filter by type, then by search query (case-insensitive substring on
 // title + content). Empty search → all type-filtered notes.
 const filtered = (filter === "all" ? notes : notes.filter(n => n.noteType === filter));
 const q = search.trim().toLowerCase();
 const searched = q
  ? filtered.filter(n =>
     (n.title ?? "").toLowerCase().includes(q) ||
     (n.content ?? "").toLowerCase().includes(q)
    )
  : filtered;

 return (
  <div className="p-5 md:p-8 max-w-[1400px] mx-auto">
   <PageHeader
    title="Notes"
    subtitle={`${notes.length} journal entries`}
    icon={<StickyNote className="w-5 h-5" />}
    right={
     <button
      onClick={startCreate}
      className="px-3 py-1.5 bg-[var(--green)] text-[var(--bg-0)] font-semibold text-[12px] hover:opacity-90 flex items-center gap-1.5"
     >
      <Plus className="w-3.5 h-3.5" /> New Note
     </button>
    }
   />

   {/* Filter tabs */}
   <div className="flex items-center gap-2 mb-5 flex-wrap">
    <button
     onClick={() => setFilter("all")}
     className={`pill ${filter === "all" ? "bg-[var(--green-soft)] text-[var(--green)] border border-[var(--green)]" : "bg-[var(--bg-3)] text-[var(--text-2)] border border-[var(--rule)] hover:bg-[var(--bg-4)]"}`}
    >
     All ({notes.length})
    </button>
    {NOTE_TYPES.map(t => {
     const count = notes.filter(n => n.noteType === t.value).length;
     return (
      <button
       key={t.value}
       onClick={() => setFilter(t.value)}
       className={`pill ${filter === t.value ? "border" : "bg-[var(--bg-3)] text-[var(--text-2)] border border-[var(--rule)] hover:bg-[var(--bg-4)]"}`}
       style={filter === t.value ? { background: `${t.color}22`, color: t.color, borderColor: t.color } : {}}
      >
       {t.label} ({count})
      </button>
     );
    })}
   </div>

   {/* Search (BATCH-EDGELOG-UX) — client-side filter over title + content. */}
   <div className="relative mb-5">
    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-3)] pointer-events-none" />
    <input
     type="text"
     value={search}
     onChange={(e) => setSearch(e.target.value)}
     placeholder="Search notes by title or content…"
     className="w-full bg-[var(--bg-3)] border border-[var(--rule)] pl-10 pr-10 py-2.5 text-[13px] focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
    />
    {search && (
     <button
      onClick={() => setSearch("")}
      className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-3)] hover:text-[var(--text-1)]"
      title="Clear search"
     >
      <X className="w-4 h-4" />
     </button>
    )}
   </div>

   {/* Notes grid */}
   {searched.length === 0 ? (
    <div className="edgelog-card p-12 text-center">
     <StickyNote className="w-12 h-12 mx-auto mb-4 text-[var(--text-4)]" />
     <h3 className="text-[16px] font-semibold mb-2">
      {search ? "No notes match your search" : "No notes yet"}
     </h3>
     <p className="text-[12px] text-[var(--text-3)] mb-4">
      {search
       ? `No notes contain "${search}" in their title or content.`
       : "Capture pre-market plans, end-of-day reflections, and weekly reviews."}
     </p>
     {search ? (
      <button
       onClick={() => setSearch("")}
       className="px-4 py-2 bg-[var(--bg-3)] border border-[var(--rule)] hover:bg-[var(--bg-4)] font-semibold text-[12px] inline-flex items-center gap-1.5"
      >
       <X className="w-4 h-4" /> Clear search
      </button>
     ) : (
      <button
       onClick={startCreate}
       className="px-4 py-2 bg-[var(--green)] text-[var(--bg-0)] font-semibold text-[12px] hover:opacity-90 inline-flex items-center gap-1.5"
      >
       <Plus className="w-4 h-4" /> Create First Note
      </button>
     )}
    </div>
   ) : (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
     {searched.map(note => {
      const typeMeta = NOTE_TYPES.find(t => t.value === note.noteType) ?? NOTE_TYPES[3];
      return (
       <div
        key={note.id}
        className="edgelog-card p-5 group cursor-pointer hover:border-[var(--green)] transition-colors"
        style={{ borderTop: `3px solid ${typeMeta.color}` }}
        onClick={() => startEdit(note)}
       >
        <div className="flex items-start justify-between mb-2">
         <span
          className="pill"
          style={{ background: `${typeMeta.color}22`, color: typeMeta.color }}
         >
          {typeMeta.label}
         </span>
         <button
          onClick={(e) => { e.stopPropagation(); handleDelete(note.id); }}
          className="p-1 rounded text-[var(--text-4)] hover:text-[var(--red)] opacity-0 group-hover:opacity-100 transition-opacity"
         >
          <Trash2 className="w-3.5 h-3.5" />
         </button>
        </div>
        <h3 className="text-[15px] font-bold mb-2 line-clamp-2" style={{ fontFamily: "var(--font-newsreader)" }}>
         {note.title}
        </h3>
        <p className="text-[12px] text-[var(--text-2)] line-clamp-4 whitespace-pre-wrap">
         {note.content}
        </p>
        <div className="flex items-center justify-between mt-3 pt-3 border-t border-[var(--rule)]">
         <span className="text-[10px] font-serif text-[var(--text-3)]">
          {new Date(note.createdAt).toLocaleDateString("en-US", {
           month: "short", day: "2-digit", year: "numeric",
          })}
         </span>
         <Edit3 className="w-3 h-3 text-[var(--text-4)]" />
        </div>
       </div>
      );
     })}
    </div>
   )}

   {showEditor && (
    <NoteEditor
     note={editing}
     onClose={() => { setShowEditor(false); setEditing(null); }}
     onSave={handleSave}
    />
   )}
  </div>
 );
}

function NoteEditor({
 note, onClose, onSave,
}: {
 note: any;
 onClose: () => void;
 onSave: (data: any) => void;
}) {
 const [title, setTitle] = useState(note?.title ?? "");
 const [content, setContent] = useState(note?.content ?? "");
 const [noteType, setNoteType] = useState(note?.noteType ?? "general");

 return (
  <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
   <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
   <div className="relative w-full max-w-2xl bg-[var(--bg-2)] border border-[var(--rule)] p-6">
    <div className="flex items-center justify-between mb-4">
     <h3 className="text-[18px] font-bold" style={{ fontFamily: "var(--font-newsreader)" }}>
      {note ? "Edit Note" : "New Note"}
     </h3>
     <button onClick={onClose} className="p-2 hover:bg-[var(--bg-3)]">
      <X className="w-4 h-4" />
     </button>
    </div>

    <div className="space-y-4">
     {/* Type */}
     <div>
      <label className="label-mono block mb-2">Note Type</label>
      <div className="flex flex-wrap gap-2">
       {NOTE_TYPES.map(t => (
        <button
         key={t.value}
         onClick={() => setNoteType(t.value)}
         className={`pill border ${
          noteType === t.value
           ? "border"
           : "bg-[var(--bg-3)] text-[var(--text-2)] border-[var(--rule)] hover:bg-[var(--bg-4)]"
         }`}
         style={noteType === t.value ? { background: `${t.color}22`, color: t.color, borderColor: t.color } : {}}
        >
         {t.label}
        </button>
       ))}
      </div>
     </div>

     {/* Title */}
     <div>
      <label className="label-mono block mb-2">Title</label>
      <input
       value={title}
       onChange={(e) => setTitle(e.target.value)}
       placeholder="e.g. Weekly Review — June W4"
       className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[13px] font-semibold focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
      />
     </div>

     {/* Content */}
     <div>
      <label className="label-mono block mb-2">Content</label>
      <textarea
       value={content}
       onChange={(e) => setContent(e.target.value)}
       rows={10}
       placeholder="Write your reflections, market observations, lessons learned..."
       className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px] focus:outline-none focus:ring-1 focus:ring-[var(--green)] resize-none"
      />
     </div>

     <button
      onClick={() => title.trim() && onSave({ title, content, noteType })}
      disabled={!title.trim()}
      className="w-full py-2.5 bg-[var(--green)] text-[var(--bg-0)] font-semibold text-[13px] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
     >
      <Save className="w-4 h-4" /> {note ? "Update Note" : "Create Note"}
     </button>
    </div>
   </div>
  </div>
 );
}

export default NotesPage;
