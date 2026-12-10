# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from io import StringIO

import pytest
from django.core.management import CommandError, call_command

COMMAND = "plane.db.management.commands.solidtime_reconcile"


@pytest.fixture
def configured(mocker):
    return mocker.patch(f"{COMMAND}.get_sync_client", return_value=mocker.MagicMock())


def _run(*args):
    out = StringIO()
    call_command("solidtime_reconcile", *args, stdout=out)
    return out.getvalue()


@pytest.mark.unit
class TestSolidtimeReconcileCommand:
    def test_command_prints_stats_and_total(self, configured, mocker):
        mocker.patch(
            f"{COMMAND}.reconcile_solidtime",
            return_value={
                "KARA": {"project": "existing", "created": 2, "renamed": 1, "unchanged": 7, "errors": 0},
                "SAND": {"project": "would_create", "created": 3, "renamed": 0, "unchanged": 0, "errors": 1},
                "WILL": {"error": "down"},
            },
        )

        output = _run()

        assert "KARA: project=existing created=2 renamed=1 unchanged=7 errors=0" in output
        assert "SAND: project=would_create created=3 renamed=0 unchanged=0 errors=1" in output
        assert "WILL: ERROR down" in output
        assert output.strip().splitlines()[-1] == "Total: created=5 renamed=1 unchanged=7 errors=1"
        assert "DRY RUN" not in output

    def test_command_passes_flags(self, configured, mocker):
        reconcile = mocker.patch(f"{COMMAND}.reconcile_solidtime", return_value={})

        output = _run("--project", "KARA", "--dry-run", "--pause", "0")

        reconcile.assert_called_once_with(
            project_identifier="KARA",
            dry_run=True,
            pause_seconds=0.0,
            rename_from=None,
            require_enabled=False,
            include_members=True,
        )
        assert output.splitlines()[0] == "DRY RUN: no changes will be written"

    def test_command_defaults(self, configured, mocker):
        reconcile = mocker.patch(f"{COMMAND}.reconcile_solidtime", return_value={})

        _run()

        reconcile.assert_called_once_with(
            project_identifier=None,
            dry_run=False,
            pause_seconds=0.3,
            rename_from=None,
            require_enabled=False,
            include_members=True,
        )

    def test_command_fails_when_not_configured(self, mocker):
        mocker.patch(f"{COMMAND}.get_sync_client", return_value=None)

        with pytest.raises(CommandError, match="solidtime sync is not configured"):
            _run()


@pytest.mark.unit
class TestSolidtimeReconcileLegacyPrefix:
    def test_command_warns_about_other_prefixes(self, configured, mocker):
        mocker.patch(
            f"{COMMAND}.reconcile_solidtime",
            return_value={
                "ECOM": {
                    "project": "existing",
                    "created": 258,
                    "renamed": 0,
                    "unchanged": 0,
                    "errors": 0,
                    "other_prefixes": {"SOPI": 299},
                }
            },
        )

        output = _run("--dry-run")

        assert (
            "  ! ECOM: 299 task(s) use another prefix (SOPI=299). If the identifier was changed, "
            "run: solidtime_reconcile --project ECOM --rename-from SOPI"
        ) in output

    def test_command_rename_from(self, configured, mocker):
        reconcile = mocker.patch(
            f"{COMMAND}.reconcile_solidtime",
            return_value={
                "ECOM": {"renamed_from": {"SOPI": {"project_renamed": False, "tasks_renamed": 297, "errors": 2}}}
            },
        )

        output = _run("--project", "ECOM", "--rename-from", "sopi", "--dry-run")

        reconcile.assert_called_once_with(
            project_identifier="ECOM",
            dry_run=True,
            pause_seconds=0.3,
            rename_from="SOPI",
            require_enabled=False,
            include_members=True,
        )
        assert "ECOM: renamed from SOPI: project_renamed=False tasks_renamed=297 errors=2" in output
        assert output.strip().splitlines()[-1] == "Total: created=0 renamed=0 unchanged=0 errors=2"

    def test_command_rename_from_requires_project(self, configured):
        with pytest.raises(CommandError, match="--rename-from needs --project"):
            _run("--rename-from", "SOPI")


@pytest.mark.unit
class TestSolidtimeReconcileOperator:
    def test_command_works_with_sync_flag_off(self, mocker):
        get_client = mocker.patch(f"{COMMAND}.get_sync_client", return_value=mocker.MagicMock())
        mocker.patch(f"{COMMAND}.reconcile_solidtime", return_value={})

        _run("--dry-run")

        get_client.assert_called_once_with(require_enabled=False)


@pytest.mark.unit
class TestSolidtimeReconcileMembers:
    def test_command_prints_members_line(self, configured, mocker):
        mocker.patch(
            f"{COMMAND}.reconcile_solidtime",
            return_value={
                "KARA": {"project": "existing", "created": 0, "renamed": 0, "unchanged": 1, "errors": 0},
                "__members__": {"member": 5, "invited": 2, "already_invited": 1, "would_invite": 0, "errors": 0},
            },
        )

        output = _run()

        assert "members: member=5 invited=2 already_invited=1 would_invite=0 errors=0" in output
        assert "__members__" not in output
        assert output.strip().splitlines()[-1] == "Total: created=0 renamed=0 unchanged=1 errors=0"

    def test_command_prints_members_error(self, configured, mocker):
        mocker.patch(f"{COMMAND}.reconcile_solidtime", return_value={"__members__": {"error": "down"}})

        assert "members: ERROR down" in _run()

    def test_skip_members_flag(self, configured, mocker):
        reconcile = mocker.patch(f"{COMMAND}.reconcile_solidtime", return_value={})

        _run("--skip-members")

        assert reconcile.call_args.kwargs["include_members"] is False
