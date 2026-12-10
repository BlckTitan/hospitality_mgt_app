export type CursorPageResult<T> = {
  page: T[] | null
  isDone?: boolean | null
  continueCursor?: string | null
}

export async function goToPage<T>(args: {
  nextPage: number
  history: (string | null)[]
  fetchPage: (cursor: string | null) => Promise<CursorPageResult<T>>
}): Promise<{ history: (string | null)[]; page: number; cached: Record<number, T[]> }> {
  const history = args.history.length > 0 ? args.history.slice() : [null]
  const target = Math.max(1, Math.floor(args.nextPage))
  const cached: Record<number, T[]> = {}

  if (target <= history.length) {
    return { history: args.history, page: target, cached }
  }

  while (history.length < target) {
    const pageNumber = history.length
    const cursor = history[pageNumber - 1] ?? null
    const response = await args.fetchPage(cursor)
    if (!Array.isArray(response.page)) {
      return { history, page: Math.max(1, pageNumber - 1), cached }
    }
    cached[pageNumber] = response.page
    if (response.isDone || !response.continueCursor) {
      return { history, page: pageNumber, cached }
    }
    history.push(response.continueCursor)
  }

  return { history, page: target, cached }
}
