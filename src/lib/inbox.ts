import { db } from '@/lib/db';
import { OA_TYPE_PREFIX, safeParse } from './oa-utils';

const DEDUP_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

export type InboxKind = 'report' | 'alert' | 'status' | 'insight';

interface DeliverParams {
  title: string;
  message: string;
  kind: InboxKind;
  severity?: 'low' | 'medium' | 'high';
  entityType?: string;
  entityId?: string;
  payload?: Record<string, unknown>;
}

/** Deliver to inbox (bridges to QmNotificationLog). Deduplicates within 5-min window. */
export async function deliverToInbox(params: DeliverParams) {
  const oaType = `${OA_TYPE_PREFIX}${params.kind}`;

  // Dedup: check for recent duplicate
  const fiveMinAgo = new Date(Date.now() - DEDUP_WINDOW_MS);
  const existing = await db.qmNotificationLog.findFirst({
    where: {
      type: oaType,
      title: params.title,
      entityId: params.entityId ?? null,
      createdAt: { gte: fiveMinAgo },
    },
  });
  if (existing) {
    return existing; // Already delivered recently
  }

  return db.qmNotificationLog.create({
    data: {
      type: oaType,
      title: params.title,
      message: params.message,
      severity: params.severity ?? 'low',
      entityType: params.entityType ?? null,
      entityId: params.entityId ?? null,
      payload: JSON.stringify(params.payload ?? {}),
    },
  });
}

/** List inbox entries (only oa: prefixed). Filters MUST be applied. */
export async function listInbox(filters?: {
  workspace?: string;
  kind?: InboxKind | 'all';
  unreadOnly?: boolean;
}) {
  const where: Record<string, unknown> = {
    type: { startsWith: OA_TYPE_PREFIX },
  };

  if (filters?.kind && filters.kind !== 'all') {
    where.type = `${OA_TYPE_PREFIX}${filters.kind}`;
  }
  if (filters?.unreadOnly) {
    where.readAt = null;
  }

  const rows = await db.qmNotificationLog.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  return rows.map((r) => ({
    ...r,
    payload: safeParse<Record<string, unknown>>(r.payload, {}),
  }));
}

export async function markInboxRead(id: string) {
  return db.qmNotificationLog.update({
    where: { id },
    data: { readAt: new Date() },
  });
}

export async function markAllInboxRead() {
  return db.qmNotificationLog.updateMany({
    where: {
      type: { startsWith: OA_TYPE_PREFIX },
      readAt: null,
    },
    data: { readAt: new Date() },
  });
}
