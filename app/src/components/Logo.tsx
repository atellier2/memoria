// Le logo : deux cartes décalées, l'une retournée. Même dessin que l'icône de
// l'application (public/icon.svg), en version intégrée au texte.
export default function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="16" fill="var(--primary)" />
      <rect x="14" y="17" width="26" height="34" rx="5" transform="rotate(-10 27 34)" fill="var(--accent)" />
      <rect x="25" y="13" width="26" height="34" rx="5" transform="rotate(8 38 30)" fill="#fffdf8" />
      <path d="M32 26.5h12M32 32h8" stroke="var(--primary)" strokeWidth="3" strokeLinecap="round" transform="rotate(8 38 30)" />
    </svg>
  );
}
