"use client";

import { useEffect, useState, useCallback } from "react";
import {
  Loader2,
  RefreshCw,
  Search,
  FileText,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
  BookOpen,
  Calendar,
  Hash,
  ChevronDown,
  ChevronRight,
  Database,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import type { TreeNode, KnowledgeWarning } from "@/lib/quant-mind/knowledge";

// ─── Types (mirror API responses) ────────────────────────────────────────────

interface ExtractResponse {
  ok: boolean;
  artifact?: {
    id: string;
    arxivId: string;
    title: string;
    authors: string[];
    publishedDate: string;
    asOf: string;
    availableAt: string;
    contentHash: string;
    warnings: KnowledgeWarning[];
    nodes: TreeNode[];
    extractionRef?: { model: string; promptVersion: string; extractedAt: string };
    sourceRef: { uri: string; retrievedAt: string; fetchedBy?: string };
  };
  chunkCount?: number;
  fullTextAvailable?: boolean;
  error?: string;
  isRateLimited?: boolean;
}

interface ListedArtifact {
  id: string;
  arxivId: string;
  title: string;
  authors: string[];
  publishedDate: string | null;
  asOf: string;
  extractedAt: string | null;
  fullTextAvailable: boolean;
  warningCount: number;
}

interface SearchHit {
  score: number;
  chunk: {
    id: string;
    parentId: string;
    charStart: number;
    charEnd: number;
    text: string;
    asOf: string;
    sourceUri: string;
  };
  parent: {
    arxivId: string;
    title: string;
    authors: string[];
    publishedDate: string | null;
  } | null;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function shortHash(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 8)}…${hash.slice(-4)}` : hash;
}

// ─── Tree node renderer ─────────────────────────────────────────────────────

function TreeNodes({ nodes, depth = 0 }: { nodes: TreeNode[]; depth?: number }) {
  if (nodes.length === 0) {
    return (
      <div className="text-xs text-muted-foreground italic py-2">
        No structure nodes — extraction returned an empty tree.
      </div>
    );
  }
  return (
    <ul className={cn("space-y-1", depth > 0 && "ml-4 border-l border-border pl-3")}>
      {nodes.map((node, i) => (
        <TreeLeaf key={node.localId ?? i} node={node} depth={depth} />
      ))}
    </ul>
  );
}

function TreeLeaf({ node, depth }: { node: TreeNode; depth: number }) {
  const [expanded, setExpanded] = useState(depth < 1);
  const hasChildren = (node.children?.length ?? 0) > 0;

  return (
    <li>
      <div
        className={cn(
          "flex items-start gap-2 py-1 cursor-pointer rounded-md hover:bg-accent/40 transition-colors",
          depth === 0 && "mt-1"
        )}
        onClick={() => hasChildren && setExpanded(!expanded)}
      >
        {hasChildren ? (
          <button className="mt-0.5 text-muted-foreground hover:text-foreground">
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>
        ) : (
          <div className="w-3.5 mt-0.5" />
        )}
        <div className="flex-1 min-w-0">
          {node.heading && (
            <div
              className={cn(
                "font-medium text-foreground",
                depth === 0 ? "text-sm" : "text-sm"
              )}
            >
              {node.heading}
              {node.page != null && (
                <Badge variant="outline" className="ml-2 text-[10px] font-tabular">
                  p.{node.page}
                </Badge>
              )}
            </div>
          )}
          {node.text && (
            <p className="text-xs text-muted-foreground leading-relaxed mt-0.5 line-clamp-3">
              {node.text}
            </p>
          )}
        </div>
      </div>
      {hasChildren && expanded && (
        <TreeNodes nodes={node.children!} depth={depth + 1} />
      )}
    </li>
  );
}

// ─── Warning badges ─────────────────────────────────────────────────────────

function WarningBadges({ warnings }: { warnings: KnowledgeWarning[] }) {
  if (warnings.length === 0) {
    return (
      <Badge variant="outline" className="gap-1 text-emerald-600 dark:text-emerald-400 border-emerald-500/30">
        <CheckCircle2 className="h-3 w-3" />
        point-in-time clean
      </Badge>
    );
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {warnings.map((w, i) => (
        <Badge
          key={i}
          variant="outline"
          className="gap-1 text-amber-600 dark:text-amber-400 border-amber-500/40"
          title={w.message}
        >
          <AlertCircle className="h-3 w-3" />
          {w.code.replace(/_/g, " ")}
        </Badge>
      ))}
    </div>
  );
}

// ─── Main page ──────────────────────────────────────────────────────────────

export function PapersPage() {
  const [arxivId, setArxivId] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [result, setResult] = useState<ExtractResponse | null>(null);
  const [list, setList] = useState<ListedArtifact[]>([]);
  const [listLoading, setListLoading] = useState(true);

  // Search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);

  const { toast } = useToast();

  // Load recently-extracted artifacts on mount
  const refreshList = useCallback(async () => {
    setListLoading(true);
    try {
      const res = await fetch("/api/quant-mind/papers/extract");
      const data = await res.json();
      if (data.ok) {
        setList(data.artifacts ?? []);
      }
    } catch {
      // silent — non-fatal
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshList();
  }, [refreshList]);

  // Extract handler
  async function handleExtract() {
    if (!arxivId.trim()) return;
    setExtracting(true);
    setResult(null);
    try {
      const res = await fetch("/api/quant-mind/papers/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ arxivId: arxivId.trim() }),
      });
      const data: ExtractResponse = await res.json();
      setResult(data);
      if (data.ok) {
        toast({
          title: "Extraction complete",
          description: `Extracted ${data.artifact?.nodes.length ?? 0} nodes from arXiv:${data.artifact?.arxivId}`,
        });
        refreshList();
      } else {
        toast({
          title: "Extraction failed",
          description: data.error ?? "Unknown error",
          variant: "destructive",
        });
      }
    } catch (e) {
      toast({
        title: "Network error",
        description: (e as Error)?.message ?? "Failed to reach server",
        variant: "destructive",
      });
    } finally {
      setExtracting(false);
    }
  }

  // Search handler
  async function handleSearch() {
    if (!searchQuery.trim()) return;
    setSearching(true);
    setSearchResults(null);
    try {
      const res = await fetch(
        `/api/quant-mind/library/search?q=${encodeURIComponent(searchQuery)}&topK=8`
      );
      const data = await res.json();
      if (data.ok) {
        setSearchResults(data.hits ?? []);
      } else {
        toast({
          title: "Search failed",
          description: data.error ?? "Unknown error",
          variant: "destructive",
        });
      }
    } catch (e) {
      toast({
        title: "Network error",
        description: (e as Error)?.message ?? "Failed to reach server",
        variant: "destructive",
      });
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      {/* ─── Header ──────────────────────────────────────────────────────── */}
      <div>
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Mind · Typed Knowledge Layer
        </p>
        <h1 className="font-serif text-display-md text-foreground flex items-center gap-2">
          Research Papers
          <Sparkles className="h-5 w-5 text-primary" />
        </h1>
        <p className="text-muted-foreground text-sm mt-1">
          Extract structured knowledge from arXiv papers. Every artifact carries
          a point-in-time <code className="text-xs bg-muted px-1 rounded">asOf</code>{" "}
          cutoff so backtests can no longer read tomorrow's news.
        </p>
      </div>

      {/* ─── Extract Panel ────────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-4 w-4" />
            Extract from arXiv
          </CardTitle>
          <CardDescription>
            Fetches the paper's full text from ar5iv, extracts the structure
            tree via the Gemini rotator (extraction pool), and persists with
            proper point-in-time metadata.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="flex-1">
              <Label htmlFor="arxiv-id" className="sr-only">
                arXiv ID
              </Label>
              <Input
                id="arxiv-id"
                placeholder="e.g. 1706.03762  (Attention Is All You Need)"
                value={arxivId}
                onChange={(e) => setArxivId(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !extracting) handleExtract();
                }}
                disabled={extracting}
              />
            </div>
            <Button
              onClick={handleExtract}
              disabled={extracting || !arxivId.trim()}
              className="gap-2"
            >
              {extracting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Extracting…
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  Extract
                </>
              )}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Accepts formats: <code>1706.03762</code>,{" "}
            <code>arxiv:1706.03762</code>,{" "}
            <code>https://arxiv.org/abs/1706.03762v7</code>
          </p>
        </CardContent>
      </Card>

      {/* ─── Extraction Result ───────────────────────────────────────────── */}
      {extracting && (
        <Card>
          <CardContent className="py-6">
            <div className="flex items-center gap-3 text-sm">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <span>
                Fetching metadata + HTML → extracting structure via Gemini →
                chunking for BM25…
              </span>
            </div>
            <Skeleton className="w-full h-32 mt-4" />
          </CardContent>
        </Card>
      )}

      {result?.ok && result.artifact && (
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1 min-w-0">
                <CardTitle className="font-serif text-lg leading-tight">
                  {result.artifact.title}
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-1">
                  {result.artifact.authors.join(", ")}
                </p>
                <div className="flex flex-wrap items-center gap-2 mt-2 text-xs text-muted-foreground">
                  <Badge variant="outline" className="gap-1 font-tabular">
                    <Hash className="h-3 w-3" />
                    {result.artifact.arxivId}
                  </Badge>
                  <Badge variant="outline" className="gap-1">
                    <Calendar className="h-3 w-3" />
                    asOf: {formatDate(result.artifact.asOf)}
                  </Badge>
                  {result.artifact.extractionRef && (
                    <Badge variant="outline" className="gap-1">
                      <Sparkles className="h-3 w-3" />
                      {result.artifact.extractionRef.model}
                    </Badge>
                  )}
                  {result.fullTextAvailable ? (
                    <Badge variant="outline" className="gap-1 text-emerald-600 dark:text-emerald-400 border-emerald-500/30">
                      <CheckCircle2 className="h-3 w-3" />
                      full HTML
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="gap-1 text-amber-600 dark:text-amber-400 border-amber-500/40">
                      <AlertCircle className="h-3 w-3" />
                      abstract only
                    </Badge>
                  )}
                  <Badge variant="outline" className="gap-1 font-tabular">
                    <Database className="h-3 w-3" />
                    {result.chunkCount ?? 0} chunks
                  </Badge>
                  <Badge variant="outline" className="font-tabular" title={result.artifact.contentHash}>
                    {shortHash(result.artifact.contentHash)}
                  </Badge>
                </div>
                <div className="mt-2">
                  <WarningBadges warnings={result.artifact.warnings} />
                </div>
              </div>
              <a
                href={`https://arxiv.org/abs/${result.artifact.arxivId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-primary hover:underline flex items-center gap-1 shrink-0"
              >
                arXiv
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-xs text-muted-foreground uppercase tracking-widest mb-2">
              Structure Tree
            </div>
            <div className="max-h-96 overflow-y-auto rounded-md border border-border p-3 bg-background">
              <TreeNodes nodes={result.artifact.nodes} />
            </div>
          </CardContent>
        </Card>
      )}

      {result && !result.ok && (
        <Card className="border-destructive/40">
          <CardContent className="py-4">
            <div className="flex items-start gap-2 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="flex-1">
                <div className="font-medium">Extraction failed</div>
                <div className="text-xs mt-1 opacity-90">{result.error}</div>
                {result.isRateLimited && (
                  <div className="text-xs mt-2 text-amber-600 dark:text-amber-400">
                    Gemini free-tier rate limit hit — wait ~75s for the per-minute
                    cooldown to clear, or UTC rollover for the daily quota.
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── Search Library ──────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Search className="h-4 w-4" />
            Library Search (BM25)
          </CardTitle>
          <CardDescription>
            Pure-TS BM25 over all extracted paper chunks. No embeddings, no
            external service. Re-chunking is deterministic.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input
              placeholder="Search across all extracted papers…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !searching) handleSearch();
              }}
              disabled={searching}
            />
            <Button onClick={handleSearch} disabled={searching || !searchQuery.trim()} variant="secondary">
              {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            </Button>
          </div>

          {searchResults && (
            <div className="space-y-2">
              {searchResults.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">
                  No matches. Extract a paper first to populate the library.
                </p>
              ) : (
                searchResults.map((hit) => (
                  <div
                    key={hit.chunk.id}
                    className="border border-border rounded-md p-3 hover:bg-accent/30 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <div className="text-xs text-muted-foreground">
                        {hit.parent ? (
                          <span>
                            <span className="text-foreground font-medium">
                              {hit.parent.title}
                            </span>
                            <span className="ml-2 text-muted-foreground/70">
                              arXiv:{hit.parent.arxivId} · {formatDate(hit.parent.publishedDate)}
                            </span>
                          </span>
                        ) : (
                          <span className="italic">orphan chunk ({hit.chunk.sourceUri})</span>
                        )}
                      </div>
                      <Badge variant="outline" className="font-tabular shrink-0">
                        {hit.score.toFixed(3)}
                      </Badge>
                    </div>
                    <p className="text-sm text-foreground leading-relaxed line-clamp-3">
                      {hit.chunk.text}
                    </p>
                    <div className="text-[10px] text-muted-foreground/70 mt-1 font-tabular">
                      asOf: {formatDate(hit.chunk.asOf)} · chars {hit.chunk.charStart}–{hit.chunk.charEnd}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ─── Recently Extracted ──────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <BookOpen className="h-4 w-4" />
              Recently Extracted
            </CardTitle>
            <Button
              size="sm"
              variant="ghost"
              onClick={refreshList}
              disabled={listLoading}
              className="gap-1"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", listLoading && "animate-spin")} />
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {listLoading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : list.length === 0 ? (
            <div className="text-center py-8">
              <BookOpen className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
              <p className="text-sm text-muted-foreground">
                No papers extracted yet. Enter an arXiv ID above to start.
              </p>
            </div>
          ) : (
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {list.map((a) => (
                <div
                  key={a.id}
                  className="border border-border rounded-md p-3 hover:bg-accent/30 transition-colors cursor-pointer"
                  onClick={() => {
                    setArxivId(a.arxivId);
                    setResult(null);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm text-foreground line-clamp-1">
                        {a.title}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5 line-clamp-1">
                        {a.authors.join(", ")}
                      </div>
                      <div className="flex flex-wrap gap-2 mt-1.5 text-[10px] text-muted-foreground">
                        <span className="font-tabular">arXiv:{a.arxivId}</span>
                        <span>·</span>
                        <span>asOf {formatDate(a.publishedDate ?? a.asOf)}</span>
                        {a.warningCount > 0 && (
                          <>
                            <span>·</span>
                            <span className="text-amber-600 dark:text-amber-400">
                              {a.warningCount} warning{a.warningCount > 1 ? "s" : ""}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    {a.fullTextAvailable ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default PapersPage;

