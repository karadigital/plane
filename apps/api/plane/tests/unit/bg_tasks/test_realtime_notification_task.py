# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import json
import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from plane.bgtasks.realtime_notification_task import (
    REALTIME_NOTIFICATION_CHANNEL,
    get_realtime_kind,
    publish_realtime_notifications,
)

RECEIVER = uuid.uuid4()
OTHER = uuid.uuid4()
MODULE = "plane.bgtasks.realtime_notification_task"


def make_notification(sender="in_app:issue_activities:subscribed", activity=None, **overrides):
    """In-memory stand-in for a Notification; no database involved."""
    data = {"issue_activity": activity} if activity is not None else {}
    fields = {
        "id": uuid.uuid4(),
        "receiver_id": RECEIVER,
        "workspace_id": uuid.uuid4(),
        "project_id": uuid.uuid4(),
        "triggered_by_id": None,
        "triggered_by": None,
        "title": "title",
        "data": data,
        "entity_identifier": uuid.uuid4(),
        "entity_name": "issue",
        "message": None,
        "message_html": "<p></p>",
        "message_stripped": "",
        "sender": sender,
        "created_at": None,
        "updated_at": None,
    }
    fields.update(overrides)
    return SimpleNamespace(**fields)


@pytest.mark.unit
class TestGetRealtimeKind:
    def test_mention_is_pushed(self):
        n = make_notification(sender="in_app:issue_activities:mentioned")
        assert get_realtime_kind(n) == "mention"

    def test_assignment_to_receiver_is_pushed(self):
        n = make_notification(activity={"field": "assignees", "verb": "updated", "new_identifier": str(RECEIVER)})
        assert get_realtime_kind(n) == "assigned"

    def test_assignee_removal_is_not_pushed(self):
        n = make_notification(activity={"field": "assignees", "verb": "updated", "old_identifier": str(RECEIVER)})
        assert get_realtime_kind(n) is None

    def test_assignment_of_someone_else_is_not_pushed(self):
        n = make_notification(activity={"field": "assignees", "verb": "updated", "new_identifier": str(OTHER)})
        assert get_realtime_kind(n) is None

    def test_other_field_change_is_not_pushed(self):
        # The "assigned" sender is stamped on every activity, so it must not trigger a push.
        n = make_notification(
            sender="in_app:issue_activities:assigned",
            activity={"field": "priority", "verb": "updated", "new_identifier": str(RECEIVER)},
        )
        assert get_realtime_kind(n) is None


@pytest.mark.unit
class TestPublishRealtimeNotifications:
    def test_publishes_only_eligible_notifications(self):
        eligible = make_notification(sender="in_app:issue_activities:mentioned")
        skipped = make_notification()
        with patch(f"{MODULE}.redis_instance") as mock_redis:
            publish_realtime_notifications([eligible, skipped])
        publish = mock_redis.return_value.publish
        assert publish.call_count == 1
        channel, body = publish.call_args.args
        assert channel == REALTIME_NOTIFICATION_CHANNEL
        payload = json.loads(body)
        assert payload["kind"] == "mention"
        assert payload["receiver_id"] == str(RECEIVER)

    def test_no_eligible_notifications_does_not_touch_redis(self):
        with patch(f"{MODULE}.redis_instance") as mock_redis:
            publish_realtime_notifications([make_notification()])
        mock_redis.assert_not_called()

    def test_publish_survives_redis_errors(self):
        n = make_notification(sender="in_app:issue_activities:mentioned")
        boom = RuntimeError("redis down")
        ri = MagicMock()
        ri.publish.side_effect = boom
        with (
            patch(f"{MODULE}.redis_instance", return_value=ri),
            patch(f"{MODULE}.log_exception") as mock_log,
        ):
            publish_realtime_notifications([n])  # must not raise
        mock_log.assert_called_once_with(boom)
