"use client";

import React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { cardVariants, cardHoverVariants } from "@/lib/animations";

// ── Glass Card ────────────────────────────────────────────────────

interface GlassCardProps {
  children: React.ReactNode;
  className?: string;
  hover?: boolean;
  onClick?: () => void;
  padding?: "none" | "sm" | "md" | "lg";
  glow?: "violet" | "emerald" | "none";
  animate?: boolean;
}

const paddingMap = {
  none: "",
  sm: "p-4",
  md: "p-5",
  lg: "p-6",
};

export function GlassCard({
  children,
  className,
  hover = false,
  onClick,
  padding = "md",
  glow = "none",
  animate = false,
}: GlassCardProps) {
  const glowClass = {
    violet: "glow-violet",
    emerald: "glow-emerald",
    none: "",
  }[glow];

  return (
    <motion.div
      variants={animate ? cardVariants : undefined}
      initial={animate ? "initial" : undefined}
      animate={animate ? "animate" : undefined}
      whileTap={hover ? { scale: 0.99 } : undefined}
      onClick={onClick}
      className={cn(
        "glass rounded-2xl",
        paddingMap[padding],
        glowClass,
        hover && "cursor-pointer",
        className
      )}
    >
      {children}
    </motion.div>
  );
}

// ── Wallet Card (Main Wallet — violet gradient) ───────────────────

interface WalletCardProps {
  balance: number;
  currency?: string;
  cardNumber?: string;
  isVisible?: boolean;
  onToggleVisibility?: () => void;
  className?: string;
  children?: React.ReactNode;
}

export function WalletCard({
  balance,
  currency = "USD",
  cardNumber = "**** 4291",
  isVisible = true,
  onToggleVisibility,
  className,
  children,
}: WalletCardProps) {
  return (
    <motion.div
      variants={cardVariants}
      initial="initial"
      animate="animate"
      className={cn(
        "relative overflow-hidden rounded-2xl p-6",
        "gradient-wallet",
        "border border-violet-800/30",
        className
      )}
    >

      <div className="relative z-10">
        {children}
      </div>
    </motion.div>
  );
}

// ── Savings Card (Normal Savings — emerald gradient) ──────────────

interface SavingsCardProps {
  balance: number;
  currency?: string;
  className?: string;
  children?: React.ReactNode;
}

export function SavingsCard({
  balance,
  currency = "USD",
  className,
  children,
}: SavingsCardProps) {
  return (
    <motion.div
      variants={cardVariants}
      initial="initial"
      animate="animate"
      className={cn(
        "relative overflow-hidden rounded-2xl p-6",
        "gradient-savings",
        "border border-emerald-800/30",
        className
      )}
    >

      <div className="relative z-10">
        {children}
      </div>
    </motion.div>
  );
}

// ── Strict Savings Card ───────────────────────────────────────────

interface StrictSavingsCardProps {
  balance: number;
  currency?: string;
  className?: string;
  children?: React.ReactNode;
}

export function StrictSavingsCard({
  balance,
  currency = "USD",
  className,
  children,
}: StrictSavingsCardProps) {
  return (
    <motion.div
      variants={cardVariants}
      initial="initial"
      animate="animate"
      className={cn(
        "relative overflow-hidden rounded-2xl p-6",
        "gradient-strict",
        "border border-violet-900/40",
        className
      )}
    >

      <div className="relative z-10">
        {children}
      </div>
    </motion.div>
  );
}
