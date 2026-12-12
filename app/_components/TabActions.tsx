import Link from 'next/link'

// The "+ Add" button and the "Saved ✓ / Archived" notice at the top of an editable tab.
export default function TabActions({ cat, noun, canEdit, flags }: {
  cat: string; noun: string; canEdit: boolean; flags?: { saved?: string; archived?: string }
}) {
  return (
    <>
      {flags?.saved ? <p className="notice ok">Saved ✓</p> : null}
      {flags?.archived ? <p className="notice">Archived. The owner can restore it from the Admin tab.</p> : null}
      {canEdit ? (
        <div className="tab-actions">
          <Link className="btn" href={`/records/new?cat=${cat}`}>＋ Add {noun}</Link>
        </div>
      ) : null}
    </>
  )
}

export const EditLink = ({ id }: { id: number }) => (
  <Link className="editlink" href={`/records/${id}`} aria-label="Edit">Edit</Link>
)
