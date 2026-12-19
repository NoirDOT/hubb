"use client";

// ─── CotUploadPanel ────────────────────────────────────────────────────────
//
// A small drag-and-drop CSV upload + staleness banner shown at the top of
// the COT Positioning page. Lets the user refresh COT data themselves instead
// of waiting for the weekly cron.
//
//   GET  /api/quant-macro/cot-upload    → { exists, records, lastDate, ageDays, stale }
//   POST /api/quant-macro/cot-upload    → multipart/form-data with field "file"
//
// The "Download from CFTC" button opens the CFTC historical compressed
// reports page in a new tab (the CFTC API endpoint behind Cloudflare returns
// 403 from residential IPs; the human-facing URL passes the JS check).

import { useCallback, useEffect, useRef, useState } from "react";
import { UploadCloud, Download, RefreshCw, CheckCircle2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface CotStatus {
  exists: boolean;
  records: number;
  lastDate: string | null;
  ageDays: number;
  stale: boolean;
  path: string;
}

const CFTC_DOWNLOAD_URL =
  "https://www.cftc.gov/MarketReports/CommitmentsofTraders/HistoricalCompressed/index.htm";

export function CotUploadPanel({ onUploaded }: { onUploaded?: () => void } = {}) {
  const [status, setStatus] = useState<CotStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUploadMsg, setLastUploadMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-macro/cot-upload", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as CotStatus;
      setStatus(json);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleUpload = useCallback(
    async (file: File) => {
      setUploading(true);
      setError(null);
      setLastUploadMsg(null);
      try {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/quant-macro/cot-upload", {
          method: "POST",
          body: fd,
        });
        if (!res.ok) {
          const txt = await res.text().catch(() => "");
          throw new Error(`Upload failed (HTTP ${res.status}) ${txt.slice(0, 200)}`);
        }
        const json = (await res.json()) as { ok: boolean; records: number; lastDate: string };
        setLastUploadMsg(
          `✓ Uploaded ${file.name} — ${json.records} records, last date ${json.lastDate}.`,
        );
        await loadStatus();
        onUploaded?.();
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setUploading(false);
      }
    },
    [loadStatus, onUploaded],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragOver(false);
      const f = e.dataTransfer.files?.[0];
      if (f) void handleUpload(f);
    },
    [handleUpload],
  );

  const handleFileInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0];
      if (f) void handleUpload(f);
      // reset so picking the same file twice still fires onChange
      e.target.value = "";
    },
    [handleUpload],
  );

  // ── staleness banner ─────────────────────────────────────────────────────
  let banner: React.ReactNode = null;
  if (!loading && status) {
    if (!status.exists) {
      banner = (
        <div className="border border-amber-500/40 bg-amber-500/5 p-3 mb-3 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
          <div className="text-xs">
            <p className="font-medium text-foreground">No COT CSV uploaded yet</p>
            <p className="text-muted-foreground mt-0.5">
              The macro pipeline falls back to the CFTC API (which may return 403
              from your IP). Download the CFTC compressed file, then drag it
              into the box below.
            </p>
          </div>
        </div>
      );
    } else if (status.stale) {
      banner = (
        <div className="border border-amber-500/40 bg-amber-500/5 p-3 mb-3 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
          <div className="text-xs">
            <p className="font-medium text-foreground">
              COT data is {status.ageDays} days old. Update needed — COT publishes every Friday.
            </p>
            <p className="text-muted-foreground mt-0.5">
              Last file date: {status.lastDate ?? "(unknown)"}. {status.records} records cached.
            </p>
          </div>
        </div>
      );
    } else {
      banner = (
        <div className="border border-emerald-500/40 bg-emerald-500/5 p-3 mb-3 flex items-start gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0 mt-0.5" />
          <div className="text-xs">
            <p className="font-medium text-foreground">
              COT data is current (last: {status.lastDate ?? "?"}, {status.ageDays} days ago).
            </p>
            <p className="text-muted-foreground mt-0.5">
              {status.records} records loaded. Source: bundled CSV file.
            </p>
          </div>
        </div>
      );
    }
  }

  return (
    <Card className="mb-4">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between gap-2 text-sm font-medium">
          <span className="flex items-center gap-2">
            <UploadCloud className="h-4 w-4 text-muted-foreground" />
            COT CSV upload
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadStatus()}
            disabled={loading}
            className="h-7"
          >
            <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
            Refresh
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {banner}

        {error && (
          <div className="text-xs border border-destructive/40 bg-destructive/5 p-2 text-destructive">
            {error}
          </div>
        )}
        {lastUploadMsg && !error && (
          <div className="text-xs border border-emerald-500/40 bg-emerald-500/5 p-2 text-emerald-700 dark:text-emerald-300">
            {lastUploadMsg}
          </div>
        )}

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={cn(
            "border-2 border-dashed rounded-lg p-4 text-center cursor-pointer transition-colors",
            dragOver
              ? "border-foreground bg-accent/40"
              : "border-border hover:border-foreground/40 hover:bg-accent/20",
          )}
        >
          <UploadCloud className="mx-auto h-6 w-6 text-muted-foreground mb-1" />
          <p className="text-sm text-foreground">
            Drag a COT CSV here, or click to browse
          </p>
          <p className="text-[11px] text-muted-foreground mt-1">
            Accepts our format (date,market_name,...) or raw CFTC format. The
            backend auto-detects + converts.
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv,application/vnd.ms-excel,text/plain"
            onChange={handleFileInput}
            className="hidden"
          />
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <a
            href={CFTC_DOWNLOAD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            Download from CFTC
          </a>
          {uploading && (
            <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
              <RefreshCw className="h-3 w-3 animate-spin" />
              Uploading…
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export default CotUploadPanel;
