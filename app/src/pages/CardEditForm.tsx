import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { VISIBILITY_LABELS, type Card, type CardRevision, type Visibility } from '../types';
import { useAuth } from '../context/auth';
import type { CardOutletContext } from './CardPage';

const CONFLICT_MESSAGE =
  "Quelqu'un a modifié cette carte pendant votre édition : vos changements n'ont pas été enregistrés. " +
  "Ils sont toujours dans le formulaire ; enregistrez à nouveau pour remplacer l'autre version " +
  "(elle restera disponible dans l'historique).";

export default function CardEditForm() {
  const { card, setCard, onDeleteCard, deletingCard, canDelete, canChangeVisibility } =
    useOutletContext<CardOutletContext>();
  const { user } = useAuth();

  const [title, setTitle] = useState(card.title);
  const [lang, setLang] = useState(card.lang);
  const [visibility, setVisibility] = useState<Visibility>(card.visibility);
  const [content, setContent] = useState(card.content);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [revisions, setRevisions] = useState<CardRevision[]>([]);
  const [revisionsLoading, setRevisionsLoading] = useState(true);
  const [revisionsError, setRevisionsError] = useState<string | null>(null);

  const fetchRevisions = useCallback(
    () =>
      supabase.from('card_revisions').select('*').eq('card_id', card.id).order('edited_at', { ascending: false }),
    [card.id],
  );

  useEffect(() => {
    let cancelled = false;
    async function loadRevisions() {
      setRevisionsLoading(true);
      setRevisionsError(null);
      const { data, error } = await fetchRevisions();
      if (cancelled) return;
      // Un historique illisible n'est pas un historique vide : on le dit,
      // sinon l'écran affirme qu'aucune modification n'a été archivée.
      if (error) setRevisionsError(error.message);
      else setRevisions(data ?? []);
      setRevisionsLoading(false);
    }
    loadRevisions();
    return () => {
      cancelled = true;
    };
  }, [fetchRevisions]);

  async function refreshRevisions() {
    const { data, error } = await fetchRevisions();
    if (error) setRevisionsError(error.message);
    else {
      setRevisionsError(null);
      setRevisions(data ?? []);
    }
  }

  // Écrit la carte seulement si personne ne l'a modifiée depuis qu'on l'a
  // chargée : `updated_at` n'est touché que par une modification éditoriale
  // (migration 0008), il sert de numéro de version. Zéro ligne modifiée =
  // conflit : on recharge la version courante sans toucher au formulaire.
  async function writeCard(changes: Partial<Pick<Card, 'title' | 'lang' | 'visibility' | 'content'>>) {
    const { data, error } = await supabase
      .from('cards')
      .update(changes)
      .eq('id', card.id)
      .eq('updated_at', card.updated_at)
      .select('*')
      .maybeSingle();
    if (error) return { ok: false as const, message: error.message };
    if (data) {
      setCard(data as Card);
      return { ok: true as const };
    }
    const { data: latest } = await supabase.from('cards').select('*').eq('id', card.id).maybeSingle();
    if (!latest) return { ok: false as const, message: "Cette carte n'est plus accessible." };
    setCard(latest as Card);
    await refreshRevisions();
    return { ok: false as const, message: CONFLICT_MESSAGE };
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const result = await writeCard({
        title,
        lang,
        content,
        // Une visibilité inchangée n'est pas envoyée : la base réserve ce
        // champ au propriétaire et à la modération.
        ...(visibility !== card.visibility ? { visibility } : {}),
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setSaved(true);
      await refreshRevisions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur réseau.');
    } finally {
      setSaving(false);
    }
  }

  async function restoreRevision(rev: CardRevision) {
    if (!window.confirm('Remplacer la version actuelle par cette version archivée ? La version actuelle restera dans l\'historique.')) {
      return;
    }
    // Les révisions antérieures à la migration 0008 n'ont ni titre ni langue :
    // on garde alors ceux de la carte.
    const restored = {
      content: rev.content,
      title: rev.title ?? card.title,
      lang: rev.lang ?? card.lang,
    };
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const result = await writeCard(restored);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setContent(restored.content);
      setTitle(restored.title);
      setLang(restored.lang);
      setSaved(true);
      await refreshRevisions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur réseau.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Supprimer la carte « ${card.title} » ? Un manager pourra la restaurer.`)) return;
    setError(null);
    const failure = await onDeleteCard();
    if (failure) setError(failure);
  }

  function revisionAuthor(rev: CardRevision) {
    if (!rev.edited_by) return 'administration';
    if (rev.edited_by === user?.id) return 'vous';
    if (rev.edited_by === card.owner_id) return 'le propriétaire';
    return 'un autre membre';
  }

  const canEdit = !!user;
  const placeholder =
    card.type === 'association'
      ? '13|Bouches-du-Rhône\n06|Alpes-Maritimes'
      : 'Maître Corbeau, sur un arbre perché,\nTenait en son bec un fromage.';

  return (
    <div>
      <form className="panel" onSubmit={handleSubmit}>
        <label htmlFor="title">Titre</label>
        <input
          id="title"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          disabled={!canEdit}
        />

        <div className="field-row">
          <div>
            <label htmlFor="type">Type</label>
            <select id="type" value={card.type} disabled>
              <option value="association">Association</option>
              <option value="recitation">Récitation</option>
            </select>
          </div>
          <div>
            <label htmlFor="lang">Langue</label>
            <input id="lang" value={lang} onChange={(e) => setLang(e.target.value)} disabled={!canEdit} />
          </div>
          <div>
            <label htmlFor="visibility">Visibilité</label>
            <select
              id="visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as Visibility)}
              disabled={!canEdit || !canChangeVisibility}
              title={canChangeVisibility ? undefined : 'Seul le propriétaire peut changer la visibilité'}
            >
              {(Object.keys(VISIBILITY_LABELS) as Visibility[]).map((v) => (
                <option key={v} value={v}>
                  {VISIBILITY_LABELS[v]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label htmlFor="content">
          Contenu {card.type === 'association' ? '(indice|réponse par ligne)' : '(une phrase par ligne)'}
        </label>
        <textarea
          id="content"
          rows={12}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder={placeholder}
          disabled={!canEdit}
        />

        {!canEdit && <p className="hint">Connectez-vous pour éditer cette carte.</p>}
        {error && <p className="error">{error}</p>}
        {saved && <p className="hint">Modifications enregistrées.</p>}

        {canEdit && (
          <div className="form-actions">
            <button type="submit" disabled={saving}>
              {saving ? 'Enregistrement…' : 'Enregistrer'}
            </button>
            {canDelete && card.status !== 'deleted' && (
              <button
                type="button"
                className="icon-button-danger"
                onClick={handleDelete}
                disabled={deletingCard}
                aria-label="Supprimer la carte"
                title="Supprimer la carte"
              >
                🗑️
              </button>
            )}
          </div>
        )}
      </form>

      <div className="panel">
        <h3>Historique</h3>
        {revisionsLoading && <p>Chargement…</p>}
        {revisionsError && <p className="error">{revisionsError}</p>}
        {!revisionsLoading && !revisionsError && revisions.length === 0 && (
          <p>Aucune modification archivée pour l'instant.</p>
        )}
        <ul className="revision-list">
          {revisions.map((rev) => (
            <li key={rev.id}>
              <details className="revision-details">
                <summary>
                  {new Date(rev.edited_at).toLocaleString('fr-FR')} — par {revisionAuthor(rev)}
                </summary>
                {rev.title !== null && (
                  <p className="hint">
                    Titre : <strong>{rev.title}</strong>
                    {rev.lang !== null && <> · langue : {rev.lang}</>}
                  </p>
                )}
                <pre className="revision-content">{rev.content || '(vide)'}</pre>
              </details>
              <button type="button" onClick={() => restoreRevision(rev)} disabled={!canEdit || saving}>
                Restaurer
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
