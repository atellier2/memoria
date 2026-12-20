import { useEffect, useState } from 'react';
import { NavLink, Outlet, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import type { Card, CardStatus } from '../types';
import { useAuth } from '../context/auth';
import OptionsDrawer from '../components/OptionsDrawer';

export interface CardOutletContext {
  card: Card;
  setCard: (card: Card) => void;
  // Renvoie le message d'erreur de la base, ou null : l'onglet Éditer
  // l'affiche lui-même (le tiroir, où s'affichent les autres erreurs de
  // statut, est fermé à ce moment-là).
  onDeleteCard: () => Promise<string | null>;
  deletingCard: boolean;
  canDelete: boolean;
  // Propriétaire ou manager/admin : seuls autorisés à changer la visibilité
  // (règle portée par la base, migration 0008).
  canChangeVisibility: boolean;
  // Les options d'affichage de CardView vivent dans le drawer de cette page :
  // CardView signale lesquelles s'appliquent et lit leur état, mais ne rend
  // plus son propre menu.
  hideMastered: boolean;
  setHideMastered: (value: boolean) => void;
  shuffleLines: boolean;
  setViewOptions: (options: ViewOptions) => void;
}

export interface ViewOptions {
  canHideMastered: boolean;
  canShuffle: boolean;
}

const NO_VIEW_OPTIONS: ViewOptions = { canHideMastered: false, canShuffle: false };

const STATUS_LABELS: Record<CardStatus, string> = {
  normal: 'Normale',
  signalee: 'Signalée',
  deleted: 'Supprimée',
};

export default function CardPage() {
  const { id } = useParams<{ id: string }>();
  const { user, role } = useAuth();
  const canModerate = role === 'manager' || role === 'admin';
  const [card, setCard] = useState<Card | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusSaving, setStatusSaving] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [hideMastered, setHideMastered] = useState(false);
  const [shuffleLines, setShuffleLines] = useState(false);
  const [viewOptions, setViewOptions] = useState<ViewOptions>(NO_VIEW_OPTIONS);

  useEffect(() => {
    let cancelled = false;
    // Les options d'affichage et l'erreur de statut valent pour une carte :
    // on ne les transporte pas sur la suivante.
    setHideMastered(false);
    setShuffleLines(false);
    setStatusError(null);
    async function load() {
      setLoading(true);
      setError(null);
      try {
        // `maybeSingle` : une carte inexistante — ou masquée par les règles de
        // lecture — n'est pas une erreur technique à afficher telle quelle,
        // c'est une carte introuvable.
        const { data, error } = await supabase.from('cards').select('*').eq('id', id).maybeSingle();
        if (cancelled) return;
        if (error) {
          setError(error.message);
          return;
        }
        setCard(data as Card | null);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Erreur réseau.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [id]);

  async function changeStatus(status: CardStatus): Promise<string | null> {
    if (!card) return null;
    setStatusSaving(true);
    setStatusError(null);
    let failure: string | null = null;
    try {
      const { data, error } = await supabase
        .from('cards')
        .update({ status })
        .eq('id', card.id)
        .select('*')
        .single();
      if (error) failure = error.message;
      else setCard(data as Card);
    } catch (err) {
      failure = err instanceof Error ? err.message : 'Erreur réseau.';
    } finally {
      setStatusSaving(false);
    }
    setStatusError(failure);
    return failure;
  }

  if (loading) return <p>Chargement…</p>;
  if (error) return <p className="error">{error}</p>;
  if (!card) return <p>Carte introuvable.</p>;

  // Le mélange est ouvert aux visiteurs non connectés, la modération non : on
  // conditionne chaque action plutôt que la section entière.
  // Un manager remet en circulation une carte supprimée, ou lève le
  // signalement d'une carte signalée : dans les deux cas, retour à 'normal'.
  const canRestore = Boolean(user) && canModerate && card.status !== 'normal';
  // Signaler ne vaut que pour une carte normale : la base refuse le reste
  // (une carte supprimée ne se remet pas en circulation par un signalement).
  const canReport = Boolean(user) && card.status === 'normal';
  const showActions = viewOptions.canShuffle || canRestore || canReport;

  return (
    <div>
      <h2>{card.title}</h2>
      {card.status !== 'normal' && (
        <div className="card-meta">
          <span className={`badge badge-cardstatus-${card.status}`}>{STATUS_LABELS[card.status]}</span>
        </div>
      )}
      <button
        type="button"
        className="options-trigger options-trigger-floating"
        onClick={() => setDrawerOpen(true)}
        aria-haspopup="dialog"
        aria-label="Options"
      >
        ⋮
      </button>
      <OptionsDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Options"
        navigation={
          <nav className="mode-tabs mode-tabs-vertical">
            <NavLink to={`/cards/${card.id}`} end onClick={() => setDrawerOpen(false)}>
              👁️ Visualiser
            </NavLink>
            {user && (
              <NavLink to={`/cards/${card.id}/edit`} onClick={() => setDrawerOpen(false)}>
                ✏️ Éditer
              </NavLink>
            )}
            <NavLink to={`/cards/${card.id}/review`} onClick={() => setDrawerOpen(false)}>
              🎯 Réviser
            </NavLink>
          </nav>
        }
        filters={
          viewOptions.canHideMastered ? (
            <button
              type="button"
              className={`filter-toggle${hideMastered ? ' active' : ''}`}
              aria-pressed={hideMastered}
              onClick={() => setHideMastered(!hideMastered)}
            >
              <span className="filter-toggle-check" aria-hidden="true" />
              Masquer les lignes déjà mémorisées
            </button>
          ) : undefined
        }
        actions={
          showActions ? (
            <>
              {viewOptions.canShuffle && (
                <button
                  type="button"
                  className={`filter-toggle filter-toggle-plain${shuffleLines ? ' active' : ''}`}
                  aria-pressed={shuffleLines}
                  onClick={() => setShuffleLines(!shuffleLines)}
                >
                  🔀 Mélanger les lignes
                </button>
              )}
              {canRestore && (
                <button type="button" onClick={() => changeStatus('normal')} disabled={statusSaving}>
                  {card.status === 'deleted' ? '♻️ Restaurer' : '✅ Lever le signalement'}
                </button>
              )}
              {canReport && (
                <button
                  type="button"
                  className="status-action-subtle"
                  onClick={() => changeStatus('signalee')}
                  disabled={statusSaving}
                >
                  🚩 Signaler
                </button>
              )}
              {statusError && <p className="error">{statusError}</p>}
            </>
          ) : undefined
        }
      />
      <Outlet
        context={
          {
            card,
            setCard,
            onDeleteCard: () => changeStatus('deleted'),
            deletingCard: statusSaving,
            canDelete: canModerate,
            canChangeVisibility: Boolean(user) && (user?.id === card.owner_id || canModerate),
            hideMastered,
            setHideMastered,
            shuffleLines,
            setViewOptions,
          } satisfies CardOutletContext
        }
      />
    </div>
  );
}
