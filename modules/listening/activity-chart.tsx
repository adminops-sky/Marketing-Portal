"use client";

import { trendCurve } from "@/lib/trend-curve";
import { formatPortalDate } from "@/lib/portal-time";
import Link from "next/link";
import { Line, LineChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { useState } from "react";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Button } from "@/components/ui/button";
import { DatePickerField } from "@/components/ui/date-picker";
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

export function ActivityChart({ days, from, to, invalid, resetHref }: {
  days: (ActivityDay & { through_day?: string })[] | null;
  from: string;
  to: string;
  invalid: boolean;
  resetHref: string;
}) {
  const [view, setView] = useState<(typeof activityViews)[number]>(activityViews[0]);
  const visibleDays = days ?? [];
  const grouped = visibleDays.some(row => row.through_day && row.through_day !== row.day);
  const describe = (day: string) => {
    const end = visibleDays.find(row => row.day === day)?.through_day;
    return formatPortalDate(day) + (end && end !== day ? " – " + formatPortalDate(end) : "");
  };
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
  const hasEvidence = visibleDays.some(row => row.posts || row.comments);
  const hasMetrics = totals.some(item => item.total !== null);
  return (
    <section
      className={`panel ${styles.activity}`}
      aria-labelledby="listening-activity-title"
    >
      <div className={styles.activityHeader}>
        <div>
          <h2 id="listening-activity-title">Listening activity</h2>
          <p>{formatPortalDate(from)} – {formatPortalDate(to)} · Cairo time</p>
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
      <form key={from + to} className={styles.activityDates} aria-label="Activity date range"
        method="get" action={resetHref} onSubmit={event => {
          const form = event.currentTarget;
          const start = form.elements.namedItem("from") as HTMLInputElement;
          const end = form.elements.namedItem("to") as HTMLInputElement;
          if (end.value < start.value) {
            event.preventDefault();
            end.setCustomValidity("Choose an end date on or after the start date.");
            end.reportValidity();
            end.setCustomValidity("");
          }
        }}>
        <DatePickerField label="From" name="from" max="9999-12-31" defaultValue={from} required />
        <DatePickerField label="To" name="to" max="9999-12-31" defaultValue={to} required />
        <div className="flex items-center gap-2">
          <Button type="submit" variant="outline">Apply</Button>
          <Link href={resetHref} className="quiet-link">Last 30 days</Link>
        </div>
      </form>
      {invalid && <p role="alert">Invalid dates. Showing the last 30 days.</p>}
      {grouped && <p className={styles.activityNote}>Each point totals several days. Select a point to see its dates.</p>}
      {!days ? <Empty title="Activity chart unavailable">Try again or reset to the last 30 days.</Empty>
        : hasEvidence ? (
          <>
            {hasMetrics && (
              <ChartContainer pointCount={visibleDays.length}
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
                    interval="preserveStartEnd"
                    tickMargin={8}
                    minTickGap={24}
                    tick={{ fill: "var(--muted-text)" }}
                    tickFormatter={grouped ? day => formatPortalDate(day) : format}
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
                        labelFormatter={(value) => describe(String(value))}
                      />
                    }
                  />
                  {totals.map(({ key, samples }) => (
                    <Line
                      key={key}
                      dataKey={key}
                      type={trendCurve(visibleDays.map(row => row[key]))}
                      stroke={`var(--color-${key})`}
                      strokeWidth={2}
                      strokeDasharray={config[key].dash}
                      strokeLinecap="round"
                      connectNulls={false}
                      dot={
                        visibleDays.length <= 7 ||
                        samples < visibleDays.length
                      }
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
        <Empty title="No activity in this period">
          Try a different date range or collect an approved source.
        </Empty>
      )}
    </section>
  );
}
