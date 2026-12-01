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
    UserFavorite,
    WorkspaceMember,
)


EDITOR_CONFLICT = {
    "error": (
        "This page has been edited in the editor; replacing its content through the API is not supported yet. "
        "Update the name or other fields, or edit the content in Plane."
    )
}


def make_page(project, owner, name="Page", **kwargs):
    page = Page.objects.create(workspace=project.workspace, owned_by=owner, name=name, **kwargs)
    ProjectPage.objects.create(project=project, page=page, workspace=project.workspace)
    return page


def set_role(project, user, role):
    ProjectMember.objects.filter(project=project, member=user).update(role=role)


@pytest.fixture(autouse=True)
def reset_api_key_throttle(api_token):
    """Keep this file's many requests out of the shared 60/minute API key window, before and after each test."""
    key = f"api_key:{api_token.token}"
    cache.delete(key)
    yield
    cache.delete(key)


@pytest.fixture
def project(db, workspace, create_user):
    project = Project.objects.create(
        name="Test Project",
        identifier="TP",
        workspace=workspace,
        created_by=create_user,
    )
    ProjectMember.objects.create(project=project, member=create_user, role=20, is_active=True)
    return project


@pytest.fixture
def other_project(db, workspace, create_user):
    project = Project.objects.create(
        name="Other Project",
        identifier="OP",
        workspace=workspace,
        created_by=create_user,
    )
    ProjectMember.objects.create(project=project, member=create_user, role=20, is_active=True)
    return project


@pytest.fixture
def other_user(db, workspace, project):
    user = User.objects.create(email="other@plane.so", username="other_user", first_name="Other")
    WorkspaceMember.objects.create(workspace=workspace, member=user, role=15)
    ProjectMember.objects.create(project=project, member=user, role=15, is_active=True)
    return user


@pytest.fixture
def private_page_of_other_user(project, other_user):
    return make_page(project, other_user, name="Secret", access=Page.PRIVATE_ACCESS)


@pytest.fixture
def guest(project, create_user):
    """The API key user becomes a guest of the project."""
    set_role(project, create_user, 5)
    return create_user


def pages_url(workspace, project):
    return f"/api/v1/workspaces/{workspace.slug}/projects/{project.id}/pages/"


def page_url(workspace, project, page_id):
    return f"{pages_url(workspace, project)}{page_id}/"


def archive_url(workspace, project, page_id):
    return f"{page_url(workspace, project, page_id)}archive/"


