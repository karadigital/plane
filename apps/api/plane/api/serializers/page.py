# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Third party imports
from rest_framework import serializers

# Module imports
from .base import BaseSerializer
from plane.db.models import Page, ProjectPage
from plane.utils.content_validator import validate_html_content


class PageAPISerializer(BaseSerializer):
    """
    Page representation and create/update validation for the public API.

    `description_binary` is never exposed. Collections are not supported, so
    `collection_id` and `page_collection_id` are always null. `parent_id` is
    only honoured on create; the caller checks it belongs to the same scope.
    """

    collection_id = serializers.SerializerMethodField()
    page_collection_id = serializers.SerializerMethodField()
    projects = serializers.SerializerMethodField()
    parent_id = serializers.UUIDField(required=False, allow_null=True)

    class Meta:
        model = Page
        fields = [
            "id",
            "name",
            "description_html",
            "description_stripped",
            "created_at",
            "updated_at",
            "owned_by",
            "workspace",
            "projects",
            "access",
            "is_locked",
            "archived_at",
            "parent_id",
            "color",
            "logo_props",
            "view_props",
            "sort_order",
            "external_id",
            "external_source",
            "collection_id",
            "page_collection_id",
        ]
        read_only_fields = [
            "id",
            "description_stripped",
            "created_at",
            "updated_at",
            "owned_by",
            "workspace",
            "archived_at",
            "sort_order",
        ]
        extra_kwargs = {
            "name": {"required": True},
            "description_html": {"required": True},
        }

    def get_collection_id(self, obj):
        return None

    def get_page_collection_id(self, obj):
        return None

    def get_projects(self, obj):
        # Uses the prefetched rows from the list queryset when present
        project_pages = getattr(obj, "active_project_pages", None)
        if project_pages is not None:
            return [str(project_page.project_id) for project_page in project_pages]
        return [
            str(project_id)
            for project_id in ProjectPage.objects.filter(page_id=obj.id).values_list("project_id", flat=True)
        ]

    def validate(self, data):
        # parent_id is fixed after creation
        if self.instance is not None:
            data.pop("parent_id", None)

        if data.get("description_html"):
            is_valid, _error_msg, sanitized_html = validate_html_content(data["description_html"])
            if not is_valid:
                raise serializers.ValidationError({"error": "html content is not valid"})
            if sanitized_html is not None:
                data["description_html"] = sanitized_html

        return data
