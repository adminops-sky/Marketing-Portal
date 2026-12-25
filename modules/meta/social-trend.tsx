"use client";

import { trendCurve } from "@/lib/trend-curve";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { FormSelect } from "@/components/ui/filter-select";
import { formatPortalDate } from "@/lib/portal-time";
import styles from "./portfolio.module.css";

const number = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
type Series = {
  label: string;
  points: Array<{ day: string; value: number | null }>;
};

export function SocialTrend({
  series,
  history = false,
}: {
  series: Series[];
  history?: boolean;
}) {
  const [choice, setChoice] = useState("");
  const active = series.find((entry) => entry.label === choice) ?? series[0];
  if (!active)
    return (
      <p className={styles.socialNote}>
        No measured account totals in this window.
      </p>
    );
  const { label, points } = active;
  const title = history ? label : label + " by observation day";
  return (
    <section className={styles.trend} aria-label={title}>
      <header className="panel-header flex-wrap gap-3">
        <div>
          <h3>{title}</h3>
          <p>
            {history ? "Provider history. " : ""}
            {points.filter((point) => point.value !== null).length === 1
              ? "One measured day. "
              : ""}
            Gaps indicate unavailable days.
          </p>
        </div>
        {series.length > 1 && (
          <FormSelect
            label="Trend measure"
            value={label}
            onValueChange={setChoice}
            options={series.map((entry) => ({
              value: entry.label,
              label: entry.label,
            }))}
          />
        )}
      </header>
      <ChartContainer pointCount={points.length}
        config={{ value: { label, color: "var(--primary)" } }}
        aria-label={label}
        className="aspect-auto w-full"
      >
        <LineChart
          data={points}
          accessibilityLayer
          margin={{ top: 8, right: 24, bottom: 4, left: 0 }}
        >
          <CartesianGrid
            vertical={false}
            stroke="var(--line)"
            strokeDasharray="2 4"
          />
          <XAxis
            dataKey="day"
            tickLine={false}
            axisLine={false}
            minTickGap={18}
            tickFormatter={(value) => formatPortalDate(value, true)}
          />
          <YAxis
            width="auto"
            domain={["auto", "auto"]}
            tickFormatter={(n) => number.format(n)}
            tickLine={false}
            axisLine={false}
          />
          <ChartTooltip
            isAnimationActive={false}
            content={
              <ChartTooltipContent
                labelFormatter={(day) => formatPortalDate(day)}
              />
            }
          />
          <Line
            type={trendCurve(points.map(row => row.value))}
            dataKey="value"
            stroke="var(--primary)"
            strokeWidth={2}
            connectNulls={false}
            dot={{ r: 2 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
      <details className={styles.socialNote}>
        <summary>
          Daily values
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <dl>
          {points.map((point) => (
            <div
              key={point.day}
              className="flex justify-between gap-2 tabular-nums"
            >
              <dt>
                <time dateTime={point.day}>{formatPortalDate(point.day)}</time>
              </dt>
              <dd>
                {point.value === null
                  ? "Unavailable"
                  : number.format(point.value)}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}
