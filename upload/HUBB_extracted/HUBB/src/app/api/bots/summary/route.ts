/**
 * Bots Summary API — TS-only.
 *
 * Calls the in-memory bot registry in @/lib/bots.
 */
import { NextResponse } from 'next/server';
import { dashboardSummary } from '@/lib/bots';

export async function GET() {
  const result = await dashboardSummary();
  return NextResponse.json(result);
}
