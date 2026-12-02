# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""
A project page's parent must be a page of the same project (KARA-49).

PageSerializer.parent accepted any page id, so the session API could nest a
project page under a workspace page or under another project's page. Archiving
that parent then cascaded the archive into another scope.
"""

import pytest
from rest_framework import status

from plane.db.models import Page, Project, ProjectMember, ProjectPage


def _make_project(workspace, user, identifier):
    project = Project.objects.create(name=f"Project {identifier}", identifier=identifier, workspace=workspace)
    ProjectMember.objects.create(workspace=workspace, project=project, member=user, role=20, is_active=True)
    return project


def _make_project_page(workspace, project, user, name):
    page = Page.objects.create(workspace=workspace, owned_by=user, name=name)
    ProjectPage.objects.create(workspace=workspace, project=project, page=page)
    return page


def _pages_url(slug, project_id):
    return f"/api/workspaces/{slug}/projects/{project_id}/pages/"


@pytest.fixture
def project(db, workspace, create_user):
    return _make_project(workspace, create_user, "PPS")


@pytest.fixture
def other_project(db, workspace, create_user):
    return _make_project(workspace, create_user, "OPS")


@pytest.fixture
def workspace_page(db, workspace, create_user):
    return Page.objects.create(workspace=workspace, owned_by=create_user, name="Workspace page", is_global=True)


@pytest.mark.contract
@pytest.mark.django_db
class TestPageParentScope:
    def test_create_with_workspace_page_as_parent_is_rejected(self, session_client, workspace, project, workspace_page):
        response = session_client.post(
            _pages_url(workspace.slug, project.id),
            {"name": "Child", "parent": str(workspace_page.id)},
            format="json",
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert not Page.objects.filter(name="Child").exists()

    def test_create_with_other_projects_page_as_parent_is_rejected(
        self, session_client, workspace, create_user, project, other_project
    ):
        foreign = _make_project_page(workspace, other_project, create_user, "Foreign")

        response = session_client.post(
            _pages_url(workspace.slug, project.id),
            {"name": "Child", "parent": str(foreign.id)},
            format="json",
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        assert not Page.objects.filter(name="Child").exists()

    def test_create_with_parent_unlinked_from_project_is_rejected(
        self, session_client, workspace, create_user, project
    ):
        parent = _make_project_page(workspace, project, create_user, "Removed")
        ProjectPage.objects.filter(page=parent).delete()

        response = session_client.post(
            _pages_url(workspace.slug, project.id),
            {"name": "Child", "parent": str(parent.id)},
            format="json",
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST

    def test_create_with_parent_in_same_project_is_allowed(self, session_client, workspace, create_user, project):
        parent = _make_project_page(workspace, project, create_user, "Parent")

        response = session_client.post(
            _pages_url(workspace.slug, project.id),
            {"name": "Child", "parent": str(parent.id)},
            format="json",
        )

        # The page is created; the view then re-reads it from a root-pages-only
        # queryset, so a nested page answers 404 (pre-existing upstream behaviour).
        assert response.status_code != status.HTTP_400_BAD_REQUEST, response.content
        assert Page.objects.get(name="Child").parent_id == parent.id

    def test_update_with_workspace_page_as_parent_is_rejected(
        self, session_client, workspace, create_user, project, workspace_page
    ):
        page = _make_project_page(workspace, project, create_user, "Page")

        response = session_client.patch(
            f"{_pages_url(workspace.slug, project.id)}{page.id}/",
            {"parent": str(workspace_page.id)},
            format="json",
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST
        page.refresh_from_db()
        assert page.parent_id is None

    def test_serializer_rejects_parent_outside_the_project(self, db, workspace, create_user, project, other_project):
        from plane.app.serializers import PageDetailSerializer

        page = _make_project_page(workspace, project, create_user, "Page")
        foreign = _make_project_page(workspace, other_project, create_user, "Foreign")

        serializer = PageDetailSerializer(page, data={"parent": str(foreign.id)}, partial=True)

        assert not serializer.is_valid()
        assert "parent" in serializer.errors
