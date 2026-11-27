"use client";

import { AnimatePresence, motion, type HTMLMotionProps } from "motion/react";
import * as React from "react";

/** Fades/slides a block in on mount. */
export function FadeIn({ delay = 0, y = 10, ...props }: HTMLMotionProps<"div"> & { delay?: number; y?: number }) {
  return <motion.div initial={{ opacity: 0, y }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, delay, ease: [0.16, 1, 0.3, 1] }} {...props} />;
}

/** Container + item pair for staggered list entrances. */
export const listVariants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.045 } },
};
export const itemVariants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: 0.3, ease: [0.16, 1, 0.3, 1] as const } },
};

export function StaggerList({ as = "div", children, className, ...rest }: { as?: "div" | "ul" | "ol"; children: React.ReactNode; className?: string } & Record<string, unknown>) {
  const Comp = as === "ul" ? motion.ul : as === "ol" ? motion.ol : motion.div;
  return (
    <Comp variants={listVariants} initial="hidden" animate="show" className={className} {...rest}>
      {children}
    </Comp>
  );
}

export function StaggerItem({ as = "div", ...props }: HTMLMotionProps<"div"> & { as?: "div" | "li" }) {
  if (as === "li") return <motion.li variants={itemVariants} {...(props as HTMLMotionProps<"li">)} />;
  return <motion.div variants={itemVariants} {...props} />;
}

/** Slide between wizard steps keyed by `step`. */
export function StepTransition({ step, children, className }: { step: string; children: React.ReactNode; className?: string }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={step}
        className={className}
        initial={{ opacity: 0, x: 24 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: -24 }}
        transition={{ duration: 0.22, ease: "easeOut" }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
