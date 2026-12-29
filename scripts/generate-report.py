#!/usr/bin/env python3
"""
generate-report.py — Generate and post a daily/weekly/monthly report.

Posts the report as a comment on the specified issue (or PAPERCLIP_TASK_ID).

Usage:
  ./scripts/generate-report.py daily [target-issue-id]
  ./scripts/generate-report.py weekly [target-issue-id]
  ./scripts/generate-report.py monthly [target-issue-id]

When target-issue-id is omitted, falls back to PAPERCLIP_TASK_ID env var.
When neither is available, prints the report to stdout (dry-run).

Requires env: PAPERCLIP_API_URL, PAPERCLIP_API_KEY, PAPERCLIP_COMPANY_ID
Optional env: PAPERCLIP_RUN_ID, PAPERCLIP_TASK_ID
"""

import json
import os
import sys
import urllib.request
from datetime import datetime, timezone, timedelta

ALL_233_ID = "a7aa1d2e-6add-46e1-8d45-7c15cc120a55"
PARENT_REPORT_ISSUE_ID = ALL_233_ID

api_url = os.environ["PAPERCLIP_API_URL"]
api_key = os.environ["PAPERCLIP_API_KEY"]
company_id = os.environ["PAPERCLIP_COMPANY_ID"]
run_id = os.environ.get("PAPERCLIP_RUN_ID", "")


USER_AGENT = "paperclip-report-agent/1.0"

def api_get(path: str):
    url = f"{api_url}{path}"
    req = urllib.request.Request(url, headers={
        "Authorization": f"Bearer {api_key}",
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
    })
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode())
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        print(f"GET {path} failed: {exc}", file=sys.stderr)
        return None


def api_post(path: str, body: dict):
    url = f"{api_url}{path}"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
    }
    if run_id:
        headers["X-Paperclip-Run-Id"] = run_id
    data = json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        print(f"HTTP {e.code}: {e.read().decode()}", file=sys.stderr)
        return None


def fmt_num(n: int) -> str:
    return f"{n:,}"


def plural(n: int, singular: str, plural_str: str = None) -> str:
    word = singular if n == 1 else (plural_str or f"{singular}s")
    return f"{n} {word}"


def _metric(mapping: dict, key: str):
    return mapping.get(key, 0) or 0


def _append_dashboard_table(lines: list, dash: dict) -> None:
    agents = dash.get("agents", {})
    tasks = dash.get("tasks", {})
    costs = dash.get("costs", {})
    agents_active = _metric(agents, "active")
    agents_running = _metric(agents, "running")
    agents_paused = _metric(agents, "paused")
    agents_error = _metric(agents, "error")
    tasks_open = _metric(tasks, "open")
    tasks_in_progress = _metric(tasks, "inProgress")
    tasks_blocked = _metric(tasks, "blocked")
    tasks_done = _metric(tasks, "done")
    spend_cents = _metric(costs, "monthSpendCents")
    pending_approvals = _metric(dash, "pendingApprovals")
    total_tasks = tasks_open + tasks_done

    lines.extend([
        "### System Health",
        "",
        "| Metric | Value |",
        "|--------|-------|",
        f"| Active agents | {fmt_num(agents_active)} |",
        f"| Running | {fmt_num(agents_running)} |",
        f"| Paused | {fmt_num(agents_paused)} |",
        f"| Errored | {fmt_num(agents_error)} |",
        f"| **Total tasks** | {fmt_num(total_tasks)} |",
        f"| Open | {fmt_num(tasks_open)} |",
        f"| In progress | {fmt_num(tasks_in_progress)} |",
        f"| Blocked | {fmt_num(tasks_blocked)} |",
        f"| Completed | {fmt_num(tasks_done)} |",
        f"| Spend (month) | ${spend_cents / 100:.2f} |",
        f"| Pending approvals | {fmt_num(pending_approvals)} |",
        "",
    ])


def _run_summary(day: dict) -> str:
    succeeded = _metric(day, "succeeded")
    failed = _metric(day, "failed")
    if succeeded + failed == 0:
        return "No runs"
    if failed == 0:
        return f"{plural(succeeded, 'run')} — all succeeded"
    if succeeded == 0:
        return f"{plural(failed, 'run')} — all failed"
    return f"{succeeded} succeeded, {failed} failed"


def _append_run_activity(lines: list, dash: dict) -> None:
    run_activity = dash.get("runActivity", []) or []
    if not run_activity:
        return
    lines.extend(["### Run Activity (Last 7 Days)", "", "| Date | Summary |", "|------|---------|"])
    for day in run_activity[-7:]:
        lines.append(f"| {day.get('date', '?')} | {_run_summary(day)} |")
    lines.append("")


def _append_in_progress(lines: list, company: str) -> None:
    open_issues = api_get(f"/api/companies/{company}/issues?status=todo,in_progress")
    in_progress = [i for i in (open_issues or []) if i.get("status") == "in_progress"]
    lines.extend(["### In Progress Tasks", ""])
    if not in_progress:
        lines.append("*No tasks currently in progress.*")
    else:
        for item in in_progress:
            ident = item.get("identifier", item.get("id", "?"))
            lines.append(f"- [{ident}](/ALL/issues/{ident}) — {item.get('title', '')}")
    lines.append("")


def _append_blocked(lines: list, company: str) -> None:
    blocked = api_get(f"/api/companies/{company}/issues?status=blocked") or []
    lines.extend(["### Blocked Tasks", ""])
    if not blocked:
        lines.append("*No blocked tasks.*")
    else:
        for item in blocked[:10]:
            ident = item.get("identifier", item.get("id", "?"))
            assignee_id = item.get("assigneeAgentId")
            assignee = assignee_id[:8] if assignee_id else "unassigned"
            lines.append(f"- [{ident}](/ALL/issues/{ident}) — {item.get('title', '')} (assignee: {assignee})")
        if len(blocked) > 10:
            lines.append(f"  *...and {len(blocked) - 10} more blocked tasks*")
    lines.append("")


