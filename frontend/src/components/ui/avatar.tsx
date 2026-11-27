import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";

// Hand-picked gradient pairs; every name maps to one deterministically.
const PALETTE: [string, string][] = [
  ["#0ea5a4", "#0b6e62"],
  ["#f59e0b", "#d97706"],
  ["#8b5cf6", "#6d28d9"],
  ["#ec4899", "#be185d"],
  ["#3b82f6", "#1d4ed8"],
  ["#10b981", "#047857"],
  ["#f97316", "#c2410c"],
  ["#06b6d4", "#0e7490"],
  ["#ef4444", "#b91c1c"],
  ["#84cc16", "#4d7c0f"],
];

export function avatarColors(seed: string | null | undefined): [string, string] {
  const s = (seed ?? "?").toLowerCase();
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
}

export function Avatar({
  name,
  seed,
  size = "md",
  className,
}: {
  name: string | null | undefined;
  seed?: string | null;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
}) {
  const [a, b] = avatarColors(seed ?? name);
  const sizes = { sm: "h-8 w-8 text-xs", md: "h-10 w-10 text-sm", lg: "h-12 w-12 text-base", xl: "h-16 w-16 text-xl" };
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white shadow-sm ring-2 ring-card", sizes[size], className)}
      style={{ backgroundImage: `linear-gradient(135deg, ${a}, ${b})` }}
    >
      {initials(name)}
    </span>
  );
}
