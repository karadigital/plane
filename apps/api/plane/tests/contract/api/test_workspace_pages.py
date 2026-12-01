# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import pytest
from django.core.cache import cache
from django.utils import timezone
from rest_framework import status

from plane.db.models import (
    Page,
    Project,
    ProjectMember,
    ProjectPage,
    User,
    Workspace,
    WorkspaceMember,
)


EDITOR_CONFLICT = {
    "error": (
        "This page has been edited in the editor; replacing its content through the API is not supported yet. "
        "Update the name or other fields, or edit the content in Plane."
    )
}


def make_workspace_page(workspace, owner, name="Workspace page", **kwargs):
    return Page.objects.create(workspace=workspace, owned_by=owner, name=name, is_global=True, **kwargs)


def set_workspace_role(workspace, user, role):
    WorkspaceMember.objects.filter(workspace=workspace, member=user).update(role=role)


@pytest.fixture(autouse=True)
def reset_api_key_throttle(api_token):
    """Keep this file's many requests out of the shared 60/minute API key window, before and after each test."""
    key = f"api_key:{api_token.token}"
    cache.delete(key)
    yield
    cache.delete(key)


@pytest.fixture
def project(db, workspace, create_user):
    project = Project.objects.create(name="Test Project", identifier="TP", workspace=workspace, created_by=create_user)
    ProjectMember.objects.create(project=project, member=create_user, role=20, is_active=True)
    return project


@pytest.fixture
def other_user(db, workspace):
    user = User.objects.create(email="other@plane.so", username="other_user", first_name="Other")
    WorkspaceMember.objects.create(workspace=workspace, member=user, role=15)
    return user


def pages_url(workspace):
    return f"/api/v1/workspaces/{workspace.slug}/pages/"


def page_url(workspace, page_id):
    return f"{pages_url(workspace)}{page_id}/"


def archive_url(workspace, page_id):
    return f"{page_url(workspace, page_id)}archive/"


