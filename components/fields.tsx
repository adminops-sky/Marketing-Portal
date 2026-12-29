import type { ReactNode } from "react";
import { Empty as EmptyState, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** Nothing to show: what is missing, one sentence, and the next step when this person can take it. */
export function Empty({
  title,
  children,
  action,
  ...props
}: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  role?: "status";
}) {
  return (
    <EmptyState {...props}>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {children && <EmptyDescription>{children}</EmptyDescription>}
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </EmptyState>
  );
}

const notices: Record<string, string> = {
  invitationCancelled: "Invitation cancelled.",
  invitationAccountRemoved: "Setup account removed and invitation closed.",
  platformAccessRevoked: "Super Admin access revoked. The account was kept.",
  saved: "Saved.",
  keywordsChanged: "The keyword rules changed since you opened them. Review the latest phrases and try again.",
  projectDeleted: "Project deleted.",
  reportDeleted: "Report deleted.",
  sourceDeleted: "Source deleted.",
  assetReplaced: "File replaced.",
  assetDeleted: "File deleted.",
  assetStale: "This file changed. Review the latest version before trying again.",
  assetReplacedCleanup: "File replaced. Removal of the previous stored copy is pending.",
  assetDeletedCleanup: "File removed from the workspace. Storage cleanup is pending.",
  clientDeleted: "Client deleted.",
  accountGroupDeleted: "Client group deleted.",
  clientManager: "This person is the account manager. Choose another account manager first.",
  departmentAdded: "Department added.",
  departmentUpdated: "Department updated.",
  departmentDeleted: "Department deleted.",
  platformWorkspaceAccessRemoved: "Workspace access removed.",
  staffAccountDeleted: "Staff account permanently deleted.",
  staffAccountDeletedCleanup: "Staff account deleted. The profile photo could not be removed from storage.",
  platformAccountCreated: "Account created.",
  platformAccountPending: "Account created. Approve it from Account approvals on the platform.",
  platformAccountUpdated: "Account details saved.",
  collectionQueued:
    "Collection queued. Check Collection history for the outcome.",
  collectionStarted: "Collection started. Sources shows the result as soon as it is ready.",
  collectionWaiting: "The run is waiting for the collector. Follow its progress in Collection history.",
  collectionCooldown: "The provider asked for a pause. Sources shows when collection can resume.",
  collectionHourlyLimit: "The hourly manual collection limit was reached. Try again after an earlier run leaves the one-hour window.",
  collectionServerSetup: "Collection is unavailable on this server. Contact your administrator.",
  scheduleEnabled: "Automatic collection enabled.",
  schedulePaused: "Automatic collection paused.",
  scheduleInvalid: "Choose a valid interval or a date and time within the next year.",
  campaignStarted: "Campaign started in Marketing Portal.",
  campaignStopped: "Campaign stopped in Marketing Portal.",
  metaImported: "New Meta campaigns were imported.",
  metaImportLimit: "Imported new campaigns from the first 200 results.",
  metaNoNewCampaigns: "This ad account returned no new campaigns to import.",
  metaAdsToken: "Use a Meta token with ads_read and access to this ad account.",
  metaAdsUnavailable:
    "Meta campaigns could not load. Check the account and try again.",
  migration: "This feature needs a database update. Ask your administrator to update the workspace.",
  assigned: "Task assignment updated.",
  assignee: "This person cannot work on tasks. Check their role and Tasks access, then try again.",
  taskDeleted: "Task deleted.",
  taskChanged: "The task was not saved. Someone finished it or gave it to another person in the meantime. Refresh the page to see it.",
  taskDenied: "The task was not added. You can no longer choose this person, client, post or lead. Refresh the page and try again.",
  taskReviewed: "Task review saved.",
  taskChanges: "Changes requested. The assignee can see your feedback.",
  staffSupervisor: "Choose a supervisor from this workspace.",
  staffCycle: "Choose a supervisor outside this person’s reporting chain.",
  invalid: "Check the required fields and try again.",
  connectorExpired: "This connection has expired. Reconnect the agent to grant access.",
  connectorManagementEnabled: "Workspace management access granted.",
  connectorManagementDisabled: "The connector now has read-only access.",
  permission: "Your workspace role cannot perform this action.",
  rate: "Too many requests. Wait a minute, then try again.",
  credential:
    "The credential could not be saved. Check your access and values.",
  classificationKeyRequired:
    "Save this provider’s API key before selecting it.",
  classificationKeySaved:
    "API key saved. Select the provider to use it for classification.",
  classificationKeyRemoved: "API key removed.",
  classificationProviderSaved: "Classification provider updated.",
  classificationUnavailable: "The AI provider didn’t return a usable classification. Check the key, model access, and provider quota.",
  classificationSavedWithError: "AI settings saved. The provider couldn’t classify pending signals. Check the provider or use Test provider.",
  classificationActiveKeySaved: "API key saved for the active provider.",
  classificationCaughtUp: "There are no unclassified signals awaiting automatic review.",
  classificationBatchSaved: "AI classifications saved. Open Signals to review them.",
  classificationTestPassed: "The selected AI provider classified a sample successfully.",
  categorySaved: "AI category saved.",
  categorySetup:
    "Select and configure an AI provider in Integrations to classify this record.",
  categoryUnavailable:
    "The AI provider could not classify this record. Check its configuration or try again.",
  categoryMissingText:
    "This record needs text and must still be available for classification.",
  upload:
    "The file could not be stored. Try again or check Cloudinary configuration.",
  file: "Choose a JPG, PNG, WebP or PDF file no larger than 3 MB.",
  avatarFile: "Choose a JPG, PNG or WebP image no larger than 3 MB.",
  duplicate: "A matching record already exists. Open it or use a different name or reference.",
  timer:
    "A timer is already active for this task.",
  overlap: "The time window overlaps one of your existing entries.",
  provider:
    "Save an API key for this source’s provider in Integrations.",
  creditQuota:
    "Nothing was collected. This month’s credits are used up, or the client is paused or has ended.",
  dailyCredits: "Nothing was collected. The daily limit of this provider is used up, held by other runs or set to 0. Sources shows its status and when the count starts again.",
  sourceClient: "The source was not saved. Choose a project whose client you can open, or ask an Owner or Admin for access to the client.",
  pagePending: "A collection page is already pending for this source.",
  state: "This action is unavailable at the record’s current stage. Refresh the page and check its status.",
  reference: "The selected item is unavailable. Choose an item from this workspace and project.",
  server: "We couldn’t confirm that your change was saved. Refresh the page and check the record before retrying.",
  signOutFailed: "We couldn’t sign you out. Your session may still be active. Try signing out again.",
  workspace: "Could not create the workspace. Try again.",
  name: "Enter a workspace name of up to 100 characters.",
};

