export type ScoreTone = 'ok' | 'warn' | 'bad' | 'none';

/** Colour bands (documented on the Scoring page): 85+ good, 60-84 needs work, below 60 poor. */
export function scoreTone(score: number | null): ScoreTone {
  if (score === null) return 'none';
  if (score >= 85) return 'ok';
  if (score >= 60) return 'warn';
  return 'bad';
}

export const TONE_TEXT: Record<ScoreTone, string> = { ok: 'text-ok', warn: 'text-warn', bad: 'text-bad', none: 'text-faint' };
const TONE_WORD: Record<ScoreTone, string> = { ok: 'Good', warn: 'Needs work', bad: 'Poor', none: 'Not scored' };

export function ScoreChip({ score, className = '' }: { score: number | null; className?: string }) {
  const tone = scoreTone(score);
  return (
    <span className={`w95-tag min-w-9 justify-center font-mono font-bold tabular ${TONE_TEXT[tone]} ${className}`} title={score === null ? 'Not enough evidence for a score' : `Score ${score} of 100 (${TONE_WORD[tone]})`}>
      {score === null ? '--' : score}
    </span>
  );
}

/** The overall score: a sunken readout with a block progress bar underneath (Windows 95 style). */
export function ScoreRing({ score, size = 148, label = 'Overall score' }: { score: number | null; size?: number; label?: string }) {
  const tone = scoreTone(score);
  return (
    <div className="grid gap-2" style={{ width: Math.max(size, 148) }} role="img" aria-label={score === null ? `${label}: not enough evidence` : `${label}: ${score} out of 100, ${TONE_WORD[tone]}`}>
      <div className="w95-sunk grid place-content-center gap-1 px-3 py-4 text-center" style={{ minHeight: size * 0.72 }}>
        <span className={`font-mono text-5xl font-bold leading-none tabular ${TONE_TEXT[tone]}`}>{score === null ? '--' : score}</span>
        <span className="text-xs text-faint">{score === null ? 'insufficient evidence' : `of 100 · ${TONE_WORD[tone]}`}</span>
      </div>
      <div className="w95-progress" role="presentation">
        <div className={`w95-bar is-${tone}`} style={{ width: `${score ?? 0}%` }} />
      </div>
    </div>
  );
}

export function MiniBar({ value, tone }: { value: number | null; tone: ScoreTone }) {
  return (
    <div className="w95-progress is-thin" role="presentation">
      <div className={`w95-bar is-${tone}`} style={{ width: `${value ?? 0}%` }} />
    </div>
  );
}
