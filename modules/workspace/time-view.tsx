import { BulkBar, type BulkAction } from '@/components/bulk-actions'
import { bulkLoading, DataTable, TablePanel, type Column } from '@/components/data-table'
import { LoadFailure } from '@/components/load-failure'
import { tableState, type TableState } from '@/lib/table-state'
import directoryStyles from './directory.module.css'
import type { TimeCapabilities } from '@/lib/access-contracts'
import { ReportsTo } from './reporting-lines'
import { LoggedTime } from './logged-time-value'
import { LoggedTimeControl } from './logged-time-control'
import { loggedUnit } from './logged-time'
import { formatPortalDate, formatPortalTime, portalWallTime } from '@/lib/portal-time'
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { CalendarDays, Clock3, Plus } from "lucide-react";
import { Empty, Field } from "@/components/fields";
import { PageHeading } from "@/components/page-heading";
import { Submit } from "@/components/submit";
import { StarRating, StarRatingInput } from "@/components/star-rating";
import { buttonVariants } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker";
import { FormSelect } from "@/components/ui/filter-select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { addsTasks } from "./contracts";
import { clientChoices } from "./client-data";
import { taskChoicePage, timeTaskChoices } from "./data";
import { requireWorkspace } from "./session";
import { changeRecords } from "./bulk-changes";
import { approveTimeEntries, deleteTimeLogEntry, timeAction } from "./time-actions";
import { readTimeLog } from "./time-log";
import { durationBounds, durationQueryParams } from './duration-filter';
import { pageNumber } from '@/lib/page-size';
import { durationReportParams, loadDurationReport, timeTable } from './duration-reports';
import { TaskTimeReport } from './task-time-report';
import { TimeExport, TimeReportControls, TimeSummary } from './time-report-controls';
import { Pagination } from "@/components/pagination";
import { accountOptions, clientTimePages, kinds, reviewStates, timeDashboard, timeFilters, canViewTeamTime, timeCapabilities, type AccountOptions, type TimeEntry, type TimeQuery } from "./time-management";
import { compactDuration } from "./duration-filter";
import { workspaceViewPath } from "./navigation";
import { DetailSheet } from "./detail-sheet";
import { RecordRemovalDialog } from "./record-controls";
import { WorkingHours } from "./working-hours";
import { WorkTimer } from "./work-timer";
import { TimeDestinationFields, type TimeTaskOption } from "./time-destination-fields";
import styles from "./operations.module.css";

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
type Filters = ReturnType<typeof timeFilters> & { sort:string; display:ReturnType<typeof loggedUnit>; durationParams?:Record<string,string> };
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
  account: "Choose a client assigned to you.",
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
      {entry && first?.day !== last?.day && <small className="col-span-full">
        This entry ended on {formatPortalTime(entry.endedAt)}. Its hours ({compactDuration(entry.seconds)}) stay the same if you leave the date and times as they are. If you change them, enter the start and end of one day.
      </small>}
      <DatePickerField label="Date" name="date" max={today} defaultValue={first?.day ?? today} required />
      <Field label="Start time">
        <Input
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
        <Input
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
              <Textarea name="feedback" rows={3} required maxLength={1000} />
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

function EntryDay({item}: {item: TimeEntry}) {
  return <time dateTime={item.startedAt}>{formatPortalDate(item.startedAt)}</time>;
}

function entryHours(item: TimeEntry) {
  const start = portalWallTime(item.startedAt);
  const end = portalWallTime(item.endedAt);
  return start.time + " – " + (start.day === end.day ? "" : formatPortalDate(item.endedAt) + ", ") + end.time;
}

const recorded = (item: TimeEntry) => (item.source === "legacy" ? "Earlier entry" : item.source === "manual" ? "Manual" : "Timer")
  + (item.edited && item.source !== "manual" ? ", edited" : "");

function EntryReview({item}: {item: TimeEntry}) {
  return <div className={styles.entryReview}>
    <span className={"badge " + (item.status === "approved" ? "badge-green" : "")}>{reviewStates[item.status]}</span>
    {item.rating && <StarRating rating={item.rating}/>}
  </div>;
}

