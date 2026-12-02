# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
from functools import cached_property

# Django imports
from django.db import transaction
from django.db.models import Exists, OuterRef, Prefetch, Q
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response
from drf_spectacular.utils import extend_schema, OpenApiResponse, OpenApiRequest

# Module imports
from plane.api.serializers import PageAPISerializer
from plane.app.permissions import ProjectEntityPermission, WorkspaceEntityPermission, ROLE
from plane.bgtasks.page_transaction_task import page_transaction
from plane.db.models import (
    Page,
    Project,
    ProjectMember,
    ProjectPage,
    UserFavorite,
    UserRecentVisit,
    Workspace,
    WorkspaceMember,
)
from plane.utils.openapi import (
    WORKSPACE_SLUG_PARAMETER,
    PROJECT_ID_PARAMETER,
    CURSOR_PARAMETER,
    PER_PAGE_PARAMETER,
    FIELDS_PARAMETER,
    EXPAND_PARAMETER,
    UNAUTHORIZED_RESPONSE,
    FORBIDDEN_RESPONSE,
    NOT_FOUND_RESPONSE,
    INVALID_REQUEST_RESPONSE,
    EXTERNAL_ID_EXISTS_RESPONSE,
    DELETED_RESPONSE,
    ARCHIVED_RESPONSE,
    UNARCHIVED_RESPONSE,
    create_paginated_response,
)

from .base import BaseAPIView


PAGE_NOT_FOUND = {"error": "Page not found"}
EDITOR_CONTENT_CONFLICT = {
    "error": (
        "This page has been edited in the editor; replacing its content through the API is not supported yet. "
        "Update the name or other fields, or edit the content in Plane."
    )
}


class PageScope:
    """
    Resolves one page scope and enforces its visibility and role rules.

    Project scope (``project_id`` given): pages linked to the project through a
    ``ProjectPage`` row; roles come from the active ``ProjectMember`` row.

    Workspace scope (``project_id`` is None): pages are ``is_global=True`` with no
    ``ProjectPage`` row; roles come from the active ``WorkspaceMember`` row.
    """

    def __init__(self, request, slug, project_id=None):
        self.request = request
        self.user = request.user
        self.slug = slug
        self.project_id = project_id
        if project_id is None:
            self.project = None
            self.workspace_id = Workspace.objects.values_list("id", flat=True).get(slug=slug)
        else:
            self.project = Project.objects.get(pk=project_id, workspace__slug=slug)
            self.workspace_id = self.project.workspace_id

    @cached_property
    def role(self):
        """Role of the requesting user in the scope, or None when not an active member."""
        if self.project_id is None:
            members = WorkspaceMember.objects.filter(workspace__slug=self.slug, member=self.user, is_active=True)
        else:
            members = ProjectMember.objects.filter(
                workspace__slug=self.slug,
                project_id=self.project_id,
                member=self.user,
                is_active=True,
            )
        return members.values_list("role", flat=True).first()

    def pages(self):
        """Every non-deleted page of the scope, whoever can see it."""
        queryset = Page.objects.filter(workspace_id=self.workspace_id)
        if self.project_id is None:
            return queryset.filter(is_global=True).filter(~Exists(ProjectPage.objects.filter(page_id=OuterRef("pk"))))
        return queryset.filter(Exists(ProjectPage.objects.filter(page_id=OuterRef("pk"), project_id=self.project_id)))

    def queryset(self):
        """Visible, non-deleted pages of the scope (archived pages included)."""
        if self.role is None:
            return Page.objects.none()

        queryset = self.pages()
        # Private pages are visible to their owner only
        queryset = queryset.filter(Q(owned_by=self.user) | Q(access=Page.PUBLIC_ACCESS))
        if self.project is not None and self.role == ROLE.GUEST.value and not self.project.guest_view_all_features:
            queryset = queryset.filter(owned_by=self.user)

        return queryset.prefetch_related(
            Prefetch(
                "project_pages",
                queryset=ProjectPage.objects.all(),
                to_attr="active_project_pages",
            )
        ).order_by("-created_at", "id")

    def can_write(self):
        return self.role in (ROLE.ADMIN.value, ROLE.MEMBER.value)

    def is_admin(self):
        return self.role == ROLE.ADMIN.value

    def can_manage(self, page):
        """Archive, unarchive and delete: the owner or a scope admin, who must be able to write."""
        return self.can_write() and (page.owned_by_id == self.user.id or self.is_admin())

    def attach(self, page):
        """Link a newly created page to the scope."""
        if self.project_id is None:
            page.is_global = True
            page.save(update_fields=["is_global"])
            return
        ProjectPage.objects.create(
            workspace_id=self.workspace_id,
            project_id=self.project_id,
            page_id=page.id,
        )

    def set_archived_at(self, page_id, archived_at):
        """
        Archive or restore a page and its descendants, stopping at pages of
        another scope so a cross-scope child (older data) is left alone.
        """
        scope_pages = self.pages()
        page_ids = {page_id}
        frontier = [page_id]
        while frontier:
            frontier = [
                child_id
                for child_id in scope_pages.filter(parent_id__in=frontier).values_list("id", flat=True)
                if child_id not in page_ids
            ]
            page_ids.update(frontier)
        Page.objects.filter(pk__in=page_ids).update(archived_at=archived_at)

    def get_page(self, page_id):
        return self.queryset().filter(pk=page_id).first()


