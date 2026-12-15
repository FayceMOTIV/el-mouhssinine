import { useState, useEffect, useMemo } from 'react'
import PublicationEditor from '../components/PublicationEditor'
import { toast } from 'react-toastify'
import { Heart, Plus, Pencil, Trash2, Calendar, Search } from 'lucide-react'
import {
  Card,
  Button,
  Table,
  ConfirmModal,
  Input,
  Textarea,
  Select,
  Toggle,
  Badge,
  Loading,
  EmptyState,
  AIWriteButton
} from '../components/common'
import {
  subscribeToJanazas,
  deleteDocument
} from '../services/firebase'
import { JanazaGenre, SalatOptions, defaultJanazaPhrase } from '../types'
import { parisDay, publicationDateLabel, publicationStatus } from '../utils/publicationDates'

const defaultJanaza = {
  nomDefunt: '',
  prenomDefunt: '',
  genre: JanazaGenre.HOMME,
  age: '',
  date: '',
  heurePriere: '',
  salatApres: '',
  lieu: '',
  adresseCimetiere: '',
  phraseAr: defaultJanazaPhrase.ar,
  phraseFr: defaultJanazaPhrase.fr,
  actif: true
}

const genreOptions = [
  { value: JanazaGenre.HOMME, label: 'Homme' },
  { value: JanazaGenre.FEMME, label: 'Femme' },
  { value: JanazaGenre.ENFANT, label: 'Enfant' }
]

const salatOptions = [
  { value: SalatOptions.FAJR, label: 'Après Fajr' },
  { value: SalatOptions.DHUHR, label: 'Après Dhuhr' },
  { value: SalatOptions.ASR, label: 'Après Asr' },
  { value: SalatOptions.MAGHRIB, label: 'Après Maghrib' },
  { value: SalatOptions.ISHA, label: 'Après Isha' },
  { value: SalatOptions.JUMUA, label: 'Après Jumu\'a' }
]

