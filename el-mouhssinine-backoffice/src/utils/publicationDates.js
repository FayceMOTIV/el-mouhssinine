const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' })
const clock = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })

const fullDate = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'full' })
export const publicationDateLabel = date => fullDate.format(date)

export function parisDay(value) {
  if (!value) return ''
  const date = value.toDate?.() || new Date(value)
  return Number.isNaN(date.getTime()) ? '' : day.format(date)
}

export function publicationStatus(row, now = new Date()) {
  const date = parisDay(row.date)
  if (!date) return { label: 'Date à préciser', variant: 'default' }
  const today = parisDay(now)
  const time = row.heurePriere || row.heure
  if (date < today || (date === today && time && time < clock.format(now))) {
    return { label: 'Passé', variant: 'default', past: true }
  }
  if (date > today) return { label: 'À venir', variant: 'success' }
  return { label: 'Aujourd’hui', variant: 'warning' }
}