def _append_weekly(lines: list, company: str) -> None:
    agents = api_get(f"/api/companies/{company}/agents")
    lines.extend(["### Agent Health", ""])
    if not agents:
        lines.extend(["*No agent data available.*", ""])
    else:
        for agent in agents:
            spent = _metric(agent, "spentMonthlyCents")
            budget = _metric(agent, "budgetMonthlyCents")
            pct = round(spent / budget * 100, 1) if budget > 0 else 0
            lines.append(
                f"- **{agent.get('name', '?')}** — {agent.get('status', '?')}, "
                f"${spent/100:.2f}/${budget/100:.2f} ({pct}%)"
            )
        lines.append("")
    goals = api_get(f"/api/companies/{company}/goals")
    lines.extend(["### OKR / Goal Progress", ""])
    if not goals:
        lines.extend(["*No goals defined.*", ""])
    else:
        for goal in goals:
            lines.append(f"- **{goal.get('title', '?')}** ({goal.get('level', '?')}) — {goal.get('status', '?')}")
        lines.append("")


def _append_monthly(lines: list, dash: dict) -> None:
    tasks = dash.get("tasks", {})
    costs = dash.get("costs", {})
    total_tasks = _metric(tasks, "open") + _metric(tasks, "done")
    tasks_blocked = _metric(tasks, "blocked")
    blocked_rate = "N/A"
    if total_tasks > 0:
        blocked_rate = f"{round(tasks_blocked / total_tasks * 100, 1)}%"
    lines.extend([
        "### Budget vs Actual",
        "",
        "| | Amount |",
        "|--------|--------|",
        f"| Monthly budget | ${_metric(costs, 'monthBudgetCents') / 100:.2f} |",
        f"| Month spend | ${_metric(costs, 'monthSpendCents') / 100:.2f} |",
        f"| Utilization | {_metric(costs, 'monthUtilizationPercent')}% |",
        "",
        "### Strategic Highlights",
        "",
        f"- **Tasks completed to date:** {fmt_num(_metric(tasks, 'done'))}",
        f"- **Active agents:** {fmt_num(_metric(dash.get('agents', {}), 'active'))}",
        f"- **Blocked rate:** {blocked_rate} of all tasks",
        f"- **Pending approvals:** {fmt_num(_metric(dash, 'pendingApprovals'))}",
        "",
    ])


def build_report(report_type: str) -> str:
    now = datetime.now(timezone.utc)
    date_str = now.strftime("%A, %B %d, %Y")
    ts_str = now.strftime("%Y-%m-%d %H:%M UTC")
    titles = {
        "daily": f"📋 Daily Report — {date_str}",
        "weekly": f"📊 Weekly Report — Week of {date_str}",
        "monthly": f"📈 Monthly Report — {date_str}",
    }
    title = titles.get(report_type, f"Report — {date_str}")
    lines = [
        f"## {title}", "",
        f"**Generated:** {ts_str}",
        f"**Report type:** {report_type}",
        "**Generated by:** [CTO](/ALL/agents/cto)", "", "---", "",
    ]
    dash = api_get(f"/api/companies/{company_id}/dashboard") or {}
    _append_dashboard_table(lines, dash)
    _append_run_activity(lines, dash)
    _append_in_progress(lines, company_id)
    _append_blocked(lines, company_id)
    if report_type == "weekly":
        _append_weekly(lines, company_id)
    if report_type == "monthly":
        _append_monthly(lines, dash)
    body = "\n".join(lines).strip()
    if not body:
        body = f"## {title}\n\n**Generated:** {ts_str}\n\n*No report data was available at generation time.*"
    return body


def post_comment(issue_id: str, body: str):
    # Prepend a footer linking to the parent report hub
    footer = (
        "\n\n---\n"
        f"_This report was posted to [ALL-233](/ALL/issues/ALL-233) (Daily Reports Hub)._\n"
        f"_Generated by [CTO](/ALL/agents/cto)._"
    )
    full_body = body + footer
    result = api_post(f"/api/issues/{issue_id}/comments", {"body": full_body})
    if result:
        cid = result.get("id", "")
        print(f"Report posted — comment ID: {cid}")
        link = f"/ALL/issues/{issue_id}?commentId={cid}" if issue_id != PARENT_REPORT_ISSUE_ID else f"/ALL/issues/ALL-233#comment-{cid}"
        print(f"View: {link}")
        return True
    else:
        print("Failed to post comment.", file=sys.stderr)
        return False


def main():
    if len(sys.argv) < 2:
        print("Usage: generate-report.py {daily|weekly|monthly} [target-issue-id]", file=sys.stderr)
        sys.exit(1)

    report_type = sys.argv[1]
    if report_type not in ("daily", "weekly", "monthly"):
        print(f"Invalid report type: {report_type}", file=sys.stderr)
        sys.exit(1)

    target_issue_id = sys.argv[2] if len(sys.argv) > 2 else os.environ.get("PAPERCLIP_TASK_ID", "")

    body = build_report(report_type)

    if target_issue_id:
        print(f"Posting {report_type} report to issue {target_issue_id}...")
        success = post_comment(target_issue_id, body)
        sys.exit(0 if success else 1)
    else:
        print("=" * 60)
        print(f"Report type: {report_type} (dry-run — no target issue)")
        print("=" * 60)
        print(body)
        sys.exit(0)


if __name__ == "__main__":
    main()
