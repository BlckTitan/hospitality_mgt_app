'use client'

import { ButtonHTMLAttributes, ReactNode } from 'react'
import { ChevronsLeft, ChevronsRight } from 'lucide-react'
import { cn } from '../lib/utils'
import { PAGE_BLOCK, pageWindow } from './pageWindow'

function PageButton({
  active,
  disabled,
  children,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={cn(
        'inline-flex h-9 min-w-9 items-center justify-center border border-neutral-300 px-3 text-sm',
        active
          ? 'bg-neutral-900 text-white border-neutral-900'
          : 'bg-white text-neutral-800 hover:bg-neutral-50',
        disabled && 'pointer-events-none opacity-50',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}

function Prev({
  onClick,
  disabled,
}: {
  onClick?: () => void
  disabled?: boolean
}) {
  return (
    <PageButton onClick={onClick} disabled={disabled} aria-label="Previous page">
      ‹
    </PageButton>
  )
}

function Next({
  onClick,
  disabled,
}: {
  onClick?: () => void
  disabled?: boolean
}) {
  return (
    <PageButton onClick={onClick} disabled={disabled} aria-label="Next page">
      ›
    </PageButton>
  )
}

function Item({
  active,
  disabled,
  onClick,
  children,
}: {
  active?: boolean
  disabled?: boolean
  onClick?: () => void
  children?: ReactNode
}) {
  return (
    <PageButton active={active} disabled={disabled} onClick={onClick}>
      {children}
    </PageButton>
  )
}

export function PageControls({
  page,
  pageCount,
  disabled,
  onPageChange,
}: {
  page: number
  pageCount: number
  disabled?: boolean
  onPageChange: (page: number) => void
}) {
  const window = pageWindow(page, pageCount)
  if (window.numbers.length === 0) return null

  const go = (next: number) => {
    if (disabled) return
    const pageNumber = Math.max(1, next)
    if (pageNumber === window.current) return
    onPageChange(pageNumber)
  }

  return (
    <>
      {window.showJumps && (
        <PageButton
          onClick={() => go(window.current - PAGE_BLOCK)}
          disabled={disabled || !window.canGoBack}
          aria-label="Previous 10 pages"
          title="Previous 10 pages"
        >
          <ChevronsLeft className="h-4 w-4" aria-hidden />
        </PageButton>
      )}
      <Prev onClick={() => go(window.current - 1)} disabled={disabled || !window.canGoBack} />
      {window.numbers.map((number) => (
        <Item
          key={number}
          active={window.current === number}
          disabled={disabled}
          onClick={() => go(number)}
        >
          {number}
        </Item>
      ))}
      <Next onClick={() => go(window.current + 1)} disabled={disabled || !window.canGoForward} />
      {window.showJumps && (
        <PageButton
          onClick={() => go(window.current + PAGE_BLOCK)}
          disabled={disabled || !window.canGoForward}
          aria-label="Next 10 pages"
          title="Next 10 pages"
        >
          <ChevronsRight className="h-4 w-4" aria-hidden />
        </PageButton>
      )}
    </>
  )
}

function PaginationBar({
  className,
  children,
}: {
  className?: string
  children?: ReactNode
}) {
  return <div className={cn('mt-3 flex flex-wrap items-center gap-1', className)}>{children}</div>
}

PaginationBar.Prev = Prev
PaginationBar.Next = Next
PaginationBar.Item = Item

export default PaginationBar
