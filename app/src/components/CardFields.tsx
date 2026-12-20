import { useId } from 'react';
import type { CardType, Visibility } from '../types';
import { VISIBILITY_HINTS, VISIBILITY_LABELS } from '../types';
import { parseAssociation, parseRecitation } from '../lib/parseContent';
import { languageName, languageOptions } from '../lib/languages';

interface CardFieldsProps {
  type: CardType;
  title: string;
  onTitle: (value: string) => void;
  content: string;
  onContent: (value: string) => void;
  lang: string;
  onLang: (value: string) => void;
  visibility: Visibility;
  onVisibility: (value: Visibility) => void;
  // Faux : la visibilité est affichée pour information, sans pouvoir la
  // changer (seuls le propriétaire et la modération le peuvent).
  canChangeVisibility: boolean;
  autoFocusTitle?: boolean;
}

const PLACEHOLDERS: Record<CardType, string> = {
  association: '13 | Bouches-du-Rhône\n06 | Alpes-Maritimes\n75 | Paris',
  recitation: 'Maître Corbeau, sur un arbre perché,\nTenait en son bec un fromage.',
};

// Champs communs à la création et à l'édition. Le titre et le contenu sont au
// premier plan ; la langue et la visibilité, réglées une fois pour toutes,
// sont repliées sous « Réglages ».
export default function CardFields(props: CardFieldsProps) {
  const { type, title, onTitle, content, onContent, lang, onLang, visibility, onVisibility, canChangeVisibility } = props;
  const id = useId();
  const isAssociation = type === 'association';

  // Retour immédiat sur la syntaxe : combien de paires ou de phrases le texte
  // produit, et combien de lignes seront ignorées.
  const nonEmpty = content.split('\n').filter((l) => l.trim().length > 0).length;
  const parsed = isAssociation ? parseAssociation(content).length : parseRecitation(content).length;
  const ignored = nonEmpty - parsed;
  const unit = isAssociation ? (parsed > 1 ? 'paires' : 'paire') : parsed > 1 ? 'phrases' : 'phrase';

  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-title`}>Titre</label>
        <input
          id={`${id}-title`}
          required
          value={title}
          onChange={(e) => onTitle(e.target.value)}
          placeholder={isAssociation ? 'Ex. Départements français' : 'Ex. Le Corbeau et le Renard'}
          autoFocus={props.autoFocusTitle}
          enterKeyHint="next"
        />
      </div>

      <div className="field">
        <div className="field-label-row">
          <label htmlFor={`${id}-content`}>Contenu</label>
          <span className={`field-counter${ignored > 0 ? ' field-counter-warn' : parsed === 0 ? ' field-counter-empty' : ''}`} aria-live="polite">
            {parsed} {unit}
            {ignored > 0 && ` · ${ignored} ${ignored > 1 ? 'lignes ignorées' : 'ligne ignorée'}`}
          </span>
        </div>
        <textarea
          id={`${id}-content`}
          rows={10}
          value={content}
          onChange={(e) => onContent(e.target.value)}
          placeholder={PLACEHOLDERS[type]}
          spellCheck={!isAssociation}
          autoCapitalize="sentences"
        />
        <p className="hint">
          {isAssociation ? (
            <>
              Une paire par ligne : <code>indice | réponse</code>
            </>
          ) : (
            <>
              Une phrase par ligne, dans l'ordre. Le caractère <code>|</code> est réservé aux associations.
            </>
          )}
        </p>
      </div>

      <details className="settings">
        <summary>
          <span>Réglages</span>
          <span className="settings-summary">
            {languageName(lang)} · {VISIBILITY_LABELS[visibility]}
          </span>
        </summary>
        <div className="field">
          <label htmlFor={`${id}-lang`}>Langue</label>
          <select id={`${id}-lang`} value={lang} onChange={(e) => onLang(e.target.value)}>
            {languageOptions(lang).map((code) => (
              <option key={code} value={code}>
                {languageName(code)}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="field">
          <legend>Visibilité</legend>
          {canChangeVisibility ? (
            <div className="choice-list">
              {(Object.keys(VISIBILITY_LABELS) as Visibility[]).map((v) => (
                <label key={v} className={`choice${visibility === v ? ' choice-active' : ''}`}>
                  <input
                    type="radio"
                    name={`${id}-visibility`}
                    value={v}
                    checked={visibility === v}
                    onChange={() => onVisibility(v)}
                  />
                  <span className="choice-text">
                    <strong>{VISIBILITY_LABELS[v]}</strong>
                    <span>{VISIBILITY_HINTS[v]}</span>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p className="hint">
              {VISIBILITY_LABELS[visibility]} — seul le propriétaire de la carte peut la changer.
            </p>
          )}
        </fieldset>
      </details>
    </>
  );
}
