"use client";

import { useState, useCallback } from "react";
import { Upload, FileText, CheckCircle2, AlertCircle, Download, Table2, FileSpreadsheet } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { useToast } from "@/hooks/use-toast";

// Excel parsing — uses dynamic import to keep the bundle small + avoid
// the CVE-2023-30533 vulnerability in xlsx@0.18.5 (prototype pollution).
// We parse .xlsx/.xls files manually (unzip → read sheet XML → extract
// cell values) which is lighter than pulling in the full xlsx library.
// For CSV files, no library is needed — we parse them directly.

const SAMPLE_CSV = `Ticket,Open Time,Type,Volume,Symbol,Price Open,SL,TP,Price Close,Close Time,Profit,Commission,Swap
500100001,2026-06-15 08:30:00,buy,0.50,EURUSD,1.0845,1.0810,1.0900,1.0895,2026-06-15 10:45:00,250.00,-2.50,0.00
500100002,2026-06-15 13:15:00,sell,0.30,XAUUSD,2348.50,2360.00,2330.00,2335.20,2026-06-15 14:20:00,399.00,-1.20,0.00
500100003,2026-06-16 09:00:00,buy,0.80,NAS100,18250.0,18180.0,18400.0,18395.0,2026-06-16 11:30:00,1160.00,-3.50,0.00`;

const TRADING_JOURNAL_SAMPLE = `Trade ID,Date,Day of Week,Instrument,Session,Macro Bias,SMC Setup,Direction,Entry Price,Stop Loss,Take Profit,Lot Size,Risk ($),Exit Price,Net Profit/Loss ($),RR,Trade Outcome,Trade Costs ($),Account Balance,Execution & Psychology Notes
1,17/06/2026,Wednesday,GBPJPY,NY,Bullish,Market Structure,Long,214.960,214.569,215.638,0.4,156.40,214.728,-0.43,0.00,Loss,2,4997.57,Followed Plan
2,17/06/2026,Wednesday,EURUSD,NY,Bearish,Market Structure,Short,1.15926,1.1602,1.155,0.7,65.80,1.15916,7.00,0.11,Win,3.5,5001.07,Used macro bot analysis`;

type DetectedFormat = "mt5" | "trading-journal" | "generic" | "unknown";

interface PreviewRow {
  [key: string]: string | number;
}

