# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Pins the pages API to the shape the plane-mcp-server SDK expects.

Field names and types below are copied from the SDK's `plane/models/pages.py`
(`Page`, `PaginatedPageResponse`) and `plane/models/pagination.py`. The SDK is not
installed in the test image, so they are written out as a plain dict schema.
"""

import uuid

import pytest
from django.core.cache import cache
from django.urls import resolve
from rest_framework import status

from plane.db.models import Page, Project, ProjectMember

STR = (str,)
NULLABLE_STR = (str, type(None))
NULLABLE_INT = (int, type(None))
NULLABLE_BOOL = (bool, type(None))
NULLABLE_STR_LIST = (list, type(None))

# SDK `Page`: every field is optional/nullable, `extra="allow"`.
PAGE_SCHEMA = {
    "id": NULLABLE_STR,
    "name": NULLABLE_STR,
    "description_stripped": NULLABLE_STR,
    "description_html": NULLABLE_STR,
    "description_binary": NULLABLE_STR,
    "description": (dict, str, type(None)),
    "created_at": NULLABLE_STR,
    "updated_at": NULLABLE_STR,
    "owned_by": NULLABLE_STR,
    "anchor": NULLABLE_STR,
    "workspace": NULLABLE_STR,
    "projects": NULLABLE_STR_LIST,
    "access": NULLABLE_INT,
    "is_locked": NULLABLE_BOOL,
    "archived_at": NULLABLE_STR,
    "parent_id": NULLABLE_STR,
    "collection_id": NULLABLE_STR,
    "page_collection_id": NULLABLE_STR,
}

# SDK `PaginatedResponse`: these fields are required (no default).
PAGINATED_REQUIRED = {
    "total_count": (int,),
    "next_cursor": (str,),
    "prev_cursor": (str,),
    "next_page_results": (bool,),
    "prev_page_results": (bool,),
    "count": (int,),
    "total_pages": (int,),
    "total_results": (int,),
}
PAGINATED_OPTIONAL = {
    "grouped_by": NULLABLE_STR,
    "sub_grouped_by": NULLABLE_STR,
    "extra_stats": NULLABLE_STR,
}


def assert_page_shape(data):
    for field, types in PAGE_SCHEMA.items():
        if field in data:
            assert isinstance(data[field], types), f"Page.{field}={data[field]!r} is not one of {types}"
    if data.get("projects") is not None:
        assert all(isinstance(p, str) for p in data["projects"])


def assert_paginated_shape(data):
    for field, types in PAGINATED_REQUIRED.items():
        assert field in data, f"missing required pagination field {field}"
        assert isinstance(data[field], types), f"{field}={data[field]!r} is not one of {types}"
    for field, types in PAGINATED_OPTIONAL.items():
        if field in data:
            assert isinstance(data[field], types), f"{field}={data[field]!r} is not one of {types}"
    assert isinstance(data["results"], list)
    for item in data["results"]:
        assert_page_shape(item)


@pytest.fixture(autouse=True)
def reset_api_key_throttle(api_token):
    """Keep this file's requests out of the shared 60/minute API key window, before and after each test."""
    key = f"api_key:{api_token.token}"
    cache.delete(key)
    yield
    cache.delete(key)


@pytest.fixture
def project(db, workspace, create_user):
    project = Project.objects.create(name="Test Project", identifier="TP", workspace=workspace, created_by=create_user)
    ProjectMember.objects.create(project=project, member=create_user, role=20, is_active=True)
    return project


@pytest.fixture(params=["project", "workspace"])
def base_url(request, workspace, project):
    if request.param == "project":
        return f"/api/v1/workspaces/{workspace.slug}/projects/{project.id}/pages/"
    return f"/api/v1/workspaces/{workspace.slug}/pages/"


@pytest.mark.contract
@pytest.mark.django_db
class TestPagesSDKContract:
    def test_create_retrieve_update_list_shapes(self, api_key_client, base_url):
        created = api_key_client.post(base_url, {"name": "Doc", "description_html": "<p>Hi</p>"}, format="json")
        assert created.status_code == status.HTTP_201_CREATED, created.content
        page = created.json()
        assert_page_shape(page)
        assert page["name"] == "Doc"
        assert page["access"] == 0
        assert page["collection_id"] is None and page["page_collection_id"] is None
        assert "description_binary" not in page

        detail_url = f"{base_url}{page['id']}/"
        retrieved = api_key_client.get(detail_url)
        assert retrieved.status_code == status.HTTP_200_OK
        assert_page_shape(retrieved.json())

        updated = api_key_client.put(detail_url, {"description_html": "<p>New</p>"}, format="json")
        assert updated.status_code == status.HTTP_200_OK, updated.content
        assert_page_shape(updated.json())
        assert updated.json()["description_html"] == "<p>New</p>"

        listed = api_key_client.get(base_url)
        assert listed.status_code == status.HTTP_200_OK
        assert_paginated_shape(listed.json())
        assert page["id"] in [p["id"] for p in listed.json()["results"]]

    def test_list_follows_next_cursor(self, api_key_client, base_url):
        for i in range(3):
            r = api_key_client.post(base_url, {"name": f"Doc {i}", "description_html": "<p>x</p>"}, format="json")
            assert r.status_code == status.HTTP_201_CREATED, r.content

        first = api_key_client.get(base_url, {"per_page": 2})
        assert first.status_code == status.HTTP_200_OK
        first_data = first.json()
        assert_paginated_shape(first_data)
        assert len(first_data["results"]) == 2
        assert first_data["next_page_results"] is True

        second = api_key_client.get(base_url, {"per_page": 2, "cursor": first_data["next_cursor"]})
        assert second.status_code == status.HTTP_200_OK
        second_data = second.json()
        assert_paginated_shape(second_data)
        assert len(second_data["results"]) == 1
        first_ids = {p["id"] for p in first_data["results"]}
        assert not first_ids & {p["id"] for p in second_data["results"]}

    def test_trailing_slash_routes_exist(self, workspace, project):
        """The SDK builds `<scope>/pages[/<id>[/archive]]` and the client appends `/`."""
        page_id = uuid.uuid4()
        base = f"/api/v1/workspaces/{workspace.slug}"
        paths = {
            f"{base}/pages/": "api-workspace-pages",
            f"{base}/pages/{page_id}/": "api-workspace-page-detail",
            f"{base}/pages/{page_id}/archive/": "api-workspace-page-archive",
            f"{base}/projects/{project.id}/pages/": "api-project-pages",
            f"{base}/projects/{project.id}/pages/{page_id}/": "api-project-page-detail",
            f"{base}/projects/{project.id}/pages/{page_id}/archive/": "api-project-page-archive",
        }
        for path, name in paths.items():
            assert resolve(path).url_name == name, path

    def test_archive_delete_flow_returns_204(self, api_key_client, base_url):
        page = api_key_client.post(base_url, {"name": "Doc", "description_html": "<p>x</p>"}, format="json").json()
        detail_url = f"{base_url}{page['id']}/"
        assert api_key_client.post(f"{detail_url}archive/").status_code == status.HTTP_204_NO_CONTENT
        assert api_key_client.delete(detail_url).status_code == status.HTTP_204_NO_CONTENT
        assert not Page.objects.filter(pk=page["id"]).exists()
