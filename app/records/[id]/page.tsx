import { notFound } from 'next/navigation'
import { requirePage } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { FORMS, fieldValue } from '@/lib/fields'
import { tabForCategory } from '@/lib/perms'
import RecordForm from '@/app/_components/RecordForm'

export const dynamic = 'force-dynamic'

// /records/123 — edit (or archive) one entry. Needs EDIT on the tab that owns it.
export default async function EditRecord({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { data: rec } = await supabase.from('records').select('*').eq('id', Number(id)).maybeSingle()
  const spec = rec ? FORMS[rec.category] : null
  const tab = tabForCategory(rec?.category)
  if (!rec || !spec || !tab || rec.archived_at) notFound()
  await requirePage(tab, 'edit')

  const values = Object.fromEntries(spec.fields.map(f => [f.key, fieldValue(rec, f)]))
  const changed = rec.updated_by
    ? `Last changed by ${rec.updated_by} · ${new Date(rec.updated_at).toLocaleString('en-MY')}`
    : `Added ${new Date(rec.created_at).toLocaleString('en-MY')}`

  return (
    <>
      <h1 className="ph">Edit {spec.noun}</h1>
      <p className="cap">{changed}</p>
      <div className="card-pad"><RecordForm spec={spec} id={rec.id} values={values} /></div>
    </>
  )
}
