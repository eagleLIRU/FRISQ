/** The FRISQ logo mark on the left and the word FRISQ on the right: used in headers and the Blog toolbar. */
export function FrisqLockup({ className = '' }: { className?: string }) {
  return (
    <span className={`frisk-lockup ${className}`} aria-label="FRISQ" role="img">
      <img src="/frisk-mark.png" alt="" width={40} height={40} className="frisk-lockup-mark" aria-hidden="true" />
      <span className="frisk-lockup-word" aria-hidden="true">FRISQ</span>
    </span>
  );
}
