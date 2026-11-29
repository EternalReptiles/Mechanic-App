import type { LucideIcon } from 'lucide-react';

/** A small line icon that sits inline with text (buttons, headings, labels) – the same set as the bottom bar. */
export default function Ico({ n: Icon, className = '' }: { n: LucideIcon; className?: string }) {
  return <Icon className={`ico ${className}`.trim()} aria-hidden="true" />;
}
