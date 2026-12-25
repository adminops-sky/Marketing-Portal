"use client";

import { formatPortalDate } from "@/lib/portal-time";
import { CalendarDays } from "lucide-react";
import { Line, LineChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { useId, useState } from "react";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Button } from "@/components/ui/button";
import { DatePicker, formatPickerDate } from "@/components/ui/date-picker";
import { Empty } from "@/components/fields";
import type { ApplicationDatabase } from "@/lib/database";
import styles from "./signals.module.css";

type ActivityDay =
  ApplicationDatabase["public"]["Functions"]["listening_activity"]["Returns"][number];
const config = {
  posts: { label: "Posts", color: "var(--primary)", dash: undefined },
  comments: {
    label: "Collected comments",
    color: "var(--activity-comments)",
    dash: "5 3",
  },
  reactions: {
    label: "Reactions",
    color: "var(--task-chart-active)",
    dash: "10 3",
  },
  shares: { label: "Shares", color: "var(--activity-shares)", dash: "1 3" },
} satisfies Record<string, ChartConfig[string] & { dash?: string }>;
const activityViews = [
  {
    id: "all",
    label: "All activity",
    chartLabel: "Posts, comments, reactions and shares by date",
    series: ["posts", "comments", "reactions", "shares"],
  },
  {
    id: "evidence",
    label: "Evidence",
    chartLabel: "Posts and comments by date",
    series: ["posts", "comments"],
  },
  {
    id: "engagement",
    label: "Engagement",
    chartLabel: "Reactions and shares by post collection date",
    series: ["reactions", "shares"],
  },
] as const;

const format = (day: string) => formatPortalDate(day, true);
const count = new Intl.NumberFormat("en");
const compact = new Intl.NumberFormat("en", { notation: "compact" });

function ActivityDate({
  label,
  value,
  min,
  max,
  today,
  onSelect,
}: {
  label: string;
  value: string;
  min: string;
  max: string;
  today: string;
  onSelect: (value: string) => void;
}) {
  const id = useId();
  const display = formatPickerDate(value, "day");
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <DatePicker
        id={id}
        value={value}
        today={today}
        min={min}
        max={max}
        onSelect={onSelect}
        trigger={
          <Button
            type="button"
            variant="outline"
            size="lg"
            aria-label={label + ", " + display}
            className={styles.activityCalendar}
          >
            <CalendarDays data-icon="inline-start" aria-hidden="true" />
            <span>{formatPortalDate(value)}</span>
          </Button>
        }
      />
    </div>
  );
}

export function ActivityChart({ days }: { days: ActivityDay[] }) {
  const [view, setView] = useState<(typeof activityViews)[number]>(
    activityViews[0],
  );
  const [selectedFrom, setFrom] = useState("");
  const [selectedTo, setTo] = useState("");
  const first = days[0]?.day ?? "";
  const last = days.at(-1)?.day ?? "";
  const from =
    selectedFrom >= first && selectedFrom <= last ? selectedFrom : first;
  const to = selectedTo >= from && selectedTo <= last ? selectedTo : last;
  const visibleDays = days.filter((row) => row.day >= from && row.day <= to);
  const totals = view.series.map((key) => {
    const values = visibleDays.flatMap((row) => row[key] ?? []);
    return {
      key,
      samples: values.length,
      total: values.length
        ? values.reduce((sum, value) => sum + value, 0)
        : null,
    };
  });
  const hasEvidence = days.some((row) => row.posts || row.comments);
  const hasWindowEvidence = visibleDays.some(
    (row) => row.posts || row.comments,
  );
  const hasMetrics = totals.some((item) => item.total !== null);
  const reset = () => {
    setFrom("");
    setTo("");
  };
  return (
    <section
      className={`panel ${styles.activity}`}
      aria-labelledby="listening-activity-title"
    >
      <div className={styles.activityHeader}>
        <div>
          <h2 id="listening-activity-title">Listening activity</h2>
          {first && last && (
            <p>
              Available dates {formatPortalDate(first)} to{" "}
              {formatPortalDate(last)} · Cairo time
            </p>
          )}
        </div>
        {hasEvidence && (
          <div className="segmented" role="group" aria-label="Chart view">
            {activityViews.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={view.id === item.id}
                onClick={() => setView(item)}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {hasEvidence ? (
        <>
          <div
            className={styles.activityDates}
            role="group"
            aria-label="Activity date range"
          >
            <ActivityDate
              label="From"
              value={from}
              min={first}
              max={to}
              today={last}
              onSelect={setFrom}
            />
            <ActivityDate
              label="To"
              value={to}
              min={from}
              max={last}
              today={last}
              onSelect={setTo}
            />
            {(from !== first || to !== last) && (
              <Button
                type="button"
                variant="ghost"
                className={styles.activityReset}
                onClick={reset}
              >
                Reset dates
              </Button>
            )}
          </div>
          {hasWindowEvidence ? (
            <>
              {hasMetrics && (
                <ChartContainer
                  config={config}
                  className={styles.activityPlot}
                  aria-label={view.chartLabel}
                >
                  <LineChart
                    accessibilityLayer
                    data={visibleDays}
                    margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid vertical={false} stroke="var(--line)" />
                    <XAxis
                      dataKey="day"
                      tickLine={false}
                      axisLine={false}
                      tickMargin={8}
                      minTickGap={24}
                      tick={{ fill: "var(--muted-text)" }}
                      tickFormatter={format}
                    />
                    <YAxis
                      width={38}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                      tick={{ fill: "var(--muted-text)" }}
                      tickFormatter={(n) => compact.format(n)}
                    />
                    <ChartTooltip
                      content={
                        <ChartTooltipContent
                          labelFormatter={(value) => format(String(value))}
                        />
                      }
                    />
                    {totals.map(({ key, samples }) => (
                      <Line
                        key={key}
                        dataKey={key}
                        type="linear"
                        stroke={`var(--color-${key})`}
                        strokeWidth={2}
                        strokeDasharray={config[key].dash}
                        strokeLinecap="round"
                        connectNulls={false}
                        dot={visibleDays.length <= 7 || samples < visibleDays.length}
                        isAnimationActive={false}
                      />
                    ))}
                  </LineChart>
                </ChartContainer>
              )}
              <dl className={styles.activityTotals}>
                {totals.map(({ key, total }) => (
                  <div key={key}>
                    <dt>
                      <svg
                        width="20"
                        height="6"
                        viewBox="0 0 20 6"
                        aria-hidden="true"
                      >
                        <path
                          d="M1 3H19"
                          stroke={config[key].color}
                          strokeWidth={2}
                          strokeDasharray={config[key].dash}
                          strokeLinecap="round"
                        />
                      </svg>
                      {config[key].label}
                    </dt>
                    <dd>
                      {total === null ? (
                        <small>Unavailable</small>
                      ) : (
                        count.format(total)
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              {view.id !== "evidence" && (
                <p className={styles.activityNote}>
                  Engagement uses the latest reported totals for posts by
                  collection date. Gaps indicate unavailable provider data.
                </p>
              )}
            </>
          ) : (
            <Empty title="No activity on these dates">
              Choose a broader date range to review other days.
            </Empty>
          )}
        </>
      ) : (
        <Empty title="No activity in this period">
          Collect an approved source to see its posts and comments here.
        </Empty>
      )}
    </section>
  );
}