export function Notice({ code }: { code?: string }) {
  if (!code || !Object.hasOwn(notices, code)) return null;
  return (
    <div
      className={
        "notice " +
        ([
          "saved",
          "projectDeleted",
          "reportDeleted",
          "sourceDeleted",
          "assetReplaced",
          "assetDeleted",
          "clientDeleted",
          "accountGroupDeleted",
          "departmentAdded",
          "departmentUpdated",
          "departmentDeleted",
          "staffAccountDeleted",
          "invitationAccountRemoved",
          "platformAccountCreated",
          "platformAccountUpdated",
          "platformWorkspaceAccessRemoved",
          "assigned",
          "taskDeleted",
          "taskReviewed",
          "taskChanges",
          "collectionQueued",
          "collectionStarted",
          "scheduleEnabled",
          "schedulePaused",
          "campaignStarted",
          "campaignStopped",
          "metaImported",
          "metaImportLimit",
          "metaNoNewCampaigns",
          "classificationKeySaved",
          "classificationKeyRemoved",
          "classificationProviderSaved",
          "classificationCaughtUp",
          "classificationBatchSaved",
          "classificationTestPassed",
          "classificationActiveKeySaved",
          "categorySaved",
        ].includes(code)
          ? "success"
          : "warning")
      }
      role="status"
    >
      {notices[code]}
    </div>
  );
}
