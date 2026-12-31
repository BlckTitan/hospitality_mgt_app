'use client'

import { useConvexAuth, useQuery } from 'convex/react';
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { useDebounce } from 'use-debounce'
import { useRememberedList } from '../../../../../shared/listPageState'
import { TableSearch } from '../../../../../shared/pagination'
import { Button } from '../../../../../shared/button'
import Link from 'next/link'
import { toast } from 'sonner'
import { api } from '../../../../../convex/_generated/api'
import { Id } from '../../../../../convex/_generated/dataModel'
import Pagination, { PageControls } from '../../../../../shared/ui-pagination'
import { formatPropertyMoney } from '../../../inventory-management/components/money'
import { useCanSelectProperty } from '../../../../../hooks/useCanSelectProperty'
import { usePermissions } from '../../../../../hooks/usePermissions'
import { isWaiterView } from '../../../../../lib/staff-scope'
import { DailySalesSummary } from './dailySalesSummary'
import { GuideTopic } from '../../../../../shared/pageGuide'
import { ExportBar } from '../../../../../shared/exportBar'

const selectClassName = 'w-full px-3 py-2 border border-gray-300 rounded-md';
const qtyInputClassName = 'w-20! max-w-[1.75rem] border rounded p-1 text-right';
const PAGE_SIZE = 10;

function StockColumn({ sectionId, children }: { sectionId: string; children: string }) {
  return (
    <th className="p-2 text-left text-sm">
      <GuideTopic guideId="bar-my-stock" sectionId={sectionId} className="text-sm font-medium text-gray-700">
        {children}
      </GuideTopic>
    </th>
  )
}

function isAdminCorrection(log: { isFinalized: boolean; correctionOpen?: boolean }) {
  return log.correctionOpen === true && !log.isFinalized
}

function sheetSales(
  log: {
    _id: string
    closingStock: number
    wasteQuantity?: number
    compQuantity?: number
    salesQuantity: number
    totalStock: number
    posQuantity?: number
  },
  closingEdits: Record<string, string>,
  wasteEdits: Record<string, string>,
  compEdits: Record<string, string>,
) {
  const closingNumber = Number(closingEdits[log._id] ?? log.closingStock)
  const wasteNumber = Number(wasteEdits[log._id] ?? log.wasteQuantity ?? 0)
  const compNumber = Number(compEdits[log._id] ?? log.compQuantity ?? 0)
  const disappeared = Number.isNaN(closingNumber)
    ? log.salesQuantity + (log.wasteQuantity ?? 0) + (log.compQuantity ?? 0)
    : log.totalStock - closingNumber
  const sales =
    disappeared - (Number.isNaN(wasteNumber) ? 0 : wasteNumber) - (Number.isNaN(compNumber) ? 0 : compNumber)
  return { sales, variance: sales - (log.posQuantity ?? 0) }
}

