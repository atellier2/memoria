import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { CARD_SUMMARY_COLUMNS, type CardSummary, type CardType, type ProgressStatus } from '../types';
import { useAuth } from '../context/auth';
import OptionsDrawer from '../components/OptionsDrawer';

type TypeFilter = 'all' | CardType;

export default function CardsList() {
  const { user } = useAuth();
  // L'identifiant, pas l'objet : `user` est recréé à chaque rafraîchissement
  // du jeton, ce qui rechargerait la liste (et perdrait le défilement).
  const userId = user?.id;
  const [cards, setCards] = useState<CardSummary[]>([]);
  const [progressByCard, setProgressByCard] = useState<Record<string, ProgressStatus>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [onlyInProgress, setOnlyInProgress] = useState(false);
  const [hideDeleted, setHideDeleted] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      // La progression appartient à l'utilisateur courant : on repart d'une
      // table vide, sinon une déconnexion laisserait les badges "en cours" /
      // "terminé" du compte précédent sur la liste.
      setProgressByCard({});
      try {
        const { data, error } = await supabase
          .from('cards')
          // Pas de `content` : la liste n'en affiche rien, et c'est de loin la
          // colonne la plus lourde.
          .select(CARD_SUMMARY_COLUMNS)
          .order('updated_at', { ascending: false });

        if (cancelled) return;

        if (error) {
          setError(error.message);
          return;
        }

        setCards(data ?? []);

        if (userId && data && data.length > 0) {
          const { data: progressRows } = await supabase
            .from('progress')
            .select('card_id, status')
            .eq('user_id', userId)
            .in(
              'card_id',
              data.map((c) => c.id),
            );
          if (!cancelled && progressRows) {
            const map: Record<string, ProgressStatus> = {};
            for (const p of progressRows) map[p.card_id] = p.status;
            setProgressByCard(map);
          }
        }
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
  }, [userId]);

  const filteredCards = useMemo(() => {
    // Une carte "non listée" est lisible par lien direct mais n'apparaît pas
    // dans la liste — sauf pour son propriétaire, qui doit pouvoir la
    // retrouver.
    let result = cards.filter((card) => card.visibility !== 'unlisted' || card.owner_id === userId);
    if (typeFilter !== 'all') result = result.filter((card) => card.type === typeFilter);
    if (user && onlyInProgress) {
      result = result.filter((card) => progressByCard[card.id] === 'en_cours');
    }
    if (user && hideDeleted) {
      result = result.filter((card) => card.status !== 'deleted');
    }
    return result;
  }, [cards, typeFilter, user, userId, onlyInProgress, hideDeleted, progressByCard]);

  if (loading) return <p>Chargement…</p>;
  if (error) return <p className="error">{error}</p>;

  return (
    <div>
      <h2>Cartes</h2>
      <button
        type="button"
        className="options-trigger options-trigger-floating"
        onClick={() => setDrawerOpen(true)}
        aria-haspopup="dialog"
        aria-label="Filtres"
      >
        ⋮
      </button>
      <OptionsDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Filtres"
        filters={
          <>
            <div className="mode-tabs mode-tabs-vertical" role="group" aria-label="Filtrer par type">
              <button
                type="button"
                className={typeFilter === 'all' ? 'active' : ''}
                onClick={() => setTypeFilter('all')}
              >
                Toutes
              </button>
              <button
                type="button"
                className={typeFilter === 'association' ? 'active' : ''}
                onClick={() => setTypeFilter('association')}
              >
                Association
              </button>
              <button
                type="button"
                className={typeFilter === 'recitation' ? 'active' : ''}
                onClick={() => setTypeFilter('recitation')}
              >
                Récitation
              </button>
            </div>
            {user && (
              <>
                <button
                  type="button"
                  className={`filter-toggle${onlyInProgress ? ' active' : ''}`}
                  aria-pressed={onlyInProgress}
                  onClick={() => setOnlyInProgress((v) => !v)}
                >
                  <span className="filter-toggle-check" aria-hidden="true" />
                  Cartes en cours d'étude uniquement
                </button>
                <button
                  type="button"
                  className={`filter-toggle${hideDeleted ? ' active' : ''}`}
                  aria-pressed={hideDeleted}
                  onClick={() => setHideDeleted((v) => !v)}
                >
                  <span className="filter-toggle-check" aria-hidden="true" />
                  Cartes supprimées masquées
                </button>
              </>
            )}
          </>
        }
      />
      {filteredCards.length === 0 && (
        <p>
          {cards.length === 0
            ? "Aucune carte pour l'instant."
            : onlyInProgress && user
              ? 'Aucune carte en cours pour ce filtre.'
              : 'Aucune carte ne correspond à ces filtres.'}
        </p>
      )}
      <ul className="card-list">
        {filteredCards.map((card) => {
          const status = user ? progressByCard[card.id] : undefined;
          return (
            <li key={card.id} className="card-list-item">
              <Link to={`/cards/${card.id}`}>
                <strong>{card.title}</strong>
              </Link>
              <div className="card-meta">
                <span className={`badge badge-${card.type}`}>
                  {card.type === 'association' ? 'Association' : 'Récitation'}
                </span>
                <span className="badge">{card.lang}</span>
                {status && (
                  <span className={`badge badge-status-${status}`}>
                    {status === 'termine' ? 'Terminé' : 'En cours'}
                  </span>
                )}
                {card.status === 'signalee' && (
                  <span className="badge badge-cardstatus-signalee">Signalée</span>
                )}
                {card.status === 'deleted' && (
                  <span className="badge badge-cardstatus-deleted">Supprimée</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
