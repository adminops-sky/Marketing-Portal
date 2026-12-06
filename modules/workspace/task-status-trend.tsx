"use client";

import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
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
const dashes = [undefined, "6 3", "2 3"];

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
    <>
      <ChartContainer
        className={styles.missionChart}
        config={config}
        aria-label="Daily task counts by current status"
      >
        <LineChart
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
            domain={[0, "auto"]}
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(value) =>
                  typeof value === "string" ? formatDay(value) : value
                }
              />
            }
          />
          {series.map(({ key }, i) => (
            <Line
              key={key}
              dataKey={key}
              type="monotone"
              stroke={"var(--color-" + key + ")"}
              strokeWidth={2}
              strokeDasharray={dashes[i]}
              dot={trend.length === 1}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ChartContainer>
      <ul className={styles.trendLegend} aria-label="Chart series">
        {series.map(({ key, label, color }, i) => (
          <li key={key}>
            <span
              style={{
                borderColor: color,
                borderTopStyle: dashes[i] ? "dashed" : "solid",
              }}
              aria-hidden="true"
            />
            {label}
          </li>
        ))}
      </ul>
    </>
  );
}
