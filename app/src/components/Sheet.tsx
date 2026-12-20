import { useEffect, useId, type ReactNode } from 'react';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
}

// Panneau qui monte du bas de l'écran : menus d'actions et confirmations. Sur
// téléphone, il reste à portée de pouce ; sur grand écran, il se centre.
export default function Sheet({ open, onClose, title, children }: SheetProps) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grip" aria-hidden="true" />
        {title && (
          <h2 className="sheet-title" id={titleId}>
            {title}
          </h2>
        )}
        {children}
      </div>
    </div>
  );
}

interface SheetActionProps {
  icon?: ReactNode;
  children: ReactNode;
  onClick: () => void;
  tone?: 'danger';
  disabled?: boolean;
}

export function SheetAction({ icon, children, onClick, tone, disabled }: SheetActionProps) {
  return (
    <button
      type="button"
      className={`sheet-action${tone === 'danger' ? ' sheet-action-danger' : ''}`}
      onClick={onClick}
      disabled={disabled}
    >
      {icon && <span className="sheet-action-icon">{icon}</span>}
      <span>{children}</span>
    </button>
  );
}

interface ConfirmSheetProps {
  open: boolean;
  title: string;
  message?: ReactNode;
  confirmLabel: string;
  tone?: 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

// Remplace window.confirm : même décision binaire, dans le style de l'app, et
// le bouton de confirmation sous le pouce.
export function ConfirmSheet({ open, title, message, confirmLabel, tone, busy, onConfirm, onCancel }: ConfirmSheetProps) {
  return (
    <Sheet open={open} onClose={onCancel} title={title}>
      {message && <div className="sheet-message">{message}</div>}
      <div className="sheet-buttons">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
        <button
          type="button"
          className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
          onClick={onConfirm}
          disabled={busy}
        >
          {confirmLabel}
        </button>
      </div>
    </Sheet>
  );
}
