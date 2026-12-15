// ConvoCX unified inbox — conversation details (CON-845).
// Right pane: status, assignment, labels, and read-receipt info.

import { Button, Selector } from '@astryxdesign/core';
import type { Conversation, Label, TeamMember } from './types';

interface DetailsProps {
  conversation: Conversation | null;
  team: TeamMember[];
  labels: Label[];
  departments?: Array<{ id: string; name: string }>;
  currentUserId: string | null;
  onAssign: (userId: string | null) => void;
  onAssignTeam?: (teamId: string | null) => void;
  onPriorityChange?: (priority: 'low' | 'normal' | 'high' | 'urgent' | null) => void;
  onToggleLabel: (label: Label) => void;
}

export function ConversationDetails({
  conversation,
  team,
  labels,
  departments = [],
  currentUserId,
  onAssign,
  onAssignTeam,
  onPriorityChange,
  onToggleLabel,
}: DetailsProps) {
  if (!conversation) {
    return <div className="ccx-inbox__details" data-testid="inbox-details" />;
  }

  const isAssignedToMe = conversation.assigned_to != null && conversation.assigned_to === currentUserId;


  return (
    <div className="ccx-inbox__details" data-testid="inbox-details">
      {/* Chatwoot "Conversation Actions" section header */}
      <div className="ccx-details__section" data-testid="details-actions">
        <h4>Conversation Actions</h4>
        <div className="ccx-details__field">
          <span className="k">Assigned Agent</span>
          <Selector
            label="Assignee"
            isLabelHidden
            placeholder={isAssignedToMe ? 'You' : 'Unassigned'}
            value={conversation.assigned_to ?? ''}
            hasClear
            onChange={(v) => onAssign(v === '' ? null : v)}
            options={[
              { value: '', label: 'Unassigned' },
              ...team.map((m) => ({ value: m.id, label: m.displayName })),
            ]}
            size="sm"
          />
        </div>
        <div className="ccx-details__field">
          <span className="k">Assigned Team</span>
          <Selector
            label="Assigned team"
            isLabelHidden
            placeholder="No team"
            value={conversation.team_id ?? ''}
            hasClear
            onChange={(v) => onAssignTeam?.(v === '' ? null : v)}
            options={[
              { value: '', label: 'No team' },
              ...departments.map((d) => ({ value: d.id, label: d.name })),
            ]}
            size="sm"
            data-testid="details-team-select"
          />
        </div>
        <div className="ccx-details__field">
          <span className="k">Priority</span>
          <Selector
            label="Priority"
            isLabelHidden
            placeholder="Normal"
            value={conversation.priority ?? ''}
            hasClear
            onChange={(v) => onPriorityChange?.(v === '' ? null : (v as 'low' | 'normal' | 'high' | 'urgent'))}
            options={[
              { value: 'low', label: 'Low' },
              { value: 'normal', label: 'Medium' },
              { value: 'high', label: 'High' },
              { value: 'urgent', label: 'Urgent' },
            ]}
            size="sm"
          />
        </div>
        <div className="ccx-details__field">
          <span className="k">Labels</span>
        {labels.length === 0 ? (
          <div className="ccx-details__empty">No labels in this workspace yet.</div>
        ) : (
          <div className="ccx-details__tags" data-testid="details-tags">
            {labels.map((l) => {
              const active = (conversation.labels ?? []).some((cl) => cl.id === l.id);
              return (
                <span key={l.id} className={`ccx-tag${active ? ' is-active' : ''}`} style={{ background: active ? l.color || 'var(--color-accent, #1db954)' : undefined }}>
                  <span className="ccx-tag__dot" style={{ background: l.color || 'var(--color-accent, #1db954)' }} />
                  {l.name}
                  <Button
                    label={active ? `Remove label ${l.name}` : `Add label ${l.name}`}
                    variant="ghost"
                    size="sm"
                    onClick={() => onToggleLabel(l)}
                    data-testid={`label-${l.id}`}
                  >
                    {active ? '✕' : '+'}
                  </Button>
                </span>
              );
            })}
          </div>
        )}
      </div>

        <div className="ccx-details__field">
          <span className="k">Unread</span>
          <span className="v">{conversation.unread_count ?? 0}</span>
        </div>
        <div className="ccx-details__field">
          <span className="k">Read</span>
          <span className="v">{conversation.last_read_at ? 'Yes' : 'No'}</span>
        </div>
      </div>

    </div>
  );
}