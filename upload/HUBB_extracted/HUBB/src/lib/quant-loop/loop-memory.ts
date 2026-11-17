// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/loop-memory.ts — Bridge QuantLoop ↔ 4-tier memory pipeline.
//
// Every cycle of the compounding loop generates insights that should be
// persisted across tiers:
//   - ChatMemory: ephemeral session log (cycle events, phase outcomes)
//   - Skill:      validated hypotheses become reusable strategy templates
//   - Knowledge:  failed hypotheses yield avoidance rules and regime lessons
//   - Wiki:       after periodic distillation, strong knowledge is promoted
//
// All methods are resilient: failures are logged but never crash the cycle.
// ─────────────────────────────────────────────────────────────────────────────

import { memoryService } from "@/lib/memory/memory-service";

// ── LoopMemory ───────────────────────────────────────────────────────────────

export class LoopMemory {
  private readonly SESSION_PREFIX = "quantloop-cycle";

  // ── Session tracking ──────────────────────────────────────────────────

  /**
   * Start a ChatMemory session for a new cycle.
   * Returns the sessionId (format: "quantloop-cycle-5-RISK_ON").
   */
  async startCycleSession(
    cycleNumber: number,
    regimeLabel: string,
  ): Promise<string> {
    const sessionId = `${this.SESSION_PREFIX}-${cycleNumber}-${regimeLabel}`;
    try {
      await memoryService.addChatMemory(
        sessionId,
        "system",
        `Cycle ${cycleNumber} started in regime ${regimeLabel}`,
        { cycleNumber, regimeLabel, startedAt: new Date().toISOString() },
      );
    } catch (e) {
      console.warn(
        `[LoopMemory] startCycleSession failed for cycle ${cycleNumber}:`,
        e,
      );
    }
    return sessionId;
  }

  /**
   * Record a cycle event (phase outcome, intermediate result) to ChatMemory.
   *
   * BATCH-QLOOP-2 (Fix 6): the previous implementation wrote the bare event
   * name (e.g. `"backtest_complete"`) as the ChatMemory.content field. The
   * distillation pipeline's `distillChatToSkill` matches the keyword
   * "backtest" against content, so every cycle's "backtest_complete" event
   * got distilled into a useless Skill with no actual strategy info —
   * `"backtest_complete"` is the entire content, no setup/entry/exit/etc.
   *
   * Fix: write a STRUCTURED content string prefixed with
   * `[CYCLE_EVENT:<event>]` followed by space-separated `key=value` pairs
   * derived from the detail payload. This lets `distillChatToSkill` +
   * `distillChatToKnowledge` filter out system events entirely (skip any
   * content starting with `[CYCLE_EVENT:`) and gives future distillation
   * logic a parseable payload to extract real strategy patterns from.
   *
   * The original `detail` object is still passed as the ChatMemory.metadata
   * JSON blob so existing consumers (e.g. getSessionMemory + manual
   * inspection) keep working unchanged.
   */
  async recordCycleEvent(
    sessionId: string,
    event: string,
    detail: Record<string, unknown>,
  ): Promise<void> {
    const flatDetail = Object.entries(detail)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => {
        const valStr =
          typeof v === "number"
            ? Number.isFinite(v)
              ? String(v)
              : "NaN"
            : typeof v === "string"
              ? v
              : typeof v === "boolean"
                ? String(v)
                : JSON.stringify(v);
        // Truncate long values (e.g. hypothesis statements, rationale
        // strings) so the content line stays parseable + doesn't blow up
        // the ChatMemory.content column. The full value is still in the
        // metadata JSON blob.
        return `${k}=${valStr.slice(0, 120)}`;
      })
      .join(" ");
    const content = `[CYCLE_EVENT:${event}] ${flatDetail}`.trimEnd();
    try {
      await memoryService.addChatMemory(sessionId, "assistant", content, detail);
    } catch (e) {
      console.warn(`[LoopMemory] recordCycleEvent failed for ${event}:`, e);
    }
  }

  // ── Validated hypothesis → Skill ───────────────────────────────────────

  /**
   * When a hypothesis is VALIDATED by backtest, promote it to a Skill
   * in the memory pipeline. This makes it available for future hypothesis
   * generation (research-agent can retrieve past successful skills).
   */
  async promoteValidatedHypothesisToSkill(hypothesis: {
    statement: string;
    mechanismFamily: string;
    archetype: string;
    codeSpec: Record<string, unknown>;
    btSharpe: number | null;
    btDeflatedSharpe: number | null;
    regimeTags: string[];
  }): Promise<void> {
    try {
      const skillName = `validated-${hypothesis.mechanismFamily}-${hypothesis.archetype}-${Date.now()}`;
      const skillContent = {
        statement: hypothesis.statement,
        mechanismFamily: hypothesis.mechanismFamily,
        archetype: hypothesis.archetype,
        codeSpec: hypothesis.codeSpec,
        btSharpe: hypothesis.btSharpe,
        btDeflatedSharpe: hypothesis.btDeflatedSharpe,
        regimeTags: hypothesis.regimeTags,
        validatedAt: new Date().toISOString(),
        source: "quantloop_validated",
      };

      await memoryService.createSkill(
        skillName,
        hypothesis.mechanismFamily,
        skillContent,
      );

      console.info(
        `[LoopMemory] Promoted validated hypothesis to skill: ${skillName} (Sharpe: ${hypothesis.btSharpe?.toFixed(2) ?? "n/a"})`,
      );
    } catch (e) {
      console.warn(
        `[LoopMemory] promoteValidatedHypothesisToSkill failed:`,
        e,
      );
    }
  }

  // ── Failed hypothesis → Knowledge ─────────────────────────────────────

  /**
   * When a hypothesis FAILS, extract knowledge about WHY it failed.
   * This feeds the research-agent's context so future hypotheses avoid
   * the same pitfalls in the same regime.
   */
  async distillFailureToKnowledge(failure: {
    hypothesis: string;
    mechanismFamily: string;
    regimeLabel: string;
    failureType: string;
    failedAssumption: string;
    avoidanceRule: string;
    autopsyText: string | null;
  }): Promise<void> {
    try {
      const title = `Failure lesson: ${failure.failureType} in ${failure.regimeLabel} for ${failure.mechanismFamily}`;

      const contentParts = [
        `Hypothesis: ${failure.hypothesis}`,
        `Failure type: ${failure.failureType}`,
        `Failed assumption: ${failure.failedAssumption}`,
        `Avoidance rule: ${failure.avoidanceRule}`,
      ];
      if (failure.autopsyText) {
        contentParts.push(`Autopsy: ${failure.autopsyText}`);
      }
      const content = contentParts.join("\n\n");

      await memoryService.addKnowledge(title, failure.mechanismFamily, content, {
        sourceType: "quantloop_failure",
        relevance: 0.6, // moderate relevance — failure lessons are important but not as strong as validated patterns
        tags: [
          "failure",
          failure.failureType,
          failure.regimeLabel,
          failure.mechanismFamily,
          "quantloop",
        ],
      });

      console.info(
        `[LoopMemory] Distilled failure to knowledge: ${failure.failureType} in ${failure.regimeLabel}`,
      );
    } catch (e) {
      console.warn(
        `[LoopMemory] distillFailureToKnowledge failed:`,
        e,
      );
    }
  }

  // ── Retrieval for research-agent context ───────────────────────────────

  /**
   * Retrieve past failure knowledge for a regime.
   * Used by the research-agent to avoid repeating known failures.
   */
  async getRegimeFailureKnowledge(regimeLabel: string): Promise<
    Array<{
      title: string;
      content: string;
      tags: string[];
      relevance: number;
    }>
  > {
    try {
      // Search knowledge tagged with the regime label and "failure"
      const rows = await memoryService.searchKnowledge(
        undefined, // no domain filter
        0.3, // minimum relevance
        [regimeLabel, "failure"],
      );

      return rows.map((row) => ({
        title: row.title,
        content: row.content,
        tags: (() => {
          try {
            return JSON.parse(row.tags) as string[];
          } catch {
            return [];
          }
        })(),
        relevance: row.relevance,
      }));
    } catch (e) {
      console.warn(
        `[LoopMemory] getRegimeFailureKnowledge failed for ${regimeLabel}:`,
        e,
      );
      return [];
    }
  }

  /**
   * Retrieve validated skills for a mechanism family.
   * Used by hypothesis generation to build on known-good patterns.
   */
  async getFamilySkills(family: string): Promise<
    Array<{
      name: string;
      content: string;
      confidence: number;
      usageCount: number;
    }>
  > {
    try {
      const rows = await memoryService.getSkills(family, 0.5);
      return rows.map((row) => ({
        name: row.name,
        content: row.content,
        confidence: row.confidence,
        usageCount: row.usageCount,
      }));
    } catch (e) {
      console.warn(
        `[LoopMemory] getFamilySkills failed for ${family}:`,
        e,
      );
      return [];
    }
  }

  // ── Periodic distillation ─────────────────────────────────────────────

  /**
   * After N cycles, distill chat memory into knowledge and promote
   * strong knowledge to wiki. This is the compounding loop's long-term
   * memory consolidation step.
   *
   * @returns Counts of items distilled/promoted
   */
  async runPeriodicDistillation(sessionId: string): Promise<{
    skillsDistilled: number;
    knowledgeDistilled: number;
    wikiPromoted: number;
  }> {
    const result = {
      skillsDistilled: 0,
      knowledgeDistilled: 0,
      wikiPromoted: 0,
    };

    try {
      // 1. Distill chat → skill
      const skill = await memoryService.distillChatToSkill(sessionId);
      if (skill) {
        result.skillsDistilled = 1;
        console.info(
          `[LoopMemory] Distilled session ${sessionId} → skill: ${skill.name}`,
        );
      }

      // 2. Distill chat → knowledge
      const knowledge = await memoryService.distillChatToKnowledge(sessionId);
      if (knowledge) {
        result.knowledgeDistilled = 1;
        console.info(
          `[LoopMemory] Distilled session ${sessionId} → knowledge: ${knowledge.title}`,
        );

        // 3. If knowledge has high relevance, promote to wiki
        if (knowledge.relevance >= 0.7) {
          const wiki = await memoryService.promoteKnowledgeToWiki(knowledge.id);
          if (wiki) {
            result.wikiPromoted = 1;
            console.info(
              `[LoopMemory] Promoted knowledge "${knowledge.title}" → wiki section "${wiki.section}"`,
            );
          }
        }
      }
    } catch (e) {
      console.warn(
        `[LoopMemory] runPeriodicDistillation failed for session ${sessionId}:`,
        e,
      );
    }

    return result;
  }
}

// ── Singleton ────────────────────────────────────────────────────────────────

export const loopMemory = new LoopMemory();
