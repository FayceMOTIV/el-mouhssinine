// Ne jamais réécrire les anciennes notifications pour les rendre visibles.
export const dateFields = ['createdAt', 'sentAt', 'envoyeeA']

export function notificationJournal(groups) {
  const unique = new Map()
  for (const group of groups) {
    for (const row of group) {
      const createdAt = row.createdAt ?? row.sentAt ?? row.envoyeeA
      const time = createdAt?.toMillis?.() ?? new Date(createdAt).getTime()
      if (!Number.isFinite(time)) continue
      const status = row.status || row.statut ||
        (row.messageId || row.success === true ? 'success' : row.success === false ? 'error' : 'Non confirmé')
      unique.set(row.id, { ...row, createdAt, time, status })
    }
  }
  return [...unique.values()].sort((a, b) => b.time - a.time).slice(0, 50)
}
