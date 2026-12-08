// ConvoCX app shell — routed pages (CON-853).
// Maps hash routes to page components. Inbox is the real three-pane
// workspace; the rest are FR-12.5 stubs wired for navigation.

import type { ComponentType } from 'react';
import { InboxPage, type InboxPageProps } from '../../inbox/InboxPage';
import { ChannelsPage, type ChannelsPageProps } from './ChannelsPage';
import { ServicesPage, type ServicesPageProps } from './ServicesPage';
import { LabelsPage, type LabelsPageProps } from './LabelsPage';
import { TeamsPage, type TeamsPageProps } from './TeamsPage';
import { ContactsPage, type ContactsPageProps } from './ContactsPage';
import { ReportsPage, type ReportsPageProps } from './ReportsPage';
import { BillingPage, type BillingPageProps } from './BillingPage';
import { SettingsPage, type SettingsPageProps } from './SettingsPage';
import { StubPage } from './StubPage';

export interface RoutedPageProps {
  mode: 'dark' | 'light';
  onToggleMode: () => void;
}

type PageMap = Record<string, ComponentType<RoutedPageProps>>;

function stubPage(title: string, description: string, note?: string): ComponentType<RoutedPageProps> {
  return () => <StubPage title={title} description={description} note={note} />;
}

export const PAGES: PageMap = {
  inbox: (props: RoutedPageProps) => <InboxPage {...(props as InboxPageProps)} />,
  channels: (props: RoutedPageProps) => <ChannelsPage {...(props as ChannelsPageProps)} />,
  services: (props: RoutedPageProps) => <ServicesPage {...(props as ServicesPageProps)} />,
  contacts: (props: RoutedPageProps) => <ContactsPage {...(props as ContactsPageProps)} />,
  teams: (props: RoutedPageProps) => <TeamsPage {...(props as TeamsPageProps)} />,
  reports: (props: RoutedPageProps) => <ReportsPage {...(props as ReportsPageProps)} />,
  templates: stubPage('Message Templates', 'Canned responses and message templates for consistent replies.'),
  canned: stubPage('Canned Responses', 'Saved replies your team can drop into any conversation.'),
  labels: (props: RoutedPageProps) => <LabelsPage {...(props as LabelsPageProps)} />,
  knowledge: stubPage('Knowledge Base', 'Shared answers and help-centre content.'),
  csat: stubPage('CSAT', 'Customer satisfaction surveys and feedback.'),
  notifications: stubPage('Notifications', 'Activity across your workspace.'),
  help: stubPage('Help Centre', 'Guides and support resources.'),
  settings: (props: RoutedPageProps) => <SettingsPage {...(props as SettingsPageProps)} />,
  billing: (props: RoutedPageProps) => <BillingPage {...(props as BillingPageProps)} />,
  api: stubPage('API', 'Access tokens and developer API for your workspace.'),
};

export function pageFor(name: string): ComponentType<RoutedPageProps> {
  return PAGES[name] ?? PAGES.inbox;
}