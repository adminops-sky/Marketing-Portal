"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { Empty } from "@/components/fields";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { FormSelect } from "@/components/ui/filter-select";
import type { GoogleMetric, GoogleReportPeriod } from "./contracts";
import { addGoogleDays } from "./report-math";
import {
  formatGoogleDate,
  formatGoogleMetric,
  googleMetricLabels,
  googleMetricUnit,
} from "./report-presentation";
import { MetricReading } from "./report-details";
import styles from "./google.module.css";

const compact = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const currentColor = "var(--primary)";
const previousColor = "var(--muted-text)";

export function GoogleReportTrend({
  current,
  previous,
  metrics,
  currency,
  awaitingData,
}: {
  current: GoogleReportPeriod;
  previous: GoogleReportPeriod | null;
  metrics: readonly GoogleMetric[];
  currency: string | null;
  awaitingData: boolean;
}) {
  const [metric, setMetric] = useState<GoogleMetric>(metrics[0]);
  const metricLabel = googleMetricLabels[metric];
  const currentDays = new Map(
    current.trend.map((entry) => [entry.date, entry.metrics?.[metric] ?? null]),
  );
  const previousDays = new Map(
    previous?.trend.map((entry) => [
      entry.date,
      entry.metrics?.[metric] ?? null,
    ]),
  );
  const data = Array.from({ length: current.expectedDays }, (_, index) => {
    const day = addGoogleDays(current.range.from, index);
    const previousDay = previous
      ? addGoogleDays(previous.range.from, index)
      : null;
    return {
      day,
      previousDay,
      current: currentDays.get(day) ?? null,
      previous: previousDay ? (previousDays.get(previousDay) ?? null) : null,
    };
  });
  const hasValues = data.some(
    (point) => point.current != null || point.previous != null,
  );
  return (
    <section className="panel" aria-labelledby="google-trend-heading">
      <header className={"panel-header " + styles.sectionHeader}>
        <div>
          <h2 id="google-trend-heading">Daily trend</h2>
          <p>{metricLabel} in the current and previous periods.</p>
        </div>
        <FormSelect
          label="Trend measure"
          value={metric}
          className={styles.sectionSelect}
          options={metrics.map((value) => ({
            value,
            label: googleMetricLabels[value],
          }))}
          onValueChange={(value) => {
            const next = metrics.find((metric) => metric === value);
            if (next) setMetric(next);
          }}
        />
      </header>
      {!hasValues ? (
        awaitingData ? (
          <p className={styles.emptyTrend}>
            Daily values will appear after the first successful sync.
          </p>
        ) : (
          <Empty title="No daily values for this measure">
            Choose a different measure or date range.
          </Empty>
        )
      ) : (
        <>
          <div className={styles.trendLegend}>
            <span>
              <i aria-hidden="true" /> Selected period
            </span>
            <span>
              <i aria-hidden="true" /> Previous period
            </span>
            <span className={styles.trendUnit}>
              {googleMetricUnit(metric, currency)}
            </span>
          </div>
          <ChartContainer
            className={styles.trend}
            config={{
              current: { label: "Selected period" },
              previous: { label: "Previous period" },
            }}
          >
            <LineChart
              accessibilityLayer
              data={data}
              margin={{ top: 12, right: 16, left: 0, bottom: 4 }}
            >
              <CartesianGrid
                vertical={false}
                stroke="var(--line)"
                strokeDasharray="2 4"
              />
              <XAxis
                dataKey="day"
                tickFormatter={(day) => formatGoogleDate(day, true)}
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                minTickGap={20}
              />
              <YAxis
                width={49}
                tickFormatter={(value: number) => compact.format(value)}
                tickLine={false}
                axisLine={false}
              />
              <ChartTooltip
                isAnimationActive={false}
                content={
                  <ChartTooltipContent
                    hideLabel
                    formatter={(value, _name, entry) => {
                      const earlier = entry.dataKey === "previous";
                      const day = earlier
                        ? entry.payload?.previousDay
                        : entry.payload?.day;
                      return (
                        <div className={styles.tooltipReading}>
                          <span>
                            {earlier ? "Previous" : "Selected"}
                            {typeof day === "string" &&
                              " " + formatGoogleDate(day, true)}
                          </span>
                          <strong>
                            {typeof value === "number"
                              ? formatGoogleMetric(metric, value, currency)
                              : "Unavailable"}
                          </strong>
                        </div>
                      );
                    }}
                  />
                }
              />
              <Line
                dataKey="previous"
                type="monotone"
                stroke={previousColor}
                strokeDasharray="5 4"
                strokeWidth={2}
                connectNulls={false}
                dot={{ r: 1.75, strokeWidth: 0, fill: previousColor }}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
              <Line
                dataKey="current"
                type="monotone"
                stroke={currentColor}
                strokeWidth={2.25}
                connectNulls={false}
                dot={{ r: 1.75, strokeWidth: 0, fill: currentColor }}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ChartContainer>
          <details className={styles.trendData}>
            <summary>
              <ChevronDown size={15} aria-hidden="true" /> View daily values
            </summary>
            <div
              className={styles.tableScroll}
              role="region"
              aria-label="Daily trend values"
              tabIndex={0}
            >
              <table>
                <caption className="sr-only">
                  Daily {metricLabel.toLowerCase()} by comparable day
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Selected date</th>
                    <th scope="col">{metricLabel}</th>
                    <th scope="col">Previous date</th>
                    <th scope="col">{metricLabel}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((point) => (
                    <tr key={point.day}>
                      <th scope="row">
                        <time dateTime={point.day}>
                          {formatGoogleDate(point.day)}
                        </time>
                      </th>
                      <td>
                        <MetricReading
                          metric={metric}
                          value={point.current}
                          currency={currency}
                        />
                      </td>
                      <td>
                        {point.previousDay ? (
                          <time dateTime={point.previousDay}>
                            {formatGoogleDate(point.previousDay)}
                          </time>
                        ) : (
                          "Unavailable"
                        )}
                      </td>
                      <td>
                        <MetricReading
                          metric={metric}
                          value={point.previous}
                          currency={currency}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