def _forbidden():
    return Response(
        {"error": "You don't have the required permissions."},
        status=status.HTTP_403_FORBIDDEN,
    )


def _collection_requested(data):
    return data.get("collection_id") is not None


def create_page(scope, data):
    if not scope.can_write():
        return _forbidden()

    if _collection_requested(data):
        return Response({"error": "Collections are not supported"}, status=status.HTTP_400_BAD_REQUEST)

    serializer = PageAPISerializer(data=data)
    if not serializer.is_valid():
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    parent_id = serializer.validated_data.get("parent_id")
    if parent_id and not scope.queryset().filter(pk=parent_id).exists():
        return Response({"error": "Parent page not found"}, status=status.HTTP_400_BAD_REQUEST)

    external_id = serializer.validated_data.get("external_id")
    external_source = serializer.validated_data.get("external_source")
    if external_id and external_source:
        existing = Page.objects.filter(
            workspace__slug=scope.slug,
            external_id=external_id,
            external_source=external_source,
        ).first()
        if existing is not None:
            return Response(
                {
                    "error": "Page with the same external id and external source already exists",
                    "id": str(existing.id),
                },
                status=status.HTTP_409_CONFLICT,
            )

    with transaction.atomic():
        page = serializer.save(workspace_id=scope.workspace_id, owned_by_id=scope.user.id)
        scope.attach(page)

    page_transaction.delay(
        new_description_html=page.description_html,
        old_description_html=None,
        page_id=str(page.id),
    )
    return Response(PageAPISerializer(scope.get_page(page.id)).data, status=status.HTTP_201_CREATED)


def _is_unlock_only(data):
    """True when the request only sets ``is_locked`` to false."""
    if set(data.keys()) != {"is_locked"}:
        return False
    try:
        return serializers.BooleanField().to_internal_value(data["is_locked"]) is False
    except serializers.ValidationError:
        return False


