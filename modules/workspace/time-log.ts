type TimeLogResult = { data: unknown; error: { code?: string } | null }

export async function readTimeLog(
  current: () => PromiseLike<TimeLogResult>,
  legacy: () => PromiseLike<TimeLogResult>,
) {
  const result = await current()
  return result.error && ['PGRST202','42883'].includes(result.error.code ?? '') ? legacy() : result
}
