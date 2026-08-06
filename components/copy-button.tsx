'use client';

import { useState } from 'react';

/**
 * The report's promise is "don't describe the fix, hand it over". That only holds
 * if the handover is one click.
 */
export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          // Clipboard API needs a secure context; fall back to a manual select.
          const area = document.createElement('textarea');
          area.value = text;
          document.body.appendChild(area);
          area.select();
          document.execCommand('copy');
          area.remove();
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }}
      className="no-print shrink-0 rounded-md border border-rule bg-raised px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:border-rule-strong hover:text-ink"
      aria-live="polite"
    >
      {copied ? 'Copied' : label}
    </button>
  );
}
