import React from 'react';
import { NavLink } from 'react-router-dom';

// Inner navigation shared by the Settings and Profile pages, mirroring the
// canonical settings mockups. Items without a route yet render as muted,
// non-interactive entries.
const ICONS: Record<string, React.ReactNode> = {
  channels: <><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></>,
  team: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></>,
  routing: <><circle cx="12" cy="12" r="3"/><path d="M21 12a9 9 0 0 0-18 0"/></>,
  billing: <><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></>,
  profile: <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></>,
  notifications: <><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></>,
  apiKeys: <><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777z"/><line x1="10" y1="10" x2="21" y2="21"/></>,
  webhooks: <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></>,
  roles: <><circle cx="12" cy="12" r="3"/><path d="M12 2a10 10 0 1 0 10 10"/><path d="M22 12h-4"/><path d="M12 6v6l3 3"/></>,
};

interface NavEntry {
  label: string;
  icon: string;
  to?: string;
}

const SECTIONS: { title: string; items: NavEntry[] }[] = [
  {
    title: 'Workspace',
    items: [
      { label: 'Channels', icon: 'channels', to: '/settings' },
      { label: 'Team', icon: 'team', to: '/team' },
      { label: 'Routing', icon: 'routing' },
      { label: 'Roles & Permissions', icon: 'roles', to: '/settings/roles' },
      { label: 'Billing', icon: 'billing', to: '/billing' },
    ],
  },
  {
    title: 'Personal',
    items: [
      { label: 'Profile', icon: 'profile', to: '/profile' },
      { label: 'Notifications', icon: 'notifications' },
    ],
  },
  {
    title: 'Developer',
    items: [
      { label: 'API Keys', icon: 'apiKeys' },
      { label: 'Webhooks', icon: 'webhooks' },
    ],
  },
];

export function SettingsNav({ active }: { active?: string }) {
  return (
    <nav className="settings-nav" aria-label="Settings navigation">
      {SECTIONS.map((section) => (
        <React.Fragment key={section.title}>
          <div className="nav-section">{section.title}</div>
          {section.items.map((item) => {
            const icon = (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {ICONS[item.icon]}
              </svg>
            );
            if (!item.to) {
              return (
                <span key={item.label} className="nav-link muted" aria-disabled="true" title="Coming soon">
                  {icon}{item.label}
                </span>
              );
            }
            const isActive = active ? active === item.label : undefined;
            return (
              <NavLink
                key={item.label}
                to={item.to}
                end={item.to === '/settings'}
                className={`nav-link${isActive ? ' active' : ''}`}
              >
                {icon}{item.label}
              </NavLink>
            );
          })}
        </React.Fragment>
      ))}
    </nav>
  );
}
