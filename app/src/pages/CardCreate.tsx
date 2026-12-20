import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { TYPE_HINTS, TYPE_LABELS, type CardType, type Visibility } from '../types';
import { useAuth } from '../context/auth';
import AppBar from '../components/AppBar';
import CardFields from '../components/CardFields';
import { toast } from '../lib/toast';
import { IconLines, IconPairs } from '../components/Icons';

export default function CardCreate() {
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();

  const [type, setType] = useState<CardType>('association');
  const [title, setTitle] = useState('');
  const [lang, setLang] = useState('fr');
  const [visibility, setVisibility] = useState<Visibility>('public');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Un visiteur n'a rien à faire d'un formulaire grisé : on l'envoie se
  // connecter, avec retour ici ensuite.
  if (!authLoading && !user) return <Navigate to="/login?next=/cards/new" replace />;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setError(null);
    try {
      const { data, error } = await supabase
        .from('cards')
        .insert({ title: title.trim(), type, lang, visibility, content, owner_id: user.id })
        .select('id')
        .single();
      if (error) {
        setError(error.message);
        return;
      }
      toast('Carte créée');
      navigate(`/cards/${data.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur réseau.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <AppBar back="/" title={<span className="appbar-text">Nouvelle carte</span>} />
      <form className="screen screen-with-cta form" onSubmit={handleSubmit}>
        <fieldset className="field">
          <legend>Type de carte</legend>
          <div className="type-picker">
            {(['association', 'recitation'] as CardType[]).map((t) => (
              <label key={t} className={`type-option type-option-${t}${type === t ? ' type-option-active' : ''}`}>
                <input type="radio" name="type" value={t} checked={type === t} onChange={() => setType(t)} />
                <span className="type-tile" aria-hidden="true">
                  {t === 'association' ? <IconPairs size={22} /> : <IconLines size={22} />}
                </span>
                <strong>{TYPE_LABELS[t]}</strong>
                <span>{TYPE_HINTS[t]}</span>
              </label>
            ))}
          </div>
          <p className="hint">Le type ne pourra plus être changé.</p>
        </fieldset>

        <CardFields
          type={type}
          title={title}
          onTitle={setTitle}
          content={content}
          onContent={setContent}
          lang={lang}
          onLang={setLang}
          visibility={visibility}
          onVisibility={setVisibility}
          canChangeVisibility
        />

        {error && <p className="error">{error}</p>}

        <div className="cta-bar">
          <button type="submit" className="btn btn-primary btn-block btn-large" disabled={saving || !user || !title.trim()}>
            {saving ? 'Création…' : 'Créer la carte'}
          </button>
        </div>
      </form>
    </>
  );
}