@pytest.mark.contract
@pytest.mark.django_db
class TestProjectPageCreate:
    def test_create_project_page_returns_page(self, api_key_client, workspace, project, create_user):
        r = api_key_client.post(
            pages_url(workspace, project),
            {"name": "Spec", "description_html": "<p>Hello</p>"},
            format="json",
        )
        assert r.status_code == status.HTTP_201_CREATED, r.content
        body = r.json()
        assert body["name"] == "Spec"
        assert body["description_html"] == "<p>Hello</p>"
        assert body["description_stripped"] == "Hello"
        assert body["projects"] == [str(project.id)]
        assert body["collection_id"] is None
        assert body["page_collection_id"] is None
        assert body["parent_id"] is None
        assert body["owned_by"] == str(create_user.id)
        assert body["workspace"] == str(workspace.id)
        assert body["access"] == 0
        assert "description_binary" not in body
        for field in (
            "id",
            "created_at",
            "updated_at",
            "is_locked",
            "archived_at",
            "color",
            "logo_props",
            "view_props",
            "sort_order",
            "external_id",
            "external_source",
        ):
            assert field in body
        assert ProjectPage.objects.filter(page_id=body["id"], project=project).exists()
        assert Page.objects.get(pk=body["id"]).is_global is False

    @pytest.mark.parametrize("missing", ["name", "description_html"])
    def test_create_requires_name_and_description_html(self, api_key_client, workspace, project, missing):
        data = {"name": "Spec", "description_html": "<p>Hello</p>"}
        data.pop(missing)
        r = api_key_client.post(pages_url(workspace, project), data, format="json")
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        assert Page.objects.count() == 0

    def test_create_with_collection_id_is_rejected(self, api_key_client, workspace, project):
        r = api_key_client.post(
            pages_url(workspace, project),
            {"name": "Spec", "description_html": "<p>x</p>", "collection_id": "c0ffee00-0000-0000-0000-000000000000"},
            format="json",
        )
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        assert r.json() == {"error": "Collections are not supported"}
        assert Page.objects.count() == 0

    def test_create_with_parent_from_other_project_is_rejected(
        self, api_key_client, workspace, project, other_project, create_user
    ):
        foreign_parent = make_page(other_project, create_user, name="Foreign")
        r = api_key_client.post(
            pages_url(workspace, project),
            {"name": "Child", "description_html": "<p>x</p>", "parent_id": str(foreign_parent.id)},
            format="json",
        )
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        assert r.json() == {"error": "Parent page not found"}

    def test_create_with_parent_in_same_project(self, api_key_client, workspace, project, create_user):
        parent = make_page(project, create_user, name="Parent")
        r = api_key_client.post(
            pages_url(workspace, project),
            {"name": "Child", "description_html": "<p>x</p>", "parent_id": str(parent.id)},
            format="json",
        )
        assert r.status_code == status.HTTP_201_CREATED, r.content
        assert r.json()["parent_id"] == str(parent.id)
        assert Page.objects.get(pk=r.json()["id"]).parent_id == parent.id

    def test_create_duplicate_external_id_returns_409(self, api_key_client, workspace, project):
        data = {
            "name": "Spec",
            "description_html": "<p>x</p>",
            "external_id": "ext-1",
            "external_source": "mcp",
        }
        first = api_key_client.post(pages_url(workspace, project), data, format="json")
        assert first.status_code == status.HTTP_201_CREATED
        second = api_key_client.post(pages_url(workspace, project), data, format="json")
        assert second.status_code == status.HTTP_409_CONFLICT
        assert second.json()["id"] == first.json()["id"]
        assert second.json()["error"] == "Page with the same external id and external source already exists"
        assert Page.objects.count() == 1

    def test_guest_cannot_create(self, api_key_client, workspace, project, guest):
        r = api_key_client.post(
            pages_url(workspace, project),
            {"name": "Spec", "description_html": "<p>x</p>"},
            format="json",
        )
        assert r.status_code == status.HTTP_403_FORBIDDEN
        assert Page.objects.count() == 0

    def test_script_is_stripped_from_html(self, api_key_client, workspace, project):
        r = api_key_client.post(
            pages_url(workspace, project),
            {"name": "Spec", "description_html": "<p>a</p><script>x()</script>"},
            format="json",
        )
        assert r.status_code == status.HTTP_201_CREATED, r.content
        stored = Page.objects.get(pk=r.json()["id"]).description_html
        assert "<script" not in stored
        assert "<p>a</p>" in stored
        assert "<script" not in r.json()["description_html"]


