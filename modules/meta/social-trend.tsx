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
import { MeasureTiles } from "@/components/measure-tiles";
import { formatPortalDate } from "@/lib/portal-time";
import styles from "./portfolio.module.css";

const number = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
type Series = {
  label: string;
  value?: string;
  note?: string;
  points: Array<{ day: string; value: number | null; before?: number | null }>;
};

/** The shape of a platform's main total, beside the number it explains. */
export function PlatformTrend({ points }: { points: Series["points"] }) {
  if (points.filter((point) => point.value !== null).length < 2) return null;
  return (
    <ChartContainer aria-hidden="true" config={{}} className={styles.spark}>
      <LineChart data={points} margin={{ top: 3, right: 3, bottom: 3, left: 3 }} accessibilityLayer={false}>
        <YAxis hide domain={["dataMin", "dataMax"]} />
        <Line dataKey="value" type="monotone" stroke="var(--primary)" strokeWidth={1.75} dot={false} activeDot={false}
          connectNulls isAnimationActive={false} />
      </LineChart>
    </ChartContainer>
  );
}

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
  const compared = points.some((point) => point.before != null);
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
        {compared && (
          <ul className={styles.legend}>
            <li>This period</li>
            <li>Previous period</li>
          </ul>
        )}
      </header>
      <ChartContainer pointCount={points.length}
        config={{ value: { label: compared ? "This period" : label, color: "var(--primary)" },
          before: { label: "Previous period", color: "var(--muted-text)" } }}
        aria-label={label}
        className="aspect-auto w-full"
      >
        <LineChart
          data={points}
          accessibilityLayer
          margin={{ top: 8, right: 16, bottom: 4, left: 0 }}
        >
          <CartesianGrid
            vertical={false}
            stroke="var(--line)"
          />
          <XAxis
            dataKey="day"
            tickLine={false}
            axisLine={false}
            minTickGap={28}
            tickMargin={8}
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
                labelFormatter={(day) => formatPortalDate(String(day))}
              />
            }
          />
          {compared && <Line
            type={trendCurve(points.map(row => row.before))}
            dataKey="before"
            stroke="var(--muted-text)"
            strokeWidth={1.75}
            strokeDasharray="5 4"
            connectNulls={false}
            dot={false}
            isAnimationActive={false}
          />}
          <Line
            type={trendCurve(points.map(row => row.value))}
            dataKey="value"
            stroke="var(--primary)"
            strokeWidth={2}
            connectNulls={false}
            dot={{ r: points.length > 31 ? 0 : 2 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
      {!history && (
        <MeasureTiles label="Choose the measure to plot" selected={label} onSelect={setChoice}
          measures={series.map((entry) => ({
            key: entry.label, label: entry.label, value: entry.value ?? "Unavailable", note: entry.note,
          }))} />
      )}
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
