# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Celery tasks that keep solidtime projects, tasks and members in step with Plane (KARA-220, KARA-224)."""

# Python imports
import time
from collections.abc import Callable, Iterable

# Third party imports
from celery import shared_task

# Django imports
from django.conf import settings

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Issue, Project, ProjectMember
from plane.utils.exception_logger import log_exception
from plane.utils.solidtime import (
    SolidtimeError,
    ensure_member,
    ensure_project,
    get_sync_client,
    member_sync_enabled,
    reconcile_project,
    rename_project_identifier,
    sync_issue_task,
)

RETRY_BASE_SECONDS = 60
MAX_RETRIES = 5
# Seconds between solidtime writes in bulk renames/reconciles (solidtime allows 200 requests/min).
WRITE_PAUSE_SECONDS = 0.3


def projects_for_sync():
    return Project.objects.filter(workspace__slug=settings.SOLIDTIME_SYNC_WORKSPACE_SLUG, archived_at__isnull=True)


def issues_for_sync(project):
    # Issue.objects already hides soft-deleted rows; archived and triage/intake issues are synced.
    return Issue.objects.filter(project=project, is_draft=False).select_related("project")


def member_emails_for_sync(user_ids: Iterable | None = None) -> list[str]:
    """Distinct lower-cased emails of real, active members of live projects in the synced workspace.

    Guests are left out: a solidtime employee can see every public project and task name.
    """
    members = ProjectMember.objects.filter(
        is_active=True,
        role__gte=ROLE.MEMBER.value,
        workspace__slug=settings.SOLIDTIME_SYNC_WORKSPACE_SLUG,
        project__archived_at__isnull=True,
        project__deleted_at__isnull=True,
        member__is_active=True,
        member__is_bot=False,
    ).exclude(member__email="")
    if user_ids is not None:
        members = members.filter(member_id__in=[str(user_id) for user_id in user_ids])
    emails = {email.strip().lower() for email in members.values_list("member__email", flat=True) if email}
    return sorted(email for email in emails if email)


def _handle_error(task, error: SolidtimeError):
    """Retry while solidtime is unavailable (60s, 120s, ... ~31 min in total); log anything else once."""
    if error.code == "unavailable":
        raise task.retry(exc=error, countdown=RETRY_BASE_SECONDS * 2**task.request.retries)
    log_exception(error, warning=True)
    return None


@shared_task(bind=True, max_retries=MAX_RETRIES)
def sync_issue_to_solidtime(self, issue_id: str):
    client = get_sync_client()
    if client is None:
        return None
    issue = (
        Issue.objects.filter(
            pk=issue_id,
            is_draft=False,
            workspace__slug=settings.SOLIDTIME_SYNC_WORKSPACE_SLUG,
            project__archived_at__isnull=True,
        )
        .select_related("project")
        .first()
    )
    if issue is None:
        return None
    try:
        return sync_issue_task(client, issue)
    except SolidtimeError as e:
        return _handle_error(self, e)


@shared_task(bind=True, max_retries=MAX_RETRIES)
def sync_project_to_solidtime(self, project_id: str, old_identifier: str | None = None):
    client = get_sync_client()
    if client is None:
        return None
    project = projects_for_sync().filter(pk=project_id).first()
    if project is None:
        return None
    try:
        if old_identifier and old_identifier != project.identifier:
            return rename_project_identifier(client, project, old_identifier, pause_seconds=WRITE_PAUSE_SECONDS)
        return ensure_project(client, project)
    except SolidtimeError as e:
        return _handle_error(self, e)


@shared_task(bind=True, max_retries=MAX_RETRIES)
def sync_members_to_solidtime(self, user_ids: list[str]):
    """Invite these Plane users to the Time organization if they belong to a synced project."""
    client = get_sync_client() if member_sync_enabled() else None
    if client is None:
        return None
    results: dict[str, str] = {}
    for email in member_emails_for_sync(user_ids):
        try:
            results[email] = ensure_member(client, email)
        except SolidtimeError as e:
            if e.code == "unavailable":
                raise self.retry(exc=e, countdown=RETRY_BASE_SECONDS * 2**self.request.retries)
            log_exception(e, warning=True)
            results[email] = "error"
    return results


MEMBER_COUNTERS = ("member", "invited", "already_invited", "would_invite", "errors")


def reconcile_members(
    client,
    *,
    dry_run: bool = False,
    pause_seconds: float = 0.0,
    sleep: Callable[[float], None] = time.sleep,
) -> dict:
    """Invite every member of a synced project who is not in the Time organization yet.

    An outage raises (the caller reports it); any other solidtime error is counted and skipped.
    """
    stats = dict.fromkeys(MEMBER_COUNTERS, 0)
    for email in member_emails_for_sync():
        try:
            result = ensure_member(client, email, dry_run=dry_run)
        except SolidtimeError as e:
            if e.code == "unavailable":
                raise
            log_exception(e, warning=True)
            stats["errors"] += 1
            continue
        stats[result] += 1
        if result == "invited" and pause_seconds > 0:
            sleep(pause_seconds)
    return stats


@shared_task
def reconcile_solidtime(
    project_identifier: str | None = None,
    dry_run: bool = False,
    pause_seconds: float = WRITE_PAUSE_SECONDS,
    rename_from: str | None = None,
    require_enabled: bool = True,
    include_members: bool = True,
):
    """Daily safety net and cutover backfill: per-project stats keyed by identifier.

    ``rename_from`` (needs ``project_identifier``) first renames ``[OLD-N]`` tasks left by an
    identifier change that happened before the sync existed. In a dry run the reconcile is
    skipped, because it would still see the old names.

    A full run (no ``project_identifier``) with ``include_members`` also invites project members
    missing from the Time organization; its stats are under ``"__members__"``.
    """
    if rename_from and not project_identifier:
        raise ValueError("rename_from needs project_identifier")
    client = get_sync_client(require_enabled=require_enabled)
    if client is None:
        return {}
    projects = projects_for_sync().order_by("identifier")
    if project_identifier:
        projects = projects.filter(identifier=project_identifier.upper())

    results: dict[str, dict] = {}
    for project in projects:
        try:
            result: dict = {}
            if rename_from:
                old = rename_from.upper()
                result["renamed_from"] = {
                    old: rename_project_identifier(client, project, old, dry_run=dry_run, pause_seconds=pause_seconds)
                }
                if dry_run:
                    results[project.identifier] = result
                    continue
            stats = reconcile_project(
                client, project, list(issues_for_sync(project)), dry_run=dry_run, pause_seconds=pause_seconds
            )
            results[project.identifier] = {**stats, **result}
        except SolidtimeError as e:
            log_exception(e, warning=True)
            results[project.identifier] = {"error": e.message}

    # The beat run needs SOLIDTIME_MEMBER_SYNC_ENABLED; the operator's command (require_enabled=False) does not.
    if include_members and not project_identifier and (not require_enabled or member_sync_enabled()):
        try:
            results["__members__"] = reconcile_members(client, dry_run=dry_run, pause_seconds=pause_seconds)
        except SolidtimeError as e:
            log_exception(e, warning=True)
            results["__members__"] = {"error": e.message}
    return results
