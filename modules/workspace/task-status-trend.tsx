"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import type { MissionControlData } from "./mission-control-data";
import styles from "./task-review.module.css";

type Point = MissionControlData["trend"][number];
type Series = {
  key: Exclude<keyof Point, "day">;
  label: string;
  color: string;
};
const dateLabel = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const formatDay = (day: string) =>
  dateLabel.format(new Date(day + "T12:00:00Z"));

export function TaskStatusTrend({
  trend,
  series,
}: {
  trend: Point[];
  series: readonly Series[];
}) {
  const config = Object.fromEntries(
    series.map(({ key, label, color }) => [key, { label, color }]),
  );
  return (
    <ChartContainer pointCount={trend.length}
      className={styles.missionChart}
      config={config}
      aria-label="Daily task counts by current status"
    >
      <BarChart
        accessibilityLayer
        data={trend}
        margin={{ left: 0, right: 12, top: 8, bottom: 0 }}
      >
        <CartesianGrid vertical={false} stroke="var(--line)" />
        <XAxis
          dataKey="day"
          tickFormatter={formatDay}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={26}
        />
        <YAxis
          width={32}
          tickLine={false}
          axisLine={false}
          allowDecimals={false}
          domain={[0, (max: number) => Math.max(1, max)]}
        />
        <ChartTooltip
          cursor={{ fill: "var(--tint)" }}
          content={
            <ChartTooltipContent
              labelFormatter={(value) =>
                typeof value === "string" ? formatDay(value) : value
              }
            />
          }
        />
        {series.map(({ key }) => (
          <Bar
            key={key}
            dataKey={key}
            fill={"var(--color-" + key + ")"}
            stackId="tasks"
            maxBarSize={24}
            stroke="var(--surface)"
            strokeWidth={1}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ChartContainer>
  );
}