@pytest.mark.contract
@pytest.mark.django_db
class TestProjectPageList:
    def test_list_excludes_archived_and_other_users_private_pages(
        self, api_key_client, workspace, project, create_user, other_user, private_page_of_other_user
    ):
        own_private = make_page(project, create_user, name="Mine", access=Page.PRIVATE_ACCESS)
        public = make_page(project, other_user, name="Public")
        make_page(project, create_user, name="Archived", archived_at=timezone.now().date())

        r = api_key_client.get(pages_url(workspace, project))
        assert r.status_code == status.HTTP_200_OK
        body = r.json()
        assert "next_cursor" in body
        assert {p["id"] for p in body["results"]} == {str(own_private.id), str(public.id)}

    def test_list_includes_nested_pages_with_parent_id(self, api_key_client, workspace, project, create_user):
        parent = make_page(project, create_user, name="Parent")
        child = make_page(project, create_user, name="Child", parent=parent)

        r = api_key_client.get(pages_url(workspace, project))
        assert r.status_code == status.HTTP_200_OK
        by_id = {p["id"]: p for p in r.json()["results"]}
        assert set(by_id) == {str(parent.id), str(child.id)}
        assert by_id[str(child.id)]["parent_id"] == str(parent.id)
        assert by_id[str(parent.id)]["parent_id"] is None
        assert by_id[str(child.id)]["projects"] == [str(project.id)]

    def test_list_only_contains_pages_of_this_project(
        self, api_key_client, workspace, project, other_project, create_user
    ):
        mine = make_page(project, create_user, name="Here")
        make_page(other_project, create_user, name="There")
        r = api_key_client.get(pages_url(workspace, project))
        assert [p["id"] for p in r.json()["results"]] == [str(mine.id)]

    def test_guest_lists_only_own_pages_without_guest_view_all_features(
        self, api_key_client, workspace, project, create_user, other_user
    ):
        own = make_page(project, create_user, name="Own")
        others = make_page(project, other_user, name="Other public")
        set_role(project, create_user, 5)

        r = api_key_client.get(pages_url(workspace, project))
        assert r.status_code == status.HTTP_200_OK
        assert {p["id"] for p in r.json()["results"]} == {str(own.id)}

        project.guest_view_all_features = True
        project.save()
        r = api_key_client.get(pages_url(workspace, project))
        assert {p["id"] for p in r.json()["results"]} == {str(own.id), str(others.id)}

    def test_non_member_gets_403(self, api_key_client, workspace, project):
        ProjectMember.objects.filter(project=project).update(is_active=False)
        r = api_key_client.get(pages_url(workspace, project))
        assert r.status_code == status.HTTP_403_FORBIDDEN


