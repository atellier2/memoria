import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import type { CardOutletContext } from './CardPage';
import { parseAssociation, parseRecitation, pairLineKey } from '../lib/parseContent';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/auth';
import { TYPE_LABELS, VISIBILITY_LABELS } from '../types';
import AppBar from '../components/AppBar';
import ProgressBar from '../components/ProgressBar';
import { IconCheck, IconLines, IconLink, IconLock, IconMore, IconPairs, IconPlay } from '../components/Icons';

export default function CardView() {
  const { card, openMenu } = useOutletContext<CardOutletContext>();
  const { user, loading: authLoading } = useAuth();
  // L'identifiant, pas l'objet : `user` est recréé à chaque rafraîchissement
  // du jeton, ce qui relancerait le chargement sans raison.
  const userId = user?.id;
  const isAssociation = card.type === 'association';

  const pairs = useMemo(
    () => (isAssociation ? parseAssociation(card.content).map((p) => ({ ...p, key: pairLineKey(p) })) : []),
    [isAssociation, card.content],
  );
  const lines = useMemo(() => (isAssociation ? [] : parseRecitation(card.content)), [isAssociation, card.content]);

  const [masteredKeys, setMasteredKeys] = useState<Set<string>>(new Set());
  const [masteryLoaded, setMasteryLoaded] = useState(false);
  const [onlyRemaining, setOnlyRemaining] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setOnlyRemaining(false);
  }, [card.id]);

  useEffect(() => {
    if (!isAssociation || authLoading) return;
    let cancelled = false;
    async function load() {
      let mastered = new Set<string>();
      if (userId) {
        const { data } = await supabase
          .from('pair_progress')
          .select('line_key')
          .eq('user_id', userId)
          .eq('card_id', card.id);
        if (cancelled) return;
        mastered = new Set((data ?? []).map((row) => row.line_key));
      }
      if (cancelled) return;
      setMasteredKeys(mastered);
      setMasteryLoaded(true);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [isAssociation, authLoading, userId, card.id]);

  // Lignes dont l'écriture est en vol : un second tap avant la réponse
  // pourrait faire arriver la suppression avant l'insertion (requêtes
  // indépendantes), et laisser la base dans l'état inverse de l'écran.
  const pendingKeys = useRef(new Set<string>());

  async function toggleMastered(key: string) {
    if (!user || pendingKeys.current.has(key)) return;
    pendingKeys.current.add(key);
    const wasMastered = masteredKeys.has(key);
    setMasteredKeys((prev) => {
      const next = new Set(prev);
      if (wasMastered) next.delete(key);
      else next.add(key);
      return next;
    });
    setActionError(null);
    const { error } = wasMastered
      ? await supabase.from('pair_progress').delete().eq('user_id', user.id).eq('card_id', card.id).eq('line_key', key)
      : await supabase
          .from('pair_progress')
          .upsert({ user_id: user.id, card_id: card.id, line_key: key }, { onConflict: 'user_id,card_id,line_key' });
    pendingKeys.current.delete(key);
    if (error) {
      setActionError(error.message);
      setMasteredKeys((prev) => {
        const next = new Set(prev);
        if (wasMastered) next.add(key);
        else next.delete(key);
        return next;
      });
    }
  }

  // Deux lignes identiques partagent une clé : on compte les lignes, pas les
  // clés, pour que « 12 / 12 » corresponde à ce qui est affiché.
  const masteredCount = pairs.filter((p) => masteredKeys.has(p.key)).length;
  const remainingCount = pairs.length - masteredCount;
  const showMastery = Boolean(user) && isAssociation && masteryLoaded && pairs.length > 0;
  const visiblePairs = showMastery && onlyRemaining ? pairs.filter((p) => !masteredKeys.has(p.key)) : pairs;
  const itemCount = isAssociation ? pairs.length : lines.length;
  const isEmpty = itemCount === 0;
  const isOwner = userId === card.owner_id;

  const reviewLabel = !showMastery
    ? 'Réviser'
    : remainingCount === 0
      ? 'Tout réviser'
      : remainingCount === pairs.length
        ? 'Réviser'
        : `Réviser les ${remainingCount} restantes`;

  return (
    <>
      <AppBar
        back="/"
        backLabel="Retour à la liste"
        right={
          openMenu && (
            <button type="button" className="icon-btn" onClick={openMenu} aria-label="Actions sur la carte" aria-haspopup="dialog">
              <IconMore />
            </button>
          )
        }
      />
      <main className="screen screen-with-cta">
        <header className={`card-head card-head-${card.type}`}>
          <h1 className="card-title">{card.title}</h1>
          <p className="card-subtitle">
            <span className="card-subtitle-type">
              {isAssociation ? <IconPairs size={16} /> : <IconLines size={16} />}
              {TYPE_LABELS[card.type]}
            </span>
            {!isEmpty && (
              <span>
                {itemCount} {isAssociation ? (itemCount > 1 ? 'paires' : 'paire') : itemCount > 1 ? 'phrases' : 'phrase'}
              </span>
            )}
            {isOwner && card.visibility !== 'public' && (
              <span className="card-subtitle-type">
                {card.visibility === 'private' ? <IconLock size={14} /> : <IconLink size={14} />}
                {VISIBILITY_LABELS[card.visibility]}
              </span>
            )}
          </p>
          {card.status === 'signalee' && <p className="banner banner-warn">Carte signalée : en attente de modération.</p>}
          {card.status === 'deleted' && <p className="banner banner-danger">Carte supprimée : visible de vous et de la modération.</p>}
        </header>

        {showMastery && (
          <section className="mastery" aria-label="Ma progression">
            <div className="mastery-row">
              <span className="mastery-count">
                <strong>{masteredCount}</strong> / {pairs.length} sues
              </span>
              {masteredCount > 0 && remainingCount > 0 && (
                <div className="segmented" role="group" aria-label="Lignes affichées">
                  <button type="button" aria-pressed={!onlyRemaining} onClick={() => setOnlyRemaining(false)}>
                    Toutes
                  </button>
                  <button type="button" aria-pressed={onlyRemaining} onClick={() => setOnlyRemaining(true)}>
                    À revoir
                  </button>
                </div>
              )}
            </div>
            <ProgressBar value={masteredCount} max={pairs.length} label="Lignes sues" />
            {masteredCount === 0 && <p className="hint">Touchez une ligne quand vous la savez.</p>}
          </section>
        )}

        {isEmpty ? (
          <div className="empty">
            <p className="empty-title">Cette carte est encore vide.</p>
            {user && (
              <Link to={`/cards/${card.id}/edit`} className="btn btn-primary">
                Ajouter du contenu
              </Link>
            )}
          </div>
        ) : isAssociation ? (
          <ul className="pairs">
            {visiblePairs.map((pair, i) => {
              const mastered = masteredKeys.has(pair.key);
              const content = (
                <>
                  <span className="pair-front">{pair.front}</span>
                  <span className="pair-back">{pair.back}</span>
                  {showMastery && (
                    <span className="pair-check" aria-hidden="true">
                      {mastered && <IconCheck size={16} strokeWidth={3} />}
                    </span>
                  )}
                </>
              );
              return (
                // Deux lignes identiques partagent la même clé de
                // mémorisation : on y ajoute la position pour que React garde
                // des clés distinctes.
                <li key={`${pair.key}#${i}`}>
                  {showMastery ? (
                    <button
                      type="button"
                      className={`pair${mastered ? ' pair-mastered' : ''}`}
                      aria-pressed={mastered}
                      onClick={() => toggleMastered(pair.key)}
                    >
                      {content}
                    </button>
                  ) : (
                    <div className="pair">{content}</div>
                  )}
                </li>
              );
            })}
            {visiblePairs.length === 0 && <li className="hint">Tout est su. Bravo !</li>}
          </ul>
        ) : (
          <div className="recitation-text">
            {lines.map((line, i) => (
              <p key={i}>{line.text}</p>
            ))}
          </div>
        )}

        {actionError && <p className="error">{actionError}</p>}
      </main>

      {!isEmpty && (
        <div className="cta-bar">
          <Link to={`/cards/${card.id}/review`} className="btn btn-primary btn-block btn-large">
            <IconPlay size={18} />
            {reviewLabel}
          </Link>
        </div>
      )}
    </>
  );
}
