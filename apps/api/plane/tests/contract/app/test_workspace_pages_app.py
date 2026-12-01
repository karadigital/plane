# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""
Internal (session) API for workspace pages (KARA-49).

Workspace pages are ``is_global=True`` with no ``ProjectPage`` row. These
endpoints mirror the project page endpoints under ``/api/workspaces/<slug>/``
and return the same JSON, with ``project_ids`` and ``label_ids`` empty and
``is_favorite`` false.
"""

import base64
from unittest import mock

import pytest
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from plane.db.models import (
    Page,
    PageVersion,
    Project,
    ProjectMember,
    ProjectPage,
    User,
    Workspace,
    WorkspaceMember,
)

VIEWS = "plane.app.views.page.workspace"


def pages_url(slug):
    return f"/api/workspaces/{slug}/pages/"


def page_url(slug, page_id, suffix=""):
    return f"{pages_url(slug)}{page_id}/{suffix}"


def make_workspace_page(workspace, owner, name="Workspace page", **kwargs):
    return Page.objects.create(workspace=workspace, owned_by=owner, name=name, is_global=True, **kwargs)


def make_user(workspace, email, role):
    user = User.objects.create(email=email, username=email.split("@")[0], first_name=email.split("@")[0])
    if workspace is not None:
        WorkspaceMember.objects.create(workspace=workspace, member=user, role=role, is_active=True)
    return user


def client_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def ids(response):
    return {item["id"] for item in response.json()}


@pytest.fixture
def member(db, workspace):
    return make_user(workspace, "member@plane.so", 15)


@pytest.fixture
def guest(db, workspace):
    return make_user(workspace, "guest@plane.so", 5)


@pytest.fixture
def project(db, workspace, create_user):
    project = Project.objects.create(name="Test Project", identifier="TP", workspace=workspace)
    ProjectMember.objects.create(project=project, member=create_user, role=20, is_active=True)
    return project


@pytest.fixture
def other_workspace(db):
    owner = make_user(None, "elsewhere@plane.so", 20)
    other = Workspace.objects.create(name="Other", owner=owner, slug="other-workspace")
    WorkspaceMember.objects.create(workspace=other, member=owner, role=20)
    return other


@pytest.mark.contract
@pytest.mark.django_db
class TestWorkspacePagesApp:
    def test_create_and_retrieve_workspace_page(self, session_client, workspace, create_user):
        r = session_client.post(pages_url(workspace.slug), {"name": "Wiki"}, format="json")
        assert r.status_code == status.HTTP_201_CREATED, r.content
        body = r.json()
        assert body["name"] == "Wiki"
        assert body["project_ids"] == []
        assert body["label_ids"] == []
        assert body["is_favorite"] is False
        assert body["owned_by"] == str(create_user.id)

        page = Page.objects.get(pk=body["id"])
        assert page.is_global is True
        assert not ProjectPage.objects.filter(page=page).exists()

        r = session_client.get(page_url(workspace.slug, page.id))
        assert r.status_code == status.HTTP_200_OK, r.content
        detail = r.json()
        assert detail["project_ids"] == []
        assert detail["is_favorite"] is False
        assert detail["label_ids"] == []
        assert "description_html" in detail

    def test_create_with_parent_inside_scope(self, session_client, workspace, create_user, project):
        parent = make_workspace_page(workspace, create_user, "Parent")
        r = session_client.post(pages_url(workspace.slug), {"name": "Child", "parent": str(parent.id)}, format="json")
        assert r.status_code == status.HTTP_201_CREATED, r.content
        assert r.json()["parent"] == str(parent.id)

        project_page = Page.objects.create(workspace=workspace, owned_by=create_user, name="Project page")
        ProjectPage.objects.create(workspace=workspace, project=project, page=project_page)
        r = session_client.post(
            pages_url(workspace.slug), {"name": "Bad child", "parent": str(project_page.id)}, format="json"
        )
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        assert not Page.objects.filter(name="Bad child").exists()

    def test_list_returns_root_workspace_pages_only(self, session_client, workspace, create_user, project):
        root = make_workspace_page(workspace, create_user, "Root")
        child = make_workspace_page(workspace, create_user, "Child", parent=root)
        archived = make_workspace_page(workspace, create_user, "Archived", archived_at=timezone.now().date())
        project_page = Page.objects.create(workspace=workspace, owned_by=create_user, name="Project page")
        ProjectPage.objects.create(workspace=workspace, project=project, page=project_page)
        # A global page linked to a project is a project page
        linked = make_workspace_page(workspace, create_user, "Linked")
        ProjectPage.objects.create(workspace=workspace, project=project, page=linked)

        r = session_client.get(pages_url(workspace.slug))
        assert r.status_code == status.HTTP_200_OK, r.content
        assert ids(r) == {str(root.id), str(archived.id)}
        by_id = {item["id"]: item for item in r.json()}
        assert by_id[str(archived.id)]["archived_at"] is not None
        assert by_id[str(root.id)]["project_ids"] == []
        assert by_id[str(root.id)]["is_favorite"] is False
        assert str(child.id) not in by_id

        # Project list never shows the workspace pages
        r = session_client.get(f"/api/workspaces/{workspace.slug}/projects/{project.id}/pages/")
        assert r.status_code == status.HTTP_200_OK
        assert str(root.id) not in ids(r) and str(archived.id) not in ids(r)

        r = session_client.get(f"/api/workspaces/{workspace.slug}/pages-summary/")
        assert r.status_code == status.HTTP_200_OK, r.content
        assert r.json() == {"public_pages": 1, "private_pages": 0, "archived_pages": 1}

    def test_private_page_of_other_user_hidden(self, session_client, workspace, member):
        private = make_workspace_page(workspace, member, "Secret", access=Page.PRIVATE_ACCESS)

        r = session_client.get(pages_url(workspace.slug))
        assert str(private.id) not in ids(r)
        assert session_client.get(page_url(workspace.slug, private.id)).status_code == status.HTTP_404_NOT_FOUND
        assert (
            session_client.get(page_url(workspace.slug, private.id, "description/")).status_code
            == status.HTTP_404_NOT_FOUND
        )
        assert (
            session_client.get(page_url(workspace.slug, private.id, "versions/")).status_code
            == status.HTTP_404_NOT_FOUND
        )

        # The owner sees it
        owner = client_for(member)
        assert str(private.id) in ids(owner.get(pages_url(workspace.slug)))
        assert owner.get(page_url(workspace.slug, private.id)).status_code == status.HTTP_200_OK

    def test_guest_reads_but_cannot_write(self, workspace, create_user, guest):
        page = make_workspace_page(workspace, create_user, "Public")
        client = client_for(guest)

        r = client.get(pages_url(workspace.slug))
        assert r.status_code == status.HTTP_200_OK
        assert str(page.id) in ids(r)
        assert client.get(page_url(workspace.slug, page.id)).status_code == status.HTTP_200_OK
        assert client.get(page_url(workspace.slug, page.id, "description/")).status_code == status.HTTP_200_OK

        assert client.post(pages_url(workspace.slug), {"name": "No"}, format="json").status_code == 403
        assert client.patch(page_url(workspace.slug, page.id), {"name": "No"}, format="json").status_code == 403
        assert client.post(page_url(workspace.slug, page.id, "lock/")).status_code == 403
        assert client.post(page_url(workspace.slug, page.id, "archive/")).status_code == 403
        assert client.post(page_url(workspace.slug, page.id, "duplicate/")).status_code == 403
        assert (
            client.patch(
                page_url(workspace.slug, page.id, "description/"), {"description_html": "<p>x</p>"}, format="json"
            ).status_code
            == 403
        )
        page.refresh_from_db()
        assert page.name == "Public" and page.is_locked is False and page.archived_at is None

    def test_patch_updates_name_and_refuses_locked(self, session_client, workspace, create_user):
        page = make_workspace_page(workspace, create_user, "Old")
        r = session_client.patch(
            page_url(workspace.slug, page.id),
            {"name": "New", "logo_props": {"in_use": "emoji"}, "view_props": {"full_width": True}},
            format="json",
        )
        assert r.status_code == status.HTTP_200_OK, r.content
        assert r.json()["name"] == "New"
        assert r.json()["project_ids"] == []
        page.refresh_from_db()
        assert page.name == "New" and page.view_props == {"full_width": True}

        page.is_locked = True
        page.save()
        r = session_client.patch(page_url(workspace.slug, page.id), {"name": "Locked"}, format="json")
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        page.refresh_from_db()
        assert page.name == "New"

    def test_patch_parent_must_stay_in_scope(self, session_client, workspace, create_user, project):
        page = make_workspace_page(workspace, create_user, "Page")
        parent = make_workspace_page(workspace, create_user, "Parent")
        r = session_client.patch(page_url(workspace.slug, page.id), {"parent": str(parent.id)}, format="json")
        assert r.status_code == status.HTTP_200_OK, r.content
        assert r.json()["parent"] == str(parent.id)

        project_page = Page.objects.create(workspace=workspace, owned_by=create_user, name="Project page")
        ProjectPage.objects.create(workspace=workspace, project=project, page=project_page)
        r = session_client.patch(page_url(workspace.slug, page.id), {"parent": str(project_page.id)}, format="json")
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        r = session_client.patch(page_url(workspace.slug, page.id), {"parent": str(page.id)}, format="json")
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        # A descendant as the parent would make a cycle
        grandchild = make_workspace_page(workspace, create_user, "Grandchild", parent=page)
        r = session_client.patch(page_url(workspace.slug, page.id), {"parent": str(grandchild.id)}, format="json")
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        # archived_at changes only through archive/
        r = session_client.patch(page_url(workspace.slug, page.id), {"archived_at": "2026-01-01"}, format="json")
        assert r.status_code == status.HTTP_200_OK
        page.refresh_from_db()
        assert page.parent_id == parent.id
        assert page.archived_at is None

    def test_lock_unlock_access_archive_unarchive_delete_flow(self, session_client, workspace, create_user, member):
        page = make_workspace_page(workspace, member, "Flow")
        child = make_workspace_page(workspace, member, "Flow child", parent=page)
        owner = client_for(member)

        assert owner.post(page_url(workspace.slug, page.id, "lock/")).status_code == 204
        page.refresh_from_db()
        assert page.is_locked is True
        assert owner.delete(page_url(workspace.slug, page.id, "lock/")).status_code == 204
        page.refresh_from_db()
        assert page.is_locked is False

        # Only the owner changes access (an admin who is not the owner gets 400, like project pages)
        r = session_client.post(page_url(workspace.slug, page.id, "access/"), {"access": 1}, format="json")
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        r = owner.post(page_url(workspace.slug, page.id, "access/"), {"access": 1}, format="json")
        assert r.status_code == status.HTTP_204_NO_CONTENT
        page.refresh_from_db()
        assert page.access == Page.PRIVATE_ACCESS
        assert owner.post(page_url(workspace.slug, page.id, "access/"), {"access": 0}, format="json").status_code == 204

        # Delete before archive is refused
        assert owner.delete(page_url(workspace.slug, page.id)).status_code == status.HTTP_400_BAD_REQUEST

        r = owner.post(page_url(workspace.slug, page.id, "archive/"))
        assert r.status_code == status.HTTP_200_OK, r.content
        assert r.json()["archived_at"]
        page.refresh_from_db()
        child.refresh_from_db()
        assert page.archived_at is not None and child.archived_at is not None

        assert owner.delete(page_url(workspace.slug, page.id, "archive/")).status_code == 204
        page.refresh_from_db()
        child.refresh_from_db()
        assert page.archived_at is None and child.archived_at is None

        # A member who is not the owner cannot archive
        other = client_for(make_user(workspace, "member2@plane.so", 15))
        assert other.post(page_url(workspace.slug, page.id, "archive/")).status_code == 403

        # The workspace admin can archive and delete
        assert session_client.post(page_url(workspace.slug, page.id, "archive/")).status_code == 200
        assert session_client.delete(page_url(workspace.slug, page.id)).status_code == 204
        assert not Page.objects.filter(pk=page.id).exists()

    def test_description_get_returns_binary_and_patch_stores_it(self, session_client, workspace, create_user):
        page = make_workspace_page(workspace, create_user, "Doc")
        r = session_client.get(page_url(workspace.slug, page.id, "description/"))
        assert r.status_code == status.HTTP_200_OK
        assert b"".join(r.streaming_content) == b""

        binary = b"\x01\x02\x03\x04"
        with (
            mock.patch(f"{VIEWS}.page_transaction.delay") as page_transaction,
            mock.patch(f"{VIEWS}.track_page_version.delay") as track_version,
        ):
            r = session_client.patch(
                page_url(workspace.slug, page.id, "description/"),
                {
                    "description_binary": base64.b64encode(binary).decode(),
                    "description_html": "<p>x</p>",
                    "description_json": {"type": "doc"},
                },
                format="json",
            )
        assert r.status_code == status.HTTP_200_OK, r.content
        page_transaction.assert_called_once()
        track_version.assert_called_once()

        page.refresh_from_db()
        assert bytes(page.description_binary) == binary
        assert page.description_html == "<p>x</p>"
        assert page.description_json == {"type": "doc"}

        r = session_client.get(page_url(workspace.slug, page.id, "description/"))
        assert r["Content-Type"] == "application/octet-stream"
        assert b"".join(r.streaming_content) == binary

        # The editor rewrites the content of a page it opened (no Plan A 409 guard)
        with mock.patch(f"{VIEWS}.page_transaction.delay"), mock.patch(f"{VIEWS}.track_page_version.delay"):
            r = session_client.patch(
                page_url(workspace.slug, page.id, "description/"), {"description_html": "<p>y</p>"}, format="json"
            )
        assert r.status_code == status.HTTP_200_OK

        page.is_locked = True
        page.save()
        r = session_client.patch(
            page_url(workspace.slug, page.id, "description/"), {"description_html": "<p>z</p>"}, format="json"
        )
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        assert r.json()["error_message"] == "PAGE_LOCKED"

    def test_duplicate_creates_workspace_page(self, session_client, workspace, member):
        page = make_workspace_page(workspace, member, "Original", description_html="<p>body</p>")
        with (
            mock.patch(f"{VIEWS}.page_transaction.delay"),
            mock.patch(f"{VIEWS}.copy_s3_objects_of_description_and_assets.delay") as copy_assets,
        ):
            r = session_client.post(page_url(workspace.slug, page.id, "duplicate/"))
        assert r.status_code == status.HTTP_201_CREATED, r.content
        body = r.json()
        assert body["project_ids"] == []
        assert body["name"] == "Original (Copy)"
        copy = Page.objects.get(pk=body["id"])
        assert copy.id != page.id
        assert copy.is_global is True
        assert copy.description_html == "<p>body</p>"
        assert copy.owned_by_id != member.id
        assert not ProjectPage.objects.filter(page=copy).exists()
        assert copy_assets.call_args.kwargs["project_id"] is None

    def test_versions_list_and_detail(self, session_client, workspace, create_user, project):
        page = make_workspace_page(workspace, create_user, "Versioned")
        version = PageVersion.objects.create(
            workspace=workspace, page=page, owned_by=create_user, description_html="<p>v1</p>"
        )

        r = session_client.get(page_url(workspace.slug, page.id, "versions/"))
        assert r.status_code == status.HTTP_200_OK, r.content
        assert [item["id"] for item in r.json()] == [str(version.id)]

        r = session_client.get(page_url(workspace.slug, page.id, f"versions/{version.id}/"))
        assert r.status_code == status.HTTP_200_OK, r.content
        assert r.json()["description_html"] == "<p>v1</p>"

        # A project page's versions are not reachable through the workspace URL
        project_page = Page.objects.create(workspace=workspace, owned_by=create_user, name="Project page")
        ProjectPage.objects.create(workspace=workspace, project=project, page=project_page)
        project_version = PageVersion.objects.create(workspace=workspace, page=project_page, owned_by=create_user)
        r = session_client.get(page_url(workspace.slug, project_page.id, f"versions/{project_version.id}/"))
        assert r.status_code == status.HTTP_404_NOT_FOUND
        r = session_client.get(page_url(workspace.slug, page.id, f"versions/{project_version.id}/"))
        assert r.status_code == status.HTTP_404_NOT_FOUND

    def test_project_page_not_reachable_through_workspace_urls(self, session_client, workspace, create_user, project):
        project_page = Page.objects.create(workspace=workspace, owned_by=create_user, name="Project page")
        ProjectPage.objects.create(workspace=workspace, project=project, page=project_page)

        assert session_client.get(page_url(workspace.slug, project_page.id)).status_code == 404
        r = session_client.patch(page_url(workspace.slug, project_page.id), {"name": "x"}, format="json")
        assert r.status_code == 404
        assert session_client.post(page_url(workspace.slug, project_page.id, "lock/")).status_code == 404
        assert session_client.post(page_url(workspace.slug, project_page.id, "archive/")).status_code == 404
        project_page.refresh_from_db()
        assert project_page.name == "Project page" and not project_page.is_locked and project_page.archived_at is None

    def test_other_workspace_cannot_reach(self, session_client, workspace, other_workspace):
        foreign = make_workspace_page(other_workspace, other_workspace.owner, "Foreign")

        # Not a member of the other workspace
        assert session_client.get(pages_url(other_workspace.slug)).status_code == 403
        assert session_client.get(page_url(other_workspace.slug, foreign.id)).status_code == 403
        assert session_client.post(pages_url(other_workspace.slug), {"name": "x"}, format="json").status_code == 403

        # Its page id through our own workspace
        assert session_client.get(page_url(workspace.slug, foreign.id)).status_code == 404
        assert session_client.get(page_url(workspace.slug, foreign.id, "description/")).status_code == 404
        r = session_client.patch(page_url(workspace.slug, foreign.id), {"name": "x"}, format="json")
        assert r.status_code == 404
        foreign.refresh_from_db()
        assert foreign.name == "Foreign"
