import {
  Building2,
  ClipboardCheck,
  LayoutDashboard,
  SearchCheck,
  SlidersHorizontal,
  Target,
  type LucideIcon,
} from "lucide-react";

export interface AppNavItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

export const APP_NAV_ITEMS: AppNavItem[] = [
  {
    label: "Dashboard",
    href: "/dashboard",
    icon: LayoutDashboard,
  },
  {
    label: "Business Profiles",
    href: "/businesses",
    icon: Building2,
  },
  {
    label: "Campaigns",
    href: "/campaigns",
    icon: Target,
  },
  {
    label: "Discover Prospects",
    href: "/discover",
    icon: SearchCheck,
  },
  {
    label: "Prospect Review",
    href: "/prospects",
    icon: ClipboardCheck,
  },
  {
    label: "Settings",
    href: "/settings",
    icon: SlidersHorizontal,
  },
];
