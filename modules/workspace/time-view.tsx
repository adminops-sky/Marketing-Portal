import { portalWallTime } from '@/lib/portal-time'
import Link from "next/link";
import { Suspense } from "react";
import { CalendarDays, Plus } from "lucide-react";
import { Empty, Field } from "@/components/fields";
import { PageHeading } from "@/components/page-heading";
import { Submit } from "@/components/submit";
import { StarRating, StarRatingInput } from "@/components/star-rating";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormSelect } from "@/components/ui/filter-select";
import { Input } from "@/components/ui/input";
import { readOnlyRoles, taskOperators } from "./contracts";
import { timeTaskChoices } from "./data";
import { requireWorkspace } from "./session";
import { deleteTimeLogEntry, timeAction } from "./time-actions";
import { readTimeLog } from "./time-log";
import { Pagination } from "@/components/pagination";
import {
  accountOptions,
  compactDuration,
  kinds,
  periods,
  reviewStates,
  scopes,
  timeDashboard,
  timeFilters,
  type AccountOptions,
  type TimeEntry,
  type TimeQuery,
} from "./time-management";
import { workspaceViewPath } from "./navigation";
import { DetailSheet } from "./detail-sheet";
import { RecordRemovalDialog } from "./record-controls";
import { TimeBulkReview } from "./time-bulk-review";
import { WorkTimer } from "./work-timer";
import styles from "./operations.module.css";

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
type Filters = ReturnType<typeof timeFilters>;
type TaskChoice = Awaited<ReturnType<typeof timeTaskChoices>>[number];
const notices: Record<string, string> = {
  saved: "Saved.",
  overlap: "Saved. This time overlaps another entry in your log.",
  invalid: "Check the form fields and try again.",
  window:
    "Enter a description or choose a task. Use a single calendar day, up to 16 hours, ending in the past. At a clock change, choose unambiguous times.",
  active: "A timer is already active. Stop it before starting another.",
  permission: "Your role cannot change this entry.",
  reference: "Choose a task from this workspace.",
  state: "The review state changed. Refresh and check your selection.",
  account: "Choose a client account assigned to you.",
  rate: "Too many updates. Try again in a minute.",
  failed: "The change could not be saved. Try again.",
};

function Fields({
  rows,
  entry,
  accounts,
  needsTask = false,
}: {
  rows: TaskChoice[];
  entry?: TimeEntry;
  accounts: AccountOptions;
  needsTask?: boolean;
}) {
  return (
    <>
      <FormSelect label="Task" name="task" required={needsTask} placeholder="Select a task" defaultValue={entry?.taskId ?? ""}
        options={[
          ...(!needsTask ? [{ value: "", label: "Workspace time" }] : []),
          ...(entry?.taskId && !rows.some(row=>row.id===entry.taskId)
            ? [{ value: entry.taskId, label: entry.taskTitle ?? "Linked task" }] : []),
          ...rows.map(row=>({ value:row.id, label:row.title })),
        ]}/>
      {(accounts.required || entry?.accountId) && (
        <FormSelect label="Client account" name="account" defaultValue={entry?.accountId ?? ""}
          required={accounts.required && !entry} placeholder="Select account"
          options={[
            ...(entry && !entry.accountId ? [{ value:"", label:"Keep without an account" }] : []),
            ...(entry?.accountId && !accounts.accounts.some(item=>item.id===entry.accountId)
              ? [{ value:entry.accountId, label:entry.accountName ?? "Existing account" }] : []),
            ...accounts.accounts.map(item=>({ value:item.id, label:item.name })),
          ]}/>
      )}
      <FormSelect label="Work type" name="kind" defaultValue={entry?.kind ?? "task"}
        options={Object.entries(kinds).map(([value,label])=>({value,label}))}/>
      <Field label="Work note">
        <Input maxLength={300} name="note" defaultValue={entry?.note} />
      </Field>
    </>
  );
}

function SavedFilters({ filters }: { filters: Filters }) {
  return (
    <>
      {Object.entries(filters).map(([key, value]) => (
        <input key={key} type="hidden" name={"filter_" + key} value={value} />
      ))}
    </>
  );
}

