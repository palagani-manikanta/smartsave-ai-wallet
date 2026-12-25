import { Home, PiggyBank, Settings, Shield, Wallet, type LucideIcon } from "lucide-react";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  match: RegExp;
}

/** The five main sections. Bottom bar on phones, links in the top bar on wide screens. */
export const navItems: NavItem[] = [
  { label: "Home", href: "/", icon: Home, match: /^\/$/ },
  { label: "Wallet", href: "/wallet", icon: Wallet, match: /^\/wallet/ },
  { label: "Savings", href: "/savings", icon: PiggyBank, match: /^\/savings(?!\/strict)/ },
  { label: "Strict", href: "/savings/strict", icon: Shield, match: /^\/savings\/strict/ },
  { label: "Settings", href: "/settings", icon: Settings, match: /^\/(settings|profile|history)/ },
];