@pytest.mark.contract
@pytest.mark.django_db
class TestWorkspacePages:
    def test_create_workspace_page(self, api_key_client, workspace):
        r = api_key_client.post(
            pages_url(workspace), {"name": "Handbook", "description_html": "<p>Hi</p>"}, format="json"
        )
        assert r.status_code == status.HTTP_201_CREATED, r.content
        page = Page.objects.get(pk=r.json()["id"])
        assert page.is_global is True
        assert not ProjectPage.objects.filter(page=page).exists()
        assert r.json()["projects"] == []
        assert r.json()["description_html"] == "<p>Hi</p>"

    def test_workspace_list_excludes_project_pages(self, api_key_client, workspace, project, create_user):
        ws_page = make_workspace_page(workspace, create_user)
        project_page = Page.objects.create(workspace=workspace, owned_by=create_user, name="Project page")
        ProjectPage.objects.create(project=project, page=project_page, workspace=workspace)

        r = api_key_client.get(pages_url(workspace))
        assert r.status_code == status.HTTP_200_OK
        ids = [p["id"] for p in r.json()["results"]]
        assert ids == [str(ws_page.id)]

    def test_workspace_list_excludes_archived(self, api_key_client, workspace, create_user):
        from django.utils import timezone

        make_workspace_page(workspace, create_user, name="Old", archived_at=timezone.now().date())
        live = make_workspace_page(workspace, create_user)
        r = api_key_client.get(pages_url(workspace))
        assert [p["id"] for p in r.json()["results"]] == [str(live.id)]

    def test_project_lists_exclude_workspace_pages(
        self, api_key_client, session_client, workspace, project, create_user
    ):
        ws_page = make_workspace_page(workspace, create_user)

        public = api_key_client.get(f"/api/v1/workspaces/{workspace.slug}/projects/{project.id}/pages/")
        assert public.status_code == status.HTTP_200_OK
        assert str(ws_page.id) not in [p["id"] for p in public.json()["results"]]

        cache.delete(f"api_key:{api_key_client._credentials['HTTP_X_API_KEY']}")
        api_key_client.credentials()
        session_client.force_authenticate(user=create_user)
        internal = session_client.get(f"/api/workspaces/{workspace.slug}/projects/{project.id}/pages/")
        assert internal.status_code == status.HTTP_200_OK
        assert str(ws_page.id) not in [p["id"] for p in internal.json()]

    def test_workspace_parent_must_be_workspace_page(self, api_key_client, workspace, project, create_user):
        project_page = Page.objects.create(workspace=workspace, owned_by=create_user, name="Project page")
        ProjectPage.objects.create(project=project, page=project_page, workspace=workspace)
        r = api_key_client.post(
            pages_url(workspace),
            {"name": "Child", "description_html": "<p>x</p>", "parent_id": str(project_page.id)},
            format="json",
        )
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        assert r.json() == {"error": "Parent page not found"}

    def test_workspace_parent_in_workspace_ok(self, api_key_client, workspace, create_user):
        parent = make_workspace_page(workspace, create_user)
        r = api_key_client.post(
            pages_url(workspace),
            {"name": "Child", "description_html": "<p>x</p>", "parent_id": str(parent.id)},
            format="json",
        )
        assert r.status_code == status.HTTP_201_CREATED, r.content
        assert r.json()["parent_id"] == str(parent.id)

    def test_workspace_guest_reads_public_pages_but_cannot_create(
        self, api_key_client, workspace, create_user, other_user
    ):
        public = make_workspace_page(workspace, other_user, name="Public")
        make_workspace_page(workspace, other_user, name="Secret", access=Page.PRIVATE_ACCESS)
        set_workspace_role(workspace, create_user, 5)

        r = api_key_client.get(pages_url(workspace))
        assert r.status_code == status.HTTP_200_OK
        assert [p["id"] for p in r.json()["results"]] == [str(public.id)]
        assert api_key_client.get(page_url(workspace, public.id)).status_code == status.HTTP_200_OK

        r = api_key_client.post(pages_url(workspace), {"name": "X", "description_html": "<p>x</p>"}, format="json")
        assert r.status_code == status.HTTP_403_FORBIDDEN
        r = api_key_client.put(page_url(workspace, public.id), {"name": "Y"}, format="json")
        assert r.status_code == status.HTTP_403_FORBIDDEN

    def test_workspace_private_page_hidden_from_others(self, api_key_client, workspace, other_user):
        secret = make_workspace_page(workspace, other_user, name="Secret", access=Page.PRIVATE_ACCESS)
        assert api_key_client.get(page_url(workspace, secret.id)).status_code == status.HTTP_404_NOT_FOUND
        r = api_key_client.get(pages_url(workspace))
        assert str(secret.id) not in [p["id"] for p in r.json()["results"]]
        assert api_key_client.put(page_url(workspace, secret.id), {"name": "Z"}, format="json").status_code == 404
        assert api_key_client.post(archive_url(workspace, secret.id)).status_code == 404
        assert api_key_client.delete(page_url(workspace, secret.id)).status_code == 404

    def test_workspace_update_page(self, api_key_client, workspace, create_user):
        page = make_workspace_page(workspace, create_user, description_html="<p>old</p>")
        r = api_key_client.put(page_url(workspace, page.id), {"description_html": "<p>new</p>"}, format="json")
        assert r.status_code == status.HTTP_200_OK, r.content
        page.refresh_from_db()
        assert page.description_html == "<p>new</p>"
        assert page.description_binary is None and page.description_json == {}
        assert r.json()["name"] == page.name

    def test_workspace_update_html_of_page_opened_in_editor_is_409(self, api_key_client, workspace, create_user):
        page = make_workspace_page(workspace, create_user, description_html="<p>old</p>", description_binary=b"x")
        r = api_key_client.put(page_url(workspace, page.id), {"description_html": "<p>new</p>"}, format="json")
        assert r.status_code == status.HTTP_409_CONFLICT, r.content
        assert r.json() == EDITOR_CONFLICT
        page.refresh_from_db()
        assert page.description_html == "<p>old</p>"
        assert bytes(page.description_binary) == b"x"

    def test_workspace_unlock_locked_page(self, api_key_client, workspace, create_user):
        page = make_workspace_page(workspace, create_user, is_locked=True)
        r = api_key_client.put(page_url(workspace, page.id), {"is_locked": False}, format="json")
        assert r.status_code == status.HTTP_200_OK, r.content
        page.refresh_from_db()
        assert page.is_locked is False
        r = api_key_client.put(page_url(workspace, page.id), {"is_locked": True, "name": "Relocked"}, format="json")
        assert r.status_code == status.HTTP_200_OK, r.content
        page.refresh_from_db()
        assert page.is_locked is True
        r = api_key_client.put(page_url(workspace, page.id), {"is_locked": False, "name": "x"}, format="json")
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        assert r.json() == {"error": "Page is locked"}

    def test_workspace_archive_unarchive_delete_flow(self, api_key_client, workspace, create_user):
        page = make_workspace_page(workspace, create_user)
        r = api_key_client.delete(page_url(workspace, page.id))
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        assert r.json() == {"error": "The page should be archived before deleting"}

        assert api_key_client.post(archive_url(workspace, page.id)).status_code == status.HTTP_204_NO_CONTENT
        page.refresh_from_db()
        assert page.archived_at is not None
        assert api_key_client.delete(archive_url(workspace, page.id)).status_code == status.HTTP_204_NO_CONTENT
        page.refresh_from_db()
        assert page.archived_at is None
        api_key_client.post(archive_url(workspace, page.id))
        assert api_key_client.delete(page_url(workspace, page.id)).status_code == status.HTTP_204_NO_CONTENT
        assert not Page.objects.filter(pk=page.id).exists()

    def test_workspace_archive_cascades_only_to_workspace_pages(self, api_key_client, workspace, project, create_user):
        page = make_workspace_page(workspace, create_user, name="Parent")
        child = make_workspace_page(workspace, create_user, name="Child", parent=page)
        grandchild = make_workspace_page(workspace, create_user, name="Grandchild", parent=child)
        project_child = Page.objects.create(
            workspace=workspace, owned_by=create_user, name="Project child", parent=page
        )
        ProjectPage.objects.create(project=project, page=project_child, workspace=workspace)

        assert api_key_client.post(archive_url(workspace, page.id)).status_code == status.HTTP_204_NO_CONTENT
        for other in (child, grandchild, project_child):
            other.refresh_from_db()
        assert child.archived_at is not None and grandchild.archived_at is not None
        assert project_child.archived_at is None

        Page.objects.filter(pk=project_child.pk).update(archived_at=timezone.now().date())
        assert api_key_client.delete(archive_url(workspace, page.id)).status_code == status.HTTP_204_NO_CONTENT
        for other in (child, grandchild, project_child):
            other.refresh_from_db()
        assert child.archived_at is None and grandchild.archived_at is None
        assert project_child.archived_at is not None

    def test_workspace_archive_by_non_owner_member_is_403(self, api_key_client, workspace, create_user, other_user):
        page = make_workspace_page(workspace, other_user)
        set_workspace_role(workspace, create_user, 15)
        assert api_key_client.post(archive_url(workspace, page.id)).status_code == status.HTTP_403_FORBIDDEN

    def test_workspace_admin_can_archive_others_page(self, api_key_client, workspace, other_user):
        page = make_workspace_page(workspace, other_user)
        assert api_key_client.post(archive_url(workspace, page.id)).status_code == status.HTTP_204_NO_CONTENT

    def test_non_member_gets_403_or_404(self, api_key_client, workspace, create_user, other_user):
        page = make_workspace_page(workspace, other_user)
        WorkspaceMember.objects.filter(workspace=workspace, member=create_user).update(is_active=False)
        for r in (
            api_key_client.get(pages_url(workspace)),
            api_key_client.get(page_url(workspace, page.id)),
            api_key_client.post(pages_url(workspace), {"name": "X", "description_html": "<p>x</p>"}, format="json"),
        ):
            assert r.status_code in (status.HTTP_403_FORBIDDEN, status.HTTP_404_NOT_FOUND)
            assert str(page.id) not in r.content.decode()

    def test_page_of_another_workspace_is_not_reachable(self, api_key_client, workspace, other_user):
        foreign = Workspace.objects.create(name="Foreign", owner=other_user, slug="foreign")
        page = make_workspace_page(foreign, other_user)
        assert api_key_client.get(page_url(workspace, page.id)).status_code == status.HTTP_404_NOT_FOUND
