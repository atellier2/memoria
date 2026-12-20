// Une carte « non sue » revient après REQUEUE_MIN_GAP à REQUEUE_MAX_GAP
// autres cartes : assez tard pour que la réponse ne soit plus en mémoire
// immédiate (la redonner tout de suite ne prouve rien), assez tôt pour la
// retravailler pendant que l'échec est frais. Quand il reste moins de cartes
// que ça, elle passe en dernier — l'écart le plus long possible.
// (L'ancien tirage uniforme sur les n cartes restantes la faisait revenir
// juste après la carte suivante une fois sur n : une fois sur cinq dans une
// file de 5, et pouvait aussi la repousser tout au bout d'une longue file.)
const REQUEUE_MIN_GAP = 4;
const REQUEUE_MAX_GAP = 7;

export function requeuePosition(remaining: number, random = Math.random): number {
  const gap = REQUEUE_MIN_GAP + Math.floor(random() * (REQUEUE_MAX_GAP - REQUEUE_MIN_GAP + 1));
  return Math.min(remaining, gap);
}
