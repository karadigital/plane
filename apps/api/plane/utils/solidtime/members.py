# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Make Plane project members members of the Time (solidtime) organization.

solidtime lets an ``employee`` track time on every public project, and Plane creates its
projects there as public, so organization membership is all a member needs. solidtime only
grants it through an emailed invitation the user accepts; there is no API to add a member directly.
"""

# Module imports
from .client import SolidtimeClient, SolidtimeError
from .service import find_member

INVITE_ROLE = "employee"
ALREADY_MEMBER_KEY = "user_is_already_member_of_organization"
ALREADY_INVITED_KEY = "invitation_for_the_email_already_exists"


def ensure_member(client: SolidtimeClient, email: str | None, *, dry_run: bool = False) -> str:
    """Invite ``email`` unless it is already a member or invited.

    Returns "member", "invited", "already_invited", "would_invite" (dry run) or "skipped" (no email).
    """
    email = (email or "").strip().lower()
    if not email:
        return "skipped"
    if find_member(client.list_members(), email) is not None:
        return "member"
    if dry_run:
        return "would_invite"
    try:
        client.create_invitation(email, INVITE_ROLE)
    except SolidtimeError as e:
        if e.key == ALREADY_INVITED_KEY:
            return "already_invited"
        if e.key == ALREADY_MEMBER_KEY:
            # Joined since the members list was cached.
            client.invalidate_members_cache()
            return "member"
        raise
    return "invited"
