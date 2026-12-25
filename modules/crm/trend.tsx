"use client";

import { trendCurve } from "@/lib/trend-curve";
import { CrmSummary } from './disclosure'
import { useState } from "react";
import { CartesianGrid, Label, Line, LineChart, Pie, PieChart, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { Button } from "@/components/ui/button";
import type { DailyCount, Lead } from "./journey";
import { inquiryTrend, sourceBreakdown } from "./trend-data";

type Series = Record<string, { label: string; color: string; dash?: string }>;
const inquiries = { label: "Inquiries", color: "var(--primary)" };
const qualified = { label: "Qualified", color: "var(--series-qualified)", dash: "8 4" };
const handoffs = { label: "Handoffs", color: "var(--foreground)", dash: "2 4" };
const activitySeries: Series = { inquiries, qualifications: qualified, handoffs };
export const reportSeries: Series = {
  inquiries, qualified, handoffs,
  won: { label: "Won", color: "var(--series-won)", dash: "12 3 2 3" },
};
type Trend = ReturnType<typeof inquiryTrend>;
const sourceColors = [
  "var(--primary)",
  "var(--series-won)",
  "var(--series-qualified)",
  "var(--foreground)",
  "var(--muted-text)",
];
const count = new Intl.NumberFormat("en-GB");
const shortDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const month = new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
const tick = (day: string) => shortDate.format(new Date(day));

export function InquiryTrend({
  leads,
  now,
  zone,
  activity,
}: {
  activity?: DailyCount[];
  leads: Lead[];
  now: number;
  zone: string;
}) {
  const [days, setDays] = useState<7 | 30>(7);
  const { daily, sources } = inquiryTrend(activity ? [] : leads, now, zone, days, activity);
  return (
    <section aria-label="Inquiry trends" className="panel @container min-w-0">
      <header className="panel-header flex-wrap">
        <div>
          <h2>Inquiry trends</h2>
          <p>{tick(daily[0].day)} – {tick(daily[days-1].day)} · {zone}</p>
        </div>
        <div className="segmented" role="group" aria-label="Trend period">
          {([7, 30] as const).map((n) => (
            <Button key={n} variant="ghost" aria-pressed={n === days} onClick={() => setDays(n)}>
              {n} days
            </Button>
          ))}
        </div>
      </header>
      <div className="grid border-t @3xl:grid-cols-[minmax(0,2fr)_minmax(15rem,1fr)]">
        <DailyActivity daily={daily} series={activitySeries} />
        <figure className="min-w-0 border-t p-4 @3xl:border-s @3xl:border-t-0">
          <figcaption className="mb-2 text-sm font-semibold">Inquiries by source</figcaption>
          {sources.length ? (
            <SourceBreakdown sources={sources} />
          ) : (
            <p className="text-sm text-muted-foreground" role="status">
              No inquiries received in this period.
            </p>
          )}
        </figure>
      </div>
    </section>
  );
}

function SourceBreakdown({ sources }: Pick<Trend, "sources">) {
  const { total, slices, others } = sourceBreakdown(sources, sourceColors.length);
  const data = slices.map((row, index) => ({ ...row, fill: sourceColors[index] }));
  return (
    <div className="@container">
      <div className="grid items-center gap-3 @sm:grid-cols-[11rem_1fr]">
        <ChartContainer
          className="mx-auto aspect-square w-full max-w-44"
          config={{}}
          aria-label={`${count.format(total)} inquiries received by source`}
        >
          <PieChart accessibilityLayer>
            <Pie
              data={data}
              nameKey="source"
              dataKey="count"
              innerRadius="70%"
              outerRadius="98%"
              stroke="var(--surface)"
              strokeWidth={2}
              isAnimationActive={false}
            >
              <Label content={({ viewBox }) => {
                if (!viewBox || !("cx" in viewBox) || !("cy" in viewBox)) return null;
                return (
                  <text textAnchor="middle" dominantBaseline="middle" aria-hidden>
                    <tspan x={viewBox.cx} y={viewBox.cy} dy="-0.25em" className="fill-foreground text-2xl font-semibold tabular-nums">
                      {count.format(total)}
                    </tspan>
                    <tspan x={viewBox.cx} dy="1.85em" className="fill-muted-foreground text-xs">
                      Received
                    </tspan>
                  </text>
                );
              }} />
            </Pie>
            <ChartTooltip isAnimationActive={false} content={<ChartTooltipContent hideLabel className="max-w-44 wrap-anywhere" />} />
          </PieChart>
        </ChartContainer>
        <div className="grid min-w-0 gap-2 text-sm tabular-nums">
          <dl className="grid gap-2">
            {data.map(({ source, count: value, fill }, index) => (
              <div key={index} className="flex justify-between gap-3">
                <dt className="flex items-center gap-2">
                  <span aria-hidden className="chart-key" style={{ background: fill }} />
                  <bdi>{source}</bdi>
                </dt>
                <dd className="font-medium">{count.format(value)}</dd>
              </div>
            ))}
          </dl>
          {others.length > 0 && (
            <details className="group border-t">
              <CrmSummary>Remaining sources</CrmSummary>
              <dl className="grid gap-2">
                {others.map((row) => (
                  <div key={row.source} className="flex justify-between gap-3">
                    <dt><bdi>{row.source}</bdi></dt>
                    <dd>{count.format(row.count)}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
        </div>
      </div>
    </div>
  );
}

export function DailyActivity({ daily: rows, series, unit = "day", totals = true, empty = "No selected activity in this period for the visible leads." }: {
  daily: { day: string }[];
  series: Series;
  unit?: "day" | "week" | "month";
  totals?: boolean;
  empty?: string;
}) {
  const daily = rows as ({ day: string } & Record<string, number>)[];
  const measures = Object.keys(series);
  const [visible, setVisible] = useState(measures);
  const max = Math.max(...daily.flatMap((row) => visible.map((key) => row[key])));
  const tick = (day: string) => (unit === "month" ? month : shortDate).format(new Date(day));
  const adjective = { day: "Daily", week: "Weekly", month: "Monthly" }[unit];
  function toggle(key: string) {
    setVisible((keys) => {
      if (!keys.includes(key)) return [...keys, key];
      return keys.filter((k) => k !== key);
    });
  }
  return (
    <div className="flex min-w-0 flex-col @container">
      <div className="grid auto-cols-fr grid-flow-col divide-x border-b" role="group" aria-label="Trend measure">
        {measures.map((key) => (
          <button
            key={key}
            type="button"
            className="grid min-w-0 gap-1 border-b-2 px-2 py-3 text-start text-xs hover:bg-muted aria-pressed:bg-muted/50 @sm:px-4 @sm:text-sm"
            style={{ borderBottomColor: visible.includes(key) ? series[key].color : "transparent" }}
            onClick={() => toggle(key)}
            aria-pressed={visible.includes(key)}
            disabled={visible.length===1 && visible.includes(key)}
          >
            <span className="flex flex-wrap items-center gap-1.5">
              <span aria-hidden className="chart-key" style={{ background: series[key].color, opacity: visible.includes(key) ? 1 : 0.2 }} />
              {series[key].label}
            </span>
            {totals && <strong className="text-xl font-semibold tabular-nums @sm:text-2xl">
              {count.format(daily.reduce((n, row) => n + row[key], 0))}
            </strong>}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 px-4 pt-3 text-xs text-muted-foreground">
        <span>{adjective} volume</span>
        <span aria-live="polite">{visible.length} of {measures.length} series shown</span>
      </div>
      {max > 0 ? (
        <ChartContainer pointCount={daily.length}
          config={series}
          aria-label={visible.map((key) => series[key].label).join(", ") + " by " + unit}
          className="h-(--dashboard-plot-height) w-full aspect-auto py-5"
        >
          <LineChart
            data={daily}
            accessibilityLayer
            margin={{ top: 8, right: 28, bottom: 4, left: 14 }}
          >
            <CartesianGrid vertical={false} stroke="var(--line)" />
            <XAxis
              tickMargin={9}
              dataKey="day"
              tickLine={false}
              axisLine={false}
              minTickGap={16}
              interval="preserveStartEnd"
              tickFormatter={tick}
            />
            <YAxis
              width="auto"
              domain={[0, "auto"]}
              allowDecimals={false}
              tickCount={Math.min(5, max + 1)}
              tickLine={false}
              axisLine={false}
            />
            <ChartTooltip
              isAnimationActive={false}
              content={<ChartTooltipContent labelFormatter={(day) => tick(day)} />}
            />
            {visible.map((key) => (
              <Line
                key={key}
                type={trendCurve(daily.map((row) => row[key]))}
                dataKey={key}
                stroke={series[key].color}
                strokeDasharray={series[key].dash}
                strokeLinecap="round"
                connectNulls={false}
                strokeWidth={2}
                dot={daily.length <= 12 ? { r: 3 } : false}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ChartContainer>
      ) : (
        <p className="p-4 text-sm text-muted-foreground" role="status">
          {empty}
        </p>
      )}
      <details className="workflow-fold mt-auto border-t">
        <CrmSummary>{adjective} counts</CrmSummary>
        <div className="max-h-72 overflow-auto" role="region" aria-label={adjective + " inquiry counts"} tabIndex={0}>
          <table className="w-full text-xs tabular-nums">
            <thead className="sticky top-0 bg-card">
              <tr><th scope="col">Date</th>{visible.map(key=>
                <th className="text-end" scope="col" key={key}>{series[key].label}</th>)}</tr>
            </thead>
            <tbody>{daily.map(row=><tr key={row.day}>
              <th scope="row"><time dateTime={row.day}>{tick(row.day)}</time></th>
              {visible.map(key=><td className="text-end" key={key}>{count.format(row[key])}</td>)}
            </tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
