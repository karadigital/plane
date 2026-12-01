# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.utils import timezone


def clear_snapshot_if_reopened(cycle, was_completed):
    """Drop the frozen progress snapshot of a finished cycle whose end date moved into the future.

    The snapshot is written when a finished cycle's work items are transferred. Once the cycle is
    reopened its progress must come from live data again; otherwise the app keeps showing it as
    finished (progress, burndown, empty state) and blocks a later transfer.
    """
    if not was_completed or not cycle.progress_snapshot:
        return
    if cycle.end_date is not None and cycle.end_date >= timezone.now():
        cycle.progress_snapshot = {}
        cycle.save(update_fields=["progress_snapshot"])
