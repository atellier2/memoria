import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import type { ProgressStatus } from '../types';
import { useAuth } from '../context/auth';
import { parseAssociation, parseRecitation, pairLineKey, shuffle } from '../lib/parseContent';
import type { CardOutletContext } from './CardPage';
import { requeuePosition } from '../lib/reviewQueue';
import AppBar from '../components/AppBar';
import ProgressBar from '../components/ProgressBar';
import { IconCheck, IconClose, IconRetry } from '../components/Icons';

// Distance de glissement (px) au-delà de laquelle relâcher la carte vaut
// réponse ; en deçà, elle revient au centre.
const SWIPE_THRESHOLD = 90;
const FLING_DURATION = 220;

interface Pair {
  id: number;
  key: string;
  prompt: string;
  answer: string;
}

function buildPairs(content: string): Pair[] {
  return parseAssociation(content).map((p, i) => ({ id: i, key: pairLineKey(p), prompt: p.front, answer: p.back }));
}

// Retour haptique discret (Android ; ignoré là où l'API n'existe pas).
function buzz(ms: number) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(ms);
}

export default function ReviewSession() {
  const { card } = useOutletContext<CardOutletContext>();
  return card.type === 'association' ? <AssociationReview key={card.id} /> : <RecitationReview key={card.id} />;
}

// Écritures de progression : elles partent pendant la session sans bloquer
// l'enchaînement des cartes, mais elles sont chaînées. Elles arrivent en base
// dans l'ordre des gestes, et tout ce qui lit ou réécrit la progression
// (statut de fin, record_review) attend d'abord qu'elles soient passées. Sans
// ça, la dernière ligne mémorisée pouvait arriver après la purge de
// « terminé » et remettre la carte en cours (R1).
function useWriteChain(setError: (message: string) => void) {
  const chain = useRef<Promise<void>>(Promise.resolve());
  const enqueue = useCallback(
    (write: () => PromiseLike<{ error: { message: string } | null }>) => {
      chain.current = chain.current.then(async () => {
        try {
          const { error } = await write();
          if (error) setError(error.message);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Erreur réseau.');
        }
      });
    },
    [setError],
  );
  return { chain, enqueue };
}

// record_review n'exprime qu'une intention : horodatage, compteur et purge
// éventuelle des lignes mémorisées (achèvement, R3) sont portés par la base.
async function recordReview(cardId: string, status: ProgressStatus) {
  const { data, error } = await supabase.rpc('record_review', { p_card_id: cardId, p_status: status }).single();
  if (error) throw new Error(error.message);
  return (data as { status: ProgressStatus }).status;
}

/* -------------------------------------------------------------------------- */
/*                                 Association                                */
/* -------------------------------------------------------------------------- */

