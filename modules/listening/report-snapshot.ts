import { z } from 'zod'

export const reportSnapshot = z.object({
  signals:z.number().int(), negative:z.number().int(), reviewed:z.number().int(), version:z.number().int(),
  window_start:z.iso.datetime({offset:true}).optional(), window_end:z.iso.datetime({offset:true}).optional(),
  sources:z.array(z.object({id:z.string().optional(),name:z.string(),provider:z.string(),
    signals:z.number().int().optional(),negative:z.number().int().optional(),reviewed:z.number().int().optional()})),
})

export function reportWindow(first: string, last: string, snapshot: { window_start?:string; window_end?:string }) {
  if (snapshot.window_start && snapshot.window_end) return { start:snapshot.window_start, end:snapshot.window_end }
  const end = new Date(last+'T00:00:00Z')
  end.setUTCDate(end.getUTCDate()+1)
  return { start:first+'T00:00:00Z', end:end.toISOString() }
}
