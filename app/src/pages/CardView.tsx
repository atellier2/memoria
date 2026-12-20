import { useEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import type { CardOutletContext } from './CardPage';
import { parseAssociation, parseRecitation, pairLineKey, shuffle } from '../lib/parseContent';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/auth';
import { VISIBILITY_LABELS } from '../types';

export default function CardView() {
  const { card, hideMastered, shuffleLines, setViewOptions } = useOutletContext<CardOutletContext>();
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
  const [actionError, setActionError] = useState<string | null>(null);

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

  // Lignes dont l'écriture est en vol : un second clic avant la réponse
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

  const masteredCount = pairs.filter((p) => masteredKeys.has(p.key)).length;
  const remainingCount = pairs.length - masteredCount;
  const showMasteryUi = user && isAssociation && masteryLoaded && pairs.length > 0;

  // Mémoïsé pour que l'ordre reste stable entre deux rendus : sans ça, chaque
  // clic sur une ligne rebattrait les cartes. Réactiver le mélange recalcule
  // le memo, et donne donc un nouvel ordre.
  const orderedPairs = useMemo(() => (shuffleLines ? shuffle(pairs) : pairs), [shuffleLines, pairs]);
  const visiblePairs = hideMastered ? orderedPairs.filter((p) => !masteredKeys.has(p.key)) : orderedPairs;

  // Les toggles vivent dans le drawer de CardPage : on lui signale seulement
  // lesquels s'appliquent ici, et on les retire en quittant cet onglet.
  const canHideMastered = Boolean(showMasteryUi && masteredCount > 0);
  const canShuffle = isAssociation && pairs.length > 1;
  useEffect(() => {
    setViewOptions({ canHideMastered, canShuffle });
    return () => setViewOptions({ canHideMastered: false, canShuffle: false });
  }, [canHideMastered, canShuffle, setViewOptions]);

  return (
    <div className="panel">
      <div className="card-meta">
        <span className={`badge badge-${card.type}`}>{isAssociation ? 'Association' : 'Récitation'}</span>
        <span className="badge">{card.lang}</span>
        <span className="badge">{VISIBILITY_LABELS[card.visibility]}</span>
        {showMasteryUi && (
          <>
            <span className="badge badge-mastered-count">{masteredCount} mémorisées</span>
            <span className="badge">{remainingCount} à réviser</span>
          </>
        )}
      </div>

      {isAssociation ? (
        pairs.length === 0 ? (
          <p className="hint">Cette carte n'a pas encore de contenu.</p>
        ) : (
          <table className="view-table">
            <tbody>
              {visiblePairs.map((pair, i) => {
                const mastered = masteredKeys.has(pair.key);
                const rowClass = [user ? 'view-table-row-clickable' : '', mastered ? 'view-table-row-mastered' : '']
                  .filter(Boolean)
                  .join(' ');
                return (
                  // Deux lignes identiques partagent la même clé de
                  // mémorisation : on y ajoute la position pour que React
                  // garde des clés distinctes.
                  <tr
                    key={`${pair.key}#${i}`}
                    className={rowClass}
                    onClick={user ? () => toggleMastered(pair.key) : undefined}
                  >
                    <td>{pair.front}</td>
                    <td>{pair.back}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )
      ) : lines.length === 0 ? (
        <p className="hint">Cette carte n'a pas encore de contenu.</p>
      ) : (
        <div className="view-text">
          {lines.map((line, i) => (
            <p key={i}>{line.text}</p>
          ))}
        </div>
      )}

      {actionError && <p className="error">{actionError}</p>}
    </div>
  );
}
