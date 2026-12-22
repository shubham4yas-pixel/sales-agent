import {
  Building2,
  ClipboardCheck,
  Kanban,
  MessageSquareReply,
  SearchCheck,
  Send,
  SlidersHorizontal,
  Sparkles,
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
    label: "Command Centre",
    href: "/dashboard",
    icon: Sparkles,
  },
  {
    label: "Sales Pipeline",
    href: "/pipeline",
    icon: Kanban,
  },
  {
    label: "Approval & Outreach",
    href: "/outreach",
    icon: Send,
  },
  {
    label: "Replies & Follow-ups",
    href: "/followups",
    icon: MessageSquareReply,
  },
  {
    label: "Prospects",
    href: "/prospects",
    icon: ClipboardCheck,
  },
  {
    label: "Campaigns",
    href: "/campaigns",
    icon: Target,
  },
  {
    label: "Discover",
    href: "/discover",
    icon: SearchCheck,
  },
  {
    label: "Businesses",
    href: "/businesses",
    icon: Building2,
  },
  {
    label: "Settings",
    href: "/settings",
    icon: SlidersHorizontal,
  },
];
