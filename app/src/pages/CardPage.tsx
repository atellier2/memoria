import { useEffect, useState } from 'react';
import { Outlet, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import type { Card, CardStatus } from '../types';
import { useAuth } from '../context/auth';
import AppBar from '../components/AppBar';
import Sheet, { ConfirmSheet, SheetAction } from '../components/Sheet';
import { toast } from '../lib/toast';
import { IconEdit, IconFlag, IconRestore, IconTrash } from '../components/Icons';

export interface CardOutletContext {
  card: Card;
  setCard: (card: Card) => void;
  // Ouvre le menu d'actions de la carte (modifier, signaler, modérer) ; nul
  // quand aucune action n'est possible, le bouton ⋯ est alors masqué.
  openMenu: (() => void) | null;
  // Propriétaire ou manager/admin : seuls autorisés à changer la visibilité
  // (règle portée par la base, migration 0008).
  canChangeVisibility: boolean;
}

const STATUS_TOASTS: Record<CardStatus, string> = {
  normal: 'Carte remise en circulation',
  signalee: 'Carte signalée à la modération',
  deleted: 'Carte supprimée',
};

export default function CardPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, role } = useAuth();
  const canModerate = role === 'manager' || role === 'admin';
  const [card, setCard] = useState<Card | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirm, setConfirm] = useState<'report' | 'delete' | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusSaving, setStatusSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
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

  async function changeStatus(status: CardStatus) {
    if (!card) return;
    setStatusSaving(true);
    setStatusError(null);
    try {
      const { data, error } = await supabase
        .from('cards')
        .update({ status })
        .eq('id', card.id)
        .select('*')
        .single();
      if (error) {
        setStatusError(error.message);
        return;
      }
      setCard(data as Card);
      setConfirm(null);
      setMenuOpen(false);
      toast(STATUS_TOASTS[status]);
      if (status === 'deleted') navigate('/');
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Erreur réseau.');
    } finally {
      setStatusSaving(false);
    }
  }

  if (loading || error || !card) {
    return (
      <>
        <AppBar back="/" />
        <main className="screen">
          {loading ? (
            <div className="skeleton-block" aria-busy="true" aria-label="Chargement" />
          ) : error ? (
            <p className="error">{error}</p>
          ) : (
            <div className="empty">
              <p className="empty-title">Carte introuvable.</p>
              <p className="hint">Elle a peut-être été supprimée, ou elle est privée.</p>
            </div>
          )}
        </main>
      </>
    );
  }

  // Un manager remet en circulation une carte supprimée, ou lève le
  // signalement d'une carte signalée : dans les deux cas, retour à 'normal'.
  const canRestore = Boolean(user) && canModerate && card.status !== 'normal';
  // Signaler ne vaut que pour une carte normale : la base refuse le reste.
  const canReport = Boolean(user) && card.status === 'normal';
  const canDelete = Boolean(user) && canModerate && card.status !== 'deleted';
  const canEdit = Boolean(user);
  const hasMenu = canEdit || canRestore || canReport || canDelete;

  return (
    <>
      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title={card.title}>
        {canEdit && (
          <SheetAction
            icon={<IconEdit />}
            onClick={() => {
              setMenuOpen(false);
              navigate(`/cards/${card.id}/edit`);
            }}
          >
            Modifier
          </SheetAction>
        )}
        {canRestore && (
          <SheetAction icon={<IconRestore />} onClick={() => changeStatus('normal')} disabled={statusSaving}>
            {card.status === 'deleted' ? 'Restaurer la carte' : 'Lever le signalement'}
          </SheetAction>
        )}
        {canReport && (
          <SheetAction
            icon={<IconFlag />}
            onClick={() => {
              setMenuOpen(false);
              setConfirm('report');
            }}
          >
            Signaler un contenu inapproprié
          </SheetAction>
        )}
        {canDelete && (
          <SheetAction
            icon={<IconTrash />}
            tone="danger"
            onClick={() => {
              setMenuOpen(false);
              setConfirm('delete');
            }}
          >
            Supprimer
          </SheetAction>
        )}
        {statusError && <p className="error">{statusError}</p>}
      </Sheet>

      <ConfirmSheet
        open={confirm === 'report'}
        title="Signaler cette carte ?"
        message={
          <>
            La modération sera prévenue et examinera son contenu.
            {statusError && <p className="error">{statusError}</p>}
          </>
        }
        confirmLabel="Signaler"
        busy={statusSaving}
        onConfirm={() => changeStatus('signalee')}
        onCancel={() => {
          setConfirm(null);
          setStatusError(null);
        }}
      />
      <ConfirmSheet
        open={confirm === 'delete'}
        title="Supprimer cette carte ?"
        message={
          <>
            « {card.title} » disparaîtra de la liste. Un manager pourra la restaurer.
            {statusError && <p className="error">{statusError}</p>}
          </>
        }
        confirmLabel="Supprimer"
        tone="danger"
        busy={statusSaving}
        onConfirm={() => changeStatus('deleted')}
        onCancel={() => {
          setConfirm(null);
          setStatusError(null);
        }}
      />

      <Outlet
        context={
          {
            card,
            setCard,
            openMenu: hasMenu ? () => setMenuOpen(true) : null,
            canChangeVisibility: Boolean(user) && (user?.id === card.owner_id || canModerate),
          } satisfies CardOutletContext
        }
      />
    </>
  );
}