@pytest.mark.contract
@pytest.mark.django_db
class TestProjectPageDetail:
    def test_retrieve_returns_page(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, name="Doc", description_html="<p>Body</p>")
        r = api_key_client.get(page_url(workspace, project, page.id))
        assert r.status_code == status.HTTP_200_OK
        assert r.json()["id"] == str(page.id)
        assert r.json()["description_html"] == "<p>Body</p>"
        assert "description_binary" not in r.json()

    def test_retrieve_private_page_of_other_user_is_404(
        self, api_key_client, workspace, project, private_page_of_other_user
    ):
        r = api_key_client.get(page_url(workspace, project, private_page_of_other_user.id))
        assert r.status_code == status.HTTP_404_NOT_FOUND

    def test_retrieve_page_of_other_project_is_404(
        self, api_key_client, workspace, project, other_project, create_user
    ):
        page = make_page(other_project, create_user)
        r = api_key_client.get(page_url(workspace, project, page.id))
        assert r.status_code == status.HTTP_404_NOT_FOUND

    def test_private_page_of_other_user_is_404_for_every_write(
        self, api_key_client, workspace, project, private_page_of_other_user
    ):
        page = private_page_of_other_user
        assert (
            api_key_client.put(page_url(workspace, project, page.id), {"name": "x"}, format="json").status_code == 404
        )
        assert api_key_client.post(archive_url(workspace, project, page.id)).status_code == 404
        assert api_key_client.delete(archive_url(workspace, project, page.id)).status_code == 404
        assert api_key_client.delete(page_url(workspace, project, page.id)).status_code == 404
        page.refresh_from_db()
        assert page.name == "Secret" and page.archived_at is None and page.deleted_at is None

    def test_update_with_put_changes_only_sent_fields(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, name="Old", description_html="<p>Keep</p>", color="#fff")
        r = api_key_client.put(page_url(workspace, project, page.id), {"name": "New"}, format="json")
        assert r.status_code == status.HTTP_200_OK, r.content
        assert r.json()["name"] == "New"
        page.refresh_from_db()
        assert page.name == "New"
        assert page.description_html == "<p>Keep</p>"
        assert page.color == "#fff"

    def test_update_html_of_never_opened_page_replaces_it(self, api_key_client, workspace, project, create_user):
        page = make_page(
            project,
            create_user,
            description_html="<p>Old</p>",
            description_json={"type": "doc"},
        )
        r = api_key_client.put(
            page_url(workspace, project, page.id),
            {"description_html": "<p>New</p>"},
            format="json",
        )
        assert r.status_code == status.HTTP_200_OK, r.content
        page.refresh_from_db()
        assert page.description_html == "<p>New</p>"
        assert page.description_stripped == "New"
        assert page.description_binary is None
        assert page.description_json == {}

    def test_update_html_of_page_opened_in_editor_is_409(self, api_key_client, workspace, project, create_user):
        page = make_page(
            project,
            create_user,
            name="Old name",
            description_html="<p>Old</p>",
            description_binary=b"x",
            description_json={"type": "doc"},
        )
        r = api_key_client.put(
            page_url(workspace, project, page.id),
            {"name": "New name", "description_html": "<p>New</p>"},
            format="json",
        )
        assert r.status_code == status.HTTP_409_CONFLICT, r.content
        assert r.json() == EDITOR_CONFLICT
        page.refresh_from_db()
        assert page.name == "Old name"
        assert page.description_html == "<p>Old</p>"
        assert bytes(page.description_binary) == b"x"
        assert page.description_json == {"type": "doc"}

    def test_update_same_html_and_name_of_page_opened_in_editor(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, name="Old", description_html="<p>Same</p>", description_binary=b"x")
        r = api_key_client.put(
            page_url(workspace, project, page.id),
            {"name": "New", "description_html": "<p>Same</p>"},
            format="json",
        )
        assert r.status_code == status.HTTP_200_OK, r.content
        page.refresh_from_db()
        assert page.name == "New"
        assert bytes(page.description_binary) == b"x"

    def test_update_name_keeps_binary(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, description_binary=b"x")
        r = api_key_client.put(page_url(workspace, project, page.id), {"name": "Renamed"}, format="json")
        assert r.status_code == status.HTTP_200_OK
        page.refresh_from_db()
        assert bytes(page.description_binary) == b"x"

    def test_update_ignores_parent_id(self, api_key_client, workspace, project, create_user):
        other = make_page(project, create_user, name="Other")
        page = make_page(project, create_user)
        r = api_key_client.put(
            page_url(workspace, project, page.id), {"name": "n", "parent_id": str(other.id)}, format="json"
        )
        assert r.status_code == status.HTTP_200_OK
        page.refresh_from_db()
        assert page.parent_id is None

    def test_update_locked_page_is_400(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, name="Locked", is_locked=True)
        r = api_key_client.put(page_url(workspace, project, page.id), {"name": "New"}, format="json")
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        assert r.json() == {"error": "Page is locked"}
        page.refresh_from_db()
        assert page.name == "Locked"

    def test_unlock_locked_page(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, name="Locked", is_locked=True)
        r = api_key_client.put(page_url(workspace, project, page.id), {"is_locked": False}, format="json")
        assert r.status_code == status.HTTP_200_OK, r.content
        assert r.json()["is_locked"] is False
        page.refresh_from_db()
        assert page.is_locked is False

    def test_unlock_with_other_fields_on_locked_page_is_400(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, name="Locked", is_locked=True)
        r = api_key_client.put(page_url(workspace, project, page.id), {"is_locked": False, "name": "x"}, format="json")
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        assert r.json() == {"error": "Page is locked"}
        page.refresh_from_db()
        assert page.is_locked is True and page.name == "Locked"

    def test_guest_cannot_unlock(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, name="Locked", is_locked=True)
        set_role(project, create_user, 5)
        r = api_key_client.put(page_url(workspace, project, page.id), {"is_locked": False}, format="json")
        assert r.status_code == status.HTTP_403_FORBIDDEN
        page.refresh_from_db()
        assert page.is_locked is True

    def test_update_archived_page_is_400(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, name="Old", archived_at=timezone.now().date())
        r = api_key_client.put(page_url(workspace, project, page.id), {"name": "New"}, format="json")
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        assert r.json() == {"error": "Archived page cannot be updated"}

    def test_update_access_of_other_users_page_is_400(self, api_key_client, workspace, project, other_user):
        page = make_page(project, other_user, name="Theirs")
        r = api_key_client.put(page_url(workspace, project, page.id), {"access": 1}, format="json")
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        page.refresh_from_db()
        assert page.access == Page.PUBLIC_ACCESS

    def test_guest_cannot_update(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, name="Own")
        set_role(project, create_user, 5)
        r = api_key_client.put(page_url(workspace, project, page.id), {"name": "New"}, format="json")
        assert r.status_code == status.HTTP_403_FORBIDDEN