function AssociationReview() {
  const { card } = useOutletContext<CardOutletContext>();
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id;
  const allPairs = useMemo(() => buildPairs(card.content), [card.content]);

  const [masteredKeys, setMasteredKeys] = useState<Set<string>>(new Set());
  const [masteryLoaded, setMasteryLoaded] = useState(false);

  // Une session : la file à passer, les cartes réussies, et celles ratées au
  // moins une fois (pour le score et « revoir mes erreurs »).
  const [sessionId, setSessionId] = useState(0);
  const [queue, setQueue] = useState<Pair[]>([]);
  const [total, setTotal] = useState(0);
  const [doneCount, setDoneCount] = useState(0);
  const [failedIds, setFailedIds] = useState<Set<number>>(new Set());
  const [finished, setFinished] = useState(false);

  const [revealed, setRevealed] = useState(false);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [flinging, setFlinging] = useState(false);
  const pointer = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);
  const [finalStatus, setFinalStatus] = useState<ProgressStatus | null>(null);
  const [recording, setRecording] = useState(false);
  const { chain, enqueue } = useWriteChain(setActionError);

  // Lignes déjà mémorisées. On attend que l'authentification soit résolue
  // pour ne jamais construire la file en pensant à tort qu'il n'y a personne.
  useEffect(() => {
    if (authLoading) return;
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
  }, [authLoading, userId, card.id]);

  const startSession = useCallback((pairs: Pair[]) => {
    setQueue(shuffle(pairs));
    setTotal(pairs.length);
    setDoneCount(0);
    setFailedIds(new Set());
    setFinished(false);
    setRevealed(false);
    setDx(0);
    setFlinging(false);
    setFinalStatus(null);
    setActionError(null);
    setSessionId((n) => n + 1);
  }, []);

  // Premier cycle, sans écran intermédiaire : ce qui reste à apprendre s'il
  // en reste, sinon tout. « Tout rejouer » est proposé en fin de session.
  const started = useRef(false);
  useEffect(() => {
    if (!masteryLoaded || started.current || allPairs.length === 0) return;
    started.current = true;
    const remaining = allPairs.filter((p) => !masteredKeys.has(p.key));
    startSession(remaining.length > 0 ? remaining : allPairs);
  }, [masteryLoaded, masteredKeys, allPairs, startSession]);

  // Fin de session : statut automatique. Un sans-faute achève la carte ; une
  // seule erreur la laisse en cours. Une fois par session (le double effet du
  // mode strict ne doit pas compter deux révisions).
  const recordedSession = useRef(0);
  useEffect(() => {
    if (!finished || !user || recordedSession.current === sessionId) return;
    recordedSession.current = sessionId;
    const status: ProgressStatus = failedIds.size === 0 ? 'termine' : 'en_cours';
    setRecording(true);
    chain.current
      .then(() => recordReview(card.id, status))
      .then((saved) => {
        setFinalStatus(saved);
        // Achever la carte purge ses lignes mémorisées (R3).
        if (saved === 'termine') setMasteredKeys(new Set());
      })
      .catch((err: Error) => setActionError(err.message))
      .finally(() => setRecording(false));
  }, [finished, user, sessionId, failedIds, card.id, chain]);

  const current = queue[0];

  const judge = useCallback(
    (knew: boolean) => {
      if (!current || flinging || !revealed) return;
      buzz(knew ? 12 : 30);
      setFlinging(true);
      setDragging(false);
      setDx((knew ? 1 : -1) * (window.innerWidth + 200));
      window.setTimeout(() => {
        const [head, ...rest] = queue;
        if (knew) {
          setDoneCount((n) => n + 1);
          setQueue(rest);
          setMasteredKeys((prev) => new Set(prev).add(head.key));
          if (user) {
            enqueue(() =>
              supabase
                .from('pair_progress')
                .upsert({ user_id: user.id, card_id: card.id, line_key: head.key }, { onConflict: 'user_id,card_id,line_key' }),
            );
          }
          if (rest.length === 0) setFinished(true);
        } else {
          setFailedIds((prev) => new Set(prev).add(head.id));
          // Une ligne mémorisée qu'on ne savait plus redevient à réviser.
          if (masteredKeys.has(head.key)) {
            setMasteredKeys((prev) => {
              const next = new Set(prev);
              next.delete(head.key);
              return next;
            });
            if (user) {
              enqueue(() =>
                supabase
                  .from('pair_progress')
                  .delete()
                  .eq('user_id', user.id)
                  .eq('card_id', card.id)
                  .eq('line_key', head.key),
              );
            }
          }
          // Elle revient quelques cartes plus loin (voir requeuePosition).
          const insertAt = requeuePosition(rest.length);
          setQueue([...rest.slice(0, insertAt), head, ...rest.slice(insertAt)]);
        }
        setRevealed(false);
        setDx(0);
        setFlinging(false);
      }, FLING_DURATION);
    },
    [current, flinging, revealed, queue, user, card.id, masteredKeys, enqueue],
  );

  const reveal = useCallback(() => {
    if (!flinging) setRevealed(true);
  }, [flinging]);

  // Clavier (ordinateur, clavier Bluetooth) : espace pour retourner, flèches
  // pour répondre — les mêmes gestes que le glissement.
  useEffect(() => {
    if (finished) return;
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select')) return;
      if ((e.key === ' ' || e.key === 'Enter') && !revealed) {
        e.preventDefault();
        reveal();
      } else if (e.key === 'ArrowRight' && revealed) {
        judge(true);
      } else if (e.key === 'ArrowLeft' && revealed) {
        judge(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finished, revealed, reveal, judge]);

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (flinging) return;
    pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const p = pointer.current;
    if (!p || p.id !== e.pointerId || !revealed) return;
    const deltaX = e.clientX - p.x;
    const deltaY = e.clientY - p.y;
    if (!p.moved) {
      // Un mouvement d'abord vertical est un défilement, pas un glissement.
      if (Math.abs(deltaX) < 8 || Math.abs(deltaX) < Math.abs(deltaY)) return;
      p.moved = true;
      setDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    setDx(deltaX);
  }

  function onPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    const p = pointer.current;
    pointer.current = null;
    if (!p || p.id !== e.pointerId) return;
    if (!p.moved) {
      if (!revealed) reveal();
      return;
    }
    setDragging(false);
    if (dx > SWIPE_THRESHOLD) judge(true);
    else if (dx < -SWIPE_THRESHOLD) judge(false);
    else setDx(0);
  }

  function onPointerCancel() {
    pointer.current = null;
    setDragging(false);
    if (!flinging) setDx(0);
  }

  const backTo = `/cards/${card.id}`;

  if (allPairs.length === 0) {
    return (
      <ReviewShell backTo={backTo} title={card.title}>
        <div className="empty">
          <p className="empty-title">Rien à réviser pour l'instant.</p>
        </div>
      </ReviewShell>
    );
  }

  if (finished) {
    const failures = failedIds.size;
    const score = total > 0 ? Math.round(((total - failures) / total) * 100) : 100;
    const perfect = failures === 0;
    const failedPairs = allPairs.filter((p) => failedIds.has(p.id));
    return (
      <ReviewShell backTo={backTo} title={card.title}>
        <section className="result" aria-live="polite">
          <ScoreRing percent={score} perfect={perfect} />
          <h1 className="result-title">{perfect ? 'Sans-faute !' : score >= 70 ? 'Bien joué' : 'Ça rentre'}</h1>
          <p className="result-text">
            {perfect
              ? `${total} ${total > 1 ? 'réponses justes' : 'réponse juste'} du premier coup.`
              : `${total - failures} / ${total} du premier coup · ${failures} à revoir`}
          </p>
          {user ? (
            <p className="result-status">
              {recording
                ? 'Enregistrement…'
                : finalStatus === 'termine'
                  ? 'Carte terminée'
                  : finalStatus === 'en_cours'
                    ? 'Un sans-faute la terminera'
                    : null}
            </p>
          ) : (
            <p className="result-status">
              <Link to="/login">Connectez-vous</Link> pour garder votre progression.
            </p>
          )}
          {actionError && <p className="error">{actionError}</p>}
        </section>
        <div className="cta-bar cta-bar-stack">
          {!perfect && (
            <button type="button" className="btn btn-primary btn-block btn-large" onClick={() => startSession(failedPairs)}>
              <IconRetry size={18} />
              {failures > 1 ? `Revoir mes ${failures} erreurs` : 'Revoir mon erreur'}
            </button>
          )}
          <button
            type="button"
            className={`btn btn-block btn-large ${perfect ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => startSession(allPairs)}
          >
            Tout rejouer
          </button>
          <Link to={backTo} className="btn btn-text btn-block">
            Retour à la carte
          </Link>
        </div>
      </ReviewShell>
    );
  }

  if (!current) {
    return (
      <ReviewShell backTo={backTo} title={card.title}>
        <div className="skeleton-block review-skeleton" aria-busy="true" aria-label="Chargement" />
      </ReviewShell>
    );
  }

  const swipe = Math.max(-1, Math.min(1, dx / (SWIPE_THRESHOLD * 1.6)));

  return (
    <ReviewShell
      backTo={backTo}
      title={card.title}
      progress={
        <div className="review-progress">
          <ProgressBar value={doneCount} max={total} label="Cartes réussies" />
          <span className="review-progress-count">
            {doneCount} / {total}
          </span>
        </div>
      }
    >
      <div className="deck" key={sessionId}>
        {queue.length > 1 && <div className="deck-under" aria-hidden="true" />}
        <div
          key={`${current.id}-${doneCount}-${queue.length}`}
          className={`flashcard${dragging ? ' flashcard-dragging' : ''}`}
          style={{ transform: `translateX(${dx}px) rotate(${dx / 20}deg)` }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          role="group"
          aria-roledescription="carte"
          aria-label={revealed ? `${current.prompt} : ${current.answer}` : current.prompt}
        >
          <div className={`flashcard-inner${revealed ? ' flashcard-flipped' : ''}`}>
            <div className="flashcard-face flashcard-front">
              <span className="flashcard-label">Indice</span>
              <p className="flashcard-prompt">{current.prompt}</p>
              <span className="flashcard-tap">Touchez pour retourner</span>
            </div>
            <div className="flashcard-face flashcard-back">
              <span className="flashcard-label">{current.prompt}</span>
              <p className="flashcard-answer">{current.answer}</p>
              <span className="flashcard-tap">Glissez : ← à revoir · je savais →</span>
            </div>
          </div>
          <span className="swipe-stamp swipe-stamp-yes" style={{ opacity: Math.max(0, swipe) }} aria-hidden="true">
            Je savais
          </span>
          <span className="swipe-stamp swipe-stamp-no" style={{ opacity: Math.max(0, -swipe) }} aria-hidden="true">
            À revoir
          </span>
        </div>
      </div>
      {actionError && <p className="error">{actionError}</p>}

      <div className="cta-bar">
        {!revealed ? (
          <button type="button" className="btn btn-primary btn-block btn-large" onClick={reveal} disabled={flinging}>
            Voir la réponse
          </button>
        ) : (
          <div className="judge">
            <button type="button" className="btn btn-large judge-no" onClick={() => judge(false)} disabled={flinging}>
              <IconClose size={20} strokeWidth={2.6} />
              À revoir
            </button>
            <button type="button" className="btn btn-large judge-yes" onClick={() => judge(true)} disabled={flinging}>
              <IconCheck size={20} strokeWidth={2.6} />
              Je savais
            </button>
          </div>
        )}
      </div>
    </ReviewShell>
  );
}

/* -------------------------------------------------------------------------- */
/*                                  Récitation                                */
/* -------------------------------------------------------------------------- */

function RecitationReview() {
  const { card } = useOutletContext<CardOutletContext>();
  const { user } = useAuth();
  const userId = user?.id;
  const lines = useMemo(() => parseRecitation(card.content), [card.content]);
  // -1 : rien d'affiché, l'utilisateur récite la première phrase de tête.
  const [index, setIndex] = useState(-1);
  const [finished, setFinished] = useState(false);
  const [round, setRound] = useState(0);
  const [status, setStatus] = useState<ProgressStatus | null>(null);
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [recording, setRecording] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const currentRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!userId) {
      setStatusLoaded(true);
      return;
    }
    let cancelled = false;
    supabase
      .from('progress')
      .select('status')
      .eq('user_id', userId)
      .eq('card_id', card.id)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        setStatus(data?.status ?? null);
        setStatusLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, card.id]);

  useEffect(() => {
    if (index >= 0) currentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [index]);

  // Sans mesure ligne à ligne, la base ne peut pas juger la récitation : la
  // fin d'un parcours compte une révision sans changer un statut « terminé »,
  // et l'utilisateur déclare lui-même qu'il la connaît par cœur.
  const recordedRound = useRef(-1);
  useEffect(() => {
    if (!finished || !user || !statusLoaded || recordedRound.current === round) return;
    recordedRound.current = round;
    setRecording(true);
    recordReview(card.id, status === 'termine' ? 'termine' : 'en_cours')
      .then(setStatus)
      .catch((err: Error) => setActionError(err.message))
      .finally(() => setRecording(false));
  }, [finished, user, statusLoaded, round, status, card.id]);

  async function markKnown() {
    setRecording(true);
    setActionError(null);
    try {
      setStatus(await recordReview(card.id, 'termine'));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erreur réseau.');
    } finally {
      setRecording(false);
    }
  }

  function next() {
    if (index + 1 >= lines.length) {
      buzz(12);
      setFinished(true);
    } else {
      setIndex(index + 1);
    }
  }

  function restart() {
    setIndex(-1);
    setFinished(false);
    setActionError(null);
    setRound((r) => r + 1);
  }

  useEffect(() => {
    if (finished) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        next();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const backTo = `/cards/${card.id}`;

  if (lines.length === 0) {
    return (
      <ReviewShell backTo={backTo} title={card.title}>
        <div className="empty">
          <p className="empty-title">Rien à réciter pour l'instant.</p>
        </div>
      </ReviewShell>
    );
  }

  if (finished) {
    return (
      <ReviewShell backTo={backTo} title={card.title}>
        <section className="result" aria-live="polite">
          <ScoreRing percent={100} perfect={status === 'termine'} label={<IconCheck size={40} strokeWidth={2.6} />} />
          <h1 className="result-title">Récitation terminée</h1>
          <p className="result-text">
            {lines.length} {lines.length > 1 ? 'phrases parcourues' : 'phrase parcourue'}.
          </p>
          {user ? (
            <p className="result-status">
              {recording ? 'Enregistrement…' : status === 'termine' ? 'Vous la connaissez par cœur' : null}
            </p>
          ) : (
            <p className="result-status">
              <Link to="/login">Connectez-vous</Link> pour garder votre progression.
            </p>
          )}
          {actionError && <p className="error">{actionError}</p>}
        </section>
        <div className="cta-bar cta-bar-stack">
          {user && status !== 'termine' && (
            <button type="button" className="btn btn-primary btn-block btn-large" onClick={markKnown} disabled={recording}>
              <IconCheck size={18} />
              Je la connais par cœur
            </button>
          )}
          <button
            type="button"
            className={`btn btn-block btn-large ${user && status !== 'termine' ? 'btn-ghost' : 'btn-primary'}`}
            onClick={restart}
          >
            <IconRetry size={18} />
            Recommencer
          </button>
          <Link to={backTo} className="btn btn-text btn-block">
            Retour à la carte
          </Link>
        </div>
      </ReviewShell>
    );
  }

  const shown = lines.slice(0, index + 1);
  const isLast = index + 1 >= lines.length;

  return (
    <ReviewShell
      backTo={backTo}
      title={card.title}
      progress={
        <div className="review-progress">
          <ProgressBar value={index + 1} max={lines.length} label="Phrases parcourues" tone="primary" />
          <span className="review-progress-count">
            {index + 1} / {lines.length}
          </span>
        </div>
      }
    >
      {/* Toute la zone de texte fait avancer : pas besoin de viser un bouton. */}
      <div className="recite" onClick={next} role="presentation">
        {index < 0 && (
          <p className="recite-intro">
            Récitez la première phrase de tête,
            <br />
            puis touchez pour vérifier.
          </p>
        )}
        {shown.map((item, i) => (
          <p key={i} ref={i === index ? currentRef : undefined} className={i === index ? 'recite-current' : 'recite-done'}>
            {item.text}
          </p>
        ))}
        {index >= 0 && !isLast && <p className="recite-next" aria-hidden="true">…</p>}
      </div>
      <div className="cta-bar">
        <button type="button" className="btn btn-primary btn-block btn-large" onClick={next}>
          {index < 0 ? 'Voir la première phrase' : isLast ? 'Terminer' : 'Phrase suivante'}
        </button>
      </div>
    </ReviewShell>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Commun                                   */
/* -------------------------------------------------------------------------- */

function ReviewShell({
  backTo,
  title,
  progress,
  children,
}: {
  backTo: string;
  title: string;
  progress?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <AppBar back={backTo} backIcon="close" backLabel="Quitter la révision" title={<span className="appbar-text">{title}</span>} />
      <main className="screen screen-review screen-with-cta">
        {progress}
        {children}
      </main>
    </>
  );
}

function ScoreRing({ percent, perfect, label }: { percent: number; perfect: boolean; label?: ReactNode }) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className={`ring${perfect ? ' ring-perfect' : ''}`}>
      <svg viewBox="0 0 120 120" width="148" height="148" aria-hidden="true">
        <circle cx="60" cy="60" r={radius} className="ring-track" />
        <circle
          cx="60"
          cy="60"
          r={radius}
          className="ring-value"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - percent / 100)}
        />
      </svg>
      <span className="ring-label">{label ?? `${percent}%`}</span>
      {perfect && (
        <span className="burst" aria-hidden="true">
          {Array.from({ length: 10 }).map((_, i) => (
            <i key={i} style={{ '--i': i } as CSSProperties} />
          ))}
        </span>
      )}
    </div>
  );
}
