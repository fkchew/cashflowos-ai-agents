import { syncDrive } from '@/lib/sales-sync'
import { sendMessage } from '@/lib/telegram'

// Daily Google Drive → Supabase sync (Vercel Cron, see vercel.json). Same
// fail-closed Bearer guard as /api/cron-daily: no CRON_SECRET ⇒ 401 for everyone.
// Messages the owner on Telegram only when something was imported or went wrong.
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return new Response('forbidden', { status: 401 })

  const r = await syncDrive()
  const owner = process.env.OWNER_CHAT_ID?.trim()
  if (owner && (r.imported.length || r.errors.length || !r.ok)) {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const lines = [
      `📥 <b>Drive sync</b> — ${esc(r.message)}`,
      ...r.imported.map(f => `✅ ${esc(f.name)}`),
      ...r.errors.map(f => `⚠️ ${esc(f.name)}: ${esc(f.note)}`),
    ]
    await sendMessage(owner, lines.join('\n')).catch(() => {})
  }
  return Response.json({ ok: r.ok, message: r.message, imported: r.imported.length, skipped: r.skipped.length, errors: r.errors.length })
}
