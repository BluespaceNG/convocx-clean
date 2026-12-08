/**
 * Enterprise Console (super users) — placeholder until the enterprise spec
 * arrives. Honest empty state; the route and menu entry already exist.
 */
import { Card, EmptyState, Text } from '@astryxdesign/core';
import './pages.css';

export interface EnterprisePageProps {
  mode?: 'dark' | 'light';
  onToggleMode?: () => void;
}

export function EnterprisePage(_props: EnterprisePageProps) {
  return (
    <main className="ccx-page" data-testid="enterprise-console">
      <h1 className="ccx-page__title">Enterprise Console</h1>
      <Text type="supporting" color="secondary">
        Platform administration for enterprise super users — cross-workspace
        management, org-wide policies and reporting.
      </Text>
      <Card style={{ marginTop: 'var(--space-6)', width: '100%' }}>
        <EmptyState
          title="Enterprise Console is on the way"
          description="The enterprise specification is being finalised. This console will open here — the route, menu entry and access control are already wired."
        />
      </Card>
    </main>
  );
}
