// /api/memory/pipeline — Pipeline operations
// POST { operation: "distill_to_skill" | "distill_to_knowledge" | "promote_to_wiki",
//        sessionId?, knowledgeId? }
//
// Runs the progressive memory pipeline:
//   ChatMemory → distill → Skill / Knowledge → promote → Wiki

import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { NextRequest, NextResponse } from 'next/server'
import { memoryService } from '@/lib/memory/memory-service'

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const body = await req.json()
    const { operation, sessionId, knowledgeId } = body

    if (!operation) {
      return NextResponse.json(
        { error: 'operation is required' },
        { status: 400 },
      )
    }

    switch (operation) {
      case 'distill_to_skill': {
        if (!sessionId) {
          return NextResponse.json(
            { error: 'sessionId is required for distill_to_skill' },
            { status: 400 },
          )
        }
        const skill = await memoryService.distillChatToSkill(sessionId)
        if (!skill) {
          return NextResponse.json({
            result: 'no_actionable_content',
            message:
              'No strategy-relevant content found in this session to distill into a skill',
          })
        }
        return NextResponse.json({
          result: 'distilled',
          tier: 'chat → skill',
          skill,
        })
      }

      case 'distill_to_knowledge': {
        if (!sessionId) {
          return NextResponse.json(
            { error: 'sessionId is required for distill_to_knowledge' },
            { status: 400 },
          )
        }
        const knowledge = await memoryService.distillChatToKnowledge(sessionId)
        if (!knowledge) {
          return NextResponse.json({
            result: 'no_observations',
            message:
              'No observation/research content found in this session to distill into knowledge',
          })
        }
        return NextResponse.json({
          result: 'distilled',
          tier: 'chat → knowledge',
          knowledge,
        })
      }

      case 'promote_to_wiki': {
        if (!knowledgeId) {
          return NextResponse.json(
            { error: 'knowledgeId is required for promote_to_wiki' },
            { status: 400 },
          )
        }
        const wiki = await memoryService.promoteKnowledgeToWiki(knowledgeId)
        if (!wiki) {
          return NextResponse.json({
            result: 'not_promoted',
            message:
              'Knowledge item not found or relevance too low (< 0.7) for promotion to wiki',
          })
        }
        return NextResponse.json({
          result: 'promoted',
          tier: 'knowledge → wiki',
          wiki,
        })
      }

      case 'full_pipeline': {
        // Run the full pipeline for a session: distill both skill + knowledge,
        // then promote any high-relevance knowledge to wiki
        if (!sessionId) {
          return NextResponse.json(
            { error: 'sessionId is required for full_pipeline' },
            { status: 400 },
          )
        }

        const results: {
          skill?: unknown
          knowledge?: unknown
          wiki?: unknown
        } = {}

        // Step 1: Distill to Skill
        const skill = await memoryService.distillChatToSkill(sessionId)
        if (skill) results.skill = skill

        // Step 2: Distill to Knowledge
        const knowledge =
          await memoryService.distillChatToKnowledge(sessionId)
        if (knowledge) results.knowledge = knowledge

        // Step 3: Promote to Wiki if knowledge was created with high relevance
        if (knowledge && knowledge.relevance >= 0.7) {
          const wiki = await memoryService.promoteKnowledgeToWiki(
            knowledge.id,
          )
          if (wiki) results.wiki = wiki
        }

        return NextResponse.json({
          result: 'pipeline_complete',
          sessionId,
          ...results,
        })
      }

      default:
        return NextResponse.json(
          {
            error:
              'Unknown operation. Use: distill_to_skill, distill_to_knowledge, promote_to_wiki, full_pipeline',
          },
          { status: 400 },
        )
    }
  } catch (err) {
    console.error('[memory/pipeline] POST error:', err)
    return NextResponse.json(
      { error: 'Failed to run pipeline operation' },
      { status: 500 },
    )
  }
}
