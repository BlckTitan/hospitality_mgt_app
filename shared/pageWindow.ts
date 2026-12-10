export const PAGE_BLOCK = 10

export function pageWindow(page: number, pageCount: number) {
  const count = Math.max(0, Math.floor(pageCount))
  if (count < 1) {
    return {
      current: 1,
      numbers: [] as number[],
      showJumps: false,
      canGoBack: false,
      canGoForward: false,
    }
  }

  const current = Math.min(Math.max(1, Math.floor(page)), count)
  const showJumps = count > PAGE_BLOCK
  const start = showJumps ? Math.floor((current - 1) / PAGE_BLOCK) * PAGE_BLOCK + 1 : 1
  const end = showJumps ? Math.min(start + PAGE_BLOCK - 1, count) : count
  const numbers: number[] = []
  for (let number = start; number <= end; number += 1) numbers.push(number)

  return {
    current,
    numbers,
    showJumps,
    canGoBack: current > 1,
    canGoForward: current < count,
  }
}
