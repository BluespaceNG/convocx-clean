import React from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Archive,
  BarChart3,
  Check,
  CheckCircle,
  ChevronLeft,
  Clock,
  Code,
  DollarSign,
  Globe,
  Hexagon,
  Home,
  Inbox,
  LayoutGrid,
  Link2,
  Lock,
  Mail,
  Menu,
  MessageCircle,
  Phone as PhoneIcon,
  Plus,
  Radio,
  Search,
  Send,
  Settings,
  Star,
  Users,
  X,
  XCircle,
  AlertCircle,
} from 'lucide-react';

export type IconName =
  | 'home'
  | 'message'
  | 'dollar'
  | 'settings'
  | 'users'
  | 'radio'
  | 'inbox'
  | 'messages'
  | 'channels'
  | 'team'
  | 'search'
  | 'mail'
  | 'send'
  | 'facebook'
  | 'instagram'
  | 'twitter'
  | 'whatsapp'
  | 'chart'
  | 'template'
  | 'brand'
  | 'api'
  | 'support'
  | 'menu'
  | 'x'
  | 'plus'
  | 'check'
  | 'check-circle'
  | 'alert-circle'
  | 'lock'
  | 'chevron-left'
  | 'star'
  | 'archive'
  | 'clock'
  | 'x-circle'
  | 'globe'
  | 'fb'
  | 'insta'
  | 'collab'
  | 'automation'
  | 'analytics'
  | 'branding'
  | 'link'
  | 'message-call'
  | 'brand-hexagon'
  | 'tiktok'
  | 'message-square'
  | 'phone'
  | 'linkedin';

const iconMap: Record<IconName, LucideIcon> = {
  home: Home,
  message: Mail,
  dollar: DollarSign,
  settings: Settings,
  users: Users,
  radio: Radio,
  inbox: Inbox,
  messages: Mail,
  channels: Radio,
  team: Users,
  search: Search,
  mail: Mail,
  send: Send,
  facebook: Globe,
  instagram: Globe,
  twitter: Globe,
  whatsapp: MessageCircle,
  chart: BarChart3,
  template: LayoutGrid,
  brand: Hexagon,
  api: Code,
  support: PhoneIcon,
  menu: Menu,
  x: X,
  plus: Plus,
  check: Check,
  'check-circle': CheckCircle,
  'alert-circle': AlertCircle,
  lock: Lock,
  'chevron-left': ChevronLeft,
  star: Star,
  archive: Archive,
  clock: Clock,
  'x-circle': XCircle,
  globe: Globe,
  fb: Globe,
  insta: Globe,
  collab: Users,
  automation: Code,
  analytics: BarChart3,
  branding: Hexagon,
  link: Link2,
  'message-call': MessageCircle,
  'brand-hexagon': Hexagon,
  tiktok: Globe,
  'message-square': MessageCircle,
  phone: PhoneIcon,
  linkedin: Globe,
};

interface IconProps {
  name: IconName;
  size?: number;
  color?: string;
  className?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
  fill?: string;
  strokeWidth?: number;
  style?: React.CSSProperties;
}

export function Icon({ name, size = 20, color, className, 'aria-hidden': ariaHidden, fill, strokeWidth, style }: IconProps) {
  const LucideIcon = iconMap[name];
  if (!LucideIcon) return null;

  return (
    <LucideIcon
      size={size}
      color={color}
      className={className}
      aria-hidden={ariaHidden}
      fill={fill}
      strokeWidth={strokeWidth ?? 2}
      style={style}
    />
  );
}
