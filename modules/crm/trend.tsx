"use client";

import { FixedTable } from "@/components/data-table";
import { dayText } from "@/lib/portal-time";
import { trendCurve } from "@/lib/trend-curve";
import { CrmSummary } from './disclosure'
import { useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";

type Series = Record<string, { label: string; color: string; dash?: string }>;
const inquiries = { label: "Inquiries", color: "var(--primary)" };
const qualified = { label: "Qualified", color: "var(--series-qualified)", dash: "8 4" };
const handoffs = { label: "Handoffs", color: "var(--foreground)", dash: "2 4" };
export const reportSeries: Series = {
  inquiries, qualified, handoffs,
  won: { label: "Won deals", color: "var(--series-won)", dash: "12 3 2 3" },
};
const count = new Intl.NumberFormat("en-GB");
const month = new Intl.DateTimeFormat("en", { month: "short", year: "2-digit", timeZone: "UTC" });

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
  const tick = (day: string) => unit === "month" ? month.format(new Date(day)) : dayText(day, "UTC", { year: false });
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
              content={<ChartTooltipContent labelFormatter={(day) => tick(String(day))} />}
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
          <FixedTable label={adjective + " inquiry counts"}>
            <thead>
              <tr><th scope="col">Date</th>{visible.map(key=>
                <th scope="col" key={key}>{series[key].label}</th>)}</tr>
            </thead>
            <tbody>{daily.map(row=><tr key={row.day}>
              <th scope="row"><time dateTime={row.day}>{tick(row.day)}</time></th>
              {visible.map(key=><td key={key}>{count.format(row[key])}</td>)}
            </tr>)}</tbody>
          </FixedTable>
      </details>
    </div>
  );
}
