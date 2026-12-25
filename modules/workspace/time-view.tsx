import type { TimeCapabilities } from '@/lib/access-contracts'
import { ReportsTo } from './reporting-lines'
import { LoggedTime } from './logged-time-value'
import { LoggedTimeControl } from './logged-time-control'
import { loggedUnit } from './logged-time'
import { formatPortalTime, portalWallTime } from '@/lib/portal-time'
import Link from "next/link";
import { Suspense } from "react";
import { CalendarDays, Plus } from "lucide-react";
import { Empty, Field } from "@/components/fields";
import { PageHeading } from "@/components/page-heading";
import { Submit } from "@/components/submit";
import { StarRating, StarRatingInput } from "@/components/star-rating";
import { buttonVariants } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker";
import { FormSelect } from "@/components/ui/filter-select";
import { Input } from "@/components/ui/input";
import { taskOperators } from "./contracts";
import { timeTaskChoices } from "./data";
import { requireWorkspace } from "./session";
import { deleteTimeLogEntry, timeAction } from "./time-actions";
import { readTimeLog } from "./time-log";
import { durationBounds, durationQueryParams } from './duration-filter';
import { durationReportParams, loadDurationReport } from './duration-reports';
import { TaskTimeReport } from './task-time-report';
import { TimeReportControls, TimeSummary } from './time-report-controls';
import { Pagination } from "@/components/pagination";
import {
  accountOptions,
  compactDuration,
  kinds,
  reviewStates,
  timeDashboard,
  timeFilters,
  canReviewTeamTime,
  timeCapabilities,
  type AccountOptions,
  type TimeEntry,
  type TimeQuery,
} from "./time-management";
import { workspaceViewPath } from "./navigation";
import { DetailSheet } from "./detail-sheet";
import { RecordRemovalDialog } from "./record-controls";
import { WorkingHours } from "./working-hours";
import { TimeBulkReview } from "./time-bulk-review";
import { WorkTimer } from "./work-timer";
import { TimeDestinationFields, type TimeTaskOption } from "./time-destination-fields";
import styles from "./operations.module.css";

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
type Filters = ReturnType<typeof timeFilters> & { display:ReturnType<typeof loggedUnit>; durationParams?:Record<string,string> };
type TaskChoice = TimeTaskOption;
const notices: Record<string, string> = {
  saved: "Saved.",
  overlap: "Saved. This time overlaps another entry in your log.",
  invalid: "Check the form fields and try again.",
  window:
    "Enter a description or choose a task. Use a single calendar day, up to 16 hours, ending in the past. At a clock change, choose unambiguous times.",
  active: "A timer is already active for this task.",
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
}: {
  rows: TaskChoice[];
  entry?: TimeEntry;
  accounts?: AccountOptions;
}) {
  return (
    <>
      <TimeDestinationFields tasks={rows} entry={entry} accounts={accounts}/>
      <FormSelect label="Work type" name="kind" defaultValue={entry?.kind ?? "task"}
        options={Object.entries(kinds).map(([value,label])=>({value,label}))}/>
      <Field label="Work note">
        <Input maxLength={300} name="note" defaultValue={entry?.note} />
      </Field>
    </>
  );
}

