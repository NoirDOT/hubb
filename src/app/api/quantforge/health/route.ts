import { NextResponse } from 'next/server';

/**
 * QuantForge Python engine health check.
 *
 * Pings the quantforge-engine mini-service (port 8001) at its /api/python/health
 * endpoint with a short 3s timeout. Used by the UI to render a "Py ON" / "Py OFF"
 * indicator without having to run a full backtest.
 *
 * Response shape:
 *   { pythonEngine: "online" | "offline", version?: string }
 *
 * Always returns 200 — the *engine* may be down, but the *health check itself*
 * succeeded. The UI should look at `pythonEngine` not the HTTP status.
 */
export async function GET() {
  const PYTHON = process.env.PYTHON_ENGINE_URL || 'http://localhost:8001';

  try {
    const res = await fetch(`${PYTHON}/api/python/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(3000),
    });

    if (res.ok) {
      const data: any = await res.json().catch(() => ({}));
      return NextResponse.json({
        pythonEngine: 'online' as const,
        ...(typeof data?.version === 'string' ? { version: data.version } : {}),
      });
    }

    return NextResponse.json({ pythonEngine: 'offline' as const });
  } catch {
    // ECONNREFUSED, abort, DNS failure, etc. — engine is unreachable.
    return NextResponse.json({ pythonEngine: 'offline' as const });
  }
}
