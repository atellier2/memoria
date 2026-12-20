import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { CARD_SUMMARY_COLUMNS, TYPE_LABELS, type CardSummary, type ProgressStatus } from '../types';
import { useAuth } from '../context/auth';
import AppBar from '../components/AppBar';
import Logo from '../components/Logo';
import Sheet, { SheetAction } from '../components/Sheet';
import { IconLines, IconLock, IconLink, IconLogout, IconPairs, IconPlay, IconPlus, IconSearch } from '../components/Icons';

type Filter = 'all' | 'association' | 'recitation' | 'en_cours' | 'termine' | 'deleted';

// Rendu progressif : la liste peut compter des milliers de cartes, on n'en
// monte que PAGE_SIZE de plus à chaque fois que le bas de la liste approche.
const PAGE_SIZE = 40;

function normalize(text: string) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export default function CardsList() {
  const { user, loading: authLoading } = useAuth();
  // L'identifiant, pas l'objet : `user` est recréé à chaque rafraîchissement
  // du jeton, ce qui rechargerait la liste (et perdrait le défilement).
  const userId = user?.id;
  const [cards, setCards] = useState<CardSummary[]>([]);
  const [progressByCard, setProgressByCard] = useState<Record<string, ProgressStatus>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [menuOpen, setMenuOpen] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      // La progression appartient à l'utilisateur courant : on repart d'une
      // table vide, sinon une déconnexion laisserait les badges du compte
      // précédent sur la liste.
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
          // Ses propres lignes uniquement (RLS) : pas besoin de filtrer sur
          // les identifiants de cartes, ce qui ferait une URL démesurée
          // quand la liste est longue.
          const { data: progressRows } = await supabase
            .from('progress')
            .select('card_id, status')
            .eq('user_id', userId);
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

  // Cartes que l'utilisateur peut voir dans la liste : une carte « non
  // listée » n'y figure que pour son propriétaire, qui doit pouvoir la
  // retrouver.
  const listable = useMemo(
    () => cards.filter((card) => card.visibility !== 'unlisted' || card.owner_id === userId),
    [cards, userId],
  );
  const hasDeleted = useMemo(() => listable.some((c) => c.status === 'deleted'), [listable]);
  const hasProgress = Object.keys(progressByCard).length > 0;

  const inProgress = useMemo(
    () => listable.filter((c) => c.status !== 'deleted' && progressByCard[c.id] === 'en_cours').slice(0, 12),
    [listable, progressByCard],
  );

  const filteredCards = useMemo(() => {
    const q = normalize(query.trim());
    return listable.filter((card) => {
      if (filter === 'deleted') {
        if (card.status !== 'deleted') return false;
      } else if (card.status === 'deleted') {
        return false;
      }
      if (filter === 'association' || filter === 'recitation') {
        if (card.type !== filter) return false;
      }
      if (filter === 'en_cours' || filter === 'termine') {
        if (progressByCard[card.id] !== filter) return false;
      }
      return q === '' || normalize(card.title).includes(q);
    });
  }, [listable, filter, query, progressByCard]);

  // Un nouveau filtre ou une nouvelle recherche repart du haut de la liste.
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [filter, query]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || visibleCount >= filteredCards.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setVisibleCount((n) => n + PAGE_SIZE);
      },
      { rootMargin: '400px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [visibleCount, filteredCards.length]);

  // Un filtre de progression qui a disparu (déconnexion) ne doit pas laisser
  // la liste vide sans puce active pour en sortir.
  useEffect(() => {
    if ((filter === 'en_cours' || filter === 'termine') && !user) setFilter('all');
    if (filter === 'deleted' && !hasDeleted) setFilter('all');
  }, [filter, user, hasDeleted]);

  const chips: { value: Filter; label: string }[] = [
    { value: 'all', label: 'Toutes' },
    ...(user && hasProgress
      ? [
          { value: 'en_cours' as const, label: 'En cours' },
          { value: 'termine' as const, label: 'Terminées' },
        ]
      : []),
    { value: 'association', label: 'Associations' },
    { value: 'recitation', label: 'Récitations' },
    ...(hasDeleted ? [{ value: 'deleted' as const, label: 'Corbeille' }] : []),
  ];

  const showResume = filter === 'all' && query.trim() === '' && inProgress.length > 0;

  return (
    <>
      <AppBar
        title={
          <span className="brand">
            <Logo size={30} />
            <span className="brand-name">Memoria</span>
          </span>
        }
        right={
          authLoading ? null : user ? (
            <button
              type="button"
              className="avatar"
              onClick={() => setMenuOpen(true)}
              aria-label="Mon compte"
              aria-haspopup="dialog"
            >
              {(user.email ?? '?').slice(0, 1).toUpperCase()}
            </button>
          ) : (
            <Link to="/login" className="btn btn-small btn-primary">
              Connexion
            </Link>
          )
        }
      />

      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title="Mon compte">
        <p className="sheet-message sheet-email">{user?.email}</p>
        <AccountSignOut onDone={() => setMenuOpen(false)} />
      </Sheet>

      <main className="screen screen-list">
        <label className="search">
          <IconSearch size={20} />
          <input
            type="search"
            placeholder="Rechercher une carte"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Rechercher une carte"
            enterKeyHint="search"
          />
        </label>

        <div className="chips" role="group" aria-label="Filtrer les cartes">
          {chips.map((chip) => (
            <button
              key={chip.value}
              type="button"
              className={`chip${filter === chip.value ? ' chip-active' : ''}`}
              aria-pressed={filter === chip.value}
              onClick={() => setFilter(chip.value)}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {loading ? (
          <ListSkeleton />
        ) : error ? (
          <p className="error">{error}</p>
        ) : (
          <>
            {showResume && (
              <section className="resume" aria-labelledby="resume-title">
                <h2 className="section-title" id="resume-title">
                  À reprendre
                </h2>
                <ul className="resume-track">
                  {inProgress.map((card) => (
                    <li key={card.id}>
                      <Link to={`/cards/${card.id}/review`} className={`resume-card resume-card-${card.type}`}>
                        <span className="resume-card-title">{card.title}</span>
                        <span className="resume-card-foot">
                          <span>{TYPE_LABELS[card.type]}</span>
                          <span className="resume-card-play" aria-hidden="true">
                            <IconPlay size={16} />
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {showResume && <h2 className="section-title">Toutes les cartes</h2>}

            {filteredCards.length === 0 ? (
              <EmptyState
                hasCards={listable.length > 0}
                isLoggedIn={Boolean(user)}
                onReset={() => {
                  setFilter('all');
                  setQuery('');
                }}
              />
            ) : (
              <ul className="card-list">
                {filteredCards.slice(0, visibleCount).map((card) => (
                  <CardRow key={card.id} card={card} status={user ? progressByCard[card.id] : undefined} isOwner={card.owner_id === userId} />
                ))}
              </ul>
            )}
            <div ref={sentinelRef} aria-hidden="true" />
          </>
        )}
      </main>

      {user && (
        <Link to="/cards/new" className="fab" aria-label="Nouvelle carte">
          <IconPlus size={24} />
          <span>Créer</span>
        </Link>
      )}
    </>
  );
}

function AccountSignOut({ onDone }: { onDone: () => void }) {
  const { signOut } = useAuth();
  return (
    <SheetAction
      icon={<IconLogout />}
      onClick={() => {
        onDone();
        signOut();
      }}
    >
      Se déconnecter
    </SheetAction>
  );
}

function CardRow({ card, status, isOwner }: { card: CardSummary; status?: ProgressStatus; isOwner: boolean }) {
  // Une ligne = l'essentiel : le type (icône et couleur), le titre, et ce qui
  // me concerne (ma progression, un signalement). La langue et la
  // visibilité publique, communes à presque toutes les cartes, n'y figurent
  // plus.
  return (
    <li className={`card-row card-row-${card.type}${card.status === 'deleted' ? ' card-row-deleted' : ''}`}>
      <Link to={`/cards/${card.id}`} className="card-row-link">
        <span className="type-tile" aria-hidden="true">
          {card.type === 'association' ? <IconPairs size={20} /> : <IconLines size={20} />}
        </span>
        <span className="card-row-body">
          <span className="card-row-title">{card.title}</span>
          <span className="card-row-meta">
            <span>{TYPE_LABELS[card.type]}</span>
            {status === 'en_cours' && <span className="tag tag-progress">En cours</span>}
            {status === 'termine' && <span className="tag tag-done">Terminée</span>}
            {card.status === 'signalee' && <span className="tag tag-warn">Signalée</span>}
            {card.status === 'deleted' && <span className="tag tag-danger">Supprimée</span>}
            {isOwner && card.visibility === 'private' && (
              <span className="meta-icon" title="Privée" aria-label="Privée">
                <IconLock size={14} />
              </span>
            )}
            {isOwner && card.visibility === 'unlisted' && (
              <span className="meta-icon" title="Non listée" aria-label="Non listée">
                <IconLink size={14} />
              </span>
            )}
          </span>
        </span>
      </Link>
      {card.status !== 'deleted' && (
        <Link to={`/cards/${card.id}/review`} className="play-btn" aria-label={`Réviser « ${card.title} »`}>
          <IconPlay size={18} />
        </Link>
      )}
    </li>
  );
}

function EmptyState({ hasCards, isLoggedIn, onReset }: { hasCards: boolean; isLoggedIn: boolean; onReset: () => void }) {
  if (hasCards) {
    return (
      <div className="empty">
        <p className="empty-title">Aucune carte ne correspond.</p>
        <button type="button" className="btn btn-ghost" onClick={onReset}>
          Tout afficher
        </button>
      </div>
    );
  }
  return (
    <div className="empty">
      <p className="empty-title">Aucune carte pour l'instant.</p>
      {isLoggedIn ? (
        <Link to="/cards/new" className="btn btn-primary">
          Créer ma première carte
        </Link>
      ) : (
        <Link to="/login" className="btn btn-primary">
          Se connecter pour créer une carte
        </Link>
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <ul className="card-list" aria-busy="true" aria-label="Chargement">
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="card-row card-row-skeleton">
          <span className="type-tile" />
          <span className="card-row-body">
            <span className="skeleton-line" />
            <span className="skeleton-line skeleton-line-short" />
          </span>
        </li>
      ))}
    </ul>
  );
}