def update_page(scope, page_id, data):
    page = scope.get_page(page_id)
    if page is None:
        return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
    if not scope.can_write():
        return _forbidden()
    if page.is_locked and not _is_unlock_only(data):
        return Response({"error": "Page is locked"}, status=status.HTTP_400_BAD_REQUEST)
    if page.archived_at is not None:
        return Response({"error": "Archived page cannot be updated"}, status=status.HTTP_400_BAD_REQUEST)
    if _collection_requested(data):
        return Response({"error": "Collections are not supported"}, status=status.HTTP_400_BAD_REQUEST)

    serializer = PageAPISerializer(page, data=data, partial=True)
    if not serializer.is_valid():
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    # Only the owner may change the access of a page, as in the web app
    new_access = serializer.validated_data.get("access", page.access)
    if new_access != page.access and page.owned_by_id != scope.user.id:
        return Response(
            {"error": "Access cannot be updated since this page is owned by someone else"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    old_description_html = page.description_html
    new_description_html = serializer.validated_data.get("description_html", old_description_html)
    html_changed = new_description_html != old_description_html

    # Interim guard: the browser keeps its own copy of the editor document, so
    # rebuilding it from new HTML would merge with that copy and duplicate content.
    if html_changed and page.description_binary:
        return Response(EDITOR_CONTENT_CONFLICT, status=status.HTTP_409_CONFLICT)

    extra = {}
    if html_changed:
        # Drop the editor document so the live server rebuilds it from the HTML
        extra = {"description_binary": None, "description_json": {}}
    page = serializer.save(**extra)

    if html_changed:
        page_transaction.delay(
            new_description_html=new_description_html,
            old_description_html=old_description_html,
            page_id=str(page.id),
        )
    return Response(PageAPISerializer(scope.get_page(page.id)).data, status=status.HTTP_200_OK)


def archive_page(scope, page_id):
    page = scope.get_page(page_id)
    if page is None:
        return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
    if not scope.can_manage(page):
        return Response(
            {"error": "Only the owner or admin can archive the page"},
            status=status.HTTP_403_FORBIDDEN,
        )

    with transaction.atomic():
        UserFavorite.objects.filter(
            workspace__slug=scope.slug,
            entity_type="page",
            entity_identifier=page.id,
        ).delete()
        scope.set_archived_at(page.id, timezone.now().date())
    return Response(status=status.HTTP_204_NO_CONTENT)


def unarchive_page(scope, page_id):
    page = scope.get_page(page_id)
    if page is None:
        return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
    if not scope.can_manage(page):
        return Response(
            {"error": "Only the owner or admin can unarchive the page"},
            status=status.HTTP_403_FORBIDDEN,
        )

    with transaction.atomic():
        # An archived parent would leave the restored page hidden in the tree
        if page.parent_id and page.parent.archived_at:
            page.parent = None
            page.save(update_fields=["parent"])
        scope.set_archived_at(page.id, None)
    return Response(status=status.HTTP_204_NO_CONTENT)


def delete_page(scope, page_id):
    page = scope.get_page(page_id)
    if page is None:
        return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
    if page.archived_at is None:
        return Response(
            {"error": "The page should be archived before deleting"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if not scope.can_manage(page):
        return Response(
            {"error": "Only admin or owner can delete the page"},
            status=status.HTTP_403_FORBIDDEN,
        )

    with transaction.atomic():
        Page.objects.filter(parent_id=page.id).update(parent=None)
        page.delete()
        UserFavorite.objects.filter(
            workspace__slug=scope.slug,
            entity_type="page",
            entity_identifier=page.id,
        ).delete()
        UserRecentVisit.objects.filter(
            workspace__slug=scope.slug,
            entity_name="page",
            entity_identifier=page.id,
        ).delete(soft=False)
    return Response(status=status.HTTP_204_NO_CONTENT)


PROJECT_PAGE_PARAMETERS = [WORKSPACE_SLUG_PARAMETER, PROJECT_ID_PARAMETER]
EDITOR_CONTENT_CONFLICT_RESPONSE = OpenApiResponse(
    description="The page has been edited in the editor, so its content cannot be replaced through the API yet"
)
PAGE_COMMON_RESPONSES = {
    401: UNAUTHORIZED_RESPONSE,
    403: FORBIDDEN_RESPONSE,
    404: NOT_FOUND_RESPONSE,
}


class ProjectPageListCreateAPIEndpoint(BaseAPIView):
    """Project Page List and Create Endpoint"""

    serializer_class = PageAPISerializer
    model = Page
    permission_classes = [ProjectEntityPermission]

    @extend_schema(
        operation_id="list_project_pages",
        summary="List project pages",
        description="List the non-archived pages of a project visible to the user, nested pages included.",
        tags=["Pages"],
        parameters=[*PROJECT_PAGE_PARAMETERS, CURSOR_PARAMETER, PER_PAGE_PARAMETER, FIELDS_PARAMETER, EXPAND_PARAMETER],
        responses={
            200: create_paginated_response(
                PageAPISerializer,
                "PaginatedPageResponse",
                "Paginated list of pages",
                "Paginated Pages",
            ),
            **PAGE_COMMON_RESPONSES,
        },
    )
    def get(self, request, slug, project_id):
        scope = PageScope(request, slug, project_id)
        return self.paginate(
            request=request,
            queryset=scope.queryset().filter(archived_at__isnull=True),
            on_results=lambda pages: PageAPISerializer(pages, many=True, fields=self.fields, expand=self.expand).data,
        )

    @extend_schema(
        operation_id="create_project_page",
        summary="Create project page",
        description="Create a page in a project from HTML content.",
        tags=["Pages"],
        parameters=PROJECT_PAGE_PARAMETERS,
        request=OpenApiRequest(request=PageAPISerializer),
        responses={
            201: OpenApiResponse(description="Page created", response=PageAPISerializer),
            400: INVALID_REQUEST_RESPONSE,
            409: EXTERNAL_ID_EXISTS_RESPONSE,
            **PAGE_COMMON_RESPONSES,
        },
    )
    def post(self, request, slug, project_id):
        return create_page(PageScope(request, slug, project_id), request.data)


class ProjectPageDetailAPIEndpoint(BaseAPIView):
    """Project Page Detail Endpoint"""

    serializer_class = PageAPISerializer
    model = Page
    permission_classes = [ProjectEntityPermission]

    @extend_schema(
        operation_id="retrieve_project_page",
        summary="Retrieve project page",
        description="Retrieve a project page, including its HTML content.",
        tags=["Pages"],
        parameters=PROJECT_PAGE_PARAMETERS,
        responses={
            200: OpenApiResponse(description="Page", response=PageAPISerializer),
            **PAGE_COMMON_RESPONSES,
        },
    )
    def get(self, request, slug, project_id, page_id):
        page = PageScope(request, slug, project_id).get_page(page_id)
        if page is None:
            return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
        return Response(
            PageAPISerializer(page, fields=self.fields, expand=self.expand).data,
            status=status.HTTP_200_OK,
        )

    @extend_schema(
        operation_id="update_project_page",
        summary="Update project page",
        description=(
            "Update the fields sent; the others are left unchanged. Locked pages accept only "
            '`{"is_locked": false}`; archived pages are refused. Replacing the content of a page '
            "already opened in the editor returns 409."
        ),
        tags=["Pages"],
        parameters=PROJECT_PAGE_PARAMETERS,
        request=OpenApiRequest(request=PageAPISerializer),
        responses={
            200: OpenApiResponse(description="Page updated", response=PageAPISerializer),
            400: INVALID_REQUEST_RESPONSE,
            409: EDITOR_CONTENT_CONFLICT_RESPONSE,
            **PAGE_COMMON_RESPONSES,
        },
    )
    def put(self, request, slug, project_id, page_id):
        return update_page(PageScope(request, slug, project_id), page_id, request.data)

    @extend_schema(
        operation_id="delete_project_page",
        summary="Delete project page",
        description="Delete an archived project page. Only the owner or a project admin can delete it.",
        tags=["Pages"],
        parameters=PROJECT_PAGE_PARAMETERS,
        responses={
            204: DELETED_RESPONSE,
            400: INVALID_REQUEST_RESPONSE,
            **PAGE_COMMON_RESPONSES,
        },
    )
    def delete(self, request, slug, project_id, page_id):
        return delete_page(PageScope(request, slug, project_id), page_id)


class ProjectPageArchiveAPIEndpoint(BaseAPIView):
    """Project Page Archive and Unarchive Endpoint"""

    model = Page
    permission_classes = [ProjectEntityPermission]

    @extend_schema(
        operation_id="archive_project_page",
        summary="Archive project page",
        description="Archive a project page and its descendants. Only the owner or a project admin can archive.",
        tags=["Pages"],
        parameters=PROJECT_PAGE_PARAMETERS,
        request=None,
        responses={204: ARCHIVED_RESPONSE, **PAGE_COMMON_RESPONSES},
    )
    def post(self, request, slug, project_id, page_id):
        return archive_page(PageScope(request, slug, project_id), page_id)

    @extend_schema(
        operation_id="unarchive_project_page",
        summary="Unarchive project page",
        description="Restore an archived project page and its descendants.",
        tags=["Pages"],
        parameters=PROJECT_PAGE_PARAMETERS,
        responses={204: UNARCHIVED_RESPONSE, **PAGE_COMMON_RESPONSES},
    )
    def delete(self, request, slug, project_id, page_id):
        return unarchive_page(PageScope(request, slug, project_id), page_id)


WORKSPACE_PAGE_PARAMETERS = [WORKSPACE_SLUG_PARAMETER]


class WorkspacePageListCreateAPIEndpoint(BaseAPIView):
    """Workspace Page List and Create Endpoint"""

    serializer_class = PageAPISerializer
    model = Page
    permission_classes = [WorkspaceEntityPermission]

    @extend_schema(
        operation_id="list_workspace_pages",
        summary="List workspace pages",
        description="List the non-archived workspace pages visible to the user, nested pages included.",
        tags=["Pages"],
        parameters=[
            *WORKSPACE_PAGE_PARAMETERS,
            CURSOR_PARAMETER,
            PER_PAGE_PARAMETER,
            FIELDS_PARAMETER,
            EXPAND_PARAMETER,
        ],
        responses={
            200: create_paginated_response(
                PageAPISerializer,
                "PaginatedPageResponse",
                "Paginated list of pages",
                "Paginated Pages",
            ),
            **PAGE_COMMON_RESPONSES,
        },
    )
    def get(self, request, slug):
        scope = PageScope(request, slug)
        return self.paginate(
            request=request,
            queryset=scope.queryset().filter(archived_at__isnull=True),
            on_results=lambda pages: PageAPISerializer(pages, many=True, fields=self.fields, expand=self.expand).data,
        )

    @extend_schema(
        operation_id="create_workspace_page",
        summary="Create workspace page",
        description="Create a workspace page from HTML content.",
        tags=["Pages"],
        parameters=WORKSPACE_PAGE_PARAMETERS,
        request=OpenApiRequest(request=PageAPISerializer),
        responses={
            201: OpenApiResponse(description="Page created", response=PageAPISerializer),
            400: INVALID_REQUEST_RESPONSE,
            409: EXTERNAL_ID_EXISTS_RESPONSE,
            **PAGE_COMMON_RESPONSES,
        },
    )
    def post(self, request, slug):
        return create_page(PageScope(request, slug), request.data)


class WorkspacePageDetailAPIEndpoint(BaseAPIView):
    """Workspace Page Detail Endpoint"""

    serializer_class = PageAPISerializer
    model = Page
    permission_classes = [WorkspaceEntityPermission]

    @extend_schema(
        operation_id="retrieve_workspace_page",
        summary="Retrieve workspace page",
        description="Retrieve a workspace page, including its HTML content.",
        tags=["Pages"],
        parameters=WORKSPACE_PAGE_PARAMETERS,
        responses={
            200: OpenApiResponse(description="Page", response=PageAPISerializer),
            **PAGE_COMMON_RESPONSES,
        },
    )
    def get(self, request, slug, page_id):
        page = PageScope(request, slug).get_page(page_id)
        if page is None:
            return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
        return Response(
            PageAPISerializer(page, fields=self.fields, expand=self.expand).data,
            status=status.HTTP_200_OK,
        )

    @extend_schema(
        operation_id="update_workspace_page",
        summary="Update workspace page",
        description=(
            "Update the fields sent; the others are left unchanged. Locked pages accept only "
            '`{"is_locked": false}`; archived pages are refused. Replacing the content of a page '
            "already opened in the editor returns 409."
        ),
        tags=["Pages"],
        parameters=WORKSPACE_PAGE_PARAMETERS,
        request=OpenApiRequest(request=PageAPISerializer),
        responses={
            200: OpenApiResponse(description="Page updated", response=PageAPISerializer),
            400: INVALID_REQUEST_RESPONSE,
            409: EDITOR_CONTENT_CONFLICT_RESPONSE,
            **PAGE_COMMON_RESPONSES,
        },
    )
    def put(self, request, slug, page_id):
        return update_page(PageScope(request, slug), page_id, request.data)

    @extend_schema(
        operation_id="delete_workspace_page",
        summary="Delete workspace page",
        description="Delete an archived workspace page. Only the owner or a workspace admin can delete it.",
        tags=["Pages"],
        parameters=WORKSPACE_PAGE_PARAMETERS,
        responses={
            204: DELETED_RESPONSE,
            400: INVALID_REQUEST_RESPONSE,
            **PAGE_COMMON_RESPONSES,
        },
    )
    def delete(self, request, slug, page_id):
        return delete_page(PageScope(request, slug), page_id)


class WorkspacePageArchiveAPIEndpoint(BaseAPIView):
    """Workspace Page Archive and Unarchive Endpoint"""

    model = Page
    permission_classes = [WorkspaceEntityPermission]

    @extend_schema(
        operation_id="archive_workspace_page",
        summary="Archive workspace page",
        description="Archive a workspace page and its descendants. Only the owner or a workspace admin can archive.",
        tags=["Pages"],
        parameters=WORKSPACE_PAGE_PARAMETERS,
        request=None,
        responses={204: ARCHIVED_RESPONSE, **PAGE_COMMON_RESPONSES},
    )
    def post(self, request, slug, page_id):
        return archive_page(PageScope(request, slug), page_id)

    @extend_schema(
        operation_id="unarchive_workspace_page",
        summary="Unarchive workspace page",
        description="Restore an archived workspace page and its descendants.",
        tags=["Pages"],
        parameters=WORKSPACE_PAGE_PARAMETERS,
        responses={204: UNARCHIVED_RESPONSE, **PAGE_COMMON_RESPONSES},
    )
    def delete(self, request, slug, page_id):
        return unarchive_page(PageScope(request, slug), page_id)
