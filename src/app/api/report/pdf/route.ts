/**
 * Report PDF API — generates an actual PDF file using pdf-lib.
 *
 * Uses the structured report data from generateReport() and renders it
 * into a PDF document with pdf-lib (already installed in the project).
 */
import { NextRequest, NextResponse } from 'next/server';
import { generateReport } from '@/lib/report';
import { PDFDocument, StandardFonts, rgb, PDFFont, PDFPage } from 'pdf-lib';

// ── Color helpers ──────────────────────────────────────────────
function hexToRgb(hex: string): ReturnType<typeof rgb> {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.substring(0, 2), 16) / 255;
  const g = parseInt(clean.substring(2, 4), 16) / 255;
  const b = parseInt(clean.substring(4, 6), 16) / 255;
  return rgb(r, g, b);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const report = generateReport(body);

    // ── Build the PDF ──────────────────────────────────────────
    const pdfDoc = await PDFDocument.create();
    const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const helveticaOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

    const pageWidth = 595; // A4 width in points
    const pageHeight = 842; // A4 height in points
    const margin = 50;
    const contentWidth = pageWidth - 2 * margin;

    const c = {
      stem: hexToRgb('#10b981'),
      ink: hexToRgb('#1a1a1a'),
      rule: hexToRgb('#cccccc'),
      profit: hexToRgb('#1f5b40'),
      loss: hexToRgb('#b91c1c'),
      paper: hexToRgb('#f5f5f5'),
      muted: hexToRgb('#888888'),
    };

    let page = pdfDoc.addPage([pageWidth, pageHeight]);
    let y = pageHeight - margin;

    // ── Helper: draw text ─────────────────────────────────────
    const drawText = (
      text: string,
      x: number,
      yPos: number,
      options: {
        font?: PDFFont;
        size?: number;
        color?: ReturnType<typeof rgb>;
        maxWidth?: number;
      } = {}
    ) => {
      const font = options.font || helvetica;
      const size = options.size || 10;
      const color = options.color || c.ink;
      page.drawText(text, { x, y: yPos, size, font, color, maxWidth: options.maxWidth || contentWidth });
    };

    // ── Helper: check page break ──────────────────────────────
    const checkPageBreak = (needed: number) => {
      if (y - needed < margin) {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        y = pageHeight - margin;
      }
    };

    // ── Header ────────────────────────────────────────────────
    const header = report.header;
    drawText(header.brand, margin, y, { font: helveticaBold, size: 20, color: c.stem });
    y -= 22;
    drawText(header.subtitle, margin, y, { font: helveticaOblique, size: 10, color: c.muted });
    y -= 14;
    drawText(`Generated: ${header.generated_at}`, margin, y, { font: helvetica, size: 8, color: c.muted });
    y -= 6;
    // Header line
    page.drawLine({
      start: { x: margin, y },
      end: { x: pageWidth - margin, y },
      thickness: 1,
      color: c.stem,
    });
    y -= 25;

    // ── Strategy Overview ─────────────────────────────────────
    const overview = report.strategy_overview;
    drawText('Strategy Overview', margin, y, { font: helveticaBold, size: 14, color: c.ink });
    y -= 18;
    drawText(`Strategy: ${overview.strategy}`, margin, y, { size: 10 });
    y -= 14;
    drawText(`Symbol: ${overview.symbol}`, margin, y, { size: 10 });
    y -= 14;
    drawText(`Period: ${overview.period}`, margin, y, { size: 10 });
    y -= 14;
    drawText(`Initial Capital: $${overview.initial_capital.toLocaleString()}`, margin, y, { size: 10 });
    y -= 25;

    // ── Performance Metrics ───────────────────────────────────
    checkPageBreak(120);
    const metrics = report.performance_metrics;
    drawText('Performance Metrics', margin, y, { font: helveticaBold, size: 14, color: c.ink });
    y -= 18;

    // Total return highlight
    const returnColor = metrics.return_is_positive ? c.profit : c.loss;
    const returnText = `${metrics.return_is_positive ? '+' : ''}${metrics.total_return_pct.toFixed(2)}%`;
    drawText('Total Return:', margin, y, { size: 10, color: c.muted });
    drawText(returnText, margin + 100, y, { font: helveticaBold, size: 14, color: returnColor });
    y -= 22;

    // Metrics table (2 columns)
    for (const row of metrics.rows) {
      checkPageBreak(16);
      drawText(`${row.metric}: ${row.value}`, margin, y, { size: 9 });
      drawText(`${row.metric_alt}: ${row.value_alt}`, pageWidth / 2, y, { size: 9 });
      y -= 14;
    }
    y -= 15;

    // ── Trade Statistics ──────────────────────────────────────
    checkPageBreak(100);
    const tradeStats = report.trade_statistics;
    drawText('Trade Statistics', margin, y, { font: helveticaBold, size: 14, color: c.ink });
    y -= 18;
    drawText(`Long Trades: ${tradeStats.long_trades}`, margin, y, { size: 10 });
    y -= 14;
    drawText(`Short Trades: ${tradeStats.short_trades}`, margin, y, { size: 10 });
    y -= 14;
    drawText(`Avg Win: $${tradeStats.avg_win.toFixed(2)}`, margin, y, { size: 10 });
    y -= 14;
    drawText(`Avg Loss: $${tradeStats.avg_loss.toFixed(2)}`, margin, y, { size: 10 });
    y -= 14;
    drawText(`Max Consecutive Wins: ${tradeStats.max_consecutive_wins}`, margin, y, { size: 10 });
    y -= 14;
    drawText(`Max Consecutive Losses: ${tradeStats.max_consecutive_losses}`, margin, y, { size: 10 });
    y -= 25;

    // ── Equity Curve Summary ──────────────────────────────────
    checkPageBreak(80);
    drawText('Equity Curve Summary', margin, y, { font: helveticaBold, size: 14, color: c.ink });
    y -= 18;
    if (body.equity_curve && body.equity_curve.length > 0) {
      const ec = body.equity_curve;
      const startEquity = ec[0]?.equity || body.equity_curve[0]?.equity || 0;
      const endEquity = ec[ec.length - 1]?.equity || body.equity_curve[ec.length - 1]?.equity || 0;
      const peakEquity = Math.max(...ec.map((p: any) => p.equity || 0));
      const troughEquity = Math.min(...ec.map((p: any) => p.equity || 0));
      drawText(`Starting Equity: $${startEquity.toLocaleString()}`, margin, y, { size: 10 });
      y -= 14;
      drawText(`Ending Equity: $${endEquity.toLocaleString()}`, margin, y, { size: 10, color: endEquity >= startEquity ? c.profit : c.loss });
      y -= 14;
      drawText(`Peak Equity: $${peakEquity.toLocaleString()}`, margin, y, { size: 10 });
      y -= 14;
      drawText(`Trough Equity: $${troughEquity.toLocaleString()}`, margin, y, { size: 10 });
      y -= 14;
      drawText(`Data Points: ${ec.length}`, margin, y, { size: 10 });
    } else {
      drawText('No equity curve data available', margin, y, { size: 10, color: c.muted });
    }
    y -= 25;

    // ── Footer ────────────────────────────────────────────────
    checkPageBreak(30);
    page.drawLine({
      start: { x: margin, y },
      end: { x: pageWidth - margin, y },
      thickness: 0.5,
      color: c.rule,
    });
    y -= 15;
    drawText('Generated by Quant Hub — Unified Quantitative Trading Platform', margin, y, { font: helveticaOblique, size: 8, color: c.muted });

    // ── Serialize and return ──────────────────────────────────
    const pdfBytes = await pdfDoc.save();
    return new NextResponse(new Uint8Array(pdfBytes) as unknown as BodyInit, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="quantforge-report.pdf"`,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { detail: error?.message ?? 'Internal error' },
      { status: 400 }
    );
  }
}