function ManualEntry({
  wid,
  rows,
  entry,
  filters,
  today,
  accounts,
}: {
  wid: string;
  rows: TaskChoice[];
  entry?: TimeEntry;
  filters: Filters;
  today: string;
  accounts: AccountOptions;
}) {
  const first = entry ? portalWallTime(entry.startedAt) : null;
  const last = entry ? portalWallTime(entry.endedAt) : null;
  return (
    <form className="form-grid" action={timeAction.bind(null, wid, "manual")}>
      <SavedFilters filters={filters} />
      {entry && <input name="editing" type="hidden" value={entry.id} />}
      <Fields rows={rows} entry={entry} accounts={accounts} />
      <Field label="Date">
        <input
          name="date"
          type="date"
          max={today}
          defaultValue={first?.day ?? today}
          required
        />
      </Field>
      <Field label="Start time">
        <input
          name="start"
          type="time"
          step={1}
          defaultValue={
            (first && first.time + ":" + first.seconds) || undefined
          }
          required
        />
      </Field>
      <Field label="End time">
        <input
          name="end"
          type="time"
          step={1}
          defaultValue={(last && last.time + ":" + last.seconds) || undefined}
          required
        />
      </Field>
      <div className="form-actions">
        <Submit>{entry ? "Save corrections" : "Save time entry"}</Submit>
      </div>
    </form>
  );
}

function ReviewControls({
  wid,
  item,
  filters,
}: {
  wid: string;
  item: TimeEntry;
  filters: Filters;
}) {
  const fixed = (
    <>
      <input type="hidden" name="entry" value={item.id} />
      <SavedFilters filters={filters} />
    </>
  );
  return (
    <>
      <section className={styles.sheetSection}>
        <h3>
          {item.status === "approved"
            ? "Approval rating"
            : "Approve this entry"}
        </h3>
        <form
          action={timeAction.bind(null, wid, "approve")}
          className="form-grid single"
        >
          {fixed}
          <StarRatingInput rating={item.rating} />
          <div className="form-actions">
            <Submit>
              {item.status === "approved" ? "Update rating" : "Approve entry"}
            </Submit>
          </div>
        </form>
      </section>
      {item.status === "pending" && (
        <details className={styles.sheetSection}>
          <summary>Return for corrections</summary>
          <form
            action={timeAction.bind(null, wid, "return")}
            className="form-grid single"
          >
            {fixed}
            <Field label="What needs fixing?">
              <textarea name="feedback" rows={3} required maxLength={1000} />
            </Field>
            <div className="form-actions">
              <Submit secondary>Return with note</Submit>
            </div>
          </form>
        </details>
      )}
    </>
  );
}

function timeRange(item: TimeEntry) {
  const start = portalWallTime(item.startedAt);
  const end = portalWallTime(item.endedAt);
  return (
    start.day +
    " · " +
    start.time +
    "–" +
    (start.day === end.day ? end.time : end.day + " " + end.time)
  );
}

function EntryDetails({
  wid,
  item,
  filters,
  today,
  accounts,
  taskChoices,
  canLog,
  canNote,
}: {
  wid: string;
  item: TimeEntry;
  filters: Filters;
  today: string;
  accounts: AccountOptions;
  taskChoices: TaskChoice[];
  canLog: boolean;
  canNote: boolean;
}) {
  return (
    <DetailSheet
      title="Time entry details"
      description={item.title}
      label={item.canReview ? "Review entry" : "Entry details"}
      accessibleLabel={
        (item.canReview ? "Review entry for " : "Entry details for ") +
        item.title
      }
    >
      <section className={styles.sheetSection}>
        <dl className={styles.timeSummary}>
          <div>
            <dt>Time</dt>
            <dd>{timeRange(item)}</dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{compactDuration(item.seconds)}</dd>
          </div>
          <div>
            <dt>Logged by</dt>
            <dd>{item.mine ? "You" : (item.person ?? "Workspace member")}</dd>
          </div>
          <div>
            <dt>Review status</dt>
            <dd>
              {reviewStates[item.status]}
              {item.rating && <StarRating rating={item.rating} />}
            </dd>
          </div>
        </dl>
      </section>
      {item.canReview && (
        <ReviewControls wid={wid} item={item} filters={filters} />
      )}
      {item.mine && canLog && item.status !== "approved" && <>
        <details className={styles.sheetSection}>
          <summary>Edit entry</summary>
          <ManualEntry wid={wid} rows={taskChoices} entry={item} filters={filters} today={today} accounts={accounts}/>
        </details>
        <div className={styles.sheetSection}>
          <RecordRemovalDialog label="Delete time entry" accessibleLabel={'Delete time entry for '+item.title} pendingLabel="Deleting…"
            description={<>Delete the time logged for <strong>{item.title}</strong>? This entry will be removed from the time log and its totals.</>}
            action={deleteTimeLogEntry.bind(null,wid,item.id)}/>
        </div>
      </>}
      {item.notes.length > 0 && (
        <section className={styles.sheetSection}>
          <h3>Recent notes</h3>
          <ul className={styles.recentNotes}>
            {item.notes.map((note) => (
              <li key={note.id}>
                <span dir="auto">{note.body}</span>
                <small>{note.person ?? "Workspace member"}</small>
              </li>
            ))}
          </ul>
        </section>
      )}
      {canNote && (
        <details className={styles.sheetSection}>
          <summary>Add a note</summary>
          <form
            className="form-grid single"
            action={timeAction.bind(null, wid, "note")}
          >
            <SavedFilters filters={filters} />
            <input type="hidden" name="entry" value={item.id} />
            <Field label="Feedback">
              <textarea name="feedback" rows={3} required maxLength={1000} />
            </Field>
            <div className="form-actions">
              <Submit secondary>Add note</Submit>
            </div>
          </form>
        </details>
      )}
    </DetailSheet>
  );
}

