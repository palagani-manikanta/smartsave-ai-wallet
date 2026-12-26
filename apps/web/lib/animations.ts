// Framer Motion variants for the few things that animate: modals and the
// show/hide balance toggle. Short fades, no bounce.

import { type Variants, type Transition } from "framer-motion";

const snappy = { type: "tween", ease: [0.4, 0, 0.6, 1], duration: 0.15 } satisfies Transition;

export const balanceRevealVariants: Variants = {
  hidden: { opacity: 0, transition: snappy },
  visible: { opacity: 1, transition: snappy },
};

export const backdropVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.2 } },
  exit: { opacity: 0, transition: { duration: 0.15 } },
};

export const modalVariants: Variants = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { type: "tween", ease: [0.22, 1, 0.36, 1], duration: 0.2 } },
  exit: { opacity: 0, transition: snappy },
};
