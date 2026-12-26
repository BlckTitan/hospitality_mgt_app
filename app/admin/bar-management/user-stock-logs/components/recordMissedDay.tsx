'use client'

import { FormEvent, useState } from 'react'
import { useQuery } from 'convex/react';
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { toast } from 'sonner'
import { api } from '../../../../../convex/_generated/api'
import { Id } from '../../../../../convex/_generated/dataModel'
import { Button } from '../../../../../shared/button'

const fieldClassName = 'w-full border border-gray-300 rounded-md px-3 py-2 text-sm'

export function RecordMissedDay({
  propertyId,
  barId,
  logDate,
  existingBeverageIds,
}: {
  propertyId: Id<'properties'>
  barId: Id<'bars'>
  logDate: string
  existingBeverageIds: string[]
}) {
  const setup = useQuery(api.userStockLogs.getMissedBarDaySetup, { propertyId, barId, logDate })
  const openDay = useMutation(api.userStockLogs.openMissedBarDay)
  const addDrink = useMutation(api.userStockLogs.addMissedBarBeverage)
  const [salesUserId, setSalesUserId] = useState('')
  const [beverageId, setBeverageId] = useState('')
  const [opening, setOpening] = useState(false)
  const [adding, setAdding] = useState(false)

  const waiters = setup?.success ? setup.waiters : []
  const used = new Set(existingBeverageIds)
  const beverages = (setup?.success ? setup.beverages : []).filter((beverage) => !used.has(beverage._id))

  const handleOpen = async () => {
    if (!salesUserId) {
      toast.error('Choose the waiter this day belongs to.')
      return
    }
    setOpening(true)
    try {
      let added = 0
      for (let pass = 0; pass < 20; pass += 1) {
        const response = await openDay({
          propertyId,
          barId,
          logDate,
          salesUserId: salesUserId as Id<'users'>,
        })
        added += response.added ?? 0
        if (response.success === false) {
          toast.error(
            added > 0 ? `${response.message} ${added} drinks were opened.` : response.message,
          )
          return
        }
        if ((response.remaining ?? 0) === 0) {
          toast.success(response.message)
          return
        }
      }
      if (added > 0) toast.success(`Opened ${logDate} for ${added} drinks. Enter the paper count, then finalize the day.`)
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Failed to open this day')
    } finally {
      setOpening(false)
    }
  }

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault()
    if (!salesUserId) {
      toast.error('Choose the waiter this day belongs to.')
      return
    }
    if (!beverageId) {
      toast.error('Select a drink')
      return
    }
    setAdding(true)
    try {
      const response = await addDrink({
        propertyId,
        barId,
        logDate,
        beverageId: beverageId as Id<'beverages'>,
        salesUserId: salesUserId as Id<'users'>,
      })
      if (response.success === false) toast.error(response.message)
      else {
        toast.success(response.message)
        setBeverageId('')
      }
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Failed to add this drink')
    } finally {
      setAdding(false)
    }
  }

  return (
    <section className="mb-4 rounded-md border border-gray-200 bg-gray-50 p-4">
      <h3 className="text-base font-semibold text-gray-900">Record this day from paper</h3>
      <p className="mt-1 text-sm text-gray-700">
        {logDate} has no finalized sheet. Opening stock is the previous finalized close, or 0 when this bar has no earlier close. Closing starts equal to opening. Edit each drink with the paper count, then finalize the day. Enter blank days from oldest to newest. This does not create POS checks or store issues. The next shift stays blocked until this day is finalized.
      </p>
      {setup === undefined ? (
        <p className="mt-3 text-sm text-gray-500">Loading…</p>
      ) : setup.success === false ? (
        <p className="mt-3 text-sm text-amber-800">{setup.message}</p>
      ) : waiters.length === 0 ? (
        <p className="mt-3 text-sm text-amber-800">Link a waiter or bartender to this bar before recording the day.</p>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          <div className="w-full sm:max-w-xs">
            <label className="block text-sm mb-1" htmlFor="missed-day-waiter">
              Waiter
            </label>
            <select
              id="missed-day-waiter"
              className={fieldClassName}
              value={salesUserId}
              onChange={(event) => setSalesUserId(event.target.value)}
            >
              <option value="">Choose the waiter</option>
              {waiters.map((waiter) => (
                <option key={waiter.userId} value={waiter.userId}>
                  {waiter.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Button type="button" variant="dark" disabled={opening || adding} onClick={handleOpen}>
              {opening ? 'Opening…' : 'Open from the previous close'}
            </Button>
          </div>
          <GuardedForm onSubmit={handleAdd} className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="w-full sm:max-w-xs">
              <label className="block text-sm mb-1" htmlFor="missed-day-drink">
                Add a drink
              </label>
              <select
                id="missed-day-drink"
                className={fieldClassName}
                value={beverageId}
                onChange={(event) => setBeverageId(event.target.value)}
              >
                <option value="">Select a drink</option>
                {beverages.map((beverage) => (
                  <option key={beverage._id} value={beverage._id}>
                    {beverage.name}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" variant="outline-dark" disabled={opening || adding || beverages.length === 0}>
              {adding ? 'Adding…' : 'Add drink'}
            </Button>
          </GuardedForm>
        </div>
      )}
    </section>
  )
}
