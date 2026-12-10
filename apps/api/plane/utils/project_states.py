# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Initial states for a newly created project.

New projects copy the states of a template project (``settings.PROJECT_STATE_TEMPLATE_ID``)
as they are at creation time; the copy is independent, so later edits on either side never
propagate. Without a usable template in the same workspace, Plane's ``DEFAULT_STATES`` apply.
"""

# Python imports
import uuid

# Django imports
from django.conf import settings
from django.utils.text import slugify

# Module imports
from plane.db.models import DEFAULT_STATES, Project, State


def _template_project(project: Project) -> Project | None:
    raw_id = (getattr(settings, "PROJECT_STATE_TEMPLATE_ID", "") or "").strip()
    if not raw_id:
        return None
    try:
        template_id = uuid.UUID(raw_id)
    except ValueError:
        return None
    # Project.objects excludes soft-deleted projects.
    return Project.objects.filter(pk=template_id, workspace_id=project.workspace_id).first()


def _template_rows(project: Project) -> list[dict]:
    template = _template_project(project)
    if template is None:
        return []
    # all_state_objects: the default manager hides triage states, which must be copied too.
    return list(
        State.all_state_objects.filter(project=template, deleted_at__isnull=True)
        .order_by("sequence", "created_at")
        .values("name", "description", "color", "group", "sequence", "default", "is_triage")
    )


def build_initial_project_states(project: Project, created_by) -> list[State]:
    """Return unsaved states for ``project``, ready for ``State.objects.bulk_create``."""
    rows = _template_rows(project) or [
        {
            "name": state["name"],
            "description": "",
            "color": state["color"],
            "group": state["group"],
            "sequence": state["sequence"],
            "default": state.get("default", False),
            "is_triage": False,
        }
        for state in DEFAULT_STATES
    ]

    # Exactly one default state: keep the first one flagged, else the first by sequence.
    default_index = next((i for i, row in enumerate(rows) if row["default"]), 0)

    return [
        State(
            name=row["name"],
            description=row["description"],
            color=row["color"],
            slug=slugify(row["name"]),
            group=row["group"],
            sequence=row["sequence"],
            default=index == default_index,
            is_triage=row["is_triage"],
            project=project,
            workspace_id=project.workspace_id,
            created_by=created_by,
        )
        for index, row in enumerate(rows)
    ]
