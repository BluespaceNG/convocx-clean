/**
 * Shared shell/page primitives.
 *
 * Pages should compose these instead of hand-rolling equivalent markup:
 *  - PageHeader     title + description left, actions right
 *  - DialogActions  consistent cancel/confirm row in dialogs
 *  - SectionCard    settings/content card with title, description and body
 *  - EmptyBlock     compact state/empty placeholder
 *
 * Spacing comes from the generated --space-* tokens (brand.json 4px grid) so
 * density and spacing changes stay consistent across pages.
 */
import type { ReactNode } from 'react';

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  testId?: string;
}

export function PageHeader({ title, description, actions, testId }: PageHeaderProps) {
  return (
    <div className="ccx-page__header" data-testid={testId}>
      <div className="ccx-page__title-wrap">
        <h1 className="ccx-page__title">{title}</h1>
        {description != null && <p className="ccx-page__desc">{description}</p>}
      </div>
      {actions != null && <div className="ccx-page__actions">{actions}</div>}
    </div>
  );
}

export interface DialogActionsProps {
  children: ReactNode;
  className?: string;
  testId?: string;
}

export function DialogActions({ children, className, testId }: DialogActionsProps) {
  return (
    <div className={`ccx-dialog-actions${className ? ` ${className}` : ''}`} data-testid={testId}>
      {children}
    </div>
  );
}

export interface SectionCardProps {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  testId?: string;
  className?: string;
}

export function SectionCard({ title, description, actions, children, testId, className }: SectionCardProps) {
  return (
    <section className={`ccx-ui-card${className ? ` ${className}` : ''}`} data-testid={testId}>
      {(title != null || actions != null) && (
        <div className="ccx-ui-card__head">
          <div className="ccx-ui-card__titles">
            {title != null && <h2 className="ccx-ui-card__title">{title}</h2>}
            {description != null && <p className="ccx-ui-card__desc">{description}</p>}
          </div>
          {actions != null && <div className="ccx-ui-card__actions">{actions}</div>}
        </div>
      )}
      <div className="ccx-ui-card__body">{children}</div>
    </section>
  );
}

export function EmptyBlock({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <div className="ccx-ui-empty" data-testid={testId}>
      {children}
    </div>
  );
}
