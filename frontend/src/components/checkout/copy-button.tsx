"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

/** Small copy-to-clipboard button for docs code blocks. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? `Copied ${label}` : `Copy ${label}`}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-[#9fb8b2] transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-[#2bc2ab]"
    >
      {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
