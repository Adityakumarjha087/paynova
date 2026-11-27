import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
  {
    variants: {
      variant: {
        default:
          "bg-gradient-to-b from-[color-mix(in_oklab,var(--primary),white_10%)] to-primary text-primary-foreground shadow-[var(--shadow-glow)] hover:brightness-110",
        outline: "border border-border bg-card shadow-sm hover:bg-muted hover:border-primary/40",
        ghost: "hover:bg-muted",
        destructive: "bg-destructive text-white shadow-sm hover:brightness-110",
        accent: "bg-brand-2 text-[#2b1a00] shadow-sm hover:brightness-105",
      },
      size: { default: "h-10 px-4 py-2", sm: "h-8 rounded-lg px-3", lg: "h-12 px-6 text-base", icon: "h-9 w-9" },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />
  ),
);
Button.displayName = "Button";