export async function TimeTracker({
  ctx,
  query = {},
}: {
  ctx: Context;
  query?: TimeQuery;
}) {
  const wid = ctx.workspace.id;
  const filters = timeFilters(query, ctx.role);
  const canLog =
    ctx.accessLevel !== "view" && !readOnlyRoles.includes(ctx.role);
  const canReview = ["owner", "md", "head"].includes(ctx.role);
  const path = workspaceViewPath(wid, "time");
  const today = portalWallTime(new Date()).day;
  const isFortnight = filters.period === "2w" && filters.scope === "review";
  const message =
    typeof query.timeNotice === "string" &&
    Object.hasOwn(notices, query.timeNotice)
      ? notices[query.timeNotice]
      : null;
  const logArgs = {
    wid,
    period_code: filters.period,
    scope_code: filters.scope,
    kind_filter: filters.kind,
    status_filter: filters.status,
    page_number: filters.page,
  };
  const dashboardRequest = readTimeLog(
    () => ctx.db.rpc("time_log", logArgs),
    () =>
      ctx.db.rpc("time_insights", {
        ...logArgs,
        start_date: null,
        end_date: null,
        person_id: null,
        account_filter: null,
      }),
  );
  const [activeResult, loadedTasks, options] = await Promise.all([
    canLog ? ctx.db
      .from("time_entries")
      .select("id,workspace_id,task_id,note,state,elapsed_seconds,resumed_at")
      .eq("user_id", ctx.user)
      .in("state", ["running", "paused"])
      .maybeSingle() : null,
    canLog && ctx.features.includes("tasks") ? timeTaskChoices(ctx).catch(() => null) : [],
    canLog ? ctx.db.rpc("time_account_options", { wid }) : null,
  ]);
  const parsedAccounts = options && !options.error ? accountOptions.safeParse(options.data).data : undefined;
  const setupUnavailable = canLog && (loadedTasks === null || !parsedAccounts);
  const taskChoices = loadedTasks ?? [];
  const accounts = parsedAccounts ?? { required: false, accounts: [] };
  const current = activeResult?.data;
  const active =
    current?.workspace_id === wid &&
    (current.state === "running" || current.state === "paused")
      ? { ...current, state: current.state as "running" | "paused" }
      : null;
  const elsewhere =
    current && current.workspace_id !== wid ? current.workspace_id : null;
  const canStart =
    canLog && !setupUnavailable && (!accounts.required || accounts.accounts.length > 0);
  const canStartTimer = canStart && taskChoices.length>0;
  return (
    <>
      <PageHeading
        title="Time tracker"
        description="Log work and review submitted entries."
        action={
          canReview || canStart ? (
            <div className={styles.headingActions}>
              {canReview && (
                <Link
                  className={buttonVariants({ variant: "outline", size: "lg" })}
                  href={
                    isFortnight
                      ? path + "#time-log-title"
                      : path +
                        "?scope=review&period=2w&status=pending#time-log-title"
                  }
                >
                  {!isFortnight && <CalendarDays aria-hidden="true" />}
                  {isFortnight ? "Exit fortnight review" : "Fortnight review"}
                </Link>
              )}
              {canStart && (
                <DetailSheet
                  title="Add manual entry"
                  description="Choose a task or account and enter the start and end times."
                  label={
                    <>
                      <Plus aria-hidden="true" />
                      Add manual entry
                    </>
                  }
                  primary
                >
                  <ManualEntry
                    wid={wid}
                    rows={taskChoices}
                    filters={filters}
                    today={today}
                    accounts={accounts}
                  />
                </DetailSheet>
              )}
            </div>
          ) : undefined
        }
      />
      {message && (
        <div
          className={
            "notice " + (query.timeNotice === "saved" ? "success" : "warning")
          }
          role="status"
        >
          {message}
        </div>
      )}
      {elsewhere ? (
        <section className="panel" aria-label="Work timer">
          <div className="panel-header">
            <h2>Timer running in another workspace</h2>
            <Link
              className={buttonVariants({ variant: "outline", size: "lg" })}
              href={workspaceViewPath(elsewhere, "time")}
            >
              Open active timer
            </Link>
          </div>
        </section>
      ) : canLog && (activeResult?.error || (setupUnavailable && !active)) ? (
        <section className="panel" aria-label="Work timer">
          <Empty title="The work timer couldn’t load">
            Refresh this page to check for an active timer before you start another.
          </Empty>
        </section>
      ) : canLog && (active || canStartTimer) ? (
        <WorkTimer
          wid={wid}
          current={active}
          key={wid}
          taskNames={Object.fromEntries(
            taskChoices.map((task) => [task.id, task.title]),
          )}
        >
          {canStartTimer && <Fields rows={taskChoices} accounts={accounts} needsTask />}
        </WorkTimer>
      ) : canStart ? (
        <section className="panel">
          <Empty title="A task is required to start the timer">
            {taskOperators.includes(ctx.role) && ctx.features.includes("tasks") && ctx.features.includes("projects")
              ? <Link href={workspaceViewPath(wid,"tasks")+"?create=1#new-task"} className="quiet-link">Add a task</Link>
              : "Choose a task once it is available to you."}
          </Empty>
        </section>
      ) : (
        canLog && (
          <section className="panel">
            <Empty title="No assigned client accounts">
              Ask a workspace administrator to assign an account for time
              logging.
            </Empty>
          </section>
        )
      )}
      <Suspense
        key={JSON.stringify(filters)}
        fallback={
          <section className="panel history" aria-busy="true">
            <header className="panel-header">
              <div>
                <h2>Time log</h2>
                <p role="status">Loading entries…</p>
              </div>
            </header>
          </section>
        }
      >
        <TimeLog
          ctx={ctx}
          filters={filters}
          dashboardRequest={dashboardRequest}
          taskChoices={taskChoices}
          accounts={accounts}
          today={today}
          canLog={canLog}
          canReview={canReview}
          isFortnight={isFortnight}
        />
      </Suspense>
    </>
  );
}

