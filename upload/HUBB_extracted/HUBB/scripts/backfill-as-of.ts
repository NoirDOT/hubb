// ─── Backfill asOf on existing QmArticle + QmIdea rows ───────────────────────
//
// One-time script run after the typed-knowledge schema migration.
//
// For every QmArticle row that has NULL `asOf`:
//   • if publishedDate parses as a date → set asOf = parsed date
//   • else → set asOf = fetchedAt (with a warning logged)
//
// For every QmIdea row that has NULL `asOf`:
//   • look up the parent QmArticle by source_url = url
//   • if found → set asOf = parent.asOf
//   • else → set asOf = createdAt (with a warning)
//
// Also populates `contentHash` from contentText / title+description and
// `availableAt` from fetchedAt / createdAt.
//
// Run with:  bun run scripts/backfill-as-of.ts

import { db } from "@/lib/db";
import { computeContentHash, safeParseDate } from "@/lib/quant-mind/knowledge";

async function backfillArticles(): Promise<{
  scanned: number;
  updated: number;
  fromPublished: number;
  fromFetchedAt: number;
}> {
  const rows = await db.qmArticle.findMany({
    select: {
      url: true,
      title: true,
      publishedDate: true,
      fetchedAt: true,
      contentText: true,
      asOf: true,
    },
  });

  let updated = 0;
  let fromPublished = 0;
  let fromFetchedAt = 0;

  for (const r of rows) {
    if (r.asOf) continue; // already populated — skip

    let asOf: Date | null = null;
    if (r.publishedDate) {
      const parsed = safeParseDate(r.publishedDate);
      if (parsed) {
        asOf = parsed;
        fromPublished++;
      }
    }
    if (!asOf) {
      asOf = r.fetchedAt;
      fromFetchedAt++;
      console.warn(
        `[backfill] article "${r.title.slice(0, 50)}..." has no usable ` +
          `publishedDate — falling back to fetchedAt=${r.fetchedAt.toISOString()}`
      );
    }

    const contentHash = computeContentHash(r.contentText);
    await db.qmArticle.update({
      where: { url: r.url },
      data: {
        asOf,
        availableAt: r.fetchedAt,
        contentHash,
      },
    });
    updated++;
  }

  return { scanned: rows.length, updated, fromPublished, fromFetchedAt };
}

async function backfillIdeas(): Promise<{
  scanned: number;
  updated: number;
  fromParent: number;
  fromCreatedAt: number;
}> {
  const rows = await db.qmIdea.findMany({
    select: {
      id: true,
      title: true,
      description: true,
      sourceUrl: true,
      createdAt: true,
      asOf: true,
    },
  });

  let updated = 0;
  let fromParent = 0;
  let fromCreatedAt = 0;

  // Build a map of sourceUrl → asOf from already-backfilled articles
  const articles = await db.qmArticle.findMany({
    select: { url: true, asOf: true },
  });
  const articleAsOfByUrl = new Map<string, Date>();
  for (const a of articles) {
    if (a.asOf) articleAsOfByUrl.set(a.url, a.asOf);
  }

  for (const r of rows) {
    if (r.asOf) continue;

    let asOf: Date | null = articleAsOfByUrl.get(r.sourceUrl) ?? null;
    if (asOf) {
      fromParent++;
    } else {
      asOf = r.createdAt;
      fromCreatedAt++;
      console.warn(
        `[backfill] idea "${r.title.slice(0, 50)}..." has no parent article ` +
          `with asOf — falling back to createdAt=${r.createdAt.toISOString()}`
      );
    }

    const contentHash = computeContentHash(`${r.title}\n\n${r.description}`);
    await db.qmIdea.update({
      where: { id: r.id },
      data: {
        asOf,
        contentHash,
      },
    });
    updated++;
  }

  return { scanned: rows.length, updated, fromParent, fromCreatedAt };
}

async function main() {
  console.log("=".repeat(60));
  console.log("Backfill: typed-knowledge fields (asOf, contentHash, availableAt)");
  console.log("=".repeat(60) + "\n");

  console.log("── QmArticle ──");
  const a = await backfillArticles();
  console.log(
    `  scanned=${a.scanned} updated=${a.updated} ` +
      `(from publishedDate=${a.fromPublished}, from fetchedAt=${a.fromFetchedAt})\n`
  );

  console.log("── QmIdea ──");
  const i = await backfillIdeas();
  console.log(
    `  scanned=${i.scanned} updated=${i.updated} ` +
      `(from parent article=${i.fromParent}, from createdAt=${i.fromCreatedAt})\n`
  );

  console.log("Done.");
}

main()
  .catch((e) => {
    console.error("Backfill failed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });

