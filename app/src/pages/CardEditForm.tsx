import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useOutletContext } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import type { Card, CardRevision, Visibility } from '../types';
import { useAuth } from '../context/auth';
import type { CardOutletContext } from './CardPage';
import AppBar from '../components/AppBar';
import CardFields from '../components/CardFields';
import { ConfirmSheet } from '../components/Sheet';
import { toast } from '../lib/toast';
import { IconHistory } from '../components/Icons';

const CONFLICT_MESSAGE =
  "Quelqu'un a modifié cette carte pendant votre édition : vos changements n'ont pas été enregistrés. " +
  "Ils sont toujours dans le formulaire ; enregistrez à nouveau pour remplacer l'autre version " +
  "(elle restera disponible dans l'historique).";

const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

export default function CardEditForm() {
  const { card, setCard, canChangeVisibility } = useOutletContext<CardOutletContext>();
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const [title, setTitle] = useState(card.title);
  const [lang, setLang] = useState(card.lang);
  const [visibility, setVisibility] = useState<Visibility>(card.visibility);
  const [content, setContent] = useState(card.content);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [revisions, setRevisions] = useState<CardRevision[]>([]);
  const [revisionsLoading, setRevisionsLoading] = useState(true);
  const [revisionsError, setRevisionsError] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<CardRevision | null>(null);

  const fetchRevisions = useCallback(
    () => supabase.from('card_revisions').select('*').eq('card_id', card.id).order('edited_at', { ascending: false }),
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

  if (!authLoading && !user) return <Navigate to={`/login?next=/cards/${card.id}/edit`} replace />;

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

  async function save(changes: Partial<Pick<Card, 'title' | 'lang' | 'visibility' | 'content'>>, message: string) {
    setSaving(true);
    setError(null);
    try {
      const result = await writeCard(changes);
      if (!result.ok) {
        setError(result.message);
        window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        return;
      }
      // Enregistrer ramène à la carte : c'est ce qu'on veut voir ensuite, et
      // ça économise un geste.
      toast(message);
      navigate(`/cards/${card.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur réseau.');
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    save(
      {
        title: title.trim(),
        lang,
        content,
        // Une visibilité inchangée n'est pas envoyée : la base réserve ce
        // champ au propriétaire et à la modération.
        ...(visibility !== card.visibility ? { visibility } : {}),
      },
      'Modifications enregistrées',
    );
  }

  function confirmRestore() {
    if (!restoreTarget) return;
    const rev = restoreTarget;
    setRestoreTarget(null);
    // Les révisions antérieures à la migration 0008 n'ont ni titre ni langue :
    // on garde alors ceux de la carte.
    save({ content: rev.content, title: rev.title ?? card.title, lang: rev.lang ?? card.lang }, 'Version restaurée');
  }

  function revisionAuthor(rev: CardRevision) {
    if (!rev.edited_by) return 'administration';
    if (rev.edited_by === user?.id) return 'vous';
    if (rev.edited_by === card.owner_id) return 'le propriétaire';
    return 'un autre membre';
  }

  const dirty =
    title !== card.title || lang !== card.lang || content !== card.content || visibility !== card.visibility;

  return (
    <>
      <AppBar back={`/cards/${card.id}`} backIcon="close" backLabel="Annuler" title={<span className="appbar-text">Modifier</span>} />
      <form className="screen screen-with-cta form" onSubmit={handleSubmit}>
        <CardFields
          type={card.type}
          title={title}
          onTitle={setTitle}
          content={content}
          onContent={setContent}
          lang={lang}
          onLang={setLang}
          visibility={visibility}
          onVisibility={setVisibility}
          canChangeVisibility={canChangeVisibility}
        />

        <details className="settings">
          <summary>
            <span className="settings-title">
              <IconHistory size={18} />
              Historique
            </span>
            <span className="settings-summary">
              {revisionsLoading ? '…' : revisionsError ? 'indisponible' : `${revisions.length} version${revisions.length > 1 ? 's' : ''}`}
            </span>
          </summary>
          {revisionsError && <p className="error">{revisionsError}</p>}
          {!revisionsLoading && !revisionsError && revisions.length === 0 && (
            <p className="hint">Aucune version antérieure pour l'instant.</p>
          )}
          <ul className="revisions">
            {revisions.map((rev) => (
              <li key={rev.id}>
                <details className="revision">
                  <summary>
                    <span>{dateFormat.format(new Date(rev.edited_at))}</span>
                    <span className="hint">par {revisionAuthor(rev)}</span>
                  </summary>
                  {rev.title !== null && <p className="revision-title">{rev.title}</p>}
                  <pre className="revision-content">{rev.content || '(vide)'}</pre>
                  <button type="button" className="btn btn-small btn-ghost" onClick={() => setRestoreTarget(rev)} disabled={saving}>
                    Restaurer cette version
                  </button>
                </details>
              </li>
            ))}
          </ul>
        </details>

        {error && <p className="error">{error}</p>}

        <div className="cta-bar">
          <button type="submit" className="btn btn-primary btn-block btn-large" disabled={saving || !dirty || !title.trim()}>
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </form>

      <ConfirmSheet
        open={restoreTarget !== null}
        title="Restaurer cette version ?"
        message="Elle remplacera la version actuelle, qui restera disponible dans l'historique."
        confirmLabel="Restaurer"
        onConfirm={confirmRestore}
        onCancel={() => setRestoreTarget(null)}
      />
    </>
  );
}
