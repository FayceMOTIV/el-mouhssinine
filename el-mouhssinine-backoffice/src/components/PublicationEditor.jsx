import { useEffect, useRef, useState } from 'react'
import { BellRing, Send } from 'lucide-react'
import { toast } from 'react-toastify'
import { Button, Modal } from './common'
import { addDocument, editPublication } from '../services/firebase'

function validate(topic, form) {
  if (topic === 'janaza' && !form.nomDefunt.trim()) return 'Le nom du défunt est requis.'
  if (topic !== 'janaza' && !form.titre.trim()) return 'Le titre est requis.'
  if (topic === 'announcements' && !form.contenu.trim()) return 'Le contenu est requis.'
  if (topic !== 'announcements' && !form.date) return 'La date est requise.'
}

const uncertain = 'Envoi non confirmé. Vérifiez l’historique avant de republier.'

export default function PublicationEditor({ original, topic, form, title, onClose, children }) {
  const [review, setReview] = useState(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const lock = useRef(false)
  const panel = useRef(null)

  // Un double appui sur le premier bouton ne doit pas confirmer la deuxième étape.
  useEffect(() => {
    if (!review) return
    const delay = setTimeout(() => setReady(true), 650)
    return () => clearTimeout(delay)
  }, [review])

  function changeStep(next) {
    setReady(false)
    setError('')
    setReview(next)
    requestAnimationFrame(() => {
      if (!panel.current) return
      panel.current.parentElement.scrollTop = next ? 0 : panel.current.scrollHeight
      panel.current.querySelector('[data-return]')?.focus({ preventScroll: true })
    })
  }
  function cancel() {
    if (!lock.current) review ? changeStep(null) : onClose()
  }

  async function submit(action) {
    if (lock.current || (action === 'republish' && !ready)) return
    const values = review?.values || form
    const problem = validate(topic, values)
    if (problem) return setError(problem)
    lock.current = true
    setBusy(action)
    setError('')
    try {
      if (!original) {
        const data = { ...values }
        if (data.date) data.date = new Date(data.date)
        if (topic === 'janaza') data.age = values.age ? Number(values.age) : null
        await addDocument(topic, data)
        toast.success(values.actif ? 'Publication créée.' : 'Fiche créée et masquée.')
      } else {
        const last = original.updatedAt
        const result = await editPublication({
          action, topic, id: original.id, form: values,
          revision: original.publicationRevision ?? 0,
          updated: last?.seconds == null ? null : last.seconds + ':' + last.nanoseconds,
          ...(review && { confirmation: review.notification }),
        })
        if (action === 'preview') {
          changeStep({ values, notification: result })
          return
        }
        if (result.status === 'saved') toast.success('Modifications enregistrées sans notification.')
        else if (result.status === 'accepted') toast.success('Fiche republiée. Notification acceptée par le service d’envoi.')
        else toast.warning('Fiche republiée. ' + uncertain, { autoClose: false })
      }
      onClose()
    } catch (err) {
      const expected = ['invalid-argument', 'permission-denied', 'aborted', 'failed-precondition', 'resource-exhausted', 'not-found']
      if (expected.includes(err.code?.replace('functions/', ''))) setError(err.message)
      else if (action === 'republish') setError(uncertain)
      else setError(action === 'preview' ? 'Aperçu indisponible. Aucun envoi.' : 'Enregistrement non confirmé. Vérifiez votre connexion.')
    } finally {
      lock.current = false
      setBusy('')
    }
  }

  return (
    <Modal isOpen onClose={cancel} title={review ? 'Confirmer la republication' : title}
      size={review ? 'md' : 'xl'} showClose={!busy} fitViewport>
      <div ref={panel}>
        {review ? (
          <>
            <p className="text-sm leading-6 text-white/80">
              Cette fiche sera visible dans l’application. Une nouvelle notification sera envoyée aux abonnés de cette rubrique.
            </p>
            <div className="mt-4 rounded-xl border border-secondary/30 bg-secondary/5 p-4 break-words">
              <p className="flex items-center gap-2 text-sm text-secondary"><BellRing size={16} /> Aperçu de la notification</p>
              <p className="mt-3 font-semibold text-white">{review.notification.title}</p>
              <p className="mt-1 whitespace-pre-line text-sm text-white/80">{review.notification.body}</p>
            </div>
            {review.values.date && review.values.date < new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date()) &&
              <p className="mt-3 text-sm text-amber-300">Cette date est passée. Vérifiez-la avant de confirmer.</p>}
            {original.notificationSent && <p className="mt-3 text-sm text-amber-300">Une notification a déjà été envoyée pour cette fiche.</p>}
            {['pending', 'unconfirmed'].includes(original.publicationStatus) &&
              <p className="mt-3 text-sm text-amber-300">{uncertain}</p>}
          </>
        ) : (
          <>
            <fieldset disabled={Boolean(busy)} className="min-w-0">{children}</fieldset>
            <p className="mt-4 text-sm leading-5 text-white/70">
              {original ? 'Enregistrer ne déclenche aucune notification. Republier rend la fiche visible et demande une confirmation.'
                : form.actif ? 'La création d’une fiche visible déclenche une notification.' : 'La fiche restera masquée, sans notification.'}
            </p>
          </>
        )}
        {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="ghost" data-return disabled={!!busy} onClick={cancel}>
            {review ? 'Retour à la fiche' : 'Annuler'}
          </Button>
          {!review && (
            <Button type="button" variant={original ? 'secondary' : 'primary'} disabled={!!busy}
              loading={busy === 'save'} onClick={() => submit('save')}>
              {original ? 'Enregistrer' : 'Créer'}
            </Button>
          )}
          {original && (review ? (
            <Button key="confirm" type="button" icon={Send} loading={busy === 'republish'}
              disabled={!ready || !!busy || !!error} onClick={() => submit('republish')}>Confirmer l’envoi</Button>
          ) : (
            <Button key="review" type="button" icon={BellRing} loading={busy === 'preview'}
              disabled={!!busy} onClick={() => submit('preview')}>Republier et notifier</Button>
          ))}
        </div>
      </div>
    </Modal>
  )
}