function EntryDetails({
  wid,
  item,
  tasksPath,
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
  tasksPath: string | null;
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
      title={item.title}
      description="Time entry details"
      label={item.canReview ? "Review" : "Details"}
      triggerSize="default"
      accessibleLabel={
        (item.canReview ? "Review entry for " : "Entry details for ") +
        item.title
      }
    >
      <section className={styles.sheetSection}>
        <div className={styles.entryTotal}><strong>{compactDuration(item.seconds)}</strong><EntryReview item={item}/></div>
        <dl className={directoryStyles.facts}>
          <div><dt>Date</dt><dd><EntryDay item={item}/></dd></div>
          <div><dt>Hours</dt><dd>{entryHours(item)}</dd></div>
          <div><dt>Logged by</dt><dd><bdi>{item.mine ? "You" : (item.person ?? "Workspace member")}</bdi></dd></div>
          <div><dt>Work type</dt><dd>{kinds[item.kind]}</dd></div>
          {item.taskTitle && <div><dt>Task</dt><dd>{tasksPath && item.taskId
            ? <Link className="quiet-link" href={tasksPath + "?task=" + item.taskId}><bdi>{item.taskTitle}</bdi></Link> : <bdi>{item.taskTitle}</bdi>}</dd></div>}
          {item.accountName && <div><dt>Client</dt><dd><bdi>{item.accountName}</bdi></dd></div>}
          <div><dt>Entry method</dt><dd>{recorded(item)}</dd></div>
        </dl>
      </section>
      {item.canReview && (
        <ReviewControls wid={wid} item={item} filters={filters} />
      )}
      {item.notes.length > 0 && (
        <section className={styles.sheetSection}>
          <h3>Recent notes</h3>
          <ul className={styles.recentNotes}>
            {item.notes.map((note) => (
              <li key={note.id}>
                <span dir="auto">{note.body}</span>
                <small>{note.person ?? "Workspace member"} · <time dateTime={note.at}>{formatPortalTime(note.at)}</time></small>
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
              <Textarea name="feedback" rows={3} required maxLength={1000} />
            </Field>
            <div className="form-actions">
              <Submit secondary>Add note</Submit>
            </div>
          </form>
        </details>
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
    </DetailSheet>
  );
}

type LogArgs = { wid:string; period_code:string; scope_code:string; kind_filter:string; status_filter:string };
async function clientTime(ctx: Context, args: LogArgs, client: string, page: number, size: number) {
  const {pages, skip} = clientTimePages(page, size);
  const parts = await Promise.all(pages.map((page_number) => ctx.db.rpc("time_insights", {
    ...args, page_number, start_date: null, end_date: null, person_id: null, account_filter: client,
  })));
  const error = parts.find((part) => part.error)?.error;
  if (error) return {data: null, error};
  const read = timeDashboard.array().safeParse(parts.map((part) => part.data)).data;
  if (!read) return {data: null, error: {code: "shape"}};
  return {data: {...read[0], rows: read.flatMap(({rows}) => rows).slice(skip, skip + size)}, error: null};
}

export async function TimeTracker({
  ctx,
  query = {},
}: {
  ctx: Context;
  query?: TimeQuery;
}) {
  const wid = ctx.workspace.id;
  const eligible = ctx.sectionLevels.time !== "view" && !!ctx.membershipRole && !["md","viewer"].includes(ctx.membershipRole);
  const canReview = canViewTeamTime(ctx.role);
  const path = workspaceViewPath(wid, "time");
  if (query.report==='tasks' && ctx.features.includes('tasks')) return <TaskTimeReport ctx={ctx} query={query}/>;
  const {client} = timeFilters(query,ctx.role);
  // The time of one client comes newest first and cannot be filtered by duration.
  const logQuery: TimeQuery = {...query,report:undefined,...(client ? {sort:undefined,duration:"any",unit:undefined} : {})};
  const everyone = timeTable(ctx,logQuery);
  const table = client ? tableState(everyone.path,logQuery,{hash:"#time-log-title",filters:{...everyone.params,client},keep:everyone.kept}) : everyone;
  const filters = { ...timeFilters(query,ctx.role),sort:table.sort,display:loggedUnit(query.display),durationParams:client ? {} : durationQueryParams(query) };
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
  const durationRequest = client ? null : loadDurationReport(ctx,logQuery);
  const dashboardRequest = client ? clientTime(ctx,logArgs,client,table.page,table.size) : !duration.valid || !durationRequest ? Promise.resolve({data:null,error:{code:'invalid_duration'}})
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
  // Everything below the first answers is requested now, so the page does not load in steps.
  const reportsTo = ReportsTo({ctx});
  const hours = WorkingHours({ctx,query,today});
  const people = filters.scope === "mine" ? null : Promise.resolve(ctx.db.rpc("workspace_people", { wid }));
  const [activeResult, loadedTasks, options, savedTimers, capabilities, clients] = await Promise.all([
    eligible ? ctx.db
      .from("time_entries")
      .select("id,task_id,note,state,elapsed_seconds,resumed_at,tasks(title)")
      .eq("user_id", ctx.user).eq("workspace_id", wid)
      .in("state", ["running", "paused"]).order("started_at").order("id") : null,
    eligible && ctx.features.includes("tasks") ? timeTaskChoices(ctx,pageNumber(query.taskPage)).catch(() => null) : undefined,
    eligible ? ctx.db.rpc("time_account_options", { wid }) : null,
    eligible ? ctx.db.from("time_entries").select("id,task_id,note,ended_at,elapsed_seconds,tasks(title)")
      .eq("workspace_id",wid).eq("user_id",ctx.user).eq("state","stopped").eq("entry_source","timer")
      .not("task_id","is",null).order("ended_at",{ascending:false}).order("id",{ascending:false}).limit(5) : null,
    ctx.db.rpc('workspace_time_capabilities',{wid}),
    clientChoices(ctx),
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
                  description="Choose a task or client and enter the start and end times."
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
        {reportsTo}
      </div>
      <div className={styles.timeStack}>
      {!access ? <p role="status" className="notice warning">Time changes are unavailable. {capabilities.error?.code==='42501'?'Ask a workspace administrator to check your access.':'Refresh to check your permissions again.'}</p>
        : !eligible ? <p className="text-sm text-muted-foreground">{!ctx.membershipRole ? 'Personal logging requires a workspace membership.' : 'Your access allows viewing time, without personal logging.'}</p>
        : !access.start ? <p role="status">Creating entries is restricted for your account.</p>
        : !parsedAccounts ? <p role="status" className="notice warning">Time destinations could not load. Refresh to try again.</p>
        : !canStart ? <p role="status">{addsTasks(ctx) ? 'Ask a manager to assign you a client, or add a task, before logging time.' : 'Ask a manager to assign you a client or a task before logging time.'}</p> : null}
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
            {addsTasks(ctx)
              ? <Link href={workspaceViewPath(wid,"tasks")+"?create=1#new-task"} className="quiet-link">Add a task</Link>
              : "Choose a task once it is available to you."}
          </Empty>
        </section>
      ) : null}
      {loadedTasks && loadedTasks.total > taskChoicePage && (
        <section className="panel" aria-labelledby="task-choices">
          <header className="panel-header">
            <div><h2 id="task-choices">Task choices</h2>
              <p>Choose which tasks appear in the timer and manual entry forms.</p>
            </div>
            <Pagination label="Task choices" page={loadedTasks.page} total={loadedTasks.total} size={taskChoicePage}
              href={n=>path+'?'+new URLSearchParams({
                ...durationReportParams(logQuery,ctx.role),...(client ? {client} : {}),taskPage:String(n),
              })+'#task-choices'}/>
          </header>
        </section>
      )}
      <TablePanel label={isFortnight ? "Fortnight review" : "Time log"}>
        <header className={styles.logHeader}>
          <div>
            <h2 id="time-log-title" tabIndex={-1}>{isFortnight ? "Fortnight review" : "Time log"}</h2>
            {isFortnight && <p className={styles.periodNote}>Review time entries from the start of last workweek until today.</p>}
          </div>
          <div className={styles.logTools}>
            <LoggedTimeControl/>
            {/* The task report and the export know no client, so they would show everybody's time. */}
            {!client && ctx.features.includes('tasks') && <Link prefetch={false} className={buttonVariants({variant:'outline'})}
              href={path+'?'+new URLSearchParams({...durationReportParams(logQuery,ctx.role),report:'tasks',page:'1'})+'#time-log-title'}>View task time</Link>}
            {!client && <TimeExport path={path} role={ctx.role} query={logQuery}/>}
          </div>
        </header>
        <TimeReportControls table={table} role={ctx.role} query={logQuery} clients={clients}/>
        <Suspense key={table.href({page:String(table.page)})} fallback={<DataTable label="Time entries" table={table} columns={columnsFor(filters)} bulk={canReview || canLog ? bulkLoading : undefined}/>}>
          <TimeLog ctx={ctx} table={table} filters={filters} dashboardRequest={dashboardRequest} people={people} taskChoices={taskChoices}
            accounts={accounts} today={today} access={access} canLog={canLog}/>
        </Suspense>
      </TablePanel>
      <Suspense fallback={<p role="status" id="working-hours">Loading working hours…</p>}>
        {hours}
      </Suspense>
      {canLog && <details className="panel create-panel">
        <summary><Clock3 size={17} aria-hidden="true"/>Recently saved task timers</summary>
        <p className="px-4 pb-3 text-sm text-muted-foreground">Your last five task timers, across all dates.</p>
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
      </details>}
      </div>
    </>
  );
}

type EntryRow = TimeEntry & {logged:ReactNode;details:ReactNode};
const entryColumns: Column<EntryRow>[] = [
  {label:'Work',className:styles.entryWork,cell:item=><><bdi>{item.title}</bdi>
    <small>{[(item.kind!=='task' || !item.taskTitle) && kinds[item.kind],item.taskTitle!==item.title && item.taskTitle,item.accountName].filter(Boolean).map((part,index)=>
      <span key={index}><bdi>{part}</bdi></span>)}</small></>},
  {label:'Logged by',cell:item=><bdi>{item.mine ? 'You' : (item.person ?? 'Workspace member')}</bdi>},
  {label:'Date',sort:'started',className:styles.entryDate,cell:item=><><EntryDay item={item}/><small>{entryHours(item)}</small></>},
  {label:'Duration',sort:'seconds',cell:item=><>{item.logged}<small>{recorded(item)}</small></>},
  {label:'Review',sort:'status',cell:item=><EntryReview item={item}/>},
  {label:'Details',corner:true,cell:item=><div className={directoryStyles.actions}>{item.details}</div>},
];

// One client's time has a fixed order, so its headings are plain text.
const columnsFor = ({client}: Filters) => client ? entryColumns.map((column) => ({...column,sort:undefined})) : entryColumns;

async function TimeLog({ctx,table,filters,dashboardRequest,people:peopleRequest,taskChoices,accounts,today,access,canLog}: {
  ctx: Context;
  table: TableState;
  filters: Filters;
  dashboardRequest: ReturnType<typeof readTimeLog>;
  people: Promise<{data: {email: string | null; display_name: string | null}[] | null}> | null;
  taskChoices: TaskChoice[];
  accounts: AccountOptions;
  today: string;
  access:TimeCapabilities|null;
  canLog: boolean;
}) {
  const wid = ctx.workspace.id;
  // The log names people by email. The people list has the names this person may see.
  const [result, people] = await Promise.all([dashboardRequest, peopleRequest]);
  const names = new Map(people?.data?.map((person) => [person.email, person.display_name]));
  const named = (email: string | null) => (email && names.get(email)) || email;
  const dashboard = result.error ? undefined : timeDashboard.safeParse(result.data).data;
  const canReview = access?.review && ctx.sectionLevels.time !== "view";
  const tasksPath = ctx.features.includes("tasks") ? workspaceViewPath(wid, "tasks") : null;
  const rows = (dashboard?.rows ?? []).map((row): EntryRow => {
    const item = { ...row, person: named(row.person), notes: row.notes.map((note) => ({ ...note, person: named(note.person) })),
      canReview: !!canReview && row.canReview };
    return {...item,logged:<LoggedTime seconds={item.seconds} unit={filters.display}/>,
      details:<EntryDetails wid={wid} item={item} tasksPath={tasksPath} filters={filters} today={today} accounts={accounts} taskChoices={taskChoices}
        canLog={canLog} canRemove={access?.remove===true}
        canNote={access?.note===true && ctx.sectionLevels.time!=="view"
          && (item.canReview || (item.mine && canLog) || ctx.role==="owner" || ctx.role==="md")}/>};
  });
  const approvable = (item: EntryRow) => item.canReview && item.status === "pending";
  const removable = (item: EntryRow) => access?.remove === true && canLog && item.mine && item.status !== "approved";
  const actions: BulkAction[] = [
    ...(rows.some(approvable) ? [{label:"Approve",done:"approved",run:approveTimeEntries.bind(null, wid),
      options:[5,4,3,2,1].map((stars) => ({value:String(stars),label:stars === 1 ? "1 star" : stars + " stars"}))}] : []),
    ...(rows.some(removable) ? [{label:"Delete",done:"deleted",run:changeRecords.bind(null, wid, "deleteTime"),
      confirm:"They will be removed from the time log and its totals."}] : []),
  ];
  return <>
    {dashboard?.summary && <TimeSummary summary={dashboard.summary} display={filters.display}/>}
    <DataTable label="Time entries" table={table} columns={columnsFor(filters)} rows={rows} total={dashboard?.summary?.entries ?? 0}
      bulk={{noun:"entry",rows:rows.filter((item) => approvable(item) || removable(item)).map(({id,title}) => ({id,name:title})),bar:<BulkBar actions={actions}/>}}
      failure={result.error?.code==="invalid_duration" ? <p role="alert">Enter valid durations in whole seconds and place the smaller value first.</p>
        : !dashboard && <LoadFailure what="Time log" from="Time log" error={result.error}/>}
      empty={<Empty title="No matching time entries">Try another duration, period or review status.</Empty>}/>
  </>;
}
