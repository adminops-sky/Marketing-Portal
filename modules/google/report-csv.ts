import { csvRow } from '../workspace/csv.ts'
import type { GoogleMetric, GoogleMetrics, GoogleReport } from './contracts.ts'
import { googleMetricLabels, sourceMetrics } from './report-presentation.ts'

export function googleReportCsv(report: GoogleReport) {
  const {source, client, mapping, current, previous, rows} = report
  if (!mapping || !current || !previous) return null
  const metrics:GoogleMetric[] = [...sourceMetrics[source]]
  if (source==='ads') metrics.push('dailyBudget')
  const output = [csvRow(['Client','Source','Resource ID','Time zone','Currency','Last successful sync',
    'Period','From','To','Covered days','Expected days','Limited detail','Level','Dimensions',...metrics.map(metric=>googleMetricLabels[metric])])]
  const prefix = [client.name, source==='search_console' ? 'search_console web' : source, mapping.resourceId,
    mapping.timezone ?? '',mapping.currency ?? '',mapping.lastSuccessAt ?? '']
  for (const period of [current,previous]) {
    const selected = period===current
    const write = (grain:string, dimensions:string, values:GoogleMetrics|null, date?:string) =>
      output.push(csvRow([...prefix, selected ? 'Selected' : 'Previous', date ?? period.range.from, date ?? period.range.to,
        period.coveredDays, period.expectedDays, report.detailLimited || source==='search_console' ? 'Yes' : 'No',
        grain, dimensions, ...metrics.map(metric=>values?.[metric] ?? '')]))
    write('total','',period.totals)
    for (const day of period.trend) write('daily','',day.metrics,day.date)
    for (const row of rows) {
      const values = selected ? row.metrics : row.previous
      if (values) write(row.grain,row.dimensions.map(dim=>dim.key+'='+dim.label).join(' | '),values)
    }
  }
  return output.join('')
}
