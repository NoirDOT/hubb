import { db } from '@/lib/db';
import { safeParse } from './oa-utils';

export type IssueStatus = 'open' | 'in-progress' | 'review' | 'done' | 'cancelled';
export type IssuePriority = 'low' | 'medium' | 'high' | 'critical';

export interface IssueData {
  title: string;
  description?: string;
  status?: IssueStatus;
  priority?: IssuePriority;
  assignee?: string;
  labels?: string[];
  tags?: string[];
  workspaceId?: string;
  sourceEntityId?: string;
  scheduleAt?: string | null;
}

export async function createIssue(data: IssueData) {
  return db.issue.create({
    data: {
      title: data.title,
      description: data.description ?? '',
      status: data.status ?? 'open',
      priority: data.priority ?? 'medium',
      assignee: data.assignee ?? '',
      labels: JSON.stringify(data.labels ?? []),
      tags: JSON.stringify(data.tags ?? []),
      workspaceId: data.workspaceId ?? '',
      sourceEntityId: data.sourceEntityId ?? null,
      scheduleAt: data.scheduleAt ?? null,
    },
  });
}

export async function getIssue(id: string) {
  const row = await db.issue.findUnique({ where: { id } });
  if (!row) return null;
  return {
    ...row,
    labels: safeParse<string[]>(row.labels, []),
    tags: safeParse<string[]>(row.tags, []),
  };
}

export async function listIssues(filters?: {
  status?: IssueStatus | 'all';
  priority?: IssuePriority | 'all';
  workspaceId?: string;
}) {
  const where: Record<string, unknown> = {};
  if (filters?.status && filters.status !== 'all') where.status = filters.status;
  if (filters?.priority && filters.priority !== 'all') where.priority = filters.priority;
  if (filters?.workspaceId) where.workspaceId = filters.workspaceId;

  const rows = await db.issue.findMany({
    where: Object.keys(where).length > 0 ? where : undefined,
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  return rows.map((r) => ({
    ...r,
    labels: safeParse<string[]>(r.labels, []),
    tags: safeParse<string[]>(r.tags, []),
  }));
}

export async function updateIssue(id: string, data: Partial<IssueData>) {
  const updateData: Record<string, unknown> = {};
  if (data.title !== undefined) updateData.title = data.title;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.priority !== undefined) updateData.priority = data.priority;
  if (data.assignee !== undefined) updateData.assignee = data.assignee;
  if (data.labels !== undefined) updateData.labels = JSON.stringify(data.labels);
  if (data.tags !== undefined) updateData.tags = JSON.stringify(data.tags);
  if (data.scheduleAt !== undefined) updateData.scheduleAt = data.scheduleAt;

  // Status update: manage closedAt
  if (data.status !== undefined) {
    updateData.status = data.status;
    updateData.closedAt = (data.status === 'done' || data.status === 'cancelled')
      ? new Date()
      : null;
  }

  return db.issue.update({ where: { id }, data: updateData });
}

export async function updateIssueStatus(id: string, newStatus: IssueStatus) {
  return db.issue.update({
    where: { id },
    data: {
      status: newStatus,
      closedAt: (newStatus === 'done' || newStatus === 'cancelled')
        ? new Date()
        : null,
    },
  });
}

/** Promote a QmIdea to an Issue */
export async function promoteIdeaToIssue(ideaId: string, workspaceId?: string) {
  const idea = await db.qmIdea.findUnique({ where: { id: ideaId } });
  if (!idea) throw new Error(`QmIdea not found: ${ideaId}`);

  const issue = await createIssue({
    title: `[Idea] ${idea.title}`,
    description:
      idea.description +
      `\n\n---\n*Promoted from QmIdea: ${ideaId}*`,
    priority: idea.complexity === 'high' ? 'high'
      : idea.complexity === 'low' ? 'low' : 'medium',
    tags: [...safeParse<string[]>(idea.tags, []), 'oa:promoted'],
    workspaceId: workspaceId ?? 'quantmind',
    sourceEntityId: ideaId,
  });

  return issue;
}
