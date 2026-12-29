"use client";

import { trendCurve } from "@/lib/trend-curve";
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { FormSelect } from "@/components/ui/filter-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ChartPeriod } from "./command-center-period";
import type { AnalyticsMember } from "./task-analytics";
import { mergeTaskChartTitles, TaskChartTooltip } from "./task-chart-tooltip";
import {
  TaskStatusLegend,
  taskChartStatuses,
  taskStatusSeries,
  type TaskChartStatus,
} from "./task-chart-statuses";
import styles from "./member-progress-chart.module.css";
import chartStyles from "./task-chart.module.css";

const colors = [
  "var(--primary)",
  "var(--task-chart-active)",
  "var(--task-chart-finished)",
  "#aa7eb8",
  "#ae884e",
  "#c87684",
  "#7b8fcc",
  "#879b5b",
];
const dashPatterns = [undefined, "6 3", "2 3", "8 3 2 3"];
const measures = ["created", "completed"] as const;
const measureOptions = {
  created: { label: "Created", color: "var(--primary)" },
  completed: {
    label: "Completed",
    color: "var(--task-chart-finished)",
    dash: "6 3",
  },
};
const views = {
  activity: {
    label: "Task activity",
    description: "Tasks created and completed in each interval",
  },
  team: {
    label: "Team total",
    description: "Running totals for created and completed tasks",
  },
  members: {
    label: "Compare members",
    description: "Running task totals by member",
  },
  statuses: {
    label: "By status",
    description: "Recorded task status changes in each interval",
  },
} as const;

type View = keyof typeof views;
type Measure = (typeof measures)[number];
type ProgressPoint = AnalyticsMember["progress"][number];
type Count = { total: number; added: number; titles?: string[] };
type Counts = Record<Measure, Count>;
type TimelinePoint = {
  day: string;
  label: string;
  team: Counts;
  members: Map<string, Counts>;
  statuses: Partial<Record<TaskChartStatus, Count>>;
};
type Series = { id: string; label: string; color: string; dash?: string };

const empty: Count = { total: 0, added: 0 };
const totals = (point?: ProgressPoint, previous?: ProgressPoint): Counts => ({
  created: {
    total: point?.created ?? previous?.created ?? 0,
    added: point ? point.created - (previous?.created ?? 0) : 0,
    titles: point?.createdTitles,
  },
  completed: {
    total: point?.total ?? previous?.total ?? 0,
    added: point ? point.total - (previous?.total ?? 0) : 0,
    titles: point?.completedTitles,
  },
});

function buildTimeline(
  members: AnalyticsMember[],
  period: ChartPeriod,
  statusPerson: string,
): TimelinePoint[] {
  const format = new Intl.DateTimeFormat("en", {
    timeZone: "UTC",
    month: "short",
    day: period === "year" ? undefined : "numeric",
  });
  const days = [
    ...new Set(
      members.flatMap((member) => member.progress.map((point) => point.day)),
    ),
  ].sort();
  const timeline: TimelinePoint[] = days.map((day) => ({
    day,
    label:
      period === "day"
        ? day.slice(11, 16)
        : format.format(new Date(day + "T12:00:00Z")),
    team: totals(),
    members: new Map(),
    statuses: {},
  }));

  for (const member of members) {
    const byDay = new Map(member.progress.map((point) => [point.day, point]));
    let previous: ProgressPoint | undefined;
    for (const row of timeline) {
      const point = byDay.get(row.day);
      const counts = totals(point, previous);
      row.members.set(member.id, counts);
      for (const measure of measures) {
        const team = row.team[measure];
        const count = counts[measure];
        team.total += count.total;
        team.added += count.added;
        if (count.titles?.length)
          team.titles = mergeTaskChartTitles(team.titles ?? [], count.titles);
      }
      if (point && (!statusPerson || statusPerson === member.id)) {
        for (const status of taskChartStatuses) {
          const added = point.statuses?.[status] ?? 0;
          if (!added) continue;
          const count = row.statuses[status] ?? { total: 0, added: 0 };
          count.added += added;
          count.titles = mergeTaskChartTitles(
            count.titles ?? [],
            point.statusTitles?.[status],
          );
          row.statuses[status] = count;
        }
      }
      previous = point ?? previous;
    }
  }
  return timeline;
}