@pytest.mark.contract
@pytest.mark.django_db
class TestProjectPageArchiveDelete:
    def test_archive_then_unarchive_includes_descendants(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, name="Parent")
        child = make_page(project, create_user, name="Child", parent=page)
        UserFavorite.objects.create(
            workspace=workspace, project=project, user=create_user, entity_type="page", entity_identifier=page.id
        )

        r = api_key_client.post(archive_url(workspace, project, page.id))
        assert r.status_code == status.HTTP_204_NO_CONTENT
        page.refresh_from_db()
        child.refresh_from_db()
        assert page.archived_at is not None
        assert child.archived_at is not None
        assert not UserFavorite.objects.filter(entity_identifier=page.id).exists()

        r = api_key_client.delete(archive_url(workspace, project, page.id))
        assert r.status_code == status.HTTP_204_NO_CONTENT
        page.refresh_from_db()
        child.refresh_from_db()
        assert page.archived_at is None
        assert child.archived_at is None

    def test_archive_and_unarchive_do_not_cascade_into_another_project(
        self, api_key_client, workspace, project, other_project, create_user
    ):
        page = make_page(project, create_user, name="Parent")
        foreign_child = make_page(other_project, create_user, name="Foreign child", parent=page)
        foreign_grandchild = make_page(other_project, create_user, name="Foreign grandchild", parent=foreign_child)
        foreign_archived = timezone.now().date().replace(year=2020)
        archived_child = make_page(
            other_project, create_user, name="Archived foreign", parent=page, archived_at=foreign_archived
        )

        assert api_key_client.post(archive_url(workspace, project, page.id)).status_code == 204
        for other in (foreign_child, foreign_grandchild):
            other.refresh_from_db()
            assert other.archived_at is None

        assert api_key_client.delete(archive_url(workspace, project, page.id)).status_code == 204
        archived_child.refresh_from_db()
        assert archived_child.archived_at == foreign_archived

    def test_archive_locked_page_is_allowed(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, is_locked=True)
        r = api_key_client.post(archive_url(workspace, project, page.id))
        assert r.status_code == status.HTTP_204_NO_CONTENT

    def test_archive_by_non_owner_member_is_403(self, api_key_client, workspace, project, create_user, other_user):
        page = make_page(project, other_user, name="Theirs")
        set_role(project, create_user, 15)
        r = api_key_client.post(archive_url(workspace, project, page.id))
        assert r.status_code == status.HTTP_403_FORBIDDEN
        page.refresh_from_db()
        assert page.archived_at is None

    def test_archive_by_admin_of_other_users_page_is_allowed(self, api_key_client, workspace, project, other_user):
        page = make_page(project, other_user, name="Theirs")
        r = api_key_client.post(archive_url(workspace, project, page.id))
        assert r.status_code == status.HTTP_204_NO_CONTENT

    def test_delete_requires_archive(self, api_key_client, workspace, project, create_user):
        page = make_page(project, create_user, name="Parent")
        child = make_page(project, create_user, name="Child", parent=page)

        r = api_key_client.delete(page_url(workspace, project, page.id))
        assert r.status_code == status.HTTP_400_BAD_REQUEST
        assert r.json() == {"error": "The page should be archived before deleting"}

        assert api_key_client.post(archive_url(workspace, project, page.id)).status_code == 204
        r = api_key_client.delete(page_url(workspace, project, page.id))
        assert r.status_code == status.HTTP_204_NO_CONTENT
        assert not Page.objects.filter(pk=page.id).exists()
        child.refresh_from_db()
        assert child.parent is None
        assert api_key_client.get(page_url(workspace, project, page.id)).status_code == 404

    def test_delete_by_non_owner_member_is_403(self, api_key_client, workspace, project, create_user, other_user):
        page = make_page(project, other_user, name="Theirs", archived_at=timezone.now().date())
        set_role(project, create_user, 15)
        r = api_key_client.delete(page_url(workspace, project, page.id))
        assert r.status_code == status.HTTP_403_FORBIDDEN
        assert Page.objects.filter(pk=page.id).exists()
