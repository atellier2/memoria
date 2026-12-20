import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { IconBack, IconClose } from './Icons';

interface AppBarProps {
  // Destination du bouton retour ; absent sur l'écran d'accueil.
  back?: string;
  // Le retour prend la forme d'une croix : on quitte une activité (révision)
  // plutôt qu'on ne remonte d'un niveau.
  backIcon?: 'back' | 'close';
  backLabel?: string;
  title?: ReactNode;
  right?: ReactNode;
}

// Barre supérieure collante, une par écran : retour à gauche, titre, une
// seule action à droite. Les actions principales vivent en bas de l'écran,
// à portée de pouce.
export default function AppBar({ back, backIcon = 'back', backLabel = 'Retour', title, right }: AppBarProps) {
  return (
    <header className="appbar">
      <div className="appbar-side">
        {back && (
          <Link to={back} className="icon-btn" aria-label={backLabel}>
            {backIcon === 'close' ? <IconClose /> : <IconBack />}
          </Link>
        )}
      </div>
      <div className="appbar-title">{title}</div>
      <div className="appbar-side appbar-side-right">{right}</div>
    </header>
  );
}