async function TimeLog({
  ctx,
  filters,
  dashboardRequest,
  taskChoices,
  accounts,
  today,
  canLog,
  canReview,
  isFortnight,
}: {
  ctx: Context;
  filters: Filters;
  dashboardRequest: ReturnType<typeof readTimeLog>;
  taskChoices: TaskChoice[];
  accounts: AccountOptions;
  today: string;
  canLog: boolean;
  canReview: boolean;
  isFortnight: boolean;
}) {
  const wid = ctx.workspace.id;
  const path = workspaceViewPath(wid, "time");
  function pageLink(page: number) {
    return (
      path +
      "?" +
      new URLSearchParams({
        scope: filters.scope,
        period: filters.period,
        kind: filters.kind,
        status: filters.status,
        page: String(page),
      }) +
      "#time-log-title"
    );
  }
  const result = await dashboardRequest;
  const parsed = timeDashboard.safeParse(result.data);
  if (result.error || !parsed.success) {
    console.error("Time log read failed", {
      code: result.error?.code ?? "invalid_payload",
    });
    return (
      <section className="panel history" id="time-log-title">
        <Empty title="Time log unavailable">
          You can still use the timer. Reload the page to retry the time log.
        </Empty>
      </section>
    );
  }
  const dashboard = parsed.data;
  const rows =
    ctx.accessLevel === "view"
      ? dashboard.rows.map((row) => ({ ...row, canReview: false }))
      : dashboard.rows;
  const count = dashboard.summary?.entries ?? 0;
  const bulk = rows.some((item) => item.canReview && item.status === "pending");
  const table = (
    <div
      className={styles.scrollTable}
      role="region"
      aria-label="Time entries"
      tabIndex={0}
    >
      <table>
        <thead>
          <tr>
            {bulk && (
              <th className={styles.selectionCell} scope="col">
                <span className="sr-only">Select for approval</span>
              </th>
            )}
            <th scope="col">Work</th>
            <th className={styles.fromTablet} scope="col">
              Time
            </th>
            <th
              className={styles.fromTablet + " " + styles.numeric}
              scope="col"
            >
              Duration
            </th>
            <th className={styles.end} scope="col">
              Review
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((item) => (
            <tr key={item.id}>
              {bulk && (
                <td className={styles.selectionCell}>
                  {item.canReview && item.status === "pending" && (
                    <input
                      form="time-bulk"
                      type="checkbox"
                      name="entries"
                      value={item.id}
                      aria-label={"Select " + item.title + " for approval"}
                    />
                  )}
                </td>
              )}
              <th scope="row" dir="auto">
                {item.title}
                {item.accountName && <small>{item.accountName}</small>}
                <small className={styles.onMobile}>
                  {portalWallTime(item.startedAt).day} ·{" "}
                  {compactDuration(item.seconds)}
                </small>
              </th>
              <td className={styles.fromTablet}>
                {timeRange(item)}
                <br />
                <small>
                  {kinds[item.kind]} ·{" "}
                  {item.mine ? "You" : (item.person ?? "Workspace member")}
                </small>
              </td>
              <td className={styles.fromTablet + " " + styles.numeric}>
                {compactDuration(item.seconds)}
                <br />
                <small>
                  {item.source === "legacy"
                    ? "Earlier entry"
                    : item.source === "manual"
                      ? "Manual"
                      : "Timer"}
                  {item.edited && item.source !== "manual" ? " · Edited" : ""}
                </small>
              </td>
              <td className={styles.end}>
                <div className={styles.rowActions}>
                  <span
                    className={
                      "badge " +
                      (item.status === "approved" ? "badge-green" : "")
                    }
                  >
                    {reviewStates[item.status]}
                  </span>
                  {item.rating && <StarRating rating={item.rating} />}
                  <EntryDetails
                    wid={wid}
                    item={item}
                    filters={filters}
                    today={today}
                    accounts={accounts}
                    taskChoices={taskChoices}
                    canLog={canLog}
                    canNote={
                      ctx.accessLevel !== "view" &&
                      (item.canReview ||
                        (item.mine && canLog) ||
                        ctx.role === "owner" ||
                        ctx.role === "md")
                    }
                  />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <section
      className={`panel history ${styles.directory} ${styles.timeLog}`}
      aria-labelledby="time-log-title"
    >
      <header className={styles.logHeader}>
        <div>
          <h2 id="time-log-title">
            {isFortnight ? "Fortnight review" : "Time log"}
          </h2>
          {isFortnight && (
            <p className={styles.periodNote}>
              Review time entries from the start of last workweek until today.
            </p>
          )}
        </div>
        <dl className={styles.logStats}>
          <div>
            <dt>Entries</dt>
            <dd>{count.toLocaleString("en")}</dd>
          </div>
          <div>
            <dt>Logged</dt>
            <dd>{compactDuration(dashboard.summary?.seconds ?? 0)}</dd>
          </div>
          <div>
            <dt>Approved</dt>
            <dd>{compactDuration(dashboard.summary?.approvedSeconds ?? 0)}</dd>
          </div>
          {dashboard.capacityHours !== null &&
            filters.kind === "all" &&
            filters.status === "all" && (
              <div>
                <dt>Workday capacity</dt>
                <dd>{dashboard.capacityHours} h</dd>
              </div>
            )}
        </dl>
      </header>
      <form
        method="get"
        action={path + "#time-log-title"}
        className={styles.timeFilters}
        aria-label="Filter time entries"
      >
        {canReview && <FormSelect label="Entry scope" name="scope" defaultValue={filters.scope}
          options={Object.entries(scopes).map(([value,label])=>({value,label}))}/>}
        <FormSelect label="Period" name="period" defaultValue={filters.period}
          options={Object.entries(periods).map(([value,label])=>({value,label}))}/>
        <FormSelect label="Type" name="kind" defaultValue={filters.kind}
          options={[{value:"all",label:"All work types"}, ...Object.entries(kinds).map(([value,label])=>({value,label}))]}/>
        <FormSelect label="Review status" name="status" defaultValue={filters.status}
          options={[{value:"all",label:"All statuses"}, ...Object.entries(reviewStates).map(([value,label])=>({value,label}))]}/>
        <Button type="submit" variant="outline" size="lg">
          Apply filters
        </Button>
      </form>
      {bulk ? (
        <TimeBulkReview
          key={
            pageLink(filters.page) +
            rows.map((item) => item.id + item.status).join()
          }
          action={timeAction.bind(null, wid, "bulk")}
          formFields={<SavedFilters filters={filters} />}
        >
          {table}
        </TimeBulkReview>
      ) : dashboard.rows.length ? (
        table
      ) : (
        <Empty title="No matching time entries">
          Try another period or review status.
        </Empty>
      )}
      <Pagination
        label="Time log pages"
        page={filters.page}
        total={count}
        size={25}
        href={pageLink}
      />
    </section>
  );
}
