import { db } from '@/lib/db';
import { slugify, safeParse } from './oa-utils';

export type EntityType = 'ticker' | 'sector' | 'theme' | 'thesis' | 'person' | 'risk';

export interface EntityData {
  name: string;
  type?: EntityType;
  description?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

function serialize(entity: { tags?: string[]; metadata?: Record<string, unknown> }) {
  return {
    tags: JSON.stringify(entity.tags ?? []),
    metadata: JSON.stringify(entity.metadata ?? {}),
  };
}

export function parseMetadata(entity: { metadata: string }): Record<string, unknown> {
  return safeParse<Record<string, unknown>>(entity.metadata, {});
}

export async function createEntity(data: EntityData) {
  return db.entity.create({
    data: {
      name: data.name,
      type: data.type ?? 'ticker',
      description: data.description ?? '',
      ...serialize(data),
    },
  });
}

export async function getEntity(id: string) {
  const row = await db.entity.findUnique({
    where: { id },
    include: { entityLinksFrom: true, entityLinksTo: true },
  });
  if (!row) return null;
  return { ...row, ...parseMetadata(row) };
}

export async function listEntities(filters?: { type?: EntityType | 'all' }) {
  const where: Record<string, unknown> = {};
  if (filters?.type && filters.type !== 'all') where.type = filters.type;
  const rows = await db.entity.findMany({
    where: Object.keys(where).length > 0 ? where : undefined,
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  return rows.map((r) => ({ ...r, ...parseMetadata(r) }));
}

export async function updateEntity(id: string, data: Partial<EntityData>) {
  const updateData: Record<string, unknown> = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.type !== undefined) updateData.type = data.type;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.tags !== undefined) updateData.tags = JSON.stringify(data.tags);
  if (data.metadata !== undefined) updateData.metadata = JSON.stringify(data.metadata);
  return db.entity.update({ where: { id }, data: updateData });
}

export async function deleteEntity(id: string) {
  // Delete links first (unique constraint)
  await db.entityLink.deleteMany({ where: { OR: [{ fromId: id }, { toId: id }] } });
  return db.entity.delete({ where: { id } });
}

/** Create an EntityLink. Deduplicates via unique constraint. */
export async function linkEntities(
  fromId: string,
  toId: string,
  context?: string,
  strength?: number,
) {
  if (fromId === toId) return null;
  return db.entityLink.create({
    data: {
      fromId,
      toId,
      context: context ?? '',
      strength: strength ?? 1,
    },
  }).catch(() => null); // unique constraint violation = already linked
}

/** Extract [[wikilinks]] from markdown, create entities + links. */
export async function syncWikilinks(
  entityId: string,
  markdownBody: string,
) {
  const wikiRegex = /\[\[([^\]]+)\]\]/g;
  const mentionedNames: string[] = [];
  let match: RegExpExecArray | null;

  while ((match = wikiRegex.exec(markdownBody)) !== null) {
    const name = match[1].trim();
    if (name) mentionedNames.push(name);
  }

  if (mentionedNames.length === 0) return { created: 0, linked: 0 };

  const uniqueNames = [...new Set(mentionedNames)];
  let created = 0;
  const entityIds: string[] = [entityId];

  for (const name of uniqueNames) {
    const slug = slugify(name);
    let entity = await db.entity.findFirst({ where: { name } });
    if (!entity) {
      entity = await db.entity.create({
        data: { name, type: 'ticker', ...serialize({}) },
      });
      created++;
    }
    entityIds.push(entity.id);
  }

  // Create pairwise links between all co-mentioned entities
  let linked = 0;
  for (let i = 0; i < entityIds.length; i++) {
    for (let j = i + 1; j < entityIds.length; j++) {
      const result = await linkEntities(entityIds[i], entityIds[j], `co-mentioned in ${entityId}`);
      if (result) linked++;
    }
  }

  // Update the source entity's links array
  const currentLinks = await db.entity.findUnique({ where: { id: entityId } });
  if (currentLinks) {
    const existingLinks = safeParse<string[]>(currentLinks.links, []);
    const newLinkIds = entityIds.filter((id) => id !== entityId && !existingLinks.includes(id));
    if (newLinkIds.length > 0) {
      await db.entity.update({
        where: { id: entityId },
        data: { links: JSON.stringify([...existingLinks, ...newLinkIds]) },
      });
    }
  }

  return { created, linked };
}