function previousDateKey(dateKey: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  utc.setUTCDate(utc.getUTCDate() - 1);
  const year = utc.getUTCFullYear();
  const month = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utc.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function MyStock() {
  const { isAuthenticated } = useConvexAuth()
  const propertiesResponse = useQuery(
    api.property.listAccessibleProperties,
    isAuthenticated ? {} : 'skip',
  )
  const properties = propertiesResponse?.data || []
  const [propertyId, setPropertyId] = useState<string>('')
  const [barId, setBarId] = useState<string>('')
  const [beverageId, setBeverageId] = useState<string>('')
  const [closingEdits, setClosingEdits] = useState<Record<string, string>>({})
  const [wasteEdits, setWasteEdits] = useState<Record<string, string>>({})
  const [compEdits, setCompEdits] = useState<Record<string, string>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const [savingAll, setSavingAll] = useState(false)
  const [autofilling, setAutofilling] = useState(false)
  const canSelectProperty = useCanSelectProperty()
  const { roles, isLoading: rolesLoading } = usePermissions()
  const showGrossProfit = !rolesLoading && !isWaiterView(roles)
  const [beverageQuery, setBeverageQuery] = useState('')
  const [debouncedBeverageQuery] = useDebounce(beverageQuery, 300)
  const [logDate, setLogDate] = useState('')
  const [salesUserId, setSalesUserId] = useState('')
  const [priorSalesUserId, setPriorSalesUserId] = useState('')

  const currentPropertyId = propertyId || properties[0]?._id || ''
  const today = useQuery(
    api.userStockLogs.getMyTodayStock,
    isAuthenticated && currentPropertyId
      ? {
          propertyId: currentPropertyId as Id<'properties'>,
          ...(logDate ? { logDate } : {}),
        }
      : 'skip',
  )

  const addBeverage = useMutation(api.userStockLogs.addMyTodayBeverage)
  const autofillToday = useMutation(api.userStockLogs.autofillMyToday)
  const saveClosing = useMutation(api.userStockLogs.saveMyClosingStock)
  const saveClosings = useMutation(api.userStockLogs.saveMyClosingStocks)
  const finalizeToday = useMutation(api.userStockLogs.finalizeMyToday)
  const finalizePriorDay = useMutation(api.userStockLogs.finalizeMyPriorDay)

  const data = today?.success ? today.data : null
  const bars = data?.bars ?? []
  const selectedBarId = barId || bars[0]?._id || ''
  const propertyToday = data?.today ?? ''
  const selectedDate = logDate || propertyToday
  const priorDate = propertyToday ? previousDateKey(propertyToday) : ''
  const priorSheetDate =
    (data?.priorLogs ?? []).find((log) => !selectedBarId || log.barId === selectedBarId)?.logDate ||
    priorDate
  const salesRoster = useQuery(
    api.barSales.listOnShiftSellers,
    isAuthenticated && currentPropertyId && selectedBarId
      ? {
          propertyId: currentPropertyId as Id<'properties'>,
          barId: selectedBarId as Id<'bars'>,
          includeEnded: true,
          ...(selectedDate ? { logDate: selectedDate } : {}),
        }
      : 'skip',
  )
  const priorRoster = useQuery(
    api.barSales.listOnShiftSellers,
    isAuthenticated && currentPropertyId && selectedBarId && priorSheetDate
      ? {
          propertyId: currentPropertyId as Id<'properties'>,
          barId: selectedBarId as Id<'bars'>,
          includeEnded: true,
          logDate: priorSheetDate,
        }
      : 'skip',
  )
  const salesChoice =
    salesRoster?.mustChoose && salesUserId
      ? { salesUserId: salesUserId as Id<'users'> }
      : {}
  const priorSalesChoice =
    priorRoster?.mustChoose && priorSalesUserId
      ? { salesUserId: priorSalesUserId as Id<'users'> }
      : {}
  const knownPast = Boolean(propertyToday && selectedDate && selectedDate !== propertyToday)
  const viewingToday = Boolean(propertyToday && selectedDate === propertyToday)
  const viewingYesterday = Boolean(propertyToday && selectedDate === previousDateKey(propertyToday))
  const canEditOpenRow = viewingToday || viewingYesterday
  const requestedDate = logDate || propertyToday
  const sheetStale = Boolean(
    today?.success && requestedDate && data?.logDate && data.logDate !== requestedDate,
  )
  const { ready, currentPage, setCurrentPage } = useRememberedList(
    `my-stock:${currentPropertyId}:${selectedBarId}`,
  )
  const logs = useMemo(() => {
    return (data?.logs ?? [])
      .filter((log) => !selectedBarId || log.barId === selectedBarId)
      .slice()
      .sort((a, b) =>
        (a.beverage?.name ?? '').localeCompare(b.beverage?.name ?? '', undefined, {
          sensitivity: 'base',
          numeric: true,
        }),
      )
  }, [data?.logs, selectedBarId])
  const priorForBar = useMemo(() => {
    return (data?.priorLogs ?? [])
      .filter((log) => !selectedBarId || log.barId === selectedBarId)
      .slice()
      .sort((a, b) =>
        (a.beverage?.name ?? '').localeCompare(b.beverage?.name ?? '', undefined, {
          sensitivity: 'base',
          numeric: true,
        }),
      )
  }, [data?.priorLogs, selectedBarId])
  const priorOperatorNames = useMemo(() => {
    const names: string[] = []
    for (const log of priorForBar) {
      if (!names.includes(log.operatorName)) names.push(log.operatorName)
    }
    return names
  }, [priorForBar])
  const priorBarName = priorForBar[0]?.bar?.name || 'this bar'
  const priorWho =
    priorOperatorNames.length === 0
      ? 'the previous shift'
      : priorOperatorNames.length === 1
        ? priorOperatorNames[0]
        : priorOperatorNames.length === 2
          ? `${priorOperatorNames[0]} and ${priorOperatorNames[1]}`
          : `${priorOperatorNames.slice(0, -1).join(', ')}, and ${priorOperatorNames[priorOperatorNames.length - 1]}`
  const openShiftsForBar = (data?.openPriorShifts ?? []).filter(
    (shift) => !selectedBarId || shift.barId === selectedBarId,
  )
  const priorShiftNames = [...new Set(openShiftsForBar.map((shift) => shift.name))]
  const priorHold = priorForBar.length > 0 || openShiftsForBar.length > 0
  const carryGap = (data?.carryGaps ?? []).find((gap) => gap.barId === selectedBarId)
  const priorCarryGap = (data?.priorCarryGaps ?? []).find((gap) => gap.barId === selectedBarId)
  const missingToday = carryGap?.missing ?? []
  const missingPrior = priorCarryGap?.missing ?? []
  const zeroClosesToday = carryGap?.zeroCloses ?? []
  const priorCloseMessage =
    priorForBar.length > 0
      ? `Finalize ${priorForBar[0]?.logDate ?? 'the previous date'} ${priorBarName} stock for ${priorWho} before the next shift sells or autofills.`
      : openShiftsForBar.length > 0
        ? `Finalize the open shift on ${openShiftsForBar[0].shiftDate} at ${openShiftsForBar[0].barName} for ${priorShiftNames.join(', ')} before today's stock can open.`
        : ''
  const selectedProperty = properties.find((property: any) => property._id === currentPropertyId)
  const beverageTerm = debouncedBeverageQuery.trim().toLowerCase()
  const visibleLogs = useMemo(() => {
    if (beverageTerm.length < 2) return logs
    return logs.filter((log) => (log.beverage?.name ?? '').toLowerCase().includes(beverageTerm))
  }, [logs, beverageTerm])
  const pageCount = Math.max(1, Math.ceil(visibleLogs.length / PAGE_SIZE))
  const safePage = Math.min(currentPage, pageCount)
  const pageLogs = visibleLogs.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const previousBeverageQuery = useRef(debouncedBeverageQuery)
  useEffect(() => {
    if (previousBeverageQuery.current === debouncedBeverageQuery) return
    previousBeverageQuery.current = debouncedBeverageQuery
    setCurrentPage(1)
  }, [debouncedBeverageQuery, setCurrentPage])
  const previousLogDate = useRef(logDate)
  useEffect(() => {
    if (previousLogDate.current === logDate) return
    previousLogDate.current = logDate
    setCurrentPage(1)
    setClosingEdits({})
    setWasteEdits({})
    setCompEdits({})
  }, [logDate, setCurrentPage])

  const carryKey = useRef('')
  const carryRun = useRef(0)
  const todayLogs = data?.logs
  const priorLogs = data?.priorLogs
  useEffect(() => {
    if (!currentPropertyId || !selectedBarId || !data?.logDate || !data.today) return
    if (!salesRoster) return
    if (salesRoster.mode === 'blocked' || salesRoster.sellers.length === 0) return
    if (salesRoster.mustChoose && !salesUserId) return
    if (logDate && logDate !== data.today) return
    if (data.logDate !== data.today) return
    if ((priorLogs ?? []).some((log) => log.barId === selectedBarId)) return
    if ((data?.openPriorShifts ?? []).some((shift) => shift.barId === selectedBarId)) return
    const barLogs = (todayLogs ?? []).filter((log) => log.barId === selectedBarId)
    if (barLogs.some((log) => log.isFinalized || isAdminCorrection(log))) return
    const missingCount = (data?.carryGaps ?? []).find((gap) => gap.barId === selectedBarId)?.missing.length ?? 0
    const key = `${currentPropertyId}:${selectedBarId}:${data.logDate}:${barLogs.length}:${missingCount}`
    if (carryKey.current === key) return
    if (missingCount === 0 && barLogs.length > 0 && carryKey.current.startsWith(`${currentPropertyId}:${selectedBarId}:${data.logDate}:`)) {
      carryKey.current = key
      return
    }
    carryKey.current = key
    const run = carryRun.current + 1
    carryRun.current = run
    let added = 0
    ;(async () => {
      setAutofilling(true)
      try {
        for (let pass = 0; pass < 20; pass += 1) {
          const response = await autofillToday({
            propertyId: currentPropertyId as Id<'properties'>,
            barId: selectedBarId as Id<'bars'>,
            ...salesChoice,
          })
          added += response.added ?? 0
          if (response.success === false) {
            const quiet =
              response.message.startsWith('No carry-over') ||
              response.message.startsWith('No active carry-over') ||
              response.message.includes('already finalized')
            if (!quiet && carryRun.current === run) toast.error(response.message)
            break
          }
          if ((response.remaining ?? 0) === 0) {
            if (carryRun.current === run && (response.missing?.length ?? 0) > 0) {
              toast.error(response.message)
            } else if (carryRun.current === run && added > 0) {
              toast.success(response.message)
            }
            break
          }
        }
      } catch (error: any) {
        if (carryRun.current === run) {
          carryKey.current = ''
          toast.error(error?.message || "Failed to open today's stock from yesterday")
        }
      } finally {
        if (carryRun.current === run) setAutofilling(false)
      }
    })()
  }, [autofillToday, currentPropertyId, data?.carryGaps, data?.logDate, data?.openPriorShifts, data?.today, logDate, priorLogs, salesRoster, salesUserId, selectedBarId, todayLogs])

  const availableBeverages = useMemo(() => {
    const used = new Set(logs.map((log) => log.beverageId))
    return (data?.beverages ?? []).filter((beverage) => !used.has(beverage._id))
  }, [data?.beverages, logs])

  if (!ready || propertiesResponse === undefined) {
    return <p className="p-4">Loading</p>
  }

  if (properties.length === 0) {
    return <p className="text-xl">No properties yet!</p>
  }

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault()
    if (!viewingToday) {
      toast.error('Drinks can only be added to today')
      return
    }
    if (!currentPropertyId || !selectedBarId || !beverageId) {
      toast.error('Select a bar and beverage')
      return
    }
    try {
      const response = await addBeverage({
        propertyId: currentPropertyId as Id<'properties'>,
        barId: selectedBarId as Id<'bars'>,
        beverageId: beverageId as Id<'beverages'>,
        ...salesChoice,
      })
      if (response.success === false) toast.error(response.message)
      else {
        toast.success(response.message)
        setBeverageId('')
      }
    } catch (error: any) {
      toast.error(error?.message || 'Failed to add beverage')
    }
  }

  const barFinalized = logs.some((log) => log.isFinalized)
  const dayCorrection = logs.some((log) => isAdminCorrection(log))
  const priorStaff = priorForBar.filter((log) => !isAdminCorrection(log))
  const priorCorrection = priorForBar.filter((log) => isAdminCorrection(log))

  const fillCarryOver = async (targetDate?: string) => {
    if (!currentPropertyId || !selectedBarId) {
      toast.error('Select a bar first')
      return
    }
    try {
      setAutofilling(true)
      let added = 0
      let lastMessage = ''
      for (let pass = 0; pass < 20; pass += 1) {
        const response = await autofillToday({
          propertyId: currentPropertyId as Id<'properties'>,
          barId: selectedBarId as Id<'bars'>,
          ...(targetDate ? { logDate: targetDate } : {}),
          ...(targetDate && viewingToday ? priorSalesChoice : salesChoice),
        })
        added += (response.added ?? 0) + (response.repaired ?? 0)
        lastMessage = response.message
        if (response.success === false) {
          toast.error(response.message)
          return
        }
        if ((response.remaining ?? 0) === 0) {
          if ((response.missing?.length ?? 0) > 0) toast.error(response.message)
          else toast.success(response.message)
          return
        }
      }
      if (added > 0) toast.success(lastMessage || `Opened ${added} drinks from the previous close`)
    } catch (error: any) {
      toast.error(error?.message || 'Failed to autofill stock from the previous close')
    } finally {
      setAutofilling(false)
    }
  }

  const handleAutofill = async () => {
    if (!viewingToday) return
    if (
      !confirm(
        'Fill any drinks still missing from today using the previous close? Drinks already on today\'s log stay as they are.',
      )
    ) {
      return
    }
    await fillCarryOver()
  }

  const handleSave = async (stockLogId: string, fallback: number) => {
    const raw = closingEdits[stockLogId]
    const closingStock = raw === undefined || raw === '' ? fallback : Number(raw)
    if (Number.isNaN(closingStock)) {
      toast.error('Closing stock must be a number')
      return
    }
    try {
      const wasteRaw = wasteEdits[stockLogId]
      const compRaw = compEdits[stockLogId]
      const wasteQuantity = wasteRaw === undefined || wasteRaw === '' ? undefined : Number(wasteRaw)
      const compQuantity = compRaw === undefined || compRaw === '' ? undefined : Number(compRaw)
      if (
        (wasteQuantity !== undefined && Number.isNaN(wasteQuantity)) ||
        (compQuantity !== undefined && Number.isNaN(compQuantity))
      ) {
        toast.error('Waste and comps must be numbers')
        return
      }
      setSavingId(stockLogId)
      const response = await saveClosing({
        stockLogId: stockLogId as Id<'userStockLogs'>,
        closingStock,
        wasteQuantity,
        compQuantity,
        ...salesChoice,
      })
      if (response.success === false) toast.error(response.message)
      else {
        toast.success(response.message)
        setClosingEdits((current) => {
          const next = { ...current }
          delete next[stockLogId]
          return next
        })
        setWasteEdits((current) => {
          const next = { ...current }
          delete next[stockLogId]
          return next
        })
        setCompEdits((current) => {
          const next = { ...current }
          delete next[stockLogId]
          return next
        })
      }
    } catch (error: any) {
      toast.error(error?.message || 'Failed to save closing stock')
    } finally {
      setSavingId(null)
    }
  }

  const clearSavedEdits = (ids: string[]) => {
    const drop = (current: Record<string, string>) => {
      const next = { ...current }
      for (const id of ids) delete next[id]
      return next
    }
    setClosingEdits(drop)
    setWasteEdits(drop)
    setCompEdits(drop)
  }

  const handleSaveAll = async () => {
    const openLogs = logs.filter((log) => !log.isFinalized && !isAdminCorrection(log))
    if (openLogs.length === 0) {
      toast.error('No open stock to save')
      return
    }
    const lines: Array<{
      stockLogId: Id<'userStockLogs'>
      closingStock: number
      wasteQuantity: number
      compQuantity: number
    }> = []
    for (const log of openLogs) {
      const closingRaw = closingEdits[log._id]
      const wasteRaw = wasteEdits[log._id]
      const compRaw = compEdits[log._id]
      const closingStock = closingRaw === undefined || closingRaw === '' ? log.closingStock : Number(closingRaw)
      const wasteQuantity = wasteRaw === undefined || wasteRaw === '' ? (log.wasteQuantity ?? 0) : Number(wasteRaw)
      const compQuantity = compRaw === undefined || compRaw === '' ? (log.compQuantity ?? 0) : Number(compRaw)
      const name = log.beverage?.name || 'A drink'
      if ([closingStock, wasteQuantity, compQuantity].some((value) => Number.isNaN(value))) {
        toast.error(`Enter numbers for ${name}`)
        return
      }
      const disappeared = log.totalStock - closingStock
      if (disappeared < 0 || wasteQuantity + compQuantity > disappeared) {
        toast.error(`${name} has closing, waste, or comps that do not fit the stock`)
        return
      }
      lines.push({
        stockLogId: log._id as Id<'userStockLogs'>,
        closingStock,
        wasteQuantity,
        compQuantity,
      })
    }

    setSavingAll(true)
    const savedIds: string[] = []
    try {
      for (let index = 0; index < lines.length; index += 10) {
        const batch = lines.slice(index, index + 10)
        const response = await saveClosings({ lines: batch, ...salesChoice })
        if (response.success !== true) {
          clearSavedEdits(savedIds)
          toast.error(
            savedIds.length > 0
              ? `${response.message} ${savedIds.length} already saved.`
              : response.message,
          )
          return
        }
        savedIds.push(...batch.map((line) => line.stockLogId))
      }
      clearSavedEdits(savedIds)
      toast.success(savedIds.length === 1 ? '1 stock row saved' : `${savedIds.length} stock rows saved`)
    } catch (error: any) {
      clearSavedEdits(savedIds)
      toast.error(error?.message || 'Failed to save stock')
    } finally {
      setSavingAll(false)
    }
  }

  const handleFinalize = async () => {
    if (!viewingToday) {
      toast.error('Only today can be finalized from this button')
      return
    }
    if (!selectedBarId) {
      toast.error('Select a bar first')
      return
    }
    if (
      !confirm(
        'Finalize today for this bar? Sales stay as counted. Stock issued afterwards is still added to this bar.',
      )
    )
      return
    try {
      const response = await finalizeToday({
        propertyId: currentPropertyId as Id<'properties'>,
        barId: selectedBarId as Id<'bars'>,
        ...salesChoice,
      })
      if (response.success === false) toast.error(response.message)
      else toast.success(response.message)
    } catch (error: any) {
      toast.error(error?.message || 'Failed to finalize today')
    }
  }

  const handleFinalizePrior = async () => {
    if (!currentPropertyId || !selectedBarId) {
      toast.error('Select a bar first')
      return
    }
    const closeMessage = viewingYesterday
      ? `Close ${bars.find((bar) => bar._id === selectedBarId)?.name || 'this bar'} for ${selectedDate}?`
      : `${priorCloseMessage} Close it now?`
    if (!confirm(closeMessage)) return
    try {
      const response = await finalizePriorDay({
        propertyId: currentPropertyId as Id<'properties'>,
        barId: selectedBarId as Id<'bars'>,
        ...priorSalesChoice,
      })
      if (response.success === false) toast.error(response.message)
      else toast.success(response.message)
    } catch (error: any) {
      toast.error(error?.message || 'Failed to close yesterday')
    }
  }

  return (
    <div className="w-full h-full">
      {canSelectProperty && properties.length > 1 && (
        <div className="mb-4 w-full lg:w-3/12">
          <label className="block text-sm mb-1">Property</label>
          <select
            className={selectClassName}
            value={currentPropertyId}
            onChange={(event) => {
              setPropertyId(event.target.value)
              setBarId('')
              setLogDate('')
            }}
          >
            {properties.map((property: any) => (
              <option key={property._id} value={property._id}>
                {property.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="mb-6">
        <div className="flex flex-col gap-3">
          {salesRoster?.mode === 'admin' && salesRoster.mustChoose && (
            <div className="w-full lg:w-3/12">
              <label className="block text-sm mb-1">Waiter</label>
              <select
                className={selectClassName}
                value={salesUserId}
                onChange={(event) => setSalesUserId(event.target.value)}
              >
                <option value="">Choose the waiter</option>
                {salesRoster.sellers.map((seller) => (
                  <option key={seller.userId} value={seller.userId}>
                    {seller.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {salesRoster?.mode === 'admin' && salesRoster.sellers.length === 1 && (
            <p className="text-sm text-gray-700 m-0">Sales for {salesRoster.sellers[0].name}</p>
          )}
          {salesRoster?.message && (
            <p className="text-sm text-amber-800 m-0">{salesRoster.message}</p>
          )}
          {priorRoster?.mode === 'admin' && priorRoster.mustChoose && priorForBar.length > 0 && (
            <div className="w-full lg:w-3/12">
              <label className="block text-sm mb-1">Previous shift&apos;s waiter</label>
              <select
                className={selectClassName}
                value={priorSalesUserId}
                onChange={(event) => setPriorSalesUserId(event.target.value)}
              >
                <option value="">Choose the waiter</option>
                {priorRoster.sellers.map((seller) => (
                  <option key={seller.userId} value={seller.userId}>
                    {seller.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex w-full flex-col gap-3 lg:flex-row lg:items-end">
            <div className="w-full lg:w-3/12">
              <label className="block text-sm mb-1">Bar</label>
              <select
                className={selectClassName}
                value={selectedBarId}
                onChange={(event) => setBarId(event.target.value)}
              >
                <option value="">Select a bar</option>
                {bars.map((bar) => (
                  <option key={bar._id} value={bar._id}>
                    {bar.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-full lg:w-3/12">
              <label className="block text-sm mb-1" htmlFor="my-stock-date">
                Date
              </label>
              <input
                id="my-stock-date"
                type="date"
                className={selectClassName}
                value={selectedDate}
                max={propertyToday || undefined}
                onChange={(event) => {
                  const next = event.target.value
                  if (!next || (propertyToday && next >= propertyToday)) {
                    setLogDate('')
                    return
                  }
                  setLogDate(next)
                }}
              />
            </div>
            {!knownPast && (
              <GuardedForm
                onSubmit={handleAdd}
                className="w-full min-w-0 lg:flex-1"
                fieldsetClassName="flex w-full flex-col gap-3 lg:flex-row lg:items-end lg:gap-0"
              >
                <div className="w-full lg:w-1/2">
                  <label className="block text-sm mb-1">Add beverage</label>
                  <select
                    className={selectClassName}
                    value={beverageId}
                    onChange={(event) => setBeverageId(event.target.value)}
                  >
                    <option value="">Select a beverage</option>
                    {availableBeverages.map((beverage) => (
                      <option key={beverage._id} value={beverage._id}>
                        {beverage.name}
                      </option>
                    ))}
                  </select>
                </div>
                <Button
                  variant="dark"
                  type="submit"
                  className="w-full shrink-0 lg:ml-4 lg:w-auto"
                  disabled={!selectedBarId || autofilling || priorHold || dayCorrection}
                  title={
                    dayCorrection
                      ? 'This day was reopened for an administrator correction in User Stock Logs'
                      : priorHold
                        ? priorCloseMessage
                        : undefined
                  }
                >
                  Add to today
                </Button>
                <Button
                  variant="outline-dark"
                  type="button"
                  className="w-full shrink-0 lg:ml-3 lg:w-auto"
                  disabled={!selectedBarId || barFinalized || dayCorrection || autofilling || priorHold}
                  title={
                    priorHold
                      ? priorCloseMessage
                      : barFinalized
                      ? 'Today is already finalized for this bar'
                      : "Add any drinks still missing from the previous shift's close"
                  }
                  onClick={handleAutofill}
                >
                  {autofilling ? 'Autofilling…' : 'Autofill'}
                </Button>
              </GuardedForm>
            )}
            {knownPast && (
              <Button type="button" variant="outline-dark" className="w-full lg:ml-4 lg:w-auto" onClick={() => setLogDate('')}>
                Today
              </Button>
            )}
          </div>
        </div>
        {selectedDate && !sheetStale && (
          <p className="text-sm text-gray-500 mt-2">
            {dayCorrection
              ? `Showing ${selectedDate}. An administrator reopened this day for correction. Update and finalize it in User Stock Logs.`
              : viewingToday
              ? `Date: ${selectedDate}. Opening stock is the previous shift's closing count for this bar. Sales belong to the person on rotation.`
              : viewingYesterday && (logs.length === 0 || logs.some((log) => !log.isFinalized))
                ? `Showing ${selectedDate}. Add any drinks still missing from the previous close, then finalize this day before today's stock can open.`
                : `Showing ${selectedDate}. This day's sheet is read-only.`}
          </p>
        )}
      </div>

      {!sheetStale && missingToday.length > 0 && (
        <section className="mb-6 rounded-md border border-amber-300 bg-amber-50 p-4">
          <h3 className="text-base font-semibold">
            {carryGap?.presentCount ?? 0} of {carryGap?.expectedCount ?? missingToday.length} drinks carried over
          </h3>
          <p className="mt-1 text-sm text-gray-700">
            These drinks closed above zero and are still missing from this sheet. Autofill adds them from the previous close. This day cannot be finalized until they are on the sheet.
          </p>
          <ul className="mt-2 list-disc pl-5 text-sm text-gray-800">
            {missingToday.map((drink) => (
              <li key={drink.beverageId}>
                {drink.name}: previous close {drink.closingStock}
              </li>
            ))}
          </ul>
          {(viewingToday || viewingYesterday) && !barFinalized && !dayCorrection && (
            <Button
              type="button"
              variant="dark"
              className="mt-3"
              disabled={autofilling || (viewingToday && priorHold)}
              onClick={() => fillCarryOver(viewingYesterday ? selectedDate : undefined)}
            >
              {autofilling ? 'Adding missing drinks…' : 'Add missing drinks'}
            </Button>
          )}
        </section>
      )}

      {!sheetStale && viewingToday && missingPrior.length > 0 && (
        <section className="mb-6 rounded-md border border-amber-300 bg-amber-50 p-4">
          <h3 className="text-base font-semibold">
            {priorCarryGap?.logDate ?? 'The previous day'} is missing {missingPrior.length === 1 ? '1 drink' : `${missingPrior.length} drinks`}
          </h3>
          <p className="mt-1 text-sm text-gray-700">
            {priorCarryGap?.canFill
              ? 'Today stays closed until those drinks are added to the previous sheet and that day is finalized.'
              : 'That day is already closed. An administrator must reopen it in User Stock Logs, add the missing drinks, and finalize it before today can open.'}
          </p>
          <ul className="mt-2 list-disc pl-5 text-sm text-gray-800">
            {missingPrior.map((drink) => (
              <li key={drink.beverageId}>
                {drink.name}: previous close {drink.closingStock}
              </li>
            ))}
          </ul>
          {priorCarryGap?.canFill && priorCarryGap.logDate && (
            <Button
              type="button"
              variant="dark"
              className="mt-3"
              disabled={autofilling}
              onClick={() => fillCarryOver(priorCarryGap.logDate)}
            >
              {autofilling ? 'Adding missing drinks…' : 'Add missing drinks to the previous day'}
            </Button>
          )}
        </section>
      )}

      {!sheetStale && viewingToday && missingToday.length === 0 && zeroClosesToday.length > 0 && logs.length > 0 && (
        <p className="mb-4 text-sm text-gray-600">
          {zeroClosesToday.length === 1
            ? `${zeroClosesToday[0].name} closed at zero and was not carried over.`
            : `${zeroClosesToday.length} drinks closed at zero and were not carried over: ${zeroClosesToday.map((drink) => drink.name).join(', ')}.`}
        </p>
      )}

      {!sheetStale && priorCorrection.length > 0 && (
        <section className="mb-6 rounded-md border border-amber-300 bg-amber-50 p-4">
          <h3 className="text-base font-semibold">Yesterday is open for correction</h3>
          <p className="mt-1 text-sm text-gray-700">
            An administrator reopened yesterday&apos;s {priorBarName} stock. It can only be updated and finalized in User Stock Logs.
            The next shift cannot sell until that is done.
          </p>
        </section>
      )}

      {!sheetStale && priorStaff.length > 0 && (
        <section className="mb-6 rounded-md border border-amber-300 bg-amber-50 p-4">
          <h3 className="text-base font-semibold">Close the previous shift first</h3>
          <p className="mt-1 text-sm text-gray-700">
            {priorCloseMessage} Anyone linked to {priorBarName} can save the count and close it.
            The next shift cannot autofill, start, or sell until this is done.
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full border bg-white">
              <thead className="bg-gray-50">
                <tr>
                  <th className="p-2 text-left text-sm">Beverage</th>
                  <StockColumn sectionId="opening">Opening</StockColumn>
                  <StockColumn sectionId="received">Received</StockColumn>
                  <StockColumn sectionId="total">Total</StockColumn>
                  <StockColumn sectionId="closing">Closing</StockColumn>
                  <StockColumn sectionId="waste">Waste</StockColumn>
                  <StockColumn sectionId="comps">Comps</StockColumn>
                  <th className="p-2 text-left text-sm">Action</th>
                </tr>
              </thead>
              <tbody>
                {priorStaff.map((log) => {
                  const closingValue = closingEdits[log._id] ?? String(log.closingStock)
                  const wasteValue = wasteEdits[log._id] ?? String(log.wasteQuantity ?? 0)
                  const compValue = compEdits[log._id] ?? String(log.compQuantity ?? 0)
                  return (
                    <tr key={log._id} className="border-t">
                      <td className="p-2">{log.beverage?.name || 'Unknown'}</td>
                      <td className="p-2">{log.openingStock}</td>
                      <td className="p-2">{log.newStockReceived}</td>
                      <td className="p-2 font-semibold">{log.totalStock}</td>
                      <td className="p-2">
                        <input
                          type="number"
                          min={0}
                          className={qtyInputClassName}
                          value={closingValue}
                          disabled={savingAll || savingId === log._id}
                          onChange={(event) =>
                            setClosingEdits((current) => ({
                              ...current,
                              [log._id]: event.target.value,
                            }))
                          }
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min={0}
                          className={qtyInputClassName}
                          value={wasteValue}
                          disabled={savingAll || savingId === log._id}
                          onChange={(event) =>
                            setWasteEdits((current) => ({
                              ...current,
                              [log._id]: event.target.value,
                            }))
                          }
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min={0}
                          className={qtyInputClassName}
                          value={compValue}
                          disabled={savingAll || savingId === log._id}
                          onChange={(event) =>
                            setCompEdits((current) => ({
                              ...current,
                              [log._id]: event.target.value,
                            }))
                          }
                        />
                      </td>
                      <td className="p-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="dark"
                          disabled={savingAll || savingId === log._id}
                          onClick={() => handleSave(log._id, log.closingStock)}
                        >
                          {savingId === log._id ? 'Saving…' : 'Save'}
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Button
            type="button"
            variant="success"
            className="mt-3"
            onClick={handleFinalizePrior}
            disabled={missingPrior.length > 0 || autofilling}
            title={missingPrior.length > 0 ? 'Add the missing carry-over drinks before finalizing' : undefined}
          >
            Finalize previous shift
          </Button>
        </section>
      )}

      {!sheetStale && priorStaff.length === 0 && openShiftsForBar.length > 0 && (
        <section className="mb-6 rounded-md border border-amber-300 bg-amber-50 p-4">
          <h3 className="text-base font-semibold">Close the previous shift first</h3>
          <p className="mt-1 text-sm text-gray-700">{priorCloseMessage}</p>
          <Button
            type="button"
            variant="success"
            className="mt-3"
            onClick={handleFinalizePrior}
            disabled={missingPrior.length > 0 || autofilling}
            title={missingPrior.length > 0 ? 'Add the missing carry-over drinks before finalizing' : undefined}
          >
            Finalize previous shift
          </Button>
        </section>
      )}

      {today === undefined || sheetStale || (viewingToday && autofilling && logs.length === 0) ? (
        <p className="text-gray-500">
          {viewingToday && autofilling && !sheetStale
            ? "Opening today from the previous shift's close…"
            : 'Loading stock…'}
        </p>
      ) : today.success === false ? (
        <p className="text-gray-600">{today.message}</p>
      ) : logs.length === 0 ? (
        <p className="text-gray-600">
          {priorCorrection.length > 0
            ? 'Today stays closed until an administrator finalizes yesterday in User Stock Logs.'
            : priorStaff.length > 0
            ? 'Today stays closed until the previous shift is finalized.'
            : openShiftsForBar.length > 0
              ? 'Today stays closed until the previous shift is finalized.'
            : knownPast
              ? `No stock was recorded for this bar on ${selectedDate}.`
              : "No drinks carried over from the previous shift. Add a beverage, wait for a store issue, or request stock."}
        </p>
      ) : (
        <>
        <DailySalesSummary
          logs={logs}
          closingEdits={closingEdits}
          wasteEdits={wasteEdits}
          compEdits={compEdits}
          currency={selectedProperty?.currency}
          showGrossProfit={showGrossProfit}
        />
        <div className="flex justify-end py-2">
          <ExportBar
            title="Bar stock"
            subtitle={selectedDate || undefined}
            rows={visibleLogs}
            columns={[
              { label: 'Beverage', value: (log) => log.beverage?.name || 'Unknown' },
              { label: 'Opening', value: (log) => log.openingStock },
              { label: 'Received', value: (log) => log.newStockReceived },
              { label: 'Total', value: (log) => log.totalStock },
              { label: 'Closing', value: (log) => closingEdits[log._id] ?? log.closingStock },
              { label: 'Waste', value: (log) => wasteEdits[log._id] ?? log.wasteQuantity ?? 0 },
              { label: 'Comps', value: (log) => compEdits[log._id] ?? log.compQuantity ?? 0 },
              { label: 'Sales', value: (log) => sheetSales(log, closingEdits, wasteEdits, compEdits).sales },
              {
                label: 'Amount',
                value: (log) =>
                  formatPropertyMoney(
                    sheetSales(log, closingEdits, wasteEdits, compEdits).sales * (log.beverage?.unitPrice ?? 0),
                    selectedProperty?.currency,
                  ),
              },
              { label: 'POS', value: (log) => log.posQuantity ?? 0 },
              { label: 'Variance', value: (log) => sheetSales(log, closingEdits, wasteEdits, compEdits).variance },
              { label: 'Status', value: (log) => (log.isFinalized ? 'Finalized' : 'Open') },
            ]}
          />
        </div>
        <TableSearch
          value={beverageQuery}
          placeholder="Search by beverage"
          setSearchQuery={setBeverageQuery}
          leading={
            canEditOpenRow && logs.some((log) => !log.isFinalized && !isAdminCorrection(log)) ? (
              <Button
                type="button"
                variant="success"
                onClick={handleSaveAll}
                disabled={savingAll || autofilling}
              >
                {savingAll ? 'Saving…' : `Save all (${logs.filter((log) => !log.isFinalized && !isAdminCorrection(log)).length})`}
              </Button>
            ) : null
          }
        />
        {visibleLogs.length === 0 ? (
          <p className="text-gray-600">No beverages match that search.</p>
        ) : (
        <>
        <div className="overflow-x-auto">
          <table className="min-w-full border">
            <thead className="bg-gray-50">
              <tr>
                <th className="p-2 text-left text-sm">SN</th>
                <th className="p-2 text-left text-sm">Beverage</th>
                <StockColumn sectionId="opening">Opening</StockColumn>
                <StockColumn sectionId="received">Received</StockColumn>
                <StockColumn sectionId="total">Total</StockColumn>
                <StockColumn sectionId="closing">Closing</StockColumn>
                <StockColumn sectionId="waste">Waste</StockColumn>
                <StockColumn sectionId="comps">Comps</StockColumn>
                <StockColumn sectionId="sales">Sales</StockColumn>
                <StockColumn sectionId="amount">Amount</StockColumn>
                <StockColumn sectionId="pos">POS</StockColumn>
                <StockColumn sectionId="variance">Variance</StockColumn>
                <th className="p-2 text-left text-sm">Status</th>
                <th className="p-2 text-left text-sm">Action</th>
              </tr>
            </thead>
            
            <tbody>
              {pageLogs.map((log, index) => {
                const closingValue = closingEdits[log._id] ?? String(log.closingStock)
                const wasteValue = wasteEdits[log._id] ?? String(log.wasteQuantity ?? 0)
                const compValue = compEdits[log._id] ?? String(log.compQuantity ?? 0)
                const closingNumber = Number(closingValue)
                const wasteNumber = Number(wasteValue)
                const compNumber = Number(compValue)
                const disappeared = Number.isNaN(closingNumber)
                  ? log.salesQuantity + (log.wasteQuantity ?? 0) + (log.compQuantity ?? 0)
                  : log.totalStock - closingNumber
                const sales =
                  disappeared -
                  (Number.isNaN(wasteNumber) ? 0 : wasteNumber) -
                  (Number.isNaN(compNumber) ? 0 : compNumber)
                const unitPrice = log.beverage?.unitPrice ?? 0
                const salesAmount = sales * unitPrice
                const posQuantity = log.posQuantity ?? 0
                const variance = sales - posQuantity
                return (
                  <tr key={log._id} className="border-t">
                    <td className="p-2">{(safePage - 1) * PAGE_SIZE + index + 1}</td>
                    <td className="p-2">{log.beverage?.name || 'Unknown'}</td>
                    <td className="p-2">{log.openingStock}</td>
                    <td className="p-2">{log.newStockReceived}</td>
                    <td className="p-2 font-semibold">{log.totalStock}</td>
                    <td className="p-2">
                      <input
                        type="number"
                        min={0}
                        className={qtyInputClassName}
                        value={closingValue}
                        disabled={!canEditOpenRow || log.isFinalized || isAdminCorrection(log) || savingAll || savingId === log._id}
                        onChange={(event) =>
                          setClosingEdits((current) => ({
                            ...current,
                            [log._id]: event.target.value,
                          }))
                        }
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        min={0}
                        className={qtyInputClassName}
                        value={wasteValue}
                        disabled={!canEditOpenRow || log.isFinalized || isAdminCorrection(log) || savingAll || savingId === log._id}
                        onChange={(event) =>
                          setWasteEdits((current) => ({
                            ...current,
                            [log._id]: event.target.value,
                          }))
                        }
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        min={0}
                        className={qtyInputClassName}
                        value={compValue}
                        disabled={!canEditOpenRow || log.isFinalized || isAdminCorrection(log) || savingAll || savingId === log._id}
                        onChange={(event) =>
                          setCompEdits((current) => ({
                            ...current,
                            [log._id]: event.target.value,
                          }))
                        }
                      />
                    </td>
                    <td className={`p-2 ${sales < 0 ? 'text-red-600' : ''}`}>{sales}</td>
                    <td className="p-2 whitespace-nowrap">
                      {formatPropertyMoney(salesAmount, selectedProperty?.currency)}
                    </td>
                    <td className="p-2">{posQuantity}</td>
                    <td
                      className={`p-2 ${variance > 0 ? 'text-red-600' : variance < 0 ? 'text-amber-700' : ''}`}
                    >
                      {variance}
                    </td>
                    <td className="p-2">
                      {isAdminCorrection(log) ? 'Correction' : log.isFinalized ? 'Finalized' : 'Open'}
                    </td>
                    <td className="p-2">
                      {canEditOpenRow && !log.isFinalized && !isAdminCorrection(log) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="dark"
                          disabled={sales < 0 || savingAll || savingId === log._id}
                          onClick={() => handleSave(log._id, log.closingStock)}
                        >
                          {savingId === log._id ? 'Saving…' : 'Save'}
                        </Button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {visibleLogs.length > 0 && (
          <Pagination>
            <PageControls
              page={safePage}
              pageCount={pageCount}
              onPageChange={(next) => setCurrentPage(Math.min(pageCount, Math.max(1, next)))}
            />
          </Pagination>
        )}
        </>
        )}
        </>
      )}

      {logs.length > 0 ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href="/admin/bar-management/stock-requests">
            <Button type="button" variant="outline-dark">
              Request stock
            </Button>
          </Link>
          {viewingToday && logs.some((log) => !log.isFinalized && !isAdminCorrection(log)) && (
            <Button
              type="button"
              variant="success"
              onClick={handleFinalize}
              disabled={missingToday.length > 0 || autofilling}
              title={missingToday.length > 0 ? 'Add the missing carry-over drinks before finalizing' : undefined}
            >
              Finalize today
            </Button>
          )}
          {viewingYesterday && logs.some((log) => !log.isFinalized && !isAdminCorrection(log)) && (
            <Button
              type="button"
              variant="success"
              onClick={handleFinalizePrior}
              disabled={missingToday.length > 0 || autofilling}
              title={missingToday.length > 0 ? 'Add the missing carry-over drinks before finalizing' : undefined}
            >
              Finalize yesterday
            </Button>
          )}
        </div>
      ) : (
        <div className="mt-4">
          <Link href="/admin/bar-management/stock-requests">
            <Button type="button" variant="outline-dark">
              Request stock
            </Button>
          </Link>
        </div>
      )}
    </div>
  )
}
