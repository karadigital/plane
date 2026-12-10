# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from uuid import uuid4

import pytest
from celery.exceptions import Retry

from plane.bgtasks import solidtime_sync_task as tasks
from plane.bgtasks.solidtime_sync_task import member_emails_for_sync, reconcile_members, sync_members_to_solidtime
from plane.db.models import Project, ProjectMember, User, Workspace, WorkspaceMember
from plane.utils.solidtime import SolidtimeError


def _user(email, **fields):
    return User.objects.create(email=email, username=f"u_{uuid4().hex[:8]}", **fields)


def _member(project, user, **fields):
    return ProjectMember.objects.create(project=project, workspace=project.workspace, member=user, role=15, **fields)


@pytest.fixture
def project(db, workspace, create_user):
    return Project.objects.create(name="Scoped Project", identifier="SP", workspace=workspace, created_by=create_user)


@pytest.fixture
def scoped(settings, workspace, mocker):
    settings.SOLIDTIME_SYNC_ENABLED = True
    settings.SOLIDTIME_SYNC_WORKSPACE_SLUG = workspace.slug
    settings.SOLIDTIME_MEMBER_SYNC_ENABLED = True
    client = mocker.MagicMock()
    mocker.patch.object(tasks, "get_sync_client", return_value=client)
    return client


@pytest.mark.unit
@pytest.mark.django_db
class TestMemberEmailsForSync:
    def test_scope(self, settings, workspace, project, create_user):
        settings.SOLIDTIME_SYNC_WORKSPACE_SLUG = workspace.slug
        active = _user("Active@X.co")
        _member(project, active)
        _member(project, _user("removed@x.co"), is_active=False)
        _member(project, _user("bot@x.co", is_bot=True))
        _member(project, _user("gone@x.co", is_active=False))
        archived = Project.objects.create(
            name="Old", identifier="OLD", workspace=workspace, archived_at="2026-01-01T00:00:00Z"
        )
        _member(archived, _user("archived@x.co"))
        other_ws = Workspace.objects.create(name="Other", slug="other-ws", owner=create_user)
        _member(Project.objects.create(name="O", identifier="O", workspace=other_ws), _user("other@x.co"))
        second = Project.objects.create(name="Second", identifier="SEC", workspace=workspace)
        _member(second, active)
        guest = _user("guest@x.co")
        ProjectMember.objects.create(project=project, workspace=workspace, member=guest, role=5)

        assert member_emails_for_sync() == ["active@x.co"]

    def test_filter_by_user_ids(self, settings, workspace, project):
        settings.SOLIDTIME_SYNC_WORKSPACE_SLUG = workspace.slug
        a, b = _user("a@x.co"), _user("b@x.co")
        _member(project, a)
        _member(project, b)

        assert member_emails_for_sync([str(b.id)]) == ["b@x.co"]
        assert member_emails_for_sync([a.id, b.id]) == ["a@x.co", "b@x.co"]
        assert member_emails_for_sync([]) == []


@pytest.mark.unit
@pytest.mark.django_db
class TestSyncMembersTask:
    def test_invites_eligible_users(self, scoped, project, mocker):
        user = _user("a@x.co")
        _member(project, user)
        outsider = _user("out@x.co")
        ensure = mocker.patch.object(tasks, "ensure_member", return_value="invited")

        result = sync_members_to_solidtime.apply(args=[[str(user.id), str(outsider.id)]]).get()

        assert result == {"a@x.co": "invited"}
        ensure.assert_called_once_with(scoped, "a@x.co")

    def test_skips_when_member_sync_flag_off(self, scoped, settings, project, mocker):
        settings.SOLIDTIME_MEMBER_SYNC_ENABLED = False
        user = _user("a@x.co")
        _member(project, user)
        ensure = mocker.patch.object(tasks, "ensure_member")

        assert sync_members_to_solidtime.apply(args=[[str(user.id)]]).get() is None
        ensure.assert_not_called()

    def test_skips_when_sync_disabled(self, settings, workspace, project, mocker):
        mocker.patch.object(tasks, "get_sync_client", return_value=None)
        ensure = mocker.patch.object(tasks, "ensure_member")

        assert sync_members_to_solidtime.apply(args=[[str(uuid4())]]).get() is None
        ensure.assert_not_called()

    def test_unavailable_retries(self, scoped, project, mocker):
        user = _user("a@x.co")
        _member(project, user)
        mocker.patch.object(tasks, "ensure_member", side_effect=SolidtimeError("unavailable", "down"))
        retry = mocker.patch.object(sync_members_to_solidtime, "retry", side_effect=Retry())

        with pytest.raises(Retry):
            sync_members_to_solidtime([str(user.id)])

        assert retry.call_args.kwargs["countdown"] == 60

    def test_invalid_request_is_logged_and_others_continue(self, scoped, project, mocker):
        a, b = _user("a@x.co"), _user("b@x.co")
        _member(project, a)
        _member(project, b)
        mocker.patch.object(
            tasks,
            "ensure_member",
            side_effect=[SolidtimeError("invalid_request", "bad"), "invited"],
        )
        log = mocker.patch.object(tasks, "log_exception")

        result = sync_members_to_solidtime([str(a.id), str(b.id)])

        assert result == {"a@x.co": "error", "b@x.co": "invited"}
        log.assert_called_once()


