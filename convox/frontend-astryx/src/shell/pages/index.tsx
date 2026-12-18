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
import { TasksPage, type TasksPageProps } from './TasksPage';
import { PhonePage, type PhonePageProps } from './PhonePage';
import { AiHubPage, type AiHubPageProps } from './AiHubPage';
import { ReportsPage, type ReportsPageProps } from './ReportsPage';
import { BillingPage, type BillingPageProps } from './BillingPage';
import { TemplatesPage, type TemplatesPageProps } from './TemplatesPage';
import { CannedPage, type CannedPageProps } from './CannedPage';
import { CampaignsPage, type CampaignsPageProps } from './CampaignsPage';
import { NotificationsPage, type NotificationsPageProps } from './NotificationsPage';
import { KnowledgePage, type KnowledgePageProps } from './KnowledgePage';
import { AutomationsPage, type AutomationsPageProps } from './AutomationsPage';
import { CsatPage, type CsatPageProps } from './CsatPage';
import { HelpPage, type HelpPageProps } from './HelpPage';
import { ApiPage, type ApiPageProps } from './ApiPage';
import { AdminConsolePage, type AdminConsolePageProps } from './AdminConsolePage';
import { WorkspaceSettingsPage, type WorkspaceSettingsPageProps } from './WorkspaceSettingsPage';
import { MySettingsPage, type MySettingsPageProps } from './MySettingsPage';
import { EnterpriseConsolePage, type EnterpriseConsolePageProps } from './EnterpriseConsolePage';
import { IntegrationsPage, type IntegrationsPageProps } from './IntegrationsPage';
import { WebhooksPage, type WebhooksPageProps } from './WebhooksPage';
import { AuditLogPage, type AuditLogPageProps } from './AuditLogPage';
import { GrowthPage, type GrowthPageProps } from './GrowthPage';

export interface RoutedPageProps {
  mode: 'dark' | 'light';
  onToggleMode: () => void;
}

type PageMap = Record<string, ComponentType<RoutedPageProps>>;

export const PAGES: PageMap = {
  inbox: (props: RoutedPageProps) => <InboxPage {...(props as InboxPageProps)} />,
  growth: (props: RoutedPageProps) => <GrowthPage {...(props as GrowthPageProps)} />,
  channels: (props: RoutedPageProps) => <ChannelsPage {...(props as ChannelsPageProps)} />,
  services: (props: RoutedPageProps) => <ServicesPage {...(props as ServicesPageProps)} />,
  contacts: (props: RoutedPageProps) => <ContactsPage {...(props as ContactsPageProps)} />,
  tasks: (props: RoutedPageProps) => <TasksPage {...(props as TasksPageProps)} />,
  phone: (props: RoutedPageProps) => <PhonePage {...(props as PhonePageProps)} />,
  'ai-assistant': (props: RoutedPageProps) => <AiHubPage {...(props as AiHubPageProps)} />,
  ai: (props: RoutedPageProps) => <AiHubPage {...(props as AiHubPageProps)} />,
  teams: (props: RoutedPageProps) => <TeamsPage {...(props as TeamsPageProps)} />,
  reports: (props: RoutedPageProps) => <ReportsPage {...(props as ReportsPageProps)} />,
  templates: (props: RoutedPageProps) => <TemplatesPage {...(props as TemplatesPageProps)} />,
  canned: (props: RoutedPageProps) => <CannedPage {...(props as CannedPageProps)} />,
  campaigns: (props: RoutedPageProps) => <CampaignsPage {...(props as CampaignsPageProps)} />,
  labels: (props: RoutedPageProps) => <LabelsPage {...(props as LabelsPageProps)} />,
  knowledge: (props: RoutedPageProps) => <KnowledgePage {...(props as KnowledgePageProps)} />,
  automations: (props: RoutedPageProps) => <AutomationsPage {...(props as AutomationsPageProps)} />,
  csat: (props: RoutedPageProps) => <CsatPage {...(props as CsatPageProps)} />,
  notifications: (props: RoutedPageProps) => <NotificationsPage {...(props as NotificationsPageProps)} />,
  help: (props: RoutedPageProps) => <HelpPage {...(props as HelpPageProps)} />,
  settings: (props: RoutedPageProps) => <WorkspaceSettingsPage {...(props as WorkspaceSettingsPageProps)} />,
  billing: (props: RoutedPageProps) => <BillingPage {...(props as BillingPageProps)} />,
  api: (props: RoutedPageProps) => <ApiPage {...(props as ApiPageProps)} />,
  integrations: (props: RoutedPageProps) => <IntegrationsPage {...(props as IntegrationsPageProps)} />,
  super: (props: RoutedPageProps) => <AdminConsolePage {...(props as AdminConsolePageProps)} />,
  workspace: (props: RoutedPageProps) => <WorkspaceSettingsPage {...(props as WorkspaceSettingsPageProps)} />,
  'my-settings': (props: RoutedPageProps) => <MySettingsPage {...(props as MySettingsPageProps)} />,
  enterprise: (props: RoutedPageProps) => <EnterpriseConsolePage {...(props as EnterpriseConsolePageProps)} />,
  brandvoice: (props: RoutedPageProps) => <AiHubPage {...(props as AiHubPageProps)} initialTab="brandvoice" />,
  webhooks: (props: RoutedPageProps) => <WebhooksPage {...(props as WebhooksPageProps)} />,
  audit: (props: RoutedPageProps) => <AuditLogPage {...(props as AuditLogPageProps)} />,
};

export function pageFor(name: string): ComponentType<RoutedPageProps> {
  return PAGES[name] ?? PAGES.inbox;
}