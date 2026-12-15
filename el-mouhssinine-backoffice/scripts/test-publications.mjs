// Exécuter avec node --test scripts/test-publications.mjs. Aucun compte de test requis.
// Les écrans React réels sont compilés sans les modules Firebase et IA. Réseau bloqué.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { build } from 'vite'
import { buildEditPublication } from '../../functions/editPublication.js'

let browser, js, css
const services = `
  const subscribe = callback => {
    callback([{id: 'item', notificationSent: true, actif: false, titre: 'Titre exemple',
      contenu: 'Contenu exemple', date: '2099-01-05', lieu: 'Exemple', nomDefunt: 'EXEMPLE', age: 0}])
    return () => {}
  }
  export const subscribeToAnnonces = subscribe, subscribeToEvenements = subscribe, subscribeToJanazas = subscribe
  export const editPublication = input => window.testEdit(input)
  export const addDocument = (topic, fields) => window.testCreate(topic, fields)
  export const deleteDocument = () => { throw Error('suppression interdite') }
  export const updateDocument = deleteDocument, sendNotification = deleteDocument, generateContent = deleteDocument
`
before(async () => {
  const bundle = await build({
    logLevel: 'error',
    plugins: [{
      name: 'publications-isolees', enforce: 'pre',
      resolveId(id) {
        if (id === 'test-entry.jsx') return '\0test-entry.jsx'
        if (/services\/(firebase|openai)$/.test(id)) return '\0isolated'
      },
      load(id) {
        if (id === '\0isolated') return services
        if (id === '\0test-entry.jsx') return `
          import React from 'react'
          import ReactDOM from 'react-dom/client'
          import { ToastContainer } from 'react-toastify'
          import Annonces from '/src/pages/Annonces.jsx'
          import Evenements from '/src/pages/Evenements.jsx'
          import Janaza from '/src/pages/Janaza.jsx'
          import '/src/index.css'
          const Screen = {Annonces, Evenements, Janaza}[window.screenName]
          window.renderScreen = () => ReactDOM.createRoot(document.getElementById('root')).render(
            React.createElement(React.Fragment, null, React.createElement(Screen), React.createElement(ToastContainer)))
        `
      },
    }],
    build: { write: false, rollupOptions: { input: 'test-entry.jsx' } },
  })
  js = bundle.output.find(file => file.type === 'chunk').code
  css = bundle.output.find(file => file.fileName.endsWith('.css')).source
  assert.ok(!js.includes('firestore.googleapis.com'))
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
})
after(async () => { await browser?.close() })

for (const width of [360, 1366]) {
  for (const [screen, topic, createLabel] of [
    ['Annonces', 'announcements', 'Nouvelle annonce'],
    ['Evenements', 'events', 'Nouvel événement'],
    ['Janaza', 'janaza', 'Nouvelle janaza'],
  ]) test(screen + ' ' + width + ' px', async t => {
    const page = await browser.newPage({ timezoneId: width === 360 ? 'America/Toronto' : 'Europe/Paris', viewport: { width, height: width === 360 ? 740 : 850 }, offline: true })
    t.after(() => page.close())
    page.setDefaultTimeout(10000)
    const calls = [], errors = [], creates = []
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/*', route => { errors.push(route.request().url()); return route.abort() })
    const preview = buildEditPublication({ isAdmin: () => true })
    await page.exposeFunction('testEdit', async input => {
      calls.push(input)
      if (input.action === 'preview') return preview(input, { auth: { uid: 'demo' } })
      if (input.action === 'republish') {
        await new Promise(resolve => setTimeout(resolve, 120))
        return { status: 'accepted' }
      }
      return { status: 'saved' }
    })
    await page.exposeFunction('testCreate', (name, data) => creates.push({ name, data }))
    await page.setContent('<div id="root"></div>')
    await page.addStyleTag({ content: css })
    await page.addScriptTag({ type: 'module', content: 'window.screenName = "' + screen + '";\n' + js + '\nwindow.renderScreen()' })
    const button = name => page.getByRole('button', { name, exact: true })
    const edit = () => page.locator('[title="Modifier"]:visible').click()
    const dialog = page.getByRole('dialog')
    const field = dialog.locator('input').first()
    const check = async name => {
      const b = button(name)
      await b.scrollIntoViewIfNeeded()
      const box = await b.boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= page.viewportSize().height)
    }
    await edit()
    assert.equal(await page.locator('[title="Envoyer une notification"], [title="Notification déjà envoyée"]').count(), 0)
    await check('Enregistrer')
    await check('Republier et notifier')
    await field.fill('')
    await button('Republier et notifier').click()
    await dialog.getByRole('alert').waitFor()
    assert.equal(calls.length, 0)
    await field.fill('Correction')
    await dialog.locator('label').filter({ has: page.locator('[type="checkbox"]') }).click()
    await button('Enregistrer').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(calls.map(x => x.action), ['save'])
    assert.equal(calls[0].form.actif, true)
    await edit()
    await field.fill('Exemple corrigé')
    if (topic === 'janaza') {
      assert.equal(await dialog.locator('input[type="number"]').inputValue(), '0')
      assert.equal(await dialog.locator('select').last().inputValue(), '')
      await button('Republier et notifier').click()
      await dialog.getByText('Choisissez une prière', { exact: false }).waitFor()
      assert.equal(calls.length, 1)
      await dialog.locator('select').last().selectOption('apres_asr')
    }
    // Observer au montage, avant les mesures de mise en page parfois plus longues que le délai.
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        const confirm = [...document.querySelectorAll('button')].find(b => b.textContent === 'Confirmer l’envoi')
        if (confirm) {
          window.confirmInitiallyDisabled = confirm.disabled
          observer.disconnect()
        }
      })
      observer.observe(document.body, { childList: true, subtree: true })
    })
    await button('Republier et notifier').click()
    await check('Confirmer l’envoi')
    assert.equal(await page.evaluate(() => window.confirmInitiallyDisabled), true)
    await dialog.getByText('Exemple corrigé', { exact: false }).first().waitFor()
    await button('Retour à la fiche').click()
    assert.equal(await field.inputValue(), 'Exemple corrigé')
    await button('Republier et notifier').click()
    await check('Confirmer l’envoi')
    await page.keyboard.press('Escape')
    await button('Enregistrer').waitFor()
    assert.deepEqual(calls.map(x => x.action), ['save', 'preview', 'preview'])
    await field.fill('Version finale')
    await button('Republier et notifier').click()
    await button('Confirmer l’envoi').dblclick({ delay: 10 })
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(calls.filter(x => x.action === 'republish').length, 1)
    assert.equal(calls.at(-1).topic, topic)
    assert.equal(calls.at(-1).form.actif, false)
    assert.match(calls.at(-1).confirmation.title, /Version finale/)
    await button(createLabel).click()
    assert.equal(await button('Republier et notifier').count(), 0)
    await field.fill('Fiche fictive')
    if (topic === 'announcements') await dialog.locator('textarea').first().fill('Contenu fictif')
    else await dialog.locator('[type="date"]').fill('2099-01-05')
    if (topic === 'janaza') await dialog.locator('[type="time"]').fill('13:30')
    if (topic === 'events') await dialog.locator('[type="date"]').fill('2000-01-01')
    await button('Créer').click()
    await check('Confirmer l’envoi')
    assert.equal(creates.length, 0)
    if (topic === 'events') {
      await page.waitForTimeout(750)
      assert.ok(await button('Confirmer l’envoi').isDisabled())
      await dialog.locator('input[type="checkbox"]').check()
    }
    await button('Confirmer l’envoi').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(creates.length, 1)
    assert.equal(creates[0].name, topic)
    assert.equal(creates[0].data.actif, true)
    assert.deepEqual(errors, [])
  })
}

test('Historique ancien, manuel et récent, un seul exemplaire par envoi', async () => {
  const { notificationJournal } = await import('../src/utils/notificationJournal.js')
  const old = Array.from({ length: 7 }, (_, i) => ({ id: 'old' + i, envoyeeA: new Date(i + 1), messageId: 'legacy' + i }))
  const recent = { id: 'new', createdAt: new Date(20), sentAt: new Date(20), success: true }
  const manual = { id: 'manual', sentAt: new Date(15), success: true }
  const entries = notificationJournal([[recent], [recent, manual], old])
  assert.equal(entries.length, 9)
  assert.equal(entries[0].id, 'new')
  assert.equal(entries[1].id, 'manual')
  assert.equal(entries.filter(x => x.status === 'success').length, 9)
})
test('Événement du soir à Paris, matin, soir et sans heure', async () => {
  const { publicationStatus } = await import('../src/utils/publicationDates.js')
  const row = { date: '2026-12-15', heure: '19:30' }
  assert.equal(publicationStatus(row, new Date('2026-12-15T09:00:00Z')).label, 'Aujourd’hui')
  assert.equal(publicationStatus(row, new Date('2026-12-15T18:31:00Z')).label, 'Passé')
  assert.equal(publicationStatus({ date: row.date }, new Date('2026-12-14T23:10:00Z')).label, 'Aujourd’hui')
})

test('Date affichée à Paris même depuis un autre pays, valeur nulle préservée', async () => {
  const { parisDay, publicationDateLabel } = await import('../src/utils/publicationDates.js')
  assert.equal(parisDay(null), '')
  assert.equal(parisDay(new Date('2026-12-14T23:00:00Z')), '2026-12-15')
  assert.match(publicationDateLabel(new Date('2026-12-14T23:00:00Z')), /15 décembre 2026/)
})
