import { BookOpen, Coffee, Lamp, ShoppingBag, type LucideIcon } from "lucide-react";

const ART: Record<string, { icon: LucideIcon; from: string; to: string }> = {
  "aurora-lamp": { icon: Lamp, from: "#4338ca", to: "#a78bfa" },
  "kaveri-mug": { icon: Coffee, from: "#c2410c", to: "#f59e0b" },
  "nova-notebook": { icon: BookOpen, from: "#0b6e62", to: "#2bb3a1" },
  "meridian-tote": { icon: ShoppingBag, from: "#1d3a5f", to: "#c9a227" },
};

/** Original abstract product illustration: gradient tile with a line icon. */
export function ProductArt({ id, name }: { id: string; name: string }) {
  const art = ART[id] ?? { icon: ShoppingBag, from: "#0b6e62", to: "#f2a71b" };
  const Icon = art.icon;
  return (
    <div
      role="img"
      aria-label={name}
      className="flex aspect-[4/3] items-center justify-center rounded-lg"
      style={{ background: `linear-gradient(135deg, ${art.from}, ${art.to})` }}
    >
      <Icon className="h-16 w-16 text-white/90" strokeWidth={1.5} aria-hidden />
    </div>
  );
}
