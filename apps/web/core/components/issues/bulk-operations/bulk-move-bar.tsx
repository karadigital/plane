/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useState } from "react";
import { observer } from "mobx-react";
import { useParams } from "next/navigation";
// plane imports
import { EUserPermissions, EUserPermissionsLevel } from "@plane/constants";
import { useTranslation } from "@plane/i18n";
import { TOAST_TYPE, setToast } from "@plane/propel/toast";
import { cn } from "@plane/utils";
// components
import { CycleDropdown } from "@/components/dropdowns/cycle";
import { ModuleDropdown } from "@/components/dropdowns/module/dropdown";
// hooks
import { useIssues } from "@/hooks/store/use-issues";
import { useUserPermissions } from "@/hooks/store/user";
import { useIssueStoreType } from "@/hooks/use-issue-layout-store";
// local imports
import type { TBulkMoveResult, TBulkMoveStore } from "./bulk-move";
import { runCycleMove, runModuleMove } from "./bulk-move";
import type { TBulkMoveIssue, TCyclePlan, TModulePlan } from "./helpers";
import { getSelectionProjectId, isEmptyPlan, planCycleMove, planModuleMove } from "./helpers";

type Props = {
  className?: string;
  selectedIssueIds: string[];
  onClearSelection: () => void;
};

export const BulkMoveBar = observer(function BulkMoveBar(props: Props) {
  const { className, selectedIssueIds, onClearSelection } = props;
  // router
  const { workspaceSlug, cycleId, moduleId } = useParams();
  // plane hooks
  const { t } = useTranslation();
  // store hooks
  const storeType = useIssueStoreType();
  const { issues: issuesStore, issueMap } = useIssues(storeType);
  const { allowPermissions } = useUserPermissions();
  // states
  const [isMoving, setIsMoving] = useState(false);
  // derived values
  const selectedIssues: TBulkMoveIssue[] = selectedIssueIds
    .map((issueId) => issueMap[issueId])
    .filter(Boolean)
    .map((issue) => ({
      id: issue.id,
      project_id: issue.project_id ?? null,
      cycle_id: issue.cycle_id ?? null,
      module_ids: issue.module_ids ?? null,
    }));
  const projectId = getSelectionProjectId(selectedIssues);
  const workspaceSlugStr = workspaceSlug?.toString();
  const canMove =
    !!projectId &&
    !!workspaceSlugStr &&
    allowPermissions(
      [EUserPermissions.ADMIN, EUserPermissions.MEMBER],
      EUserPermissionsLevel.PROJECT,
      workspaceSlugStr,
      projectId
    );
  const store = issuesStore as unknown as TBulkMoveStore;

  const runMove = async (plan: TCyclePlan | TModulePlan, run: () => Promise<TBulkMoveResult>) => {
    if (isEmptyPlan(plan)) {
      setToast({ type: TOAST_TYPE.INFO, title: t("bulk_operations.no_changes") });
      return;
    }
    setIsMoving(true);
    try {
      const result = await run();
      if (result.failed === 0) {
        setToast({ type: TOAST_TYPE.SUCCESS, title: t("bulk_operations.move_success", { count: result.moved }) });
        onClearSelection();
      } else {
        setToast({
          type: TOAST_TYPE.ERROR,
          title: t("bulk_operations.move_failed", { count: result.failed }),
          message: result.error ?? t("common.error.message"),
        });
      }
    } finally {
      setIsMoving(false);
    }
  };

  const handleCycleChange = (targetCycleId: string | null) => {
    if (!projectId || !workspaceSlugStr) return;
    const plan = planCycleMove(selectedIssues, targetCycleId);
    void runMove(plan, () => runCycleMove(store, workspaceSlugStr, projectId, plan, cycleId?.toString()));
  };

  const handleModuleChange = (targetModuleId: string | null) => {
    if (!projectId || !workspaceSlugStr) return;
    const plan = planModuleMove(selectedIssues, targetModuleId, moduleId?.toString());
    void runMove(plan, () => runModuleMove(store, workspaceSlugStr, projectId, plan));
  };

  const isDisabled = !canMove || isMoving;

  return (
    <div className={cn("sticky bottom-0 left-0 z-[2] grid h-20 place-items-center px-3.5", className)}>
      <div className="flex h-14 w-full items-center justify-between gap-3 rounded-md border-[0.5px] border-subtle bg-surface-1 px-3.5 py-2 shadow-raised-200">
        <span className="flex-shrink-0 text-body-xs-medium text-primary">
          {t("bulk_operations.selected", { count: selectedIssueIds.length })}
        </span>
        <div className="flex flex-grow items-center justify-end gap-2">
          {projectId ? (
            <>
              <div className="h-7">
                <CycleDropdown
                  value={null}
                  onChange={handleCycleChange}
                  projectId={projectId}
                  buttonVariant="border-with-text"
                  placeholder={t("bulk_operations.move_to_cycle")}
                  disabled={isDisabled}
                />
              </div>
              <div className="h-7">
                <ModuleDropdown
                  value={null}
                  onChange={handleModuleChange}
                  projectId={projectId}
                  multiple={false}
                  buttonVariant="border-with-text"
                  placeholder={t("bulk_operations.move_to_module")}
                  disabled={isDisabled}
                />
              </div>
            </>
          ) : (
            <span className="text-body-xs-regular text-placeholder">{t("bulk_operations.mixed_projects")}</span>
          )}
          <button
            type="button"
            className="flex-shrink-0 rounded-sm px-2 py-1 text-body-xs-medium text-secondary hover:bg-layer-transparent-hover"
            onClick={onClearSelection}
          >
            {t("bulk_operations.clear")}
          </button>
        </div>
      </div>
    </div>
  );
});
