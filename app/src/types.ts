export type CardType = 'association' | 'recitation';
export type Visibility = 'public' | 'unlisted' | 'private';
export type ProgressStatus = 'en_cours' | 'termine';
export type CardStatus = 'normal' | 'signalee' | 'deleted';
export type UserRole = 'membre' | 'manager' | 'admin';

export interface Card {
  id: string;
  title: string;
  type: CardType;
  lang: string;
  content: string;
  visibility: Visibility;
  status: CardStatus;
  owner_id: string;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
}

// Colonnes chargées par la liste : tout sauf le contenu, inutile à l'affichage.
export type CardSummary = Omit<Card, 'content'>;
export const CARD_SUMMARY_COLUMNS = 'id, title, type, lang, visibility, status, owner_id, created_at, updated_at, updated_by';

export const VISIBILITY_LABELS: Record<Visibility, string> = {
  public: 'Publique',
  unlisted: 'Non listée',
  private: 'Privée',
};

export const VISIBILITY_HINTS: Record<Visibility, string> = {
  public: 'Visible de tous dans la liste',
  unlisted: 'Accessible par lien uniquement',
  private: 'Visible de vous seul',
};

export const TYPE_LABELS: Record<CardType, string> = {
  association: 'Association',
  recitation: 'Récitation',
};

export const TYPE_HINTS: Record<CardType, string> = {
  association: 'Indice → réponse, révisés dans le désordre',
  recitation: 'Un texte appris phrase par phrase',
};

export interface Progress {
  user_id: string;
  card_id: string;
  status: ProgressStatus;
  last_reviewed_at: string | null;
  review_count: number;
}

export interface PairProgress {
  user_id: string;
  card_id: string;
  line_key: string;
  mastered_at: string;
}

// Une révision archive une version antérieure de la carte : son contenu, son
// titre et sa langue, avec l'auteur et la date de CETTE version (migration
// 0008). `title` et `lang` sont nuls pour les révisions antérieures à 0008.
export interface CardRevision {
  id: number;
  card_id: string;
  content: string;
  title: string | null;
  lang: string | null;
  edited_by: string | null;
  edited_at: string;
}
