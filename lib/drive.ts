import 'server-only'
/**
 * Tiny read-only Google Drive client (service account, no dependencies).
 *
 * Setup:
 *  1. In Google Cloud, create a service account (the "robot account").
 *  2. Enable the Google Drive API for that project.
 *  3. Create a JSON key for the service account.
 *  4. Share the Drive folder with the service account's email as Viewer.
 *  5. Put the JSON (raw or base64) in GOOGLE_SERVICE_ACCOUNT_JSON and the
 *     folder id (from the folder URL) in DRIVE_FOLDER_ID.
 */
import { createSign } from 'crypto'

type ServiceAccount = { client_email: string; private_key: string; token_uri: string }

export type DriveFile = { id: string; name: string; mimeType: string; modifiedTime: string; size: number | null }

const API = 'https://www.googleapis.com/drive/v3/files'
const FOLDER_MIME = 'application/vnd.google-apps.folder'
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet'
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function loadAccount(): ServiceAccount | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
  if (!raw) return null
  try {
    const text = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')
    const j = JSON.parse(text)
    if (typeof j?.client_email !== 'string' || typeof j?.private_key !== 'string') return null
    return {
      client_email: j.client_email,
      private_key: j.private_key.replace(/\\n/g, '\n'),
      token_uri: typeof j.token_uri === 'string' && j.token_uri ? j.token_uri : 'https://oauth2.googleapis.com/token',
    }
  } catch {
    return null
  }
}

export function driveConfigured(): boolean {
  return !!process.env.DRIVE_FOLDER_ID && loadAccount() !== null
}

export function driveAccount(): string | null {
  return loadAccount()?.client_email ?? null
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url')

function signJwt(acct: ServiceAccount): string {
  const now = Math.floor(Date.now() / 1000)
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64url(JSON.stringify({
    iss: acct.client_email,
    scope: 'https://www.googleapis.com/auth/drive.readonly',
    aud: acct.token_uri,
    iat: now,
    exp: now + 3600,
  }))
  const input = `${header}.${claims}`
  const sig = createSign('RSA-SHA256').update(input).sign(acct.private_key)
  return `${input}.${b64url(sig)}`
}

let cached: { token: string; expiresAt: number } | null = null

async function snippet(res: Response): Promise<string> {
  const t = await res.text().catch(() => '')
  return t.slice(0, 200)
}

async function accessToken(): Promise<string> {
  if (cached && Date.now() < cached.expiresAt - 60_000) return cached.token
  const acct = loadAccount()
  if (!acct) throw new Error('Drive not configured: GOOGLE_SERVICE_ACCOUNT_JSON is missing or invalid')
  let assertion: string
  try {
    assertion = signJwt(acct)
  } catch {
    throw new Error('Drive auth failed: could not sign with the service account private key')
  }
  const res = await fetch(acct.token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  })
  if (!res.ok) throw new Error(`Drive auth failed (${res.status}): ${await snippet(res)}`)
  const j = (await res.json()) as { access_token?: string; expires_in?: number }
  if (!j.access_token) throw new Error('Drive auth failed: no access token returned')
  cached = { token: j.access_token, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 }
  return cached.token
}

async function driveGet(url: string): Promise<Response> {
  return fetch(url, { headers: { Authorization: `Bearer ${await accessToken()}` } })
}

export async function listFolder(folderId = process.env.DRIVE_FOLDER_ID): Promise<DriveFile[]> {
  if (!folderId) throw new Error('Drive not configured: DRIVE_FOLDER_ID is missing')
  const out: DriveFile[] = []
  let pageToken: string | undefined
  do {
    const params = new URLSearchParams({
      q: `'${folderId.replace(/['\\]/g, '\\$&')}' in parents and trashed = false`,
      fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,size)',
      pageSize: '1000',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    })
    if (pageToken) params.set('pageToken', pageToken)
    const res = await driveGet(`${API}?${params}`)
    if (!res.ok) {
      const hint = res.status === 404 ? ' Is the folder shared with the robot account?' : ''
      throw new Error(`Drive list failed (${res.status}): ${await snippet(res)}${hint}`)
    }
    const j = (await res.json()) as {
      nextPageToken?: string
      files?: { id: string; name: string; mimeType: string; modifiedTime: string; size?: string }[]
    }
    for (const f of j.files ?? []) {
      if (f.mimeType === FOLDER_MIME) continue
      out.push({ id: f.id, name: f.name, mimeType: f.mimeType, modifiedTime: f.modifiedTime, size: f.size != null ? Number(f.size) : null })
    }
    pageToken = j.nextPageToken
  } while (pageToken)
  return out
}

export async function downloadFile(f: Pick<DriveFile, 'id' | 'mimeType'>): Promise<Buffer> {
  const id = encodeURIComponent(f.id)
  let url: string
  if (f.mimeType === SHEET_MIME) url = `${API}/${id}/export?mimeType=${encodeURIComponent(XLSX_MIME)}`
  else if (f.mimeType.startsWith('application/vnd.google-apps.')) throw new Error('Unsupported Google file type')
  else url = `${API}/${id}?alt=media&supportsAllDrives=true`
  const res = await driveGet(url)
  if (!res.ok) throw new Error(`Drive download failed (${res.status}): ${await snippet(res)}`)
  return Buffer.from(await res.arrayBuffer())
}
