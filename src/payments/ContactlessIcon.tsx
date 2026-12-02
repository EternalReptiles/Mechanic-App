/**
 * Apple's Tap to Pay symbol: SF Symbols "wave.3.right.circle.fill" – three waves inside a filled circle
 * (Apple requires this symbol for Tap to Pay on iPhone, not other contactless icons).
 */
export default function ContactlessIcon({ size = 22, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="ttp-symbol">
      <circle cx="12" cy="12" r="11" fill={color} />
      <g fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round">
        <path d="M8.9 9.6a3.4 3.4 0 0 1 0 4.8" />
        <path d="M11.4 7.4a6.5 6.5 0 0 1 0 9.2" />
        <path d="M13.9 5.2a9.6 9.6 0 0 1 0 13.6" />
      </g>
    </svg>
  );
}
