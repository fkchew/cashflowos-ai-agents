'use client'
import { useActionState } from 'react'
import Link from 'next/link'
import { saveRecord, archiveRecord, type SaveResult } from '@/app/records/actions'
import type { FormSpec } from '@/lib/fields'

// One form for every tab: fields come from lib/fields.ts. `values` pre-fills an edit.
export default function RecordForm({ spec, id, values }: { spec: FormSpec; id?: number; values?: Record<string, string> }) {
  const [saveState, save, saving] = useActionState<SaveResult, FormData>(saveRecord, null)
  const [archState, archive, archiving] = useActionState<SaveResult, FormData>(archiveRecord, null)
  const err = (saveState && !saveState.ok && saveState.message) || (archState && !archState.ok && archState.message)

  return (
    <>
      <form action={save} className="rec-form">
        <input type="hidden" name="_category" value={spec.category} />
        {id ? <input type="hidden" name="_id" value={id} /> : null}
        {spec.fields.map(f => {
          const v = values?.[f.key] ?? ''
          const common = { name: f.key, defaultValue: v, required: f.required, className: 'login-input' }
          return (
            <label className="fl" key={f.key}>
              {f.label}{f.required ? ' *' : ''}
              {f.type === 'select' ? (
                <select {...common}>
                  {/* Keep an existing non-standard value selectable. */}
                  {v && !f.options?.includes(v) ? <option value={v}>{v}</option> : null}
                  {f.key !== 'status' ? <option value="">—</option> : null}
                  {f.options?.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : f.type === 'textarea' ? (
                <textarea {...common} rows={3} />
              ) : (
                <input {...common} type={f.type} step={f.type === 'number' ? 'any' : undefined} inputMode={f.type === 'number' ? 'decimal' : undefined} />
              )}
            </label>
          )
        })}
        {err ? <p className="login-error">{err}</p> : null}
        <div className="btnrow" style={{ marginTop: 14 }}>
          <button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : id ? 'Save changes' : `Add ${spec.noun}`}</button>
          <Link className="btn ghost" href={spec.href}>Cancel</Link>
        </div>
      </form>

      {id ? (
        <form action={archive} className="rec-archive"
          onSubmit={e => { if (!confirm(`Archive this ${spec.noun}? It will be hidden everywhere. The owner can restore it.`)) e.preventDefault() }}>
          <input type="hidden" name="_id" value={id} />
          <button className="btn ghost danger" type="submit" disabled={archiving}>{archiving ? 'Archiving…' : `🗄 Archive this ${spec.noun}`}</button>
        </form>
      ) : null}
    </>
  )
}
