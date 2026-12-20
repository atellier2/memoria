interface ProgressBarProps {
  value: number;
  max: number;
  label: string;
  tone?: 'success' | 'primary';
}

export default function ProgressBar({ value, max, label, tone = 'success' }: ProgressBarProps) {
  const ratio = max > 0 ? Math.min(value / max, 1) : 0;
  return (
    <div
      className={`progress progress-${tone}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
    >
      <div className="progress-fill" style={{ width: `${ratio * 100}%` }} />
    </div>
  );
}
