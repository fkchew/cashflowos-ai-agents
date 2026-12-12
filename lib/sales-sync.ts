import 'server-only'
import { supabase, supabaseConfigured } from './supabase'
import { driveConfigured, listFolder, downloadFile, type DriveFile } from './drive'
import { parseShopeeFile, saveParsed } from './shopee-files.mjs'

// Google Drive → Supabase. Looks at every file in the shared "Sales Data" folder,
// and imports any that are new or changed since the last sync (tracked in
// sync_files by Drive file id + modified time). Safe to run as often as you like:
// re-importing a file only updates its rows.

export type SyncResult = {
  ok: boolean
  message: string
  imported: { name: string; note: string }[]
  skipped: { name: string; note: string }[]
  errors: { name: string; note: string }[]
}

const READABLE = /\.(xlsx|csv)$/i
const GSHEET = 'application/vnd.google-apps.spreadsheet'

export async function syncDrive(opts: { force?: boolean } = {}): Promise<SyncResult> {
  const res: SyncResult = { ok: false, message: '', imported: [], skipped: [], errors: [] }
  if (!driveConfigured()) { res.message = 'Google Drive is not connected yet (GOOGLE_SERVICE_ACCOUNT_JSON / DRIVE_FOLDER_ID missing).'; return res }
  if (!supabaseConfigured) { res.message = 'Supabase is not configured.'; return res }
  const db = {
    url: (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '').replace(/\/rest\/v\d+$/i, ''),
    key: (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim(),
  }

  let files: DriveFile[]
  try { files = await listFolder() } catch (e) { res.message = (e as Error).message; return res }

  const { data: seen } = await supabase.from('sync_files').select('file_id, modified_time, status')
  const prev = new Map((seen ?? []).map(s => [s.file_id as string, s]))

  for (const f of files) {
    if (!READABLE.test(f.name) && f.mimeType !== GSHEET) continue
    const before = prev.get(f.id)
    const unchanged = before && before.status !== 'error' && before.modified_time &&
      new Date(before.modified_time).getTime() === new Date(f.modifiedTime).getTime()
    if (unchanged && !opts.force) continue

    let kind = 'unknown', status = 'error', note = ''
    try {
      const parsed = parseShopeeFile(await downloadFile(f), f.name)
      kind = parsed.kind
      if (parsed.kind === 'unknown') { status = 'skipped'; note = parsed.note; res.skipped.push({ name: f.name, note }) }
      else { await saveParsed(parsed, db); status = 'imported'; note = parsed.note; res.imported.push({ name: f.name, note }) }
    } catch (e) {
      note = (e as Error).message.slice(0, 300)
      res.errors.push({ name: f.name, note })
    }
    await supabase.from('sync_files').upsert({
      file_id: f.id, name: f.name, modified_time: f.modifiedTime, kind, status, message: note, synced_at: new Date().toISOString(),
    })
  }

  res.ok = res.errors.length === 0
  res.message = `${files.length} file(s) in the folder · ${res.imported.length} imported · ${res.skipped.length} skipped · ${res.errors.length} error(s)`
  return res
}

export async function recentSyncs(limit = 20) {
  if (!supabaseConfigured) return []
  const { data } = await supabase.from('sync_files').select('name, kind, status, message, synced_at')
    .order('synced_at', { ascending: false }).limit(limit)
  return data ?? []
}
