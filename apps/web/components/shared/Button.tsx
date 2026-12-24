"use client";

import React from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

// ── Button Variants ────────────────────────────────────────────────

const buttonVariants = cva(
  // Base
  "inline-flex items-center justify-center gap-2 font-semibold select-none touch-manipulation transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-base disabled:opacity-40 disabled:pointer-events-none",
  {
    variants: {
      variant: {
        primary:
          "bg-accent-primary text-white hover:bg-accent-primary-hover",
        secondary:
          "bg-bg-elevated text-text-primary border border-border-default hover:bg-bg-overlay hover:border-border-strong",
        ghost:
          "bg-transparent text-text-primary hover:bg-bg-elevated",
        danger:
          "bg-error/10 text-error border border-error/30 hover:bg-error/20",
        success:
          "bg-success/10 text-success border border-success/30 hover:bg-success/20",
      },
      size: {
        xs: "h-7 px-3 text-xs rounded-full",
        sm: "h-9 px-4 text-sm rounded-full",
        md: "h-11 px-5 text-sm rounded-full",
        lg: "h-13 px-6 text-base rounded-full",
        xl: "h-14 px-8 text-base rounded-full",
        icon: "h-10 w-10 rounded-full p-0",
        "icon-sm": "h-8 w-8 rounded-full p-0",
        "icon-lg": "h-12 w-12 rounded-full p-0",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  isLoading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  children?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      isLoading = false,
      leftIcon,
      rightIcon,
      children,
      disabled,
      ...props
    },
    ref
  ) => {
    return (
      <motion.button
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={disabled || isLoading}
        whileTap={{ scale: 0.96 }}
        transition={{ duration: 0.1 }}
        {...(props as React.ComponentPropsWithoutRef<typeof motion.button>)}
      >
        {isLoading ? (
          <Loader2 size={16} className="animate-spin" />
        ) : (
          leftIcon
        )}
        {children}
        {!isLoading && rightIcon}
      </motion.button>
    );
  }
);

Button.displayName = "Button";

// ── Action Button (round icon + label, on the coloured account cards) ──

interface ActionButtonProps {
  icon: React.ReactNode;
  label: string;
  onClick?: () => void;
  /** Render as a link instead of a button. */
  href?: string;
  disabled?: boolean;
  className?: string;
}

const actionTile =
  "w-14 h-14 rounded-2xl flex items-center justify-center bg-white/10 border border-white/15 text-white " +
  "group-hover:bg-white/20 group-active:scale-95 transition";
const actionLabel = "text-xs font-medium text-white/75 group-hover:text-white transition-colors";

export function ActionButton({ icon, label, onClick, href, disabled, className }: ActionButtonProps) {
  const body = (
    <>
      <span className={actionTile}>{icon}</span>
      <span className={actionLabel}>{label}</span>
    </>
  );
  const classes = cn("flex flex-col items-center gap-2 group disabled:opacity-40", className);
  if (href) {
    return (
      <Link href={href} className={classes}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={classes}>
      {body}
    </button>
  );
}

export { buttonVariants };
