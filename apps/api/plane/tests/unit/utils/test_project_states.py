# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from uuid import uuid4

import pytest

from plane.db.models import DEFAULT_STATES, Project, State, Workspace
from plane.utils.project_states import build_initial_project_states

DEFAULT_NAMES = [state["name"] for state in DEFAULT_STATES]


@pytest.fixture
def new_project(workspace, create_user):
    return Project.objects.create(name="Fresh", identifier="FRSH", workspace=workspace, created_by=create_user)


@pytest.fixture
def template(workspace, create_user):
    return Project.objects.create(name="Template", identifier="TPL", workspace=workspace, created_by=create_user)


def _seed(project, *specs):
    # bulk_create: State.save() rewrites `sequence` to max+15000 on insert.
    State.all_state_objects.bulk_create(
        [State(project=project, workspace=project.workspace, **spec) for spec in specs]
    )


@pytest.mark.unit
@pytest.mark.django_db
class TestBuildInitialProjectStates:
    def test_no_template_setting_uses_default_states(self, settings, new_project, create_user):
        settings.PROJECT_STATE_TEMPLATE_ID = ""

        states = build_initial_project_states(new_project, create_user)

        assert [s.name for s in states] == DEFAULT_NAMES
        assert sum(s.default for s in states) == 1
        assert all(s.project_id == new_project.id for s in states)

    def test_copies_template_states(self, settings, template, new_project, create_user, workspace):
        _seed(
            template,
            {"name": "Backlog", "color": "#60646C", "group": "backlog", "sequence": 15000, "default": True},
            {
                "name": "In Review",
                "color": "#fb923c",
                "group": "started",
                "sequence": 43750,
                "description": "Being checked",
                "external_source": "github",
                "external_id": "x1",
            },
            {"name": "Triage", "color": "#4E5355", "group": "triage", "sequence": 65000, "is_triage": True},
        )
        settings.PROJECT_STATE_TEMPLATE_ID = str(template.id)

        states = build_initial_project_states(new_project, create_user)

        assert [(s.name, s.group, s.color, s.sequence) for s in states] == [
            ("Backlog", "backlog", "#60646C", 15000),
            ("In Review", "started", "#fb923c", 43750),
            ("Triage", "triage", "#4E5355", 65000),
        ]
        in_review = states[1]
        assert in_review.description == "Being checked"
        assert in_review.project_id == new_project.id
        assert in_review.workspace_id == workspace.id
        assert in_review.created_by == create_user
        assert in_review.slug == "in-review"
        assert in_review.external_source is None and in_review.external_id is None
        assert not State.all_state_objects.filter(pk=in_review.pk).exists()
        assert [s.is_triage for s in states] == [False, False, True]
        assert [s.default for s in states] == [True, False, False]

    def test_skips_soft_deleted_template_states(self, settings, template, new_project, create_user):
        _seed(
            template,
            {"name": "Backlog", "color": "#000", "group": "backlog", "sequence": 1, "default": True},
            {"name": "Old", "color": "#000", "group": "started", "sequence": 2},
        )
        State.objects.get(project=template, name="Old").delete()
        settings.PROJECT_STATE_TEMPLATE_ID = str(template.id)

        states = build_initial_project_states(new_project, create_user)

        assert [s.name for s in states] == ["Backlog"]

    def test_template_in_other_workspace_falls_back(self, settings, new_project, create_user):
        other_ws = Workspace.objects.create(name="Other", slug="other-ws", owner=create_user)
        foreign = Project.objects.create(name="Foreign", identifier="FRN", workspace=other_ws)
        _seed(foreign, {"name": "Secret", "color": "#000", "group": "backlog", "sequence": 1, "default": True})
        settings.PROJECT_STATE_TEMPLATE_ID = str(foreign.id)

        states = build_initial_project_states(new_project, create_user)

        assert [s.name for s in states] == DEFAULT_NAMES

    def test_template_without_states_falls_back(self, settings, template, new_project, create_user):
        settings.PROJECT_STATE_TEMPLATE_ID = str(template.id)

        states = build_initial_project_states(new_project, create_user)

        assert [s.name for s in states] == DEFAULT_NAMES

    def test_deleted_template_falls_back(self, settings, template, new_project, create_user):
        _seed(template, {"name": "Backlog", "color": "#000", "group": "backlog", "sequence": 1, "default": True})
        template.delete()
        settings.PROJECT_STATE_TEMPLATE_ID = str(template.id)

        states = build_initial_project_states(new_project, create_user)

        assert [s.name for s in states] == DEFAULT_NAMES

    @pytest.mark.parametrize("value", ["not-a-uuid", "  ", None])
    def test_invalid_template_id_falls_back(self, settings, new_project, create_user, value):
        settings.PROJECT_STATE_TEMPLATE_ID = value

        states = build_initial_project_states(new_project, create_user)

        assert [s.name for s in states] == DEFAULT_NAMES

    def test_unknown_template_id_falls_back(self, settings, new_project, create_user):
        settings.PROJECT_STATE_TEMPLATE_ID = str(uuid4())

        states = build_initial_project_states(new_project, create_user)

        assert [s.name for s in states] == DEFAULT_NAMES

    def test_first_state_becomes_default_when_template_has_none(self, settings, template, new_project, create_user):
        _seed(
            template,
            {"name": "B", "color": "#000", "group": "started", "sequence": 2},
            {"name": "A", "color": "#000", "group": "backlog", "sequence": 1},
        )
        settings.PROJECT_STATE_TEMPLATE_ID = str(template.id)

        states = build_initial_project_states(new_project, create_user)

        assert [(s.name, s.default) for s in states] == [("A", True), ("B", False)]

    def test_only_first_default_kept_when_template_has_many(self, settings, template, new_project, create_user):
        _seed(
            template,
            {"name": "A", "color": "#000", "group": "backlog", "sequence": 1},
            {"name": "B", "color": "#000", "group": "unstarted", "sequence": 2, "default": True},
            {"name": "C", "color": "#000", "group": "started", "sequence": 3, "default": True},
        )
        settings.PROJECT_STATE_TEMPLATE_ID = str(template.id)

        states = build_initial_project_states(new_project, create_user)

        assert [(s.name, s.default) for s in states] == [("A", False), ("B", True), ("C", False)]
