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
} from "@/components/ui/chart";
import { Button } from "@/components/ui/button";
import { MeasureTiles } from "@/components/measure-tiles";
import { DatePickerField } from "@/components/ui/date-picker";
import { Empty } from "@/components/fields";
import type { ApplicationDatabase } from "@/lib/database";
import styles from "./signals.module.css";

type ActivityDay =
  ApplicationDatabase["public"]["Functions"]["listening_activity"]["Returns"][number];
const measures = [
  { key: "posts", label: "Posts" },
  { key: "comments", label: "Collected comments" },
  { key: "reactions", label: "Reactions" },
  { key: "shares", label: "Shares" },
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
  const [selected, setSelected] = useState<(typeof measures)[number]["key"]>("posts");
  const visibleDays = days ?? [];
  const grouped = visibleDays.some(row => row.through_day && row.through_day !== row.day);
  const describe = (day: string) => {
    const end = visibleDays.find(row => row.day === day)?.through_day;
    return formatPortalDate(day) + (end && end !== day ? " – " + formatPortalDate(end) : "");
  };
  const totals = measures.map(({ key, label }) => {
    const values = visibleDays.flatMap((row) => row[key] ?? []);
    return {
      key,
      label,
      samples: values.length,
      total: values.length
        ? values.reduce((sum, value) => sum + value, 0)
        : null,
    };
  });
  const hasEvidence = visibleDays.some(row => row.posts || row.comments);
  const active = totals.find(item => item.key === selected)!;
  const isEngagement = selected === "reactions" || selected === "shares";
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
            <h3 className={styles.activityMeasure}>{active.label} by {isEngagement ? "post collection date" : "date"}</h3>
            {active.total === null ? (
              <p className={styles.activityNote}>The provider did not report this measure in this period.</p>
            ) : (
              <ChartContainer pointCount={visibleDays.length}
                config={{ [selected]: { label: active.label, color: "var(--primary)" } }}
                className={styles.activityPlot}
                aria-label={active.label + " by date"}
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
                  <Line
                    dataKey={selected}
                    type={trendCurve(visibleDays.map(row => row[selected]))}
                    stroke="var(--primary)"
                    strokeWidth={2}
                    strokeLinecap="round"
                    connectNulls={false}
                    dot={visibleDays.length <= 7 || active.samples < visibleDays.length}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ChartContainer>
            )}
            <div className={styles.activityTotals}>
              <MeasureTiles label="Choose the measure to plot" selected={selected} onSelect={setSelected}
                measures={totals.map(({ key, label, total }) => ({
                  key, label, value: total === null ? "Unavailable" : count.format(total),
                }))} />
            </div>
            {isEngagement && (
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