@pytest.mark.contract
@pytest.mark.django_db
class TestAddMembersEndpointEnqueues:
    def test_bulk_add_enqueues_member_sync(
        self, session_client, settings, workspace, project, create_user, mocker, django_capture_on_commit_callbacks
    ):
        settings.SOLIDTIME_SYNC_ENABLED = True
        settings.SOLIDTIME_MEMBER_SYNC_ENABLED = True
        settings.SOLIDTIME_SYNC_WORKSPACE_SLUG = workspace.slug
        ProjectMember.objects.create(project=project, workspace=workspace, member=create_user, role=20)
        new = _user("new@x.co")
        WorkspaceMember.objects.create(workspace=workspace, member=new, role=15)
        delay = mocker.patch.object(tasks.sync_members_to_solidtime, "delay")

        with django_capture_on_commit_callbacks(execute=True):
            response = session_client.post(
                f"/api/workspaces/{workspace.slug}/projects/{project.id}/members/",
                {"members": [{"member_id": str(new.id), "role": 15}]},
                format="json",
            )

        assert response.status_code == 201, response.data
        delay.assert_called_once_with([str(new.id)])


@pytest.mark.unit
@pytest.mark.django_db
class TestReconcileMembers:
    def test_counts_and_invites_missing_members(self, scoped, project, mocker):
        _member(project, _user("old@x.co"))
        _member(project, _user("new@x.co"))
        scoped.list_members.return_value = [{"id": "m1", "email": "old@x.co", "is_placeholder": False}]
        sleep = mocker.MagicMock()

        stats = reconcile_members(scoped, pause_seconds=0.5, sleep=sleep)

        assert stats == {"member": 1, "invited": 1, "already_invited": 0, "would_invite": 0, "errors": 0}
        scoped.create_invitation.assert_called_once_with("new@x.co", "employee")
        sleep.assert_called_once_with(0.5)

    def test_dry_run_never_invites(self, scoped, project):
        _member(project, _user("new@x.co"))
        scoped.list_members.return_value = []

        stats = reconcile_members(scoped, dry_run=True)

        assert stats["would_invite"] == 1
        scoped.create_invitation.assert_not_called()

    def test_invalid_request_counts_as_error_and_continues(self, scoped, project):
        _member(project, _user("a@x.co"))
        _member(project, _user("b@x.co"))
        scoped.list_members.return_value = []
        scoped.create_invitation.side_effect = [SolidtimeError("invalid_request", "bad"), None]

        stats = reconcile_members(scoped)

        assert (stats["errors"], stats["invited"]) == (1, 1)

    def test_unavailable_raises(self, scoped, project):
        _member(project, _user("a@x.co"))
        scoped.list_members.return_value = []
        scoped.create_invitation.side_effect = SolidtimeError("unavailable", "down")

        with pytest.raises(SolidtimeError):
            reconcile_members(scoped)

    def test_reconcile_solidtime_includes_members_pass(self, scoped, project, mocker):
        mocker.patch.object(tasks, "reconcile_project", return_value={"project": "existing"})
        members = mocker.patch.object(tasks, "reconcile_members", return_value={"invited": 2})

        results = tasks.reconcile_solidtime(dry_run=True, pause_seconds=0)

        assert results["__members__"] == {"invited": 2}
        members.assert_called_once_with(scoped, dry_run=True, pause_seconds=0)

    @pytest.mark.parametrize("kwargs", [{"project_identifier": "SP"}, {"include_members": False}])
    def test_reconcile_solidtime_skips_members_pass(self, scoped, project, mocker, kwargs):
        mocker.patch.object(tasks, "reconcile_project", return_value={"project": "existing"})
        members = mocker.patch.object(tasks, "reconcile_members")

        results = tasks.reconcile_solidtime(**kwargs)

        assert "__members__" not in results
        members.assert_not_called()

    def test_beat_run_skips_members_pass_when_flag_off(self, scoped, settings, project, mocker):
        settings.SOLIDTIME_MEMBER_SYNC_ENABLED = False
        mocker.patch.object(tasks, "reconcile_project", return_value={"project": "existing"})
        members = mocker.patch.object(tasks, "reconcile_members")

        results = tasks.reconcile_solidtime()

        assert "__members__" not in results
        members.assert_not_called()

    def test_operator_run_includes_members_pass_even_when_flag_off(self, scoped, settings, project, mocker):
        settings.SOLIDTIME_MEMBER_SYNC_ENABLED = False
        mocker.patch.object(tasks, "reconcile_project", return_value={"project": "existing"})
        members = mocker.patch.object(tasks, "reconcile_members", return_value={"invited": 0})

        results = tasks.reconcile_solidtime(dry_run=True, require_enabled=False)

        assert results["__members__"] == {"invited": 0}
        members.assert_called_once()

    def test_reconcile_solidtime_reports_members_error(self, scoped, project, mocker):
        mocker.patch.object(tasks, "reconcile_project", return_value={"project": "existing"})
        mocker.patch.object(tasks, "reconcile_members", side_effect=SolidtimeError("unavailable", "down"))
        mocker.patch.object(tasks, "log_exception")

        results = tasks.reconcile_solidtime()

        assert results["__members__"] == {"error": "down"}
