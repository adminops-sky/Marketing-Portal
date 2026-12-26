import type { TimeCapabilities } from '../../lib/access-contracts.ts'
import { pageSize } from '../../lib/page-size.ts'
import { z } from "zod";

export const periods = {
  today: "Today",
  week: "This week",
  last: "Last workweek",
  "2w": "This and last workweek",
  "30": "Past 30 days",
  all: "All dates",
} as const;
export const legacyAccountGroups = [
  { code: "sky", name: "Sky client" },
  { code: "ext", name: "External client" },
  { code: "int", name: "Internal" },
];
export const accountGroupCode = z.union([
  z.enum(["sky", "ext", "int"]),
  z.uuid(),
]);
export const accountGroupName = z.string().trim().min(1).max(100);
export const accountGroupCatalog = z.array(
  z.object({ code: accountGroupCode, name: z.string() }),
);
export type AccountGroup = z.infer<typeof accountGroupCatalog>[number];
export const isMissingAccountGroupRpc = (code?: string) =>
  code === "PGRST202" || code === "42883";
export const accountOptions = z.object({
  required: z.boolean(),
  accounts: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      group: accountGroupCode,
      groupName: z.string().optional(),
    }),
  ),
});
export type AccountOptions = z.infer<typeof accountOptions>;
export const canManageAccounts = (role: string) =>
  ["owner", "admin", "md"].includes(role);
export const scopes = {
  mine: "My entries",
  review: "My review queue",
  visible: "Authorized team or department",
  direct: "Direct reports",
} as const;
export const kinds = { task: "Task", meeting: "Meeting" } as const;
export const reviewStates = {
  pending: "Pending",
  approved: "Approved",
  returned: "Returned",
} as const;
export type TimeQuery = Record<string, string | string[] | undefined>;

function choice<T extends string>(
  choices: Record<T, string>,
  value: unknown,
  fallback: T,
): T {
  return typeof value === "string" && Object.hasOwn(choices, value)
    ? (value as T)
    : fallback;
}

export const canViewTeamTime = (role: string) =>
  ["owner", "admin", "md", "head", "manager", "lead"].includes(role);
export const canReviewTeamTime = (role: string) => ["head", "owner", "md"].includes(role);

export function timeFilters(query: TimeQuery, role: string) {
  const canView = canViewTeamTime(role);
  const page = z.coerce.number().int().min(1).max(100000).safeParse(query.page);
  return {
    scope: canView
      ? choice<keyof typeof scopes>(scopes, canReviewTeamTime(role) || query.scope !== "review" ? query.scope : undefined, "visible")
      : ("mine" as const),
    period: choice<keyof typeof periods>(periods, query.period, "all"),
    kind: choice<"all" | keyof typeof kinds>({ all: "All", ...kinds }, query.kind, "all"),
    status: choice<"all" | keyof typeof reviewStates>({ all: "All", ...reviewStates }, query.status, "all"),
    page: page.success ? page.data : 1,
    size: pageSize(query.size),
  };
}

const timeEntry = z.object({
  id: z.uuid(),
  mine: z.boolean(),
  person: z.string().nullable(),
  title: z.string(),
  taskId: z.uuid().nullable(),
  taskTitle: z.string().nullable(),
  note: z.string(),
  accountId: z.uuid().nullable(),
  accountName: z.string().nullable(),
  kind: z.enum(["task", "meeting"]),
  source: z.enum(["legacy", "timer", "manual"]),
  edited: z.boolean(),
  status: z.enum(["pending", "approved", "returned"]),
  rating: z.number().nullable(),
  startedAt: z.string(),
  endedAt: z.string(),
  seconds: z.number(),
  canReview: z.boolean(),
  notes: z.array(
    z.object({
      id: z.uuid(),
      person: z.string().nullable(),
      body: z.string(),
      at: z.string(),
    }),
  ),
});
export type TimeEntry = z.infer<typeof timeEntry>;
export const timeDashboard = z.object({
  rows: z.array(timeEntry),
  summary: z
    .object({
      entries: z.number(),
      seconds: z.number(),
      approvedSeconds: z.number(),
    })
    .nullable(),
  capacityHours: z.number().nullable(),
});

export function compactDuration(seconds: number) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = seconds % 60;
  return (
    [days && days + " d", hours && hours + " h", minutes && minutes + " m", rest && rest + " s"]
      .filter(Boolean)
      .join(" ") || "0 s"
  );
}

// Before the capability RPC existed, workspace_feature_access and the mutation
// RPCs enforced access. Never fall back on denial, an empty result or a timeout.
export function timeCapabilities(result:{data:TimeCapabilities|null;error:{code:string}|null},
  eligible:boolean, review:boolean, writable:boolean):TimeCapabilities|null {
  if (!result.error) return result.data
  if (!['PGRST202','42883'].includes(result.error.code)) return null
  const log=writable && eligible
  return { start:log, update:log, remove:log, note:writable && (eligible || review), review:writable && review }
}
