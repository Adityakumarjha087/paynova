import { BookOpen, Coffee, Lamp, ShoppingBag, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const ART: Record<string, { icon: LucideIcon; from: string; to: string; spark: string; tag: string }> = {
  "aurora-lamp": { icon: Lamp, from: "#312e81", to: "#a78bfa", spark: "#fde68a", tag: "Lighting" },
  "kaveri-mug": { icon: Coffee, from: "#9a3412", to: "#f59e0b", spark: "#fef3c7", tag: "Kitchen" },
  "nova-notebook": { icon: BookOpen, from: "#0a5f55", to: "#2bb3a1", spark: "#f2a71b", tag: "Stationery" },
  "meridian-tote": { icon: ShoppingBag, from: "#0f2238", to: "#c9a227", spark: "#fef9c3", tag: "Carry" },
};

export function productTag(id: string): string {
  return ART[id]?.tag ?? "Goods";
}

/** Original abstract product illustration: layered gradient scene with a line icon. */
export function ProductArt({ id, name, className, size = "md" }: { id: string; name: string; className?: string; size?: "sm" | "md" }) {
  const art = ART[id] ?? { icon: ShoppingBag, from: "#0b6e62", to: "#f2a71b", spark: "#fff7e0", tag: "Goods" };
  const Icon = art.icon;
  return (
    <div
      role="img"
      aria-label={name}
      className={cn("relative isolate flex items-center justify-center overflow-hidden", size === "md" ? "aspect-[4/3] rounded-2xl" : "aspect-square rounded-xl", className)}
      style={{ background: `linear-gradient(140deg, ${art.from}, ${art.to})` }}
    >
      <span aria-hidden className="absolute -right-8 -top-8 -z-10 h-2/3 w-2/3 rounded-full opacity-30 blur-2xl" style={{ background: art.spark }} />
      <span aria-hidden className="absolute -bottom-10 -left-6 -z-10 h-1/2 w-3/4 rounded-full bg-black/20 blur-2xl" />
      <svg aria-hidden viewBox="0 0 100 75" className="absolute inset-0 -z-10 h-full w-full opacity-25" preserveAspectRatio="none">
        <circle cx="50" cy="40" r="26" fill="none" stroke="#fff" strokeWidth="0.6" />
        <circle cx="50" cy="40" r="36" fill="none" stroke="#fff" strokeWidth="0.4" />
      </svg>
      <span
        aria-hidden
        className={cn(
          "flex items-center justify-center rounded-[28%] border border-white/30 bg-white/15 shadow-2xl backdrop-blur-sm transition-transform duration-500 group-hover:-translate-y-1 group-hover:rotate-[-4deg]",
          size === "md" ? "h-24 w-24" : "h-10 w-10",
        )}
      >
        <Icon className={cn("text-white drop-shadow", size === "md" ? "h-12 w-12" : "h-5 w-5")} strokeWidth={1.5} />
      </span>
      {size === "md" && (
        <span aria-hidden className="absolute bottom-3 h-2 w-16 rounded-full bg-black/25 blur-sm" />
      )}
    </div>
  );
}
