// Messages éphémères (« Enregistré », « Carte signalée »…). Un événement
// global plutôt qu'un contexte : n'importe quel écran peut en émettre, même
// juste avant de naviguer vers un autre. Affichés par <Toaster />.
export const TOAST_EVENT = 'memoria:toast';

export function toast(message: string) {
  window.dispatchEvent(new CustomEvent<string>(TOAST_EVENT, { detail: message }));
}
