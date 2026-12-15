import { useEffect, useRef, useState } from 'react'
import { BellRing, Send } from 'lucide-react'
import { toast } from 'react-toastify'
import { Button, Modal } from './common'
import { addDocument, editPublication } from '../services/firebase'
import { publicationStatus } from '../utils/publicationDates'

function validate(topic, form, sending) {
  if (sending && topic === 'janaza' && !form.heurePriere && !form.salatApres) {
    return 'Choisissez une prière ou précisez une heure avant la diffusion.'
  }
  if (topic === 'janaza' && !form.nomDefunt.trim()) return 'Le nom du défunt est requis.'
  if (topic !== 'janaza' && !form.titre.trim()) return 'Le titre est requis.'
  if (topic === 'announcements' && !form.contenu.trim()) return 'Le contenu est requis.'
  if (topic !== 'announcements' && !form.date) return 'La date est requise.'
}

const uncertain = 'Envoi non confirmé. Ne renvoyez pas le message avant vérification.'

export default function PublicationEditor({ original, topic, form, title, onClose, children }) {
  const [review, setReview] = useState(null)
  const uncertainDelivery = ['pending', 'unconfirmed'].includes(original?.publicationStatus)
  const [verified, setVerified] = useState(false)
  const [confirmedPast, setConfirmedPast] = useState(false)
  const past = review && publicationStatus(review.values).past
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
    setConfirmedPast(false)
    setVerified(false)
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
    if (!original && action === 'save' && values.actif) action = 'preview'
    const problem = validate(topic, values, action !== 'save')
    if (action === 'republish' && uncertainDelivery && !verified) return
    if (action === 'republish' && publicationStatus(values).past && !confirmedPast) {
      return setError('La date est passée. Revenez à la fiche pour la vérifier.')
    }
    if (problem) return setError(problem)
    lock.current = true
    setBusy(action)
    setError('')
    try {
      if (!original && action !== 'preview') {
        const data = { ...values, ...(confirmedPast && { confirmedPastDate: true }) }
        if (data.date) data.date = new Date(data.date)
        if (topic === 'janaza') data.age = values.age === '' ? null : Number(values.age)
        await addDocument(topic, data)
        toast.success(values.actif ? 'Publication créée. Vérifiez le suivi de l’envoi dans l’historique.' : 'Fiche créée et masquée.')
      } else {
        const last = original?.updatedAt
        const result = await editPublication({
          action, topic, id: original?.id || 'new', form: values,
          revision: original?.publicationRevision ?? 0,
          updated: last?.seconds == null ? null : last.seconds + ':' + last.nanoseconds,
          ...(review && { confirmation: review.notification, confirmedPastDate: confirmedPast, confirmedUncertain: verified }),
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
    <Modal isOpen onClose={cancel} title={review ? (original ? 'Confirmer la republication' : 'Confirmer la création') : title}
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
            {past && (
              <label className="mt-4 flex gap-2 text-sm text-amber-300">
                <input type="checkbox" checked={confirmedPast} onChange={event => setConfirmedPast(event.target.checked)} />
                La date ou l’heure est passée. Je confirme avoir vérifié cet horaire.
              </label>
            )}
            {original?.notificationSent && <p className="mt-3 text-sm text-amber-300">Une notification a déjà été envoyée pour cette fiche.</p>}
            {uncertainDelivery && (
              <label className="mt-4 flex gap-2 text-sm text-amber-300">
                <input type="checkbox" checked={verified} onChange={event => setVerified(event.target.checked)} />
                L’envoi précédent est incertain. J’ai vérifié l’historique et je confirme une nouvelle diffusion.
              </label>
            )}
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
          {(original || review) && (review ? (
            <Button key="confirm" type="button" icon={Send} loading={busy === 'republish'}
              disabled={!ready || !!busy || !!error || (past && !confirmedPast) || (uncertainDelivery && !verified)} onClick={() => submit('republish')}>Confirmer l’envoi</Button>
          ) : (
            <Button key="review" type="button" icon={BellRing} loading={busy === 'preview'}
              disabled={!!busy} onClick={() => submit('preview')}>Republier et notifier</Button>
          ))}
        </div>
      </div>
    </Modal>
  )
}
