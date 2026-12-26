"use client";

import { trendCurve } from "@/lib/trend-curve";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import type { ChartPeriod } from "./command-center-period";
import styles from "./command-center.module.css";

const count = new Intl.NumberFormat("en");
const compact = new Intl.NumberFormat("en", { notation: "compact" });
const month = new Intl.DateTimeFormat("en", {
  month: "short",
  timeZone: "UTC",
});
const day = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

// Keep the meaning of each color stable when counts change the legend order.
const categoryColors: Record<string, string> = {
  active: "var(--task-chart-active)",
  "in review": "var(--primary)",
  finished: "var(--task-chart-finished)",
  positive: "#43836d",
  negative: "#b65f59",
  neutral: "#708297",
  inquiry: "#527fb0",
  sarcasm: "#926c99",
  noise: "#8f7a55",
  unclear: "#688f97",
  unclassified: "#94918d",
};

type Props = {
  series: { day: string; total: number }[];
  breakdown: { label: string; total: number }[];
  trend: string;
  distribution: string;
  unit: string;
  period: ChartPeriod;
};

export function CommandCenterCharts({
  series,
  breakdown,
  trend,
  distribution,
  unit,
  period,
}: Props) {
  const points = series.map((point) => ({
    ...point,
    label:
      period === "day"
        ? point.day.slice(11, 16)
        : (period === "year" ? month : day).format(
            new Date(point.day + "T12:00:00Z"),
          ),
  }));
  const slices = breakdown.map((row) => ({
    ...row,
    fill: categoryColors[row.label.toLowerCase()] ?? "var(--muted-foreground)",
  }));
  const total = slices.reduce((sum, slice) => sum + slice.total, 0);
  const trendColor = unit === "Tasks" ? "var(--primary)" : "#43836d";

  return (
    <div className={styles.charts}>
      <figure>
        <figcaption>{trend}</figcaption>
        <ChartContainer pointCount={points.length}
          className={styles.trend}
          config={{ total: { label: unit } }}
          aria-label={trend}
        >
          <LineChart
            accessibilityLayer
            data={points}
            margin={{ top: 12, right: 16, left: 0, bottom: 2 }}
          >
            <CartesianGrid
              vertical={false}
              stroke="var(--line)"
            />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              minTickGap={18}
              tickMargin={8}
            />
            <YAxis
              width={32}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
              tickFormatter={(value) => compact.format(value)}
              domain={[0, (max: number) => Math.max(1, max)]}
            />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Line
              dataKey="total"
              type={trendCurve(points.map(row => row.total))}
              connectNulls={false}
              stroke={trendColor}
              strokeWidth={2.5}
              dot={points.length <= 12 ? { r: 3, fill: trendColor } : false}
              isAnimationActive={false}
            />
          </LineChart>
        </ChartContainer>
        <ul className="sr-only">
          {points.map((point) => (
            <li key={point.day}>
              {point.label}, {point.total} {unit.toLowerCase()}
            </li>
          ))}
        </ul>
      </figure>
      <figure className="border-t pt-4">
        <figcaption>{distribution}</figcaption>
        {total > 0 ? (
          <div className={styles.distribution}>
            <div className={styles.donut}>
              <ChartContainer
                className={styles.pie}
                config={{}}
                aria-label={distribution}
              >
                <PieChart accessibilityLayer>
                  <Pie
                    data={slices}
                    nameKey="label"
                    dataKey="total"
                    innerRadius="68%"
                    outerRadius="94%"
                    stroke="var(--surface)"
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                  <ChartTooltip content={<ChartTooltipContent hideLabel />} />
                </PieChart>
              </ChartContainer>
              <span className={styles.donutTotal} aria-hidden="true">
                {compact.format(total)}
                <small>{unit}</small>
              </span>
            </div>
            <ul className={styles.legend}>
              {slices.map((slice) => (
                <li key={slice.label}>
                  <span
                    className="chart-key"
                    aria-hidden="true"
                    style={{ background: slice.fill }}
                  />
                  <span>{slice.label}</span>
                  <strong>{count.format(slice.total)}</strong>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className={styles.empty}>
            No {unit.toLowerCase()} in this period.
          </p>
        )}
      </figure>
    </div>
  );
}

export function TaskProgressBars({label, data, limited}: {
  label: string;
  data: { name:string; finished:number; remaining:number }[];
  limited: boolean;
}) {
  const maximum = Math.max(...data.map(row => row.finished + row.remaining));
  function axisLabel(name: string) {
    const chars = Array.from(name);
    if (chars.length <= 18) return name;
    const prefix = chars.slice(0, 17).join("");
    // Client branches often share a brand prefix. Keep the distinguishing end.
    if (data.some(row => row.name !== name && row.name.startsWith(prefix))) {
      const branch = name.split(" · ").at(-1)?.trim();
      if (branch && branch.length <= 18 && /\p{L}/u.test(branch) && !data.some(row => row.name !== name && row.name.endsWith(branch))) {
        return branch;
      }
      return "…" + chars.slice(-17).join("").trimStart();
    }
    return prefix + "…";
  }

  return <figure className={styles.taskBars}>
    <figcaption>
      <span>Finished</span>
      <span>Remaining</span>
      {limited && "Top 6 by assigned tasks"}
    </figcaption>
    <ChartContainer
      aria-label={label}
      className="aspect-auto w-full"
      style={{height: data.length * 36 + 44}}
      config={{finished:{label:"Finished"}, remaining:{label:"Remaining"}}}
    >
      <BarChart accessibilityLayer layout="vertical" data={data}
        margin={{top:8,right:12,left:0,bottom:0}} barSize={16}>
        <CartesianGrid horizontal={false} stroke="var(--line)"/>
        <XAxis type="number" axisLine={false} tickLine={false} allowDecimals={false}
          tickCount={Math.min(5, maximum + 1)} tickFormatter={n=>compact.format(n)}/>
        <YAxis type="category" dataKey="name" interval={0} width={132}
          tickLine={false} axisLine={false} tickFormatter={axisLabel}/>
        <ChartTooltip content={<ChartTooltipContent/>} isAnimationActive={false}/>
        <Bar stackId="tasks" dataKey="finished" fill="var(--task-chart-finished)" stroke="var(--surface)" isAnimationActive={false}/>
        <Bar stackId="tasks" dataKey="remaining" fill="var(--task-chart-remaining)" stroke="var(--surface)" isAnimationActive={false}/>
      </BarChart>
    </ChartContainer>
  </figure>
}
