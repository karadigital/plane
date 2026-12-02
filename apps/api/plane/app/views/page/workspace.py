# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""
Internal (session) endpoints for workspace pages (KARA-49).

Workspace pages are ``is_global=True`` with no ``ProjectPage`` row. These views
mirror ``PageViewSet``, ``PagesDescriptionViewSet``, ``PageDuplicateEndpoint``
and ``PageVersionEndpoint`` for that scope and return the same JSON, with
``project_ids`` and ``label_ids`` empty and ``is_favorite`` false.

Visibility and role rules come from Plan A's ``PageScope``; archive, unarchive
and delete reuse its shared functions.
"""

# Python imports
import json

# Django imports
from django.contrib.postgres.fields import ArrayField
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.db.models import BooleanField, Count, Case, IntegerField, UUIDField, Value, When
from django.http import StreamingHttpResponse

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.api.views.page import (
    PAGE_NOT_FOUND,
    PageScope,
    archive_page,
    delete_page,
    unarchive_page,
)
from plane.app.permissions import WorkspaceEntityPermission
from plane.app.serializers import (
    PageBinaryUpdateSerializer,
    PageDetailSerializer,
    PageSerializer,
    PageVersionDetailSerializer,
    PageVersionSerializer,
)
from plane.bgtasks.copy_s3_object import copy_s3_objects_of_description_and_assets
from plane.bgtasks.page_transaction_task import page_transaction
from plane.bgtasks.page_version_task import track_page_version
from plane.db.models import Page, PageLog, PageVersion
from plane.utils.error_codes import ERROR_CODES
from plane.utils.order_queryset import PAGE_ORDER_BY_ALLOWLIST, sanitize_order_by

from ..base import BaseAPIView, BaseViewSet

FORBIDDEN = {"error": "You don't have the required permissions."}
ACCESS_NOT_OWNER = {"error": "Access cannot be updated since this page is owned by someone else"}
# PageSerializer fields ignored here: project-only fields, and archived_at, which
# changes only through archive/ so the owner-or-admin rule applies
IGNORED_FIELDS = ("labels", "label_ids", "project_ids", "archived_at")


def _with_project_fields(queryset):
    """The annotations PageSerializer reads, fixed for workspace pages."""
    return queryset.annotate(
        is_favorite=Value(False, output_field=BooleanField()),
        label_ids=Value([], output_field=ArrayField(UUIDField())),
        project_ids=Value([], output_field=ArrayField(UUIDField())),
    )


def _serialized_page(scope, page_id):
    page = _with_project_fields(scope.queryset().filter(pk=page_id)).first()
    return PageDetailSerializer(page).data


class WorkspacePageScopeMixin:
    """Keeps the parent inside the workspace scope and ignores project-only fields."""

    def validate_parent(self, parent):
        if parent is None:
            return parent
        scope = self.context["scope"]
        if not scope.queryset().filter(pk=parent.id).exists():
            raise serializers.ValidationError("Parent page must be a page of the same workspace.")
        if self.instance is not None:
            # Refuse the page itself or one of its descendants as the parent
            ancestor_id, seen = parent.id, set()
            while ancestor_id is not None and ancestor_id not in seen:
                if ancestor_id == self.instance.id:
                    raise serializers.ValidationError("A page cannot be nested under itself.")
                seen.add(ancestor_id)
                ancestor_id = Page.objects.filter(pk=ancestor_id).values_list("parent_id", flat=True).first()
        return parent

    def validate(self, attrs):
        for field in IGNORED_FIELDS:
            attrs.pop(field, None)
        return super().validate(attrs)


class WorkspacePageCreateSerializer(WorkspacePageScopeMixin, PageSerializer):
    def create(self, validated_data):
        scope = self.context["scope"]
        page = Page.objects.create(
            **validated_data,
            description_json=self.context["description_json"],
            description_binary=self.context["description_binary"],
            description_html=self.context["description_html"],
            owned_by_id=scope.user.id,
            workspace_id=scope.workspace_id,
        )
        scope.attach(page)
        return page


class WorkspacePageUpdateSerializer(WorkspacePageScopeMixin, PageDetailSerializer):
    pass


class WorkspacePageViewSet(BaseViewSet):
    serializer_class = PageSerializer
    model = Page
    permission_classes = [WorkspaceEntityPermission]
    search_fields = ["name"]

    def _root_pages(self, scope):
        return self.filter_queryset(scope.queryset().filter(parent__isnull=True))

    def list(self, request, slug):
        scope = PageScope(request, slug)
        queryset = _with_project_fields(self._root_pages(scope)).order_by(
            sanitize_order_by(
                request.GET.get("order_by", "-created_at"),
                PAGE_ORDER_BY_ALLOWLIST,
                default="-created_at",
            ),
            "id",
        )
        return Response(PageSerializer(queryset, many=True).data, status=status.HTTP_200_OK)

    def summary(self, request, slug):
        scope = PageScope(request, slug)
        stats = (
            scope.queryset()
            .filter(parent__isnull=True)
            .aggregate(
                public_pages=Count(
                    Case(
                        When(access=Page.PUBLIC_ACCESS, archived_at__isnull=True, then=1),
                        output_field=IntegerField(),
                    )
                ),
                private_pages=Count(
                    Case(
                        When(access=Page.PRIVATE_ACCESS, archived_at__isnull=True, then=1),
                        output_field=IntegerField(),
                    )
                ),
                archived_pages=Count(Case(When(archived_at__isnull=False, then=1), output_field=IntegerField())),
            )
        )
        return Response(stats, status=status.HTTP_200_OK)

    def create(self, request, slug):
        scope = PageScope(request, slug)
        if not scope.can_write():
            return Response(FORBIDDEN, status=status.HTTP_403_FORBIDDEN)

        description_html = request.data.get("description_html", "<p></p>")
        serializer = WorkspacePageCreateSerializer(
            data=request.data,
            context={
                "scope": scope,
                "description_json": request.data.get("description_json", {}),
                "description_binary": request.data.get("description_binary", None),
                "description_html": description_html,
            },
        )
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            page = serializer.save()
        page_transaction.delay(
            new_description_html=description_html,
            old_description_html=None,
            page_id=str(page.id),
        )
        return Response(_serialized_page(scope, page.id), status=status.HTTP_201_CREATED)

    def retrieve(self, request, slug, page_id):
        scope = PageScope(request, slug)
        if scope.get_page(page_id) is None:
            return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)

        data = _serialized_page(scope, page_id)
        data["issue_ids"] = PageLog.objects.filter(page_id=page_id, entity_name="issue").values_list(
            "entity_identifier", flat=True
        )
        # Recent visits for workspace pages are out of scope (KARA-49)
        return Response(data, status=status.HTTP_200_OK)

    def partial_update(self, request, slug, page_id):
        scope = PageScope(request, slug)
        page = scope.get_page(page_id)
        if page is None:
            return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
        if not scope.can_write():
            return Response(FORBIDDEN, status=status.HTTP_403_FORBIDDEN)
        if page.is_locked:
            return Response({"error": "Page is locked"}, status=status.HTTP_400_BAD_REQUEST)
        if page.access != request.data.get("access", page.access) and page.owned_by_id != request.user.id:
            return Response(ACCESS_NOT_OWNER, status=status.HTTP_400_BAD_REQUEST)

        # The editor saves content through description/, so no Plan A 409 guard here
        old_description_html = page.description_html
        serializer = WorkspacePageUpdateSerializer(page, data=request.data, partial=True, context={"scope": scope})
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        serializer.save()
        if request.data.get("description_html"):
            page_transaction.delay(
                new_description_html=request.data.get("description_html", "<p></p>"),
                old_description_html=old_description_html,
                page_id=str(page_id),
            )
        return Response(_serialized_page(scope, page_id), status=status.HTTP_200_OK)

    def _set_locked(self, request, slug, page_id, is_locked):
        scope = PageScope(request, slug)
        page = scope.get_page(page_id)
        if page is None:
            return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
        if not scope.can_write():
            return Response(FORBIDDEN, status=status.HTTP_403_FORBIDDEN)
        page.is_locked = is_locked
        page.save(update_fields=["is_locked", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    def lock(self, request, slug, page_id):
        return self._set_locked(request, slug, page_id, True)

    def unlock(self, request, slug, page_id):
        return self._set_locked(request, slug, page_id, False)

    def access(self, request, slug, page_id):
        scope = PageScope(request, slug)
        page = scope.get_page(page_id)
        if page is None:
            return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
        if not scope.can_write():
            return Response(FORBIDDEN, status=status.HTTP_403_FORBIDDEN)

        access = request.data.get("access", Page.PUBLIC_ACCESS)
        if access not in (Page.PUBLIC_ACCESS, Page.PRIVATE_ACCESS):
            return Response({"error": "Invalid access"}, status=status.HTTP_400_BAD_REQUEST)
        # Only the owner may change the access of a page
        if page.access != access and page.owned_by_id != request.user.id:
            return Response(ACCESS_NOT_OWNER, status=status.HTTP_400_BAD_REQUEST)

        page.access = access
        page.save(update_fields=["access", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    def archive(self, request, slug, page_id):
        scope = PageScope(request, slug)
        response = archive_page(scope, page_id)
        if response.status_code != status.HTTP_204_NO_CONTENT:
            return response
        # The web expects the archive date back, as from the project endpoint
        archived_at = Page.objects.values_list("archived_at", flat=True).get(pk=page_id)
        return Response({"archived_at": str(archived_at)}, status=status.HTTP_200_OK)

    def unarchive(self, request, slug, page_id):
        return unarchive_page(PageScope(request, slug), page_id)

    def destroy(self, request, slug, page_id):
        return delete_page(PageScope(request, slug), page_id)


class WorkspacePagesDescriptionViewSet(BaseViewSet):
    permission_classes = [WorkspaceEntityPermission]

    def retrieve(self, request, slug, page_id):
        page = PageScope(request, slug).get_page(page_id)
        if page is None:
            return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
        binary_data = page.description_binary

        def stream_data():
            if binary_data:
                yield binary_data
            else:
                yield b""

        response = StreamingHttpResponse(stream_data(), content_type="application/octet-stream")
        response["Content-Disposition"] = 'attachment; filename="page_description.bin"'
        return response

    def partial_update(self, request, slug, page_id):
        scope = PageScope(request, slug)
        page = scope.get_page(page_id)
        if page is None:
            return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
        if not scope.can_write():
            return Response(FORBIDDEN, status=status.HTTP_403_FORBIDDEN)

        if page.is_locked:
            return Response(
                {"error_code": ERROR_CODES["PAGE_LOCKED"], "error_message": "PAGE_LOCKED"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if page.archived_at:
            return Response(
                {"error_code": ERROR_CODES["PAGE_ARCHIVED"], "error_message": "PAGE_ARCHIVED"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        old_description_html = page.description_html
        existing_instance = json.dumps({"description_html": old_description_html}, cls=DjangoJSONEncoder)

        serializer = PageBinaryUpdateSerializer(page, data=request.data, partial=True)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        serializer.save()

        if request.data.get("description_html"):
            page_transaction.delay(
                new_description_html=request.data.get("description_html", "<p></p>"),
                old_description_html=old_description_html,
                page_id=str(page_id),
            )
        track_page_version.delay(
            page_id=str(page_id),
            existing_instance=existing_instance,
            user_id=str(request.user.id),
        )
        return Response({"message": "Updated successfully"})


class WorkspacePageDuplicateEndpoint(BaseAPIView):
    permission_classes = [WorkspaceEntityPermission]

    def post(self, request, slug, page_id):
        scope = PageScope(request, slug)
        page = scope.get_page(page_id)
        if page is None:
            return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
        if not scope.can_write():
            return Response(FORBIDDEN, status=status.HTTP_403_FORBIDDEN)

        with transaction.atomic():
            page.pk = None
            page.name = f"{page.name} (Copy)"
            page.description_binary = None
            page.owned_by = request.user
            page.created_by = request.user
            page.updated_by = request.user
            page.save()
            scope.attach(page)

        page_transaction.delay(
            new_description_html=page.description_html,
            old_description_html=None,
            page_id=str(page.id),
        )
        # Copy the s3 objects uploaded in the page (workspace assets have no project)
        copy_s3_objects_of_description_and_assets.delay(
            entity_name="PAGE",
            entity_identifier=str(page.id),
            project_id=None,
            slug=slug,
            user_id=str(request.user.id),
        )
        return Response(_serialized_page(scope, page.id), status=status.HTTP_201_CREATED)


class WorkspacePageVersionEndpoint(BaseAPIView):
    permission_classes = [WorkspaceEntityPermission]

    def get(self, request, slug, page_id, pk=None):
        scope = PageScope(request, slug)
        if scope.get_page(page_id) is None:
            return Response(PAGE_NOT_FOUND, status=status.HTTP_404_NOT_FOUND)

        page_versions = PageVersion.objects.filter(workspace_id=scope.workspace_id, page_id=page_id)
        if pk:
            page_version = page_versions.filter(pk=pk).first()
            if page_version is None:
                return Response({"error": "Page version not found"}, status=status.HTTP_404_NOT_FOUND)
            return Response(PageVersionDetailSerializer(page_version).data, status=status.HTTP_200_OK)
        return Response(PageVersionSerializer(page_versions, many=True).data, status=status.HTTP_200_OK)
