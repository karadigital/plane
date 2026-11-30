/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { GitBranch } from "lucide-react";
// plane imports
import { useTranslation } from "@plane/i18n";
import { getIconButtonStyling } from "@plane/propel/icon-button";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { Tooltip } from "@plane/propel/tooltip";
import { CustomMenu } from "@plane/ui";
import { copyTextToClipboard } from "@plane/utils";
// hooks
import { usePlatformOS } from "@/hooks/use-platform-os";
// local imports
import { getGitCheckoutCommand, getWorkItemBranchName } from "./helpers";

type Props = {
  projectIdentifier: string | undefined;
  sequenceId: number | undefined;
  name: string | undefined;
};

/** Icon button next to "Copy link" that copies a git branch name, or the command that creates it. */
export function WorkItemBranchMenu(props: Props) {
  const { projectIdentifier, sequenceId, name } = props;
  // plane hooks
  const { t } = useTranslation();
  const { isMobile } = usePlatformOS();

  if (!projectIdentifier || sequenceId === undefined || sequenceId === null || name === undefined) return null;

  const branchName = getWorkItemBranchName({ projectIdentifier, sequenceId, name });
  const gitCommand = getGitCheckoutCommand(branchName);

  const handleCopy = async (text: string, successTitle: string) => {
    try {
      await copyTextToClipboard(text);
      setToast({ type: TOAST_TYPE.SUCCESS, title: successTitle, message: t("common.copied_to_clipboard") });
    } catch (_error) {
      setToast({ type: TOAST_TYPE.ERROR, title: t("toast.error") });
    }
  };

  const items = [
    { key: "name", label: t("issue.branch.copy_name"), value: branchName, success: t("issue.branch.name_copied") },
    {
      key: "command",
      label: t("issue.branch.copy_command"),
      value: gitCommand,
      success: t("issue.branch.command_copied"),
    },
  ];

  return (
    <Tooltip tooltipContent={t("issue.branch.label")} isMobile={isMobile}>
      <div className="flex">
        <CustomMenu
          customButton={<GitBranch className="size-4" />}
          customButtonClassName={getIconButtonStyling("secondary", "lg")}
          ariaLabel={t("issue.branch.label")}
          placement="bottom-end"
          closeOnSelect
        >
          {items.map((item) => (
            <CustomMenu.MenuItem key={item.key} onClick={() => void handleCopy(item.value, item.success)}>
              <div className="flex flex-col gap-0.5">
                <span className="text-11 text-primary">{item.label}</span>
                <span className="max-w-72 truncate font-code text-11 text-tertiary">{item.value}</span>
              </div>
            </CustomMenu.MenuItem>
          ))}
        </CustomMenu>
      </div>
    </Tooltip>
  );
}
