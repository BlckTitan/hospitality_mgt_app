'use client'

import {
  createContext,
  FormHTMLAttributes,
  ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useMutation } from 'convex/react'
import type { FunctionReference, OptionalRestArgs } from 'convex/server'

type SubmitLockContextValue = {
  submitting: boolean
}

const SubmitLockContext = createContext<SubmitLockContextValue | null>(null)

function newClientRequestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `submit-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function isFailedResult(result: unknown) {
  return Boolean(
    result &&
      typeof result === 'object' &&
      'success' in result &&
      (result as { success: unknown }).success === false,
  )
}

/** True while the surrounding GuardedForm is waiting on its submit handler. */
export function useSubmitLockState() {
  return useContext(SubmitLockContext)?.submitting ?? false
}

/**
 * Ref lock for click handlers. The second call is ignored until the first finishes,
 * including the gap before React re-renders a disabled button.
 */
export function useSubmitLock() {
  const lock = useRef(false)
  const [submitting, setSubmitting] = useState(false)

  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (lock.current) return undefined
    lock.current = true
    setSubmitting(true)
    try {
      return await fn()
    } finally {
      lock.current = false
      setSubmitting(false)
    }
  }, [])

  return { submitting, run }
}

/**
 * Mutation hook that sends a stable clientRequestId and ignores a second in-flight
 * call with the same arguments. After a successful write the key rotates so the
 * next intentional save is a new record.
 */
export function useGuardedMutation<Mutation extends FunctionReference<'mutation'>>(
  mutation: Mutation,
) {
  const mutate = useMutation(mutation)
  const keyRef = useRef(newClientRequestId())
  const inflight = useRef(new Map<string, Promise<unknown>>())

  return useCallback(
    (...args: OptionalRestArgs<Mutation>) => {
      const payload = (args[0] ?? {}) as Record<string, unknown>
      const fingerprint = JSON.stringify(payload)
      const pending = inflight.current.get(fingerprint)
      if (pending) return pending as ReturnType<typeof mutate>

      const request = mutate({
        ...payload,
        clientRequestId: keyRef.current,
      } as never).then((result) => {
        if (!isFailedResult(result)) {
          keyRef.current = newClientRequestId()
        }
        return result
      }).finally(() => {
        inflight.current.delete(fingerprint)
      })

      inflight.current.set(fingerprint, request)
      return request as ReturnType<typeof mutate>
    },
    [mutate],
  ) as typeof mutate
}

type GuardedFormProps = FormHTMLAttributes<HTMLFormElement> & {
  children: ReactNode
  fieldsetClassName?: string
}

/**
 * Form wrapper that drops a second submit while the first is still running and
 * disables the fields so a slow first click cannot be repeated.
 */
export function GuardedForm({ onSubmit, children, fieldsetClassName, ...props }: GuardedFormProps) {
  const lock = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const value = useMemo(() => ({ submitting }), [submitting])

  return (
    <SubmitLockContext.Provider value={value}>
      <form
        {...props}
        onSubmit={(event) => {
          event.preventDefault()
          if (lock.current) return
          lock.current = true
          setSubmitting(true)
          void Promise.resolve(onSubmit?.(event)).finally(() => {
            lock.current = false
            setSubmitting(false)
          })
        }}
      >
        <fieldset
          disabled={submitting}
          className={
            fieldsetClassName
              ? `m-0 min-w-0 border-0 p-0 ${fieldsetClassName}`
              : 'm-0 min-w-0 w-full border-0 p-0'
          }
        >
          {children}
        </fieldset>
      </form>
    </SubmitLockContext.Provider>
  )
}