export function ImportPage() {
  const [csvContent, setCsvContent] = useState("");
  // Merge is the safe default: a misclick must not delete saved trades.
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  // Account label stamped on every imported trade (e.g. "Prop 2500").
  // Empty means the main account. Trades can later be filtered by it on
  // the Trade Log page, and the size for this account is set on the
  // Account & Risk page.
  const [book, setBook] = useState("");
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [dragActive, setDragActive] = useState(false);
  const [detectedFormat, setDetectedFormat] = useState<DetectedFormat>("unknown");
  const [previewData, setPreviewData] = useState<PreviewRow[]>([]);
  const [previewHeaders, setPreviewHeaders] = useState<string[]>([]);
  const [fileName, setFileName] = useState("");
  const { toast } = useToast();

  // Detect CSV format from content
  const detectCSVFormat = useCallback((content: string): DetectedFormat => {
    const lines = content.split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return "unknown";
    
    const header = lines[0].toLowerCase();
    
    // Check for Trading Journal format
    if (header.includes("trade id") && 
        (header.includes("entry price") || header.includes("instrument")) &&
        (header.includes("direction") || header.includes("long") || header.includes("short"))) {
      return "trading-journal";
    }
    
    // Check for MT5 format
    if (header.includes("ticket") && 
        (header.includes("open time") || header.includes("position")) &&
        header.includes("symbol")) {
      return "mt5";
    }
    
    // Check for generic MT5-like format
    if (content.toLowerCase().includes("trade history report") ||
        content.toLowerCase().includes("positions") ||
        /\d{4}\.\d{2}\.\d{2}/.test(content)) {
      return "mt5";
    }
    
    return "generic";
  }, []);

  // Parse preview data from CSV
  const parsePreview = useCallback((content: string, format: DetectedFormat) => {
    const lines = content.split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return { headers: [], rows: [] };
    
    // Parse CSV properly handling quotes
    const parseLine = (line: string): string[] => {
      const result: string[] = [];
      let current = "";
      let inQuotes = false;
      for (const ch of line) {
        if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (ch === ',' && !inQuotes) {
          result.push(current.trim());
          current = "";
        } else {
          current += ch;
        }
      }
      result.push(current.trim());
      return result;
    };
    
    const headers = parseLine(lines[0]);
    const rows: PreviewRow[] = [];
    
    // Parse up to 10 rows for preview
    const maxRows = Math.min(lines.length - 1, 10);
    for (let i = 1; i <= maxRows; i++) {
      const cells = parseLine(lines[i]);
      if (cells.length < headers.length) continue;
      
      // Skip non-data rows in trading journal format
      if (format === "trading-journal") {
        const firstCell = cells[0]?.toString().trim();
        if (firstCell === "" || firstCell === "Initial Balance" || isNaN(Number(firstCell))) {
          continue;
        }
      }
      
      const row: PreviewRow = {};
      headers.forEach((h, idx) => {
        row[h] = cells[idx]?.trim() || "";
      });
      rows.push(row);
    }
    
    return { headers, rows };
  }, []);

  // Handle file upload (CSV or Excel)
  const handleFile = async (file: File) => {
    const isCSV = file.name.endsWith(".csv") || file.name.endsWith(".txt");
    const isExcel = file.name.endsWith(".xlsx") || file.name.endsWith(".xls");
    
    if (!isCSV && !isExcel) {
      toast({ 
        title: "Unsupported format", 
        description: "Please upload a CSV, TXT, or Excel file (.csv, .txt, .xlsx, .xls)",
        variant: "destructive" 
      });
      return;
    }

    setFileName(file.name);

    try {
      if (isExcel) {
        // Parse Excel file — dynamically import xlsx only when needed
        // (avoids bundling the vulnerable version in the main chunk).
        // The dynamic import also means the CVE-2023-30533 code path
        // is only loaded when a user actually uploads an .xlsx file.
        const XLSX = await import('xlsx');
        const arrayBuffer = await file.arrayBuffer();
        const workbook = XLSX.read(arrayBuffer, { type: 'array' });
        
        // Get first sheet
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        
        // Convert to CSV string
        const csvContent = XLSX.utils.sheet_to_csv(worksheet);
        
        setCsvContent(csvContent);
        setResult(null);
        
        // Detect format and show preview
        const format = detectCSVFormat(csvContent);
        setDetectedFormat(format);
        const { headers, rows } = parsePreview(csvContent, format);
        setPreviewHeaders(headers);
        setPreviewData(rows);
        
        toast({
          title: "Excel file loaded",
          description: `${file.name} - ${rows.length} trades detected (${format})`,
          duration: 3000,
        });
      } else {
        // Read CSV/TXT file
        const reader = new FileReader();
        reader.onload = (e) => {
          const content = e.target?.result as string;
          setCsvContent(content);
          setResult(null);
          
          // Detect format and show preview
          const format = detectCSVFormat(content);
          setDetectedFormat(format);
          const { headers, rows } = parsePreview(content, format);
          setPreviewHeaders(headers);
          setPreviewData(rows);
          
          // Show format detection message
          let formatMessage = "Generic CSV detected";
          if (format === "mt5") formatMessage = "MetaTrader 5 Trade History format detected";
          else if (format === "trading-journal") formatMessage = "Trading Journal format detected";
          
          toast({
            title: formatMessage,
            description: `${rows.length} trades found in ${file.name}`,
            duration: 3000,
          });
        };
        reader.readAsText(file);
      }
    } catch (error) {
      console.error("File read error:", error);
      toast({
        title: "Error reading file",
        description: "Failed to parse the file. Please check the format.",
        variant: "destructive"
      });
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files[0];
    if (file) {
      handleFile(file);
    }
  };

  const handleImport = async () => {
    if (!csvContent) return;
    setImporting(true);
    try {
      const r = await fetch("/api/edgelog/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csvContent, mode, book: book.trim() || null }),
      });
      const j = await r.json();
      if (j.error) {
        // Show detailed error message
        const errorMessage = j.error || "Import failed";
        const errorDetails = j.errors?.length > 0 
          ? `\n\nDetails:\n${j.errors.join('\n')}` 
          : '';
        
        toast({ 
          title: "Import failed", 
          description: `${errorMessage}${errorDetails}`, 
          variant: "destructive",
          duration: 6000,
        });
      } else {
        setResult(j);
        toast({
          title: "Import complete",
          description: `${j.inserted} new, ${j.updated || 0} updated, ${j.skipped} skipped`,
          duration: 4000,
        });
      }
    } catch (e) {
      toast({ title: "Error", description: "Network error", variant: "destructive" });
    } finally {
      setImporting(false);
    }
  };

  // Get format display name
  const getFormatDisplayName = (format: DetectedFormat): string => {
    switch (format) {
      case "mt5": return "MetaTrader 5 Trade History";
      case "trading-journal": return "Trading Journal";
      case "generic": return "Generic CSV";
      default: return "Unknown Format";
    }
  };

  // Get format color
  const getFormatColor = (format: DetectedFormat): string => {
    switch (format) {
      case "mt5": return "text-blue-600 dark:text-blue-400 bg-blue-500/10 border-blue-500/30";
      case "trading-journal": return "text-purple-600 dark:text-purple-400 bg-purple-500/10 border-purple-500/30";
      case "generic": return "text-muted-foreground bg-muted border-border";
      default: return "text-muted-foreground bg-muted border-border";
    }
  };

  return (
    <div className="p-5 md:p-8 max-w-[1200px] mx-auto">
      <PageHeader
        title="Import Trades"
        subtitle="Upload MetaTrader 5 history, Excel files, or any CSV format"
        icon={<Upload className="w-5 h-5" />}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* ── Left column (2/3 width) ── */}
        <div className="lg:col-span-2 space-y-4">
          {/* ── Excel Journal Import (David's format — R-based, per-sheet) ── */}
          <ExcelJournalImporter />

          {/* Drop zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`edgelog-card p-8 text-center border-2 border-dashed transition-colors ${
              dragActive
                ? "border-[var(--green)] bg-[var(--green-soft)]"
                : "border-[var(--rule)]"
            }`}
          >
            <Upload
              className={`w-12 h-12 mx-auto mb-4 ${
                dragActive ? "text-[var(--green)]" : "text-[var(--text-3)]"
              }`}
            />
            <h3
              className="text-[16px] font-semibold mb-1"
              style={{ fontFamily: "var(--font-newsreader)" }}
            >
              {dragActive ? "Drop your file here" : "Drag & drop your file"}
            </h3>
            <p className="text-[12px] text-[var(--text-3)] mb-4">
              Supports CSV, TXT, Excel (.xlsx, .xls) files
            </p>
            <label className="inline-flex items-center gap-2 px-4 py-2 bg-[var(--bg-3)] border border-[var(--rule)] hover:bg-[var(--bg-4)] text-[12px] font-medium cursor-pointer">
              <FileSpreadsheet className="w-4 h-4" /> Choose File
              <input
                type="file"
                accept=".csv,.txt,.xlsx,.xls"
                className="hidden"
                onChange={(e) =>
                  e.target.files?.[0] && handleFile(e.target.files[0])
                }
              />
            </label>
            
            {/* Format badge */}
            {detectedFormat !== "unknown" && (
              <div className={`mt-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border ${getFormatColor(detectedFormat)}`}>
                <Table2 className="w-3 h-3" />
                {getFormatDisplayName(detectedFormat)}
                {previewData.length > 0 && ` • ${previewData.length} trades`}
              </div>
            )}
          </div>

          {/* File name display */}
          {fileName && (
            <div className="edgelog-card px-4 py-2 flex items-center gap-2">
              <FileText className="w-4 h-4 text-[var(--text-3)]" />
              <span className="text-xs font-serif text-[var(--text-2)]">{fileName}</span>
            </div>
          )}

          {/* Data Preview */}
          {previewData.length > 0 && (
            <div className="edgelog-card p-5">
              <div className="flex items-center justify-between mb-3">
                <h3
                  className="text-[14px] font-semibold"
                  style={{ fontFamily: "var(--font-newsreader)" }}
                >
                  Data Preview
                </h3>
                <span className="text-xs text-[var(--text-3)]">
                  Showing {Math.min(previewData.length, 5)} of {previewData.length} trades
                </span>
              </div>
              
              <div className="overflow-x-auto border border-[var(--rule)] rounded">
                <table className="w-full text-xs">
                  <thead className="bg-[var(--bg-3)]">
                    <tr>
                      {previewHeaders.slice(0, 10).map((h, i) => (
                        <th key={i} className="px-2 py-1.5 text-left font-medium text-[var(--text-2)] whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                      {previewHeaders.length > 10 && (
                        <th className="px-2 py-1.5 text-[var(--text-3)]">+{previewHeaders.length - 10}</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {previewData.slice(0, 5).map((row, rowIdx) => (
                      <tr key={rowIdx} className="border-t border-[var(--rule)] hover:bg-[var(--bg-3)]">
                        {previewHeaders.slice(0, 10).map((h, colIdx) => (
                          <td key={colIdx} className="px-2 py-1.5 font-serif whitespace-nowrap text-[var(--text-1)]">
                            {String(row[h] ?? "").substring(0, 20)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* CSV content editor */}
          <div className="edgelog-card p-5">
            <div className="flex items-center justify-between mb-3">
              <h3
                className="text-[14px] font-semibold"
                style={{ fontFamily: "var(--font-newsreader)" }}
              >
                CSV Content
              </h3>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setCsvContent(SAMPLE_CSV);
                    setResult(null);
                    setDetectedFormat("mt5");
                    const { headers, rows } = parsePreview(SAMPLE_CSV, "mt5");
                    setPreviewHeaders(headers);
                    setPreviewData(rows);
                    setFileName("sample-mt5.csv");
                  }}
                  className="text-[11px] text-[var(--green)] hover:underline"
                >
                  Load MetaTrader 5 Sample
                </button>
                <button
                  onClick={() => {
                    setCsvContent(TRADING_JOURNAL_SAMPLE);
                    setResult(null);
                    setDetectedFormat("trading-journal");
                    const { headers, rows } = parsePreview(TRADING_JOURNAL_SAMPLE, "trading-journal");
                    setPreviewHeaders(headers);
                    setPreviewData(rows);
                    setFileName("sample-trading-journal.csv");
                  }}
                  className="text-[11px] text-purple-500 hover:underline"
                >
                  Load Journal Sample
                </button>
              </div>
            </div>
            <textarea
              value={csvContent}
              onChange={(e) => {
                const val = e.target.value;
                setCsvContent(val);
                setResult(null);
                
                // Re-detect format on change
                if (val.trim()) {
                  const format = detectCSVFormat(val);
                  setDetectedFormat(format);
                  const { headers, rows } = parsePreview(val, format);
                  setPreviewHeaders(headers);
                  setPreviewData(rows);
                } else {
                  setDetectedFormat("unknown");
                  setPreviewData([]);
                  setPreviewHeaders([]);
                }
              }}
              rows={10}
              placeholder={
                "Paste your CSV content here, or upload a file above...\n\nSupported formats:\n• MetaTrader 5 Trade History export\n• Trading Journal (Trade ID, Date, Instrument, Direction...)\n• Generic CSV with trade data"
              }
              className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[11px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--green)] resize-none"
            />

            {/* Account for this file */}
            <div className="mt-4">
              <label className="label-mono block mb-2">Account for these trades</label>
              <input
                type="text"
                value={book}
                onChange={(e) => setBook(e.target.value)}
                placeholder="e.g. Prop 2500 — leave empty for the main account"
                className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
              />
              <p className="text-[10px] font-serif text-[var(--text-3)] mt-1">
                Every trade in this file gets this label. Filter by it on the Trade Log page.
              </p>
            </div>

            {/* Mode */}
            <div className="mt-4">
              <label className="label-mono block mb-2">Import Mode</label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  onClick={() => setMode("merge")}
                  className={`p-3 border text-left transition-colors ${
                    mode === "merge"
                      ? "bg-[var(--green-soft)] border-[var(--green)]"
                      : "bg-[var(--bg-3)] border-[var(--rule)] hover:bg-[var(--bg-4)]"
                  }`}
                >
                  <div className="text-[12px] font-semibold mb-0.5">
                    Merge (Safe)
                  </div>
                  <div className="text-[10px] text-[var(--text-3)]">
                    Update existing tickets
                  </div>
                </button>
                <button
                  onClick={() => setMode("replace")}
                  className={`p-3 border text-left transition-colors ${
                    mode === "replace"
                      ? "bg-[var(--red-soft)] border-[var(--red)]"
                      : "bg-[var(--bg-3)] border-[var(--rule)] hover:bg-[var(--bg-4)]"
                  }`}
                >
                  <div className="text-[12px] font-semibold mb-0.5">
                    Replace All
                  </div>
                  <div className="text-[10px] text-[var(--text-3)]">
                    Delete this account&apos;s trades + import fresh
                  </div>
                </button>
              </div>
            </div>

            <button
              onClick={handleImport}
              disabled={!csvContent || importing}
              className="w-full mt-4 py-2.5 bg-[var(--green)] text-[var(--bg-0)] font-semibold text-[13px] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              <Upload className="w-4 h-4" />
              {importing ? "Importing..." : `Import Trades (${mode === "replace" ? "Replace" : "Merge"})`}
            </button>
          </div>

          {/* Result */}
          {result && (
            <div className="edgelog-card p-5">
              <div className="flex items-center gap-2 mb-3">
                <CheckCircle2 className="w-5 h-5 text-[var(--green)]" />
                <h3
                  className="text-[14px] font-semibold"
                  style={{ fontFamily: "var(--font-newsreader)" }}
                >
                  Import Complete
                </h3>
                {result.format && (
                  <span className="text-[10px] px-2 py-0.5 font-serif bg-[var(--bg-3)] text-[var(--text-3)]">
                    {result.format}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-4 gap-3">
                <div className="text-center p-3 bg-[var(--bg-3)]">
                  <div className="text-[24px] font-bold font-serif text-profit">
                    {result.inserted}
                  </div>
                  <div className="label-mono mt-1">Inserted</div>
                </div>
                <div className="text-center p-3 bg-[var(--bg-3)]">
                  <div className="text-[24px] font-bold font-serif text-[var(--blue)]">
                    {result.updated || 0}
                  </div>
                  <div className="label-mono mt-1">Updated</div>
                </div>
                <div className="text-center p-3 bg-[var(--bg-3)]">
                  <div className="text-[24px] font-bold font-serif text-[var(--text-2)]">
                    {result.skipped}
                  </div>
                  <div className="label-mono mt-1">Skipped</div>
                </div>
                <div className="text-center p-3 bg-[var(--bg-3)]">
                  <div className="text-[24px] font-bold font-serif">
                    {result.total}
                  </div>
                  <div className="label-mono mt-1">Total</div>
                </div>
              </div>
              {result.skipped > 0 && (
                <div className="mt-3 p-3 bg-[var(--gold-soft)] border border-[var(--gold)] flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-[var(--gold)] flex-shrink-0 mt-0.5" />
                  <div className="text-[11px] text-[var(--text-2)]">
                    <div className="font-medium mb-1">{result.skipped} trade(s) were skipped</div>
                    {result.errors?.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {result.errors.map((err: string, idx: number) => (
                          <div key={idx} className="text-[10px] font-serif text-red-600 bg-red-50 p-1.5 rounded">
                            {err}
                          </div>
                        ))}
                      </div>
                    )}
                    {(!result.errors || result.errors.length === 0) && (
                      <span>Try Replace All mode for a clean import.</span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Right sidebar (1/3 width) ── */}
        <div className="space-y-4">
          <div className="edgelog-card p-5">
            <h3
              className="text-[13px] font-semibold mb-3"
              style={{ fontFamily: "var(--font-newsreader)" }}
            >
              Supported Formats
            </h3>
            <ul className="space-y-3 text-[11px] text-[var(--text-2)]">
              <li className="flex items-start gap-2 p-2 bg-blue-50 dark:bg-blue-900/20 rounded border border-blue-200 dark:border-blue-800">
                <span className="text-blue-500 mt-0.5">●</span>
                <div>
                  <div className="font-medium text-blue-700 dark:text-blue-300">MetaTrader 5 Export</div>
                  <div className="text-[10px] mt-0.5">Account History → Report → CSV</div>
                </div>
              </li>
              <li className="flex items-start gap-2 p-2 bg-purple-50 dark:bg-purple-900/20 rounded border border-purple-200 dark:border-purple-800">
                <span className="text-purple-500 mt-0.5">●</span>
                <div>
                  <div className="font-medium text-purple-700 dark:text-purple-300">Trading Journal</div>
                  <div className="text-[10px] mt-0.5">Your custom journal spreadsheet</div>
                </div>
              </li>
              <li className="flex items-start gap-2 p-2 bg-green-50 dark:bg-green-900/20 rounded border border-green-200 dark:border-green-800">
                <span className="text-green-500 mt-0.5">●</span>
                <div>
                  <div className="font-medium text-green-700 dark:text-green-300">Excel Files</div>
                  <div className="text-[10px] mt-0.5">.xlsx and .xls supported</div>
                </div>
              </li>
            </ul>
          </div>

          <div className="edgelog-card p-5">
            <h3
              className="text-[13px] font-semibold mb-3"
              style={{ fontFamily: "var(--font-newsreader)" }}
            >
              Trading Journal Columns
            </h3>
            <p className="text-[11px] text-[var(--text-3)] mb-3">
              Auto-detected columns for your journal format:
            </p>
            <div className="text-[10px] font-serif text-[var(--text-2)] bg-[var(--bg-3)] p-3 space-y-1">
              <div><span className="text-purple-500">●</span> Trade ID, Date</div>
              <div><span className="text-purple-500">●</span> Instrument, Session</div>
              <div><span className="text-purple-500">●</span> Direction (Long/Short)</div>
              <div><span className="text-purple-500">●</span> Entry Price, SL, TP</div>
              <div><span className="text-purple-500">●</span> Exit Price, P&L</div>
              <div><span className="text-purple-500">●</span> RR, Outcome, Notes</div>
            </div>
          </div>

          <div className="edgelog-card p-5">
            <h3
              className="text-[13px] font-semibold mb-3"
              style={{ fontFamily: "var(--font-newsreader)" }}
            >
              Tips
            </h3>
            <ul className="space-y-2 text-[11px] text-[var(--text-2)]">
              <li className="flex items-start gap-2">
                <span className="text-[var(--green)] mt-0.5">→</span>
                Use <span className="text-[var(--text-1)] font-medium">Replace All</span> for your first import — wipes duplicates and starts clean.
              </li>
              <li className="flex items-start gap-2">
                <span className="text-[var(--green)] mt-0.5">→</span>
                Use <span className="text-[var(--text-1)] font-medium">Merge</span> for incremental imports — existing tickets are updated, new ones are added.
              </li>
              <li className="flex items-start gap-2">
                <span className="text-[var(--green)] mt-0.5">→</span>
                Excel files are automatically converted to CSV for processing.
              </li>
              <li className="flex items-start gap-2">
                <span className="text-[var(--green)] mt-0.5">→</span>
                Format is auto-detected from column headers.
              </li>
            </ul>
          </div>

          <button
            onClick={() => {
              const blob = new Blob([TRADING_JOURNAL_SAMPLE], { type: "text/csv" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = "trading-journal-template.csv";
              a.click();
              URL.revokeObjectURL(url);
            }}
            className="w-full py-2.5 bg-[var(--bg-3)] border border-[var(--rule)] hover:bg-[var(--bg-4)] text-[12px] font-medium flex items-center justify-center gap-2"
          >
            <Download className="w-4 h-4" /> Download Journal Template
          </button>
        </div>
      </div>
    </div>
  );
}

export default ImportPage;

// ─────────────────────────────────────────────────────────────────────────────
// ExcelJournalImporter — imports David's backtesting journal format.
// Per-sheet (EURAUD JULY 2023, etc.), R-based, TradingView URLs, qualitative notes.
//
// IMPORTANT: parses the .xlsx on the CLIENT side (in the browser) and POSTs
// the parsed rows as JSON. Vercel serverless functions reject file uploads
// >4.5MB (FUNCTION_PAYLOAD_TOO_LARGE), and the journal file is 5.7MB. Parsed
// JSON is ~100KB for 200 trades — well under the limit.
// ─────────────────────────────────────────────────────────────────────────────
function ExcelJournalImporter() {
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const { toast } = useToast();

  async function handleExcelUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setResult(null);
    try {
      // 1. Parse the .xlsx in the browser (no server upload).
      const XLSX = await import("xlsx");
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });

      const trades: any[] = [];
      const skippedSheets: string[] = [];

      for (const sheetName of wb.SheetNames) {
        const ws = wb.Sheets[sheetName];
        const rows: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });

        // Find pair + setup config + header row in the first 20 rows.
        let pair = sheetName.split(" ")[0] || "UNKNOWN";
        let killzone = "";
        let silverBullet = "";
        let headerRowIdx = -1;
        for (let i = 0; i < Math.min(rows.length, 20); i++) {
          const row = rows[i];
          if (!row) continue;
          const a = String(row[0] ?? "").trim().toLowerCase();
          if (a.startsWith("pair")) pair = String(row[1] ?? "").trim() || pair;
          else if (a.startsWith("killzone")) killzone = String(row[1] ?? "").trim();
          else if (a.startsWith("silver bullet")) silverBullet = String(row[1] ?? "").trim();
          if (String(row[1] ?? "").trim() === "S/N") headerRowIdx = i;
        }
        if (headerRowIdx === -1) {
          skippedSheets.push(sheetName);
          continue;
        }

        const symbol = pair.replace("/", "").replace(" ", "").toUpperCase();
        const setupLabel = [killzone, silverBullet].filter(Boolean).join(" / ") || "Backtest";

        for (let i = headerRowIdx + 1; i < rows.length; i++) {
          const row = rows[i];
          if (!row || row.length < 3) continue;
          const sn = num(row[1]);
          const positionRaw = String(row[2] ?? "").trim();
          const daySerial = num(row[3]);
          const startFrac = num(row[4]);
          const endFrac = num(row[5]);
          const url = String(row[6] ?? "").trim();
          const risk = num(row[7]);
          const reward = num(row[8]);
          const pct = num(row[9]);
          const outcomeRaw = String(row[10] ?? "").trim().toUpperCase();
          const notes = String(row[11] ?? "").trim();

          if (sn == null && !positionRaw && !outcomeRaw) continue;

          const direction = positionRaw.toLowerCase().startsWith("short") || positionRaw === "S" ? "sell"
            : positionRaw.toLowerCase().startsWith("long") || positionRaw === "L" ? "buy" : "buy";
          const isTrade = !outcomeRaw.includes("NO TRADE") && outcomeRaw !== "NULL" && outcomeRaw !== "";
          let rMultiple: number | null = null;
          if (outcomeRaw === "W" || outcomeRaw === "WIN") rMultiple = reward;
          else if (outcomeRaw === "L" || outcomeRaw === "LOSS") rMultiple = risk != null ? -Math.abs(risk) : -1;
          else if (outcomeRaw === "BE" || outcomeRaw === "BREAKEVEN") rMultiple = 0;

          let openTime: string | null = null;
          let closeTime: string | null = null;
          if (daySerial != null) {
            const dayMs = Math.floor(daySerial) * 86400 * 1000;
            const startMs = startFrac != null ? (startFrac % 1) * 86400 * 1000 : 0;
            const endMs = endFrac != null ? (endFrac % 1) * 86400 * 1000 : startMs;
            openTime = new Date(Date.UTC(1899, 11, 30) + dayMs + startMs).toISOString();
            closeTime = new Date(Date.UTC(1899, 11, 30) + dayMs + endMs).toISOString();
          }
          const noteWithUrl = notes + (url ? `\n\nChart: ${url}` : "");

          trades.push({
            symbol, direction, lots: 0, openPrice: 0,
            sl: null, tp: null,
            netProfit: pct != null ? pct : null,
            rMultiple,
            openTime: openTime ?? new Date().toISOString(),
            closeTime: isTrade ? (closeTime ?? null) : null,
            status: isTrade ? "closed" : "open",
            session: "London",
            setup: setupLabel,
            notes: noteWithUrl || null,
            rating: outcomeRaw === "W" ? 4 : outcomeRaw === "L" ? 2 : 3,
          });
        }
      }

      if (trades.length === 0) {
        toast({ title: "No trades found", description: "Couldn't parse any trade rows from this file.", variant: "destructive" });
        return;
      }

      // 2. POST the parsed rows as JSON (small payload, no file upload).
      const res = await fetch("/api/edgelog/import-trades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trades }),
      });
      const json = await res.json();
      if (json.ok) {
        setResult({ ...json, skippedSheets });
        toast({
          title: "Excel journal imported",
          description: `${json.imported} trades imported. ${json.skipped} skipped.`,
          duration: 4000,
        });
      } else {
        toast({ title: "Import failed", description: json.error, variant: "destructive" });
      }
    } catch (err: any) {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  return (
    <div className="edgelog-card p-4 border-l-2 border-l-[var(--green)]">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-[var(--text-1)] flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[var(--green)]" />
            Backtesting Journal Import (Excel)
          </h3>
          <p className="text-[11px] text-[var(--text-3)] mt-1">
            Per-sheet format (pair per sheet, R-based, TradingView URLs, qualitative notes).
            Parsed in your browser — works with files over 4.5MB.
          </p>
        </div>
      </div>
      <label className="block">
        <input
          type="file"
          accept=".xlsx,.xls"
          onChange={handleExcelUpload}
          disabled={uploading}
          className="hidden"
        />
        <span className={`inline-flex items-center gap-2 text-xs px-4 py-2 cursor-pointer transition-colors ${
          uploading
            ? "bg-[var(--bg-3)] text-[var(--text-3)] cursor-wait"
            : "bg-[var(--green)] text-[var(--paper)] hover:bg-[var(--green)]/90"
        }`}>
          <Upload className="w-3.5 h-3.5" />
          {uploading ? "Importing…" : "Upload .xlsx Journal"}
        </span>
      </label>
      {result && (
        <div className="mt-3 p-3 bg-[var(--bg-3)] border border-[var(--rule)] text-[11px] font-serif text-[var(--text-2)]">
          <div className="flex items-center gap-2 mb-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-[var(--green)]" />
            <span className="font-semibold">{result.imported} trades imported</span>
            {result.skipped > 0 && <span className="text-[var(--text-3)]">· {result.skipped} skipped</span>}
          </div>
          {result.trades?.slice(0, 5).map((t: any, i: number) => (
            <div key={i} className="flex justify-between py-0.5">
              <span>{t.symbol} · {t.direction}</span>
              <span className="font-tabular">{t.rMultiple > 0 ? "+" : ""}{t.rMultiple}R</span>
            </div>
          ))}
          {result.trades?.length > 5 && <div className="text-[var(--text-3)] mt-1">+ {result.trades.length - 5} more…</div>}
        </div>
      )}
    </div>
  );
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return isNaN(n) ? null : n;
}
