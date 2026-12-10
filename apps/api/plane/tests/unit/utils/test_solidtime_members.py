# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from unittest.mock import MagicMock

import pytest

from plane.utils.solidtime import SolidtimeClient, SolidtimeError, ensure_member
from plane.utils.solidtime.members import INVITE_ROLE


def _client(members=None, invite_error=None):
    client = MagicMock(spec=SolidtimeClient)
    client.list_members.return_value = members or []
    if invite_error is not None:
        client.create_invitation.side_effect = invite_error
    return client


@pytest.mark.unit
class TestEnsureMember:
    def test_invite_role_is_employee(self):
        assert INVITE_ROLE == "employee"

    def test_existing_member_is_left_alone_case_insensitive(self):
        client = _client([{"id": "m1", "email": "akmal@x.co", "is_placeholder": False}])

        assert ensure_member(client, " Akmal@X.co ") == "member"
        client.create_invitation.assert_not_called()

    def test_placeholder_with_same_email_still_gets_invited(self):
        client = _client([{"id": "m1", "email": "a@x.co", "is_placeholder": True}])

        assert ensure_member(client, "a@x.co") == "invited"
        client.create_invitation.assert_called_once_with("a@x.co", "employee")

    def test_new_email_is_invited_as_employee(self):
        client = _client()

        assert ensure_member(client, "A@x.co") == "invited"
        client.create_invitation.assert_called_once_with("a@x.co", "employee")

    def test_pending_invitation_is_not_an_error(self):
        error = SolidtimeError("invalid_request", "m", key="invitation_for_the_email_already_exists")
        client = _client(invite_error=error)

        assert ensure_member(client, "a@x.co") == "already_invited"

    def test_member_missing_from_stale_cache_is_not_an_error(self):
        error = SolidtimeError("invalid_request", "m", key="user_is_already_member_of_organization")
        client = _client(invite_error=error)

        assert ensure_member(client, "a@x.co") == "member"
        client.invalidate_members_cache.assert_called_once_with()

    @pytest.mark.parametrize(
        "error",
        [
            SolidtimeError("invalid_request", "bad email", key=None),
            SolidtimeError("unavailable", "down"),
        ],
    )
    def test_other_errors_are_raised(self, error):
        client = _client(invite_error=error)

        with pytest.raises(SolidtimeError):
            ensure_member(client, "a@x.co")

    def test_dry_run_does_not_invite(self):
        client = _client()

        assert ensure_member(client, "a@x.co", dry_run=True) == "would_invite"
        client.create_invitation.assert_not_called()

    @pytest.mark.parametrize("email", ["", "  ", None])
    def test_blank_email_is_skipped(self, email):
        client = _client()

        assert ensure_member(client, email) == "skipped"
        client.list_members.assert_not_called()
        client.create_invitation.assert_not_called()