export default function Janaza() {
  const [janazas, setJanazas] = useState([])
  const [loading, setLoading] = useState(true)
  const [modalOpen, setModalOpen] = useState(false)
  const [deleteModal, setDeleteModal] = useState({ open: false, janaza: null })
  const [editingJanaza, setEditingJanaza] = useState(null)
  const [formData, setFormData] = useState(defaultJanaza)
  const [searchQuery, setSearchQuery] = useState('')

  // Filtrer les janazas par recherche
  const filteredJanazas = useMemo(() => {
    if (!searchQuery) return janazas
    const query = searchQuery.toLowerCase()
    return janazas.filter(j =>
      j.nomDefunt?.toLowerCase().includes(query) ||
      j.lieu?.toLowerCase().includes(query)
    )
  }, [janazas, searchQuery])

  const janazasAVenir = filteredJanazas.filter(j => !publicationStatus(j).past)
  const janazasPassees = filteredJanazas.filter(j => publicationStatus(j).past)

  useEffect(() => {
    const unsubscribe = subscribeToJanazas((data) => {
      setJanazas(data)
      setLoading(false)
    })
    return () => unsubscribe()
  }, [])

  const handleOpenModal = (janaza = null) => {
    if (janaza) {
      setEditingJanaza(janaza)
      const formattedDate = parisDay(janaza.date)
      setFormData({
        nomDefunt: janaza.nomDefunt || '',
        prenomDefunt: janaza.prenomDefunt || '',
        genre: janaza.genre || '',
        age: janaza.age ?? '',
        date: formattedDate,
        heurePriere: janaza.heurePriere || '',
        salatApres: salatOptions.some(option => option.value === janaza.salatApres) ? janaza.salatApres : '',
        lieu: janaza.lieu || '',
        adresseCimetiere: janaza.adresseCimetiere || '',
        phraseAr: janaza.phraseAr || defaultJanazaPhrase.ar,
        phraseFr: janaza.phraseFr || defaultJanazaPhrase.fr,
        actif: janaza.actif !== false
      })
    } else {
      setEditingJanaza(null)
      setFormData(defaultJanaza)
    }
    setModalOpen(true)
  }

  const handleCloseModal = () => {
    setModalOpen(false)
    setEditingJanaza(null)
    setFormData(defaultJanaza)
  }

  const handleDelete = async () => {
    if (!deleteModal.janaza) return

    try {
      await deleteDocument('janaza', deleteModal.janaza.id)
      toast.success('Janaza supprimée')
      setDeleteModal({ open: false, janaza: null })
    } catch (err) {
      console.error('Error deleting janaza:', err)
      toast.error('Erreur lors de la suppression')
    }
  }

  const columns = [
    {
      key: 'nomDefunt',
      label: 'Défunt(e)',
      render: (row) => (
        <div>
          <p className="font-medium text-white">
            {row.prenomDefunt ? `${row.prenomDefunt} ${row.nomDefunt}` : row.nomDefunt}
          </p>
          <p className="text-sm text-white/50">
            {genreOptions.find(option => option.value === row.genre)?.label || '—'}
            {row.age != null && row.age !== '' && ` - ${row.age} ans`}
          </p>
        </div>
      )
    },
    {
      key: 'date',
      label: 'Date & Heure',
      render: (row) => {
        if (!row.date) return <span className="text-white/50">-</span>
        try {
          const date = row.date?.toDate?.() || new Date(row.date)
          if (isNaN(date.getTime())) return <span className="text-white/50">-</span>
          return (
            <div>
              <p className="text-white flex items-center gap-1">
                <Calendar className="w-3 h-3" />
                {publicationDateLabel(date)}
              </p>
              <p className="text-sm text-white/50">
                {row.salatApres ? salatOptions.find(s => s.value === row.salatApres)?.label : ''}
                {row.heurePriere && ` à ${row.heurePriere}`}
              </p>
            </div>
          )
        } catch (e) {
          return <span className="text-white/50">-</span>
        }
      }
    },
    {
      key: 'lieu',
      label: 'Lieu',
      render: (row) => (
        <div>
          <span className="text-white/70">{row.lieu || '—'}</span>
          {row.adresseCimetiere && (
            <p className="text-sm text-white/50">Cimetière : {row.adresseCimetiere}</p>
          )}
        </div>
      )
    },
    {
      key: 'actif',
      label: 'Statut',
      render: (row) => (
        <Badge variant={row.actif ? 'success' : 'default'}>
          {row.actif ? 'Affiché' : 'Masqué'}
        </Badge>
      )
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (row) => (
        <div className="flex items-center gap-2">
          <button
            onClick={() => handleOpenModal(row)}
            className="p-2 hover:bg-white/10 rounded-lg transition-colors"
            title="Modifier"
          >
            <Pencil className="w-4 h-4 text-white/50" />
          </button>
          <button
            onClick={() => setDeleteModal({ open: true, janaza: row })}
            className="p-2 hover:bg-red-500/10 rounded-lg transition-colors"
            title="Supprimer"
          >
            <Trash2 className="w-4 h-4 text-red-400" />
          </button>
        </div>
      )
    }
  ]

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loading size="lg" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap justify-between items-center gap-4">
        <div className="flex items-center gap-4">
          {/* Barre de recherche */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/30" />
            <input
              type="text"
              placeholder="Rechercher..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-48 bg-white/5 border border-white/10 rounded-lg py-2 pl-10 pr-4 text-white placeholder-white/30 focus:outline-none focus:border-secondary text-sm"
            />
          </div>
          <p className="text-white/50">
            {filteredJanazas.length} salat janaza
            {searchQuery && ` sur ${janazas.length}`}
          </p>
        </div>
        <Button onClick={() => handleOpenModal()}>
          <Plus className="w-4 h-4 mr-2" />
          Nouvelle janaza
        </Button>
      </div>

      {/* Condoleances Banner */}
      <Card className="bg-primary/20 border-primary/30">
        <div className="text-center">
          <p className="text-secondary text-xl mb-2" style={{ fontFamily: 'serif' }}>
            {defaultJanazaPhrase.ar}
          </p>
          <p className="text-white/70 italic">{defaultJanazaPhrase.fr}</p>
        </div>
      </Card>

      {/* Table */}
      {janazas.length === 0 ? (
        <EmptyState
          icon={Heart}
          title="Aucune salat janaza"
          description="Ajoutez une annonce de salat janaza."
          action={() => handleOpenModal()}
          actionLabel="Ajouter une janaza"
        />
      ) : filteredJanazas.length === 0 ? (
        <Card>
          <p className="text-center text-white/50 py-8">Aucun résultat pour "{searchQuery}"</p>
        </Card>
      ) : (
        <>
          {/* Janazas à venir */}
          {janazasAVenir.length > 0 && (
            <div>
              <h3 className="text-white font-semibold mb-3 flex items-center gap-2">
                <span className="w-2 h-2 bg-green-400 rounded-full" />
                À venir ({janazasAVenir.length})
              </h3>
              <Card>
                <Table columns={columns} data={janazasAVenir} />
              </Card>
            </div>
          )}

          {/* Janazas passées */}
          {janazasPassees.length > 0 && (
            <div>
              <h3 className="text-white/50 font-semibold mb-3 flex items-center gap-2">
                <span className="w-2 h-2 bg-white/30 rounded-full" />
                Passées ({janazasPassees.length})
              </h3>
              <Card className="opacity-70">
                <Table columns={columns} data={janazasPassees} />
              </Card>
            </div>
          )}
        </>
      )}

      {/* Create/Edit Modal */}
      {modalOpen && <PublicationEditor
        topic="janaza"
        original={editingJanaza}
        form={formData}
        onClose={handleCloseModal}
        title={editingJanaza ? 'Modifier la janaza' : 'Nouvelle janaza'}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Nom du défunt"
              value={formData.nomDefunt}
              onChange={(e) => setFormData({ ...formData, nomDefunt: e.target.value })}
              placeholder="Ex: Ben Ali"
              required
            />
            <Input
              label="Prénom du défunt (optionnel)"
              value={formData.prenomDefunt}
              onChange={(e) => setFormData({ ...formData, prenomDefunt: e.target.value })}
              placeholder="Ex: Mohamed"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Select
              label="Genre" placeholder="Non précisé"
              value={formData.genre}
              onChange={(e) => setFormData({ ...formData, genre: e.target.value })}
              options={genreOptions}
            />
            <Input
              label="Âge (optionnel)"
              type="number"
              value={formData.age}
              onChange={(e) => setFormData({ ...formData, age: e.target.value })}
              placeholder="Ex: 75"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Date"
              type="date"
              value={formData.date}
              onChange={(e) => setFormData({ ...formData, date: e.target.value })}
              required
            />
            <Select
              label="Après quelle prière"
              placeholder="Choisir une prière ou saisir une heure"
              value={formData.salatApres}
              onChange={(e) => setFormData({ ...formData, salatApres: e.target.value })}
              options={salatOptions}
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Heure précise (si connue)"
              type="time"
              value={formData.heurePriere}
              onChange={(e) => setFormData({ ...formData, heurePriere: e.target.value })}
            />
            <Input
              label="Lieu de prière"
              value={formData.lieu}
              onChange={(e) => setFormData({ ...formData, lieu: e.target.value })}
              placeholder="Ex: Mosquée El Mohsinine"
            />
          </div>
          <Input
            label="Adresse du cimetière (optionnel)"
            value={formData.adresseCimetiere}
            onChange={(e) => setFormData({ ...formData, adresseCimetiere: e.target.value })}
            placeholder="Ex: Cimetière musulman de Strasbourg"
          />
          <div className="relative">
            <div className="flex items-center justify-between mb-1">
              <label className="block text-sm font-medium text-white">Phrase en arabe</label>
              <AIWriteButton
                type="janaza"
                field="contenu"
                existingContent={formData.phraseAr}
                onGenerated={(content) => setFormData({ ...formData, phraseAr: content })}
              />
            </div>
            <Textarea
              value={formData.phraseAr}
              onChange={(e) => setFormData({ ...formData, phraseAr: e.target.value })}
              className="text-right"
              dir="rtl"
            />
          </div>
          <div className="relative">
            <div className="flex items-center justify-between mb-1">
              <label className="block text-sm font-medium text-white">Phrase en français</label>
              <AIWriteButton
                type="janaza"
                field="contenu"
                existingContent={formData.phraseFr}
                onGenerated={(content) => setFormData({ ...formData, phraseFr: content })}
              />
            </div>
            <Textarea
              value={formData.phraseFr}
              onChange={(e) => setFormData({ ...formData, phraseFr: e.target.value })}
            />
          </div>
          <Toggle
            label="Afficher sur l'application"
            checked={formData.actif}
            onChange={(checked) => setFormData({ ...formData, actif: checked })}
          />
        </div>
      </PublicationEditor>}

      {/* Delete Confirmation */}
      <ConfirmModal
        isOpen={deleteModal.open}
        onClose={() => setDeleteModal({ open: false, janaza: null })}
        onConfirm={handleDelete}
        title="Supprimer la janaza"
        message={`Êtes-vous sûr de vouloir supprimer l'annonce pour "${deleteModal.janaza?.nomDefunt}" ?`}
        confirmText="Supprimer"
        danger
      />
    </div>
  )
}
