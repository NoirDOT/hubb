"use client";
import { useEffect, useState } from 'react';

interface InboxItem { id: string; type: string; title: string | null; message: string | null; severity: string | null; entityType: string | null; entityId: string | null; readAt: string | null; createdAt: string; payload: Record<string, unknown>; }

export function InboxPage() {
  const [items, setItems] = useState<InboxItem[]>([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = async () => { setLoading(true); const q = filter === 'unread' ? '&unread=true' : ''; const res = await fetch(`/api/oa/inbox?kind=all${q}`); setItems(await res.json()); setLoading(false); };
  useEffect(() => { load(); }, [filter]);

  const handleMarkRead = async (id: string) => {
    await fetch('/api/oa/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'markRead', id }) });
    load();
  };

  const handleMarkAllRead = async () => {
    await fetch('/api/oa/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'markAllRead' }) });
    load();
  };

  const kindLabel = (type: string | null) => (type ?? '').replace('oa:', '').replace('-', ' ');

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Inbox</h2>
        <button onClick={handleMarkAllRead} className="px-3 py-1.5 text-xs border rounded hover:bg-muted">Mark All Read</button>
      </div>
      <div className="flex gap-1">
        {['all', 'unread'].map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`px-3 py-1 text-xs rounded-full ${filter === f ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground'}`}>{f}</button>
        ))}
      </div>
      {loading ? <p className="text-sm text-muted-foreground">Loading...</p> : items.length === 0 ? <p className="text-sm text-muted-foreground">No inbox entries.</p> : (
        <div className="space-y-2">
          {items.map((item) => (
            <div key={item.id} className={`border rounded-lg transition-colors ${!item.readAt ? 'bg-blue-500/5 border-blue-500/20' : ''} hover:border-foreground/20`}>
              <button className="w-full text-left px-4 py-3" onClick={() => setExpanded(expanded === item.id ? null : item.id)}>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted">{kindLabel(item.type)}</span>
                  {item.severity === 'high' && <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-400">high</span>}
                  <span className="text-sm font-medium truncate flex-1">{item.title || 'Untitled'}</span>
                  <span className="text-[11px] text-muted-foreground shrink-0">{new Date(item.createdAt).toLocaleString()}</span>
                </div>
              </button>
              {expanded === item.id && (
                <div className="px-4 pb-3 border-t">
                  {item.message && <p className="text-sm text-foreground/80 mt-2 whitespace-pre-wrap">{item.message}</p>}
                  <div className="flex gap-2 mt-3">
                    {!item.readAt && <button onClick={() => handleMarkRead(item.id)} className="text-xs text-blue-500 hover:underline">Mark Read</button>}
                    {item.entityType && <span className="text-[11px] text-muted-foreground">{item.entityType}: {item.entityId?.slice(0, 8)}...</span>}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
