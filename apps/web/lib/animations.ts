// Framer Motion variants. Entry animations are kept short and use opacity
// only: content should appear, not slide or bounce in.

import { type Variants, type Transition } from "framer-motion";


// ── Transitions ───────────────────────────────────────────────────

const transitions = {
  spring: {
    type: "spring",
    stiffness: 300,
    damping: 30,
  } satisfies Transition,

  springBouncy: {
    type: "spring",
    stiffness: 400,
    damping: 20,
  } satisfies Transition,

  smooth: {
    type: "tween",
    ease: [0.4, 0, 0.2, 1],
    duration: 0.25,
  } satisfies Transition,

  snappy: {
    type: "tween",
    ease: [0.4, 0, 0.6, 1],
    duration: 0.15,
  } satisfies Transition,

  expoOut: {
    type: "tween",
    ease: [0.22, 1, 0.36, 1],
    duration: 0.35,
  } satisfies Transition,

  slow: {
    type: "tween",
    ease: [0.4, 0, 0.2, 1],
    duration: 0.5,
  } satisfies Transition,
};

// ── Card Animations ───────────────────────────────────────────────

export const cardVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: transitions.snappy },
};

export const cardHoverVariants: Variants = {
  rest: { scale: 1, y: 0 },
  hover: {
    scale: 1.015,
    y: -2,
    transition: transitions.spring,
  },
  tap: { scale: 0.98, y: 0, transition: transitions.snappy },
};

// ── Stagger Lists ─────────────────────────────────────────────────

export const staggerContainer: Variants = {
  initial: {},
  animate: {},
};

export const staggerItem: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: transitions.snappy },
};

// ── Balance / Number ──────────────────────────────────────────────

export const balanceRevealVariants: Variants = {
  hidden: { opacity: 0, transition: transitions.snappy },
  visible: { opacity: 1, transition: transitions.snappy },
};

// ── Modals & Overlays ─────────────────────────────────────────────

export const backdropVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.2 } },
  exit: { opacity: 0, transition: { duration: 0.15 } },
};

export const modalVariants: Variants = {
  initial: { opacity: 0, scale: 0.9, y: 20 },
  animate: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: transitions.spring,
  },
  exit: {
    opacity: 0,
    scale: 0.95,
    y: 10,
    transition: transitions.snappy,
  },
};
