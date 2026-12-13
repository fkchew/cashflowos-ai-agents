import 'server-only'
import { randomUUID } from 'crypto'
import type { Rec } from './records'
import { runAutopilot, proposeAndNotify } from './actions'
import { sendMessage } from './telegram'
import { writePost, captionsFull, approvalCardText, type PostCaptions } from './content-agent'

// The Content Agent's one path from "idea or photo" to "waiting for your ✅":
//   1. write the captions (AI + the deterministic price/claim check)      🟢
//   2. save/update the DRAFT in the Content tab                           🟢
//   3. send YOU the full text, then the Approve/Reject card               🟡
// Used by the draft_post / rewrite_post bot tools and the "post" photo caption.

const todayMYT = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)

export async function createPostAndAsk(args: {
  chatId: number | string
  idea: string
  rows: Rec[]
  image?: { base64: string; mime: string }
  date?: string
  existing?: Rec // a plan idea or draft to fill in / rewrite
  instruction?: string // rewrite request
  stockOk?: boolean
}): Promise<{ ok: true; record_id: number; title: string; flags: string[] } | { ok: false; error: string }> {
  const { chatId, rows, existing } = args
  const recentTitles = rows.filter(r => r.category === 'content').slice(0, 10).map(r => r.title)
  const previous = existing?.meta?.captions as PostCaptions | undefined
  const idea =
    args.idea ||
    (existing ? `${existing.meta?.topic || existing.title}. ${existing.meta?.angle || ''}`.trim() : '')

  let written
  try {
    written = await writePost({ idea, image: args.image, previous, instruction: args.instruction, stockOk: args.stockOk, recentTitles })
  } catch (e: any) {
    return { ok: false, error: `I couldn't write that post (${e?.message || 'AI error'}). Try again in a moment.` }
  }
  const { captions, flags } = written
  const date = args.date || existing?.due_date || todayMYT()

  const draft = await runAutopilot('content-draft', {
    captions, flags, idea, date, has_photo: !!args.image,
    record_id: existing?.id, prev_meta: existing?.meta,
    idempotencyKey: randomUUID(),
  })
  if (!draft) return { ok: false, error: 'Could not save the draft post — try again.' }
  const recordId = draft.result.record_id as number

  // Full text first (so you can read every word), then the decision card.
  for (const block of captionsFull(captions)) await sendMessage(chatId, block)
  await proposeAndNotify({
    agentKey: 'content-approve',
    idempotencyKey: `content-approve:${recordId}:${randomUUID().slice(0, 8)}`,
    payload: { record_id: recordId, captions, date, chat_id: chatId, prev_meta: { ...(existing?.meta || {}), captions, source: 'content-agent', platform: 'Xiaohongshu, Facebook, Instagram', format: 'post' } },
    chatId,
    text: approvalCardText(captions, date, flags),
    expiresInH: 72,
  })
  return { ok: true, record_id: recordId, title: captions.title, flags }
}
