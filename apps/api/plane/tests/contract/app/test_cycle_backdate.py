# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Cycles can be created with past dates (backdating), and the overlap check still applies to them."""

from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework import status

from plane.db.models import Cycle, Project, ProjectMember


@pytest.fixture
def project(db, workspace, create_user):
    project = Project.objects.create(
        name="Backdate Project",
        identifier="BDP",
        workspace=workspace,
        created_by=create_user,
        cycle_view=True,
    )
    ProjectMember.objects.create(project=project, member=create_user, role=20, is_active=True)
    return project


@pytest.fixture
def past_cycle(db, project, create_user):
    return Cycle.objects.create(
        name="Past Cycle",
        start_date=timezone.now() - timedelta(days=30),
        end_date=timezone.now() - timedelta(days=20),
        project=project,
        workspace=project.workspace,
        owned_by=create_user,
    )


def _day(days_ago):
    return (timezone.now() - timedelta(days=days_ago)).date().isoformat()


@pytest.mark.contract
class TestCycleBackdate:
    @pytest.mark.django_db
    def test_create_cycle_in_the_past(self, session_client, workspace, project):
        url = f"/api/workspaces/{workspace.slug}/projects/{project.id}/cycles/"
        data = {"name": "Last sprint", "start_date": _day(14), "end_date": _day(7)}

        response = session_client.post(url, data, format="json")

        assert response.status_code == status.HTTP_201_CREATED, response.data
        cycle = Cycle.objects.get(pk=response.data["id"])
        assert cycle.end_date < timezone.now()

    @pytest.mark.django_db
    def test_date_check_refuses_overlap_in_the_past(self, session_client, workspace, project, past_cycle):
        url = f"/api/workspaces/{workspace.slug}/projects/{project.id}/cycles/date-check/"

        response = session_client.post(url, {"start_date": _day(25), "end_date": _day(15)}, format="json")

        assert response.status_code == status.HTTP_200_OK
        assert response.data["status"] is False

    @pytest.mark.django_db
    def test_date_check_accepts_free_past_range(self, session_client, workspace, project, past_cycle):
        url = f"/api/workspaces/{workspace.slug}/projects/{project.id}/cycles/date-check/"

        response = session_client.post(url, {"start_date": _day(15), "end_date": _day(10)}, format="json")

        assert response.status_code == status.HTTP_200_OK
        assert response.data["status"] is True