export function MemberProgressChart({
  members,
  period,
}: {
  members: AnalyticsMember[];
  period: ChartPeriod;
}) {
  const [view, setView] = useState<View>("activity");
  const [statusPerson, setStatusPerson] = useState("");
  const [hidden, setHidden] = useState<TaskChartStatus[]>([]);
  const [measure, setMeasure] = useState<Measure>(() =>
    members.some((member) => (member.progress.at(-1)?.total ?? 0) > 0)
      ? "completed"
      : "created",
  );
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [focusedMember, setFocusedMember] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const membersData = useMemo(
    () =>
      [...members]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((member, index) => ({
          ...member,
          color: colors[index % colors.length],
          dash: dashPatterns[
            (index + Math.floor(index / colors.length)) % dashPatterns.length
          ],
        })),
    [members],
  );
  const timeline = useMemo(
    () => buildTimeline(membersData, period, statusPerson),
    [membersData, period, statusPerson],
  );
  const last = timeline.at(-1);
  const shownIds = useMemo(() => {
    if (selection) return selection;
    const ranked = membersData
      .map((member) => ({
        id: member.id,
        count: last?.members.get(member.id)?.[measure].total ?? 0,
      }))
      .sort((a, b) => b.count - a.count);
    const active = ranked.filter((member) => member.count > 0);
    return new Set(
      (active.length ? active : ranked).slice(0, 4).map((member) => member.id),
    );
  }, [selection, membersData, last, measure]);
  const shownMembers = useMemo(
    () => membersData.filter((member) => shownIds.has(member.id)),
    [membersData, shownIds],
  );
  const activityIndex = timeline.findLastIndex(
    (row) => row.team.created.added > 0 || row.team.completed.added > 0,
  );
  const defaultIndex =
    view === "activity" && activityIndex >= 0
      ? activityIndex
      : timeline.length - 1;
  const index = Math.max(
    0,
    Math.min(selected ?? defaultIndex, timeline.length - 1),
  );
  const point = timeline[index];
  const cumulative = view === "members" || view === "team";
  const series = useMemo<Series[]>(() => {
    if (view === "members")
      return shownMembers.map((member) => ({
        id: member.id,
        label: member.name,
        color: member.color,
        dash: member.dash,
      }));
    if (view === "statuses")
      return taskChartStatuses.flatMap((status, i) =>
        !hidden.includes(status) && timeline.some((row) => row.statuses[status])
          ? [
              {
                id: status,
                ...taskStatusSeries[status],
                dash: dashPatterns[i % dashPatterns.length],
              },
            ]
          : [],
      );
    return measures.map((id) => ({ id, ...measureOptions[id] }));
  }, [view, shownMembers, hidden, timeline]);
  const data = useMemo(
    () =>
      timeline.map((row) => {
        const counts = series.map(({ id }) => {
          if (view === "members")
            return row.members.get(id)?.[measure] ?? empty;
          if (view === "statuses")
            return row.statuses[id as TaskChartStatus] ?? empty;
          return row.team[id as Measure];
        });
        return {
          day: row.day,
          label: row.label,
          values: counts.map((count) =>
            cumulative ? count.total : count.added,
          ),
          counts,
        };
      }),
    [timeline, series, view, measure, cumulative],
  );
  const curves = useMemo(() => series.map((_,i) => trendCurve(data.map(row => row.values[i]))), [data,series]);
  const config = useMemo(
    () =>
      Object.fromEntries(
        series.map(({ label, color }, i) => ["series" + i, { label, color }]),
      ),
    [series],
  );
  const statusCounts = Object.fromEntries(
    taskChartStatuses.map((status) => [
      status,
      point?.statuses[status]?.added ?? 0,
    ]),
  );
  const visibleSeries = series
    .map((item, i) => ({ ...item, i }))
    .filter(
      ({ id }) => view !== "members" || !focusedMember || focusedMember === id,
    );
  const drawingSeries = visibleSeries.filter(({ i }) =>
    data.some((row) => row.values[i] > 0),
  );
  const memberMaximum =
    view === "members"
      ? data.reduce((max, row) => Math.max(max, ...row.values), 1)
      : undefined;
  const selectedCounts = point
    ? visibleSeries
        .map(
          ({ label, i }) =>
            label + " " + data[index].values[i].toLocaleString("en"),
        )
        .join(", ")
    : "";

  function selectPoint(activeIndex: string | number | null | undefined) {
    if (activeIndex != null && Number.isInteger(Number(activeIndex)))
      setSelected(Number(activeIndex));
  }

  function toggleMember(id: string) {
    setFocusedMember(null);
    const next = new Set(shownIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelection(next);
  }

  return (
    <section aria-label="Task activity chart">
      <div className={styles.plot}>
        <div className={styles.controls}>
          <div className={styles.control}>
            <ToggleGroup
              className="segmented"
              aria-label="Chart view"
              value={[view]}
              onValueChange={([next = view]) => {
                setView(next as View);
                setSelected(null);
              }}
            >
              {(Object.keys(views) as View[]).map((option) => (
                <ToggleGroupItem key={option} value={option}>
                  {views[option].label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          {view === "members" && (
            <div className={styles.control}>
              <span>Measure</span>
              <ToggleGroup
                aria-label="Progress measure"
                className="segmented"
                value={[measure]}
                onValueChange={([next = measure]) => {
                  setMeasure(next as typeof measure);
                  setFocusedMember(null);
                }}
              >
                {measures.map((value) => (
                  <ToggleGroupItem key={value} value={value}>
                    {measureOptions[value].label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          )}
          {view === "statuses" && (
            <FormSelect
              className={styles.statusPerson}
              label="Team member"
              value={statusPerson}
              onValueChange={setStatusPerson}
              options={[
                { value: "", label: "All team members" },
                ...membersData.map((member) => ({
                  value: member.id,
                  label: member.name,
                  detail: member.title,
                })),
              ]}
            />
          )}
        </div>
        {point && drawingSeries.length > 0 ? (
          <ChartContainer pointCount={data.length}
            className={chartStyles.chart}
            config={config}
            aria-label={views[view].description}
          >
            <LineChart
              data={data}
              accessibilityLayer
              margin={{ left: 0, right: 12, top: 8, bottom: 0 }}
              onMouseMove={({ activeTooltipIndex }) =>
                selectPoint(activeTooltipIndex)
              }
              onClick={({ activeTooltipIndex }) =>
                selectPoint(activeTooltipIndex)
              }
              onTouchMove={({ activeTooltipIndex }) =>
                selectPoint(activeTooltipIndex)
              }
            >
              <CartesianGrid vertical={false} stroke="var(--line)" />
              <XAxis
                dataKey="day"
                tickFormatter={(day: string) =>
                  data.find((row) => row.day === day)?.label ?? day
                }
                tickLine={false}
                axisLine={false}
                tickMargin={9}
                minTickGap={28}
                padding={{ left: 4, right: 4 }}
              />
              <YAxis
                width={38}
                tickCount={5}
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                domain={[
                  0,
                  memberMaximum ?? ((maximum: number) => Math.max(1, maximum)),
                ]}
              />
              <ReferenceLine
                x={point.day}
                stroke="var(--ring)"
              />
              <ChartTooltip
                isAnimationActive={false}
                cursor={{ stroke: "var(--ring)", strokeDasharray: "3 4" }}
                content={({ active, activeIndex }) => {
                  const datum =
                    activeIndex == null ? undefined : data[Number(activeIndex)];
                  if (!active || !datum) return null;
                  return (
                    <TaskChartTooltip
                      heading={datum.label}
                      interval={cumulative}
                      empty={
                        cumulative
                          ? "No change in this interval."
                          : "No tasks in this interval."
                      }
                      groups={visibleSeries.map(({ label, color, i }) => ({
                        label,
                        color,
                        count: datum.values[i],
                        titles: datum.counts[i].titles,
                        intervalCount: cumulative
                          ? datum.counts[i].added
                          : undefined,
                      }))}
                    />
                  );
                }}
              />
              {drawingSeries.map(({ id, label, dash, i }) => (
                <Line
                  key={id}
                  name={label}
                  dataKey={"values." + i}
                  type={curves[i]}
                  connectNulls={false}
                  stroke={"var(--color-series" + i + ")"}
                  strokeWidth={focusedMember === id ? 3 : 2}
                  strokeDasharray={dash}
                  dot={data.length === 1}
                  activeDot={{ r: 4 }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ChartContainer>
        ) : (
          <p className={styles.empty}>
            {view === "members" && members.length > 0 && !shownMembers.length
              ? "Choose members to compare."
              : view === "statuses"
                ? "No recorded activity for the selected statuses in this period."
                : view === "members"
                  ? "No " + measure + " tasks for these members in this period."
                  : "No task activity in this period."}
          </p>
        )}
        {point && (
          <p className="sr-only" role="status">
            {point.label}
            {selectedCounts && ": " + selectedCounts}
          </p>
        )}
        <div className={styles.timelineHead}>
          <p
            className={
              view === "team" || view === "activity" ? "sr-only" : undefined
            }
          >
            {views[view].description}
          </p>
          {(view === "team" || view === "activity") && point && (
            <ul
              className={styles.seriesLegend}
              aria-label="Tasks at the selected date"
            >
              {series.map(({ id, label, color, dash }, i) => (
                <li key={id}>
                  <span
                    className={styles.lineKey}
                    style={{
                      borderColor: color,
                      borderTopStyle: dash ? "dashed" : "solid",
                    }}
                    aria-hidden="true"
                  />
                  {label}
                  <strong>{data[index].values[i].toLocaleString("en")}</strong>
                  {view === "activity" && (
                    <small>
                      of{" "}
                      {(last?.team[id as Measure].total ?? 0).toLocaleString(
                        "en",
                      )}{" "}
                      in period
                    </small>
                  )}
                </li>
              ))}
            </ul>
          )}
          {point && (
            <div
              className={styles.dateControl}
              role="group"
              aria-label="Inspect chart date"
            >
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={index === 0}
                aria-label="Previous point"
                onClick={() => setSelected(index - 1)}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
              <time dateTime={point.day}>{point.label}</time>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={index >= timeline.length - 1}
                aria-label="Next point"
                onClick={() => setSelected(index + 1)}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>
        {view === "statuses" && (
          <div className={styles.statusLegend}>
            <TaskStatusLegend
              hidden={hidden}
              counts={statusCounts}
              onToggle={(status) =>
                setHidden((items) =>
                  items.includes(status)
                    ? items.filter((item) => item !== status)
                    : [...items, status],
                )
              }
            />
            <p className={styles.chartNote}>
              Counts show when tasks entered each status. Earlier history may be
              incomplete.
            </p>
          </div>
        )}
      </div>
      {view === "members" && members.length > 0 && (
        <div className={styles.legend}>
          <div className={styles.legendHead}>
            <div>
              <h3>Members</h3>
              <span>
                {shownMembers.length} of {members.length} selected
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-expanded={expanded}
              onClick={() => {
                setExpanded(!expanded);
                setFocusedMember(null);
              }}
            >
              <SlidersHorizontal aria-hidden="true" />
              {expanded ? "Done" : "Choose members"}
            </Button>
          </div>
          {expanded && (
            <div className={styles.legendActions}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={shownMembers.length === members.length}
                onClick={() =>
                  setSelection(new Set(membersData.map((member) => member.id)))
                }
              >
                Select all
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={selection === null}
                onClick={() => setSelection(null)}
              >
                Reset selection
              </Button>
            </div>
          )}
          {(expanded || shownMembers.length > 0) && (
            <ul
              className={styles.memberList + " portal-scroll"}
              data-choose={expanded || undefined}
            >
              {(expanded ? membersData : shownMembers).map((member) => {
                const name = (
                  <>
                    <span
                      className={styles.lineKey}
                      style={{
                        borderColor: member.color,
                        borderTopStyle: member.dash ? "dashed" : "solid",
                      }}
                      aria-hidden="true"
                    />
                    <span className={styles.memberName}>
                      <bdi>{member.name}</bdi>
                      <small>
                        <bdi>{member.title}</bdi>
                      </small>
                    </span>
                    <strong>
                      {(
                        point?.members.get(member.id)?.[measure].total ?? 0
                      ).toLocaleString("en")}
                    </strong>
                  </>
                );
                return (
                  <li key={member.id}>
                    {expanded ? (
                      <button
                        className={styles.member}
                        type="button"
                        aria-pressed={shownIds.has(member.id)}
                        data-muted={!shownIds.has(member.id) || undefined}
                        onClick={() => toggleMember(member.id)}
                      >
                        {name}
                      </button>
                    ) : (
                      <button
                        className={styles.member}
                        type="button"
                        data-muted={
                          Boolean(
                            focusedMember && focusedMember !== member.id,
                          ) || undefined
                        }
                        aria-label={
                          member.name +
                          ", " +
                          (point?.members.get(member.id)?.[measure].total ??
                            0) +
                          " " +
                          measure +
                          " tasks, isolate series"
                        }
                        aria-pressed={focusedMember === member.id}
                        onClick={() =>
                          setFocusedMember((value) =>
                            value === member.id ? null : member.id,
                          )
                        }
                      >
                        {name}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