function SavedFilters({ filters }: { filters: Filters }) {
  const { durationParams, ...base } = filters
  return (
    <>
      {Object.entries({...base,...durationParams}).map(([key, value]) => (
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
      <DatePickerField label="Date" name="date" max={today} defaultValue={first?.day ?? today} required />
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
  canRemove,
  canNote,
}: {
  wid: string;
  item: TimeEntry;
  filters: Filters;
  today: string;
  accounts: AccountOptions;
  taskChoices: TaskChoice[];
  canLog: boolean;
  canRemove: boolean;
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
      {item.mine && item.status !== "approved" && <>
        {canLog && <details className={styles.sheetSection}>
          <summary>Edit entry</summary>
          <ManualEntry wid={wid} rows={taskChoices} entry={item} filters={filters} today={today} accounts={accounts}/>
        </details>}
        {canRemove && <div className={styles.sheetSection}>
          <RecordRemovalDialog label="Delete time entry" accessibleLabel={'Delete time entry for '+item.title} pendingLabel="Deleting…"
            description={<>Delete the time logged for <strong>{item.title}</strong>? This entry will be removed from the time log and its totals.</>}
            action={deleteTimeLogEntry.bind(null,wid,item.id)}/>
        </div>}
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
  const filters = { ...timeFilters(query,ctx.role),display:loggedUnit(query.display),durationParams:durationQueryParams(query) };
  const eligible = ctx.sectionLevels.time !== "view" && !!ctx.membershipRole && !["md","viewer"].includes(ctx.membershipRole);
  const canReview = canReviewTeamTime(ctx.role);
  const path = workspaceViewPath(wid, "time");
  if (query.report==='tasks' && ctx.features.includes('tasks')) return <TaskTimeReport ctx={ctx} path={path} query={query}/>;
  const logQuery = {...query,report:undefined};
  const duration = durationBounds(logQuery);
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
  const durationRequest = loadDurationReport(ctx,logQuery);
  const dashboardRequest = !duration.valid || !durationRequest ? Promise.resolve({data:null,error:{code:'invalid_duration'}})
    : duration.min!==null || duration.max!==null ? Promise.resolve(durationRequest)
    : readTimeLog(
    () => durationRequest,
    () => readTimeLog(() => ctx.db.rpc("time_log", logArgs),
    () =>
      ctx.db.rpc("time_insights", {
        ...logArgs,
        start_date: null,
        end_date: null,
        person_id: null,
        account_filter: null,
      })),
  );
  const [activeResult, loadedTasks, options, savedTimers, capabilities] = await Promise.all([
    eligible ? ctx.db
      .from("time_entries")
      .select("id,task_id,note,state,elapsed_seconds,resumed_at,tasks(title)")
      .eq("user_id", ctx.user).eq("workspace_id", wid)
      .in("state", ["running", "paused"]).order("started_at").order("id") : null,
    eligible && ctx.features.includes("tasks") ? timeTaskChoices(ctx,query.taskPage).catch(() => null) : undefined,
    eligible ? ctx.db.rpc("time_account_options", { wid }) : null,
    eligible ? ctx.db.from("time_entries").select("id,task_id,note,ended_at,elapsed_seconds,tasks(title)")
      .eq("workspace_id",wid).eq("user_id",ctx.user).eq("state","stopped").eq("entry_source","timer")
      .not("task_id","is",null).order("ended_at",{ascending:false}).order("id",{ascending:false}).limit(5) : null,
    ctx.db.rpc('workspace_time_capabilities',{wid}),
  ]);
  const access = timeCapabilities(capabilities,eligible,canReview,ctx.sectionLevels.time!=="view")
  const canLog = eligible && access?.update===true
  const parsedAccounts = options && !options.error ? accountOptions.safeParse(options.data).data : undefined;
  const setupUnavailable = loadedTasks === null;
  const taskChoices = loadedTasks?.rows ?? [];
  const accounts = parsedAccounts ?? { required: false, accounts: [] };
  const active = (activeResult?.data ?? []).flatMap(timer =>
    timer.state === "running" || timer.state === "paused"
      ? [{ ...timer, state: timer.state === "running" ? "running" as const : "paused" as const, title: timer.tasks?.title }]
      : []
  );
  const canStart =
    canLog && access?.start && !!parsedAccounts && (!accounts.required || accounts.accounts.length > 0 || taskChoices.length > 0);
  const canStartTimer = canLog && access?.start && !setupUnavailable && taskChoices.length > 0;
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
      <div className={styles.timeNav}>
        <nav aria-label="Time reports">
          <a href="#time-log-title">{isFortnight ? "Fortnight review" : "Time log"}</a>
          <a href="#working-hours">Working hours</a>
        </nav>
        <ReportsTo ctx={ctx}/>
      </div>
      <div className={styles.timeStack}>
      {!access ? <p role="status" className="notice warning">Time changes are unavailable. {capabilities.error?.code==='42501'?'Ask a workspace administrator to check your access.':'Refresh to check your permissions again.'}</p>
        : !eligible ? <p className="text-sm text-muted-foreground">{!ctx.membershipRole ? 'Personal logging requires a workspace membership.' : 'Your access allows viewing time, without personal logging.'}</p>
        : !access.start ? <p role="status">Creating entries is restricted for your account.</p>
        : !parsedAccounts ? <p role="status" className="notice warning">Time destinations could not load. Refresh to try again.</p>
        : !canStart ? <p role="status">Ask a manager to assign you a client account or a task before logging time.</p> : null}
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
      {canLog && (activeResult?.error || (setupUnavailable && active.length === 0)) ? (
        <section className="panel" aria-label="Work timer">
          <Empty title="The work timer couldn’t load">
            Refresh this page to check for an active timer before you start another.
          </Empty>
        </section>
      ) : canLog && (active.length > 0 || canStartTimer) ? (
        <WorkTimer
          wid={wid}
          current={active}
          key={wid+ctx.user}
        >
          {canStartTimer && <Fields key={loadedTasks?.page} rows={taskChoices} />}
        </WorkTimer>
      ) : canLog && access?.start ? (
        <section className="panel">
          <Empty title="A task is required to start the timer">
            {taskOperators.includes(ctx.role) && ctx.features.includes("tasks") && (ctx.features.includes("projects") || ctx.features.includes("accounts"))
              ? <Link href={workspaceViewPath(wid,"tasks")+"?create=1#new-task"} className="quiet-link">Add a task</Link>
              : "Choose a task once it is available to you."}
          </Empty>
        </section>
      ) : null}
      {loadedTasks && (loadedTasks.page > 1 || loadedTasks.hasNext) && (
        <section className="panel" aria-labelledby="task-choices">
          <header className="panel-header">
            <div><h2 id="task-choices">Task choices</h2>
              <p>Choose which tasks appear in the timer and manual entry forms.</p>
            </div>
            <Pagination label="Task choices" page={loadedTasks.page} hasNext={loadedTasks.hasNext}
              href={n=>path+'?'+new URLSearchParams({
                ...durationReportParams(logQuery,ctx.role),taskPage:String(n),
              })+'#task-choices'}/>
          </header>
        </section>
      )}
      <Suspense
        key={JSON.stringify(filters)}
        fallback={
          <section className={"panel "+styles.pendingLog} aria-busy="true" id="time-log-title">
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
          access={access}
          canLog={canLog}
          query={logQuery}
          isFortnight={isFortnight}
        />
      </Suspense>
      {canLog && <section className={styles.recentTimers}>
        <h2 className="px-4 py-3 text-sm font-semibold">Recently saved task timers</h2>
        <p className="px-4 pb-3 text-xs text-muted-foreground">Your last five task timers, across all dates.</p>
        {savedTimers?.error ? <Empty title="Saved timers could not load">Reload the page to check your saved timers.</Empty>
          : savedTimers?.data?.length ? <ul className={styles.activeTimers}>
            {savedTimers.data.map(timer=><li key={timer.id}>
              <div className="min-w-0"><strong className="block wrap-anywhere"><bdi>{timer.tasks?.title ?? 'Linked task'}</bdi></strong>
                {timer.note && <small dir="auto" className="block text-muted-foreground wrap-anywhere">{timer.note}</small>}
              </div>
              <strong className="tabular-nums">{compactDuration(timer.elapsed_seconds)}</strong>
              {timer.ended_at && <time dateTime={timer.ended_at}>{formatPortalTime(timer.ended_at)}</time>}
            </li>)}
          </ul> : <Empty title="No saved task timers yet">Select a task and use Stop and save to log your time.</Empty>}
      </section>}
      <Suspense fallback={<p role="status" id="working-hours">Loading working hours…</p>}>
        <WorkingHours ctx={ctx} query={query} today={today}/>
      </Suspense>
      </div>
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
  access,
  canLog,
  query,
  isFortnight,
}: {
  ctx: Context;
  filters: Filters;
  dashboardRequest: ReturnType<typeof readTimeLog>;
  taskChoices: TaskChoice[];
  accounts: AccountOptions;
  today: string;
  access:TimeCapabilities|null;
  canLog: boolean;
  query: TimeQuery;
  isFortnight: boolean;
}) {
  const wid = ctx.workspace.id;
  const {display}=filters;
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
        ...filters.durationParams,
        display,
      }) +
      "#time-log-title"
    );
  }
  const result = await dashboardRequest;
  const parsed = timeDashboard.safeParse(result.data);
  if (result.error || !parsed.success) {
    if (result.error?.code!=="invalid_duration") console.error("Time log read failed", {
      code: result.error?.code ?? "invalid_payload",
    });
    return (
      <section className="panel" id="time-log-title" tabIndex={-1}>
        <TimeReportControls path={path} role={ctx.role} query={query}/>
        {result.error?.code==="invalid_duration" ? <p role="alert">Enter valid durations in whole seconds and place the smaller value first.</p>
          : <Empty title="Time log unavailable">Reload the page to retry the time log.</Empty>}
      </section>
    );
  }
  const dashboard = parsed.data;
  const rows =
    !access?.review || ctx.sectionLevels.time === "view"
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
                {item.taskTitle && item.taskTitle!==item.title && <small>Task · <bdi>{item.taskTitle}</bdi></small>}
                {item.accountName && <small>{item.accountName}</small>}
                <small className={styles.onMobile}>
                  {portalWallTime(item.startedAt).day} ·{" "}
                  <LoggedTime seconds={item.seconds} unit={display}/>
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
                <LoggedTime seconds={item.seconds} unit={display}/>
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
                    canRemove={access?.remove===true}
                    canNote={
                      access?.note===true && ctx.sectionLevels.time !== "view" &&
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
      className={`panel ${styles.directory} ${styles.timeLog}`}
      aria-labelledby="time-log-title"
    >
      <header className={styles.logHeader}>
        <div>
          <h2 id="time-log-title" tabIndex={-1}>
            {isFortnight ? "Fortnight review" : "Time log"}
          </h2>
          {isFortnight && (
            <p className={styles.periodNote}>
              Review time entries from the start of last workweek until today.
            </p>
          )}
        </div>
        <div className={styles.logTools}>
          <LoggedTimeControl/>
          {ctx.features.includes('tasks') && <Link prefetch={false} className={buttonVariants({variant:'outline'})}
            href={path+'?'+new URLSearchParams({...durationReportParams(query,ctx.role),report:'tasks',page:'1'})+'#time-log-title'}>View task time</Link>}
        </div>
      </header>
      {dashboard.summary && <TimeSummary summary={dashboard.summary} display={display}/>}
      <TimeReportControls path={path} role={ctx.role} query={query}/>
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
          Try another duration, period or review status.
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
