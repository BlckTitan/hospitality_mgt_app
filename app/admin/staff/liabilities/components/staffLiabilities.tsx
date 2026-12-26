'use client'

import { useQuery } from 'convex/react';
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import Link from 'next/link'
import { FormEvent, Fragment, useState } from 'react'
import { Button } from '../../../../../shared/button'
import { toast } from 'sonner'
import { api } from '../../../../../convex/_generated/api'
import { Id } from '../../../../../convex/_generated/dataModel'
import { formatPropertyMoney, usePropertyCurrency } from '../../../inventory-management/components/money'
import { useCanSelectProperty } from '../../../../../hooks/useCanSelectProperty'
import { usePermissions } from '../../../../../hooks/usePermissions'
import { isFloorServiceOnly } from '../../../../../lib/staff-scope'
import { ExportBar } from '../../../../../shared/exportBar'
import { DEPARTMENT_LABELS, SHIFT_DEPARTMENTS } from '../../../shift-management/shift/components/validation'

type StatusFilter = 'all' | 'pending' | 'approved' | 'waived' | 'collected' | 'deducted'

const selectClassName = 'w-full px-3 py-2 border border-gray-300 rounded-md text-sm'

function todayDateKey() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

export default function StaffLiabilities() {
  const propertiesResponse = useQuery(api.property.listAccessibleProperties, {})
  const properties = propertiesResponse?.data ?? []
  const canSelectProperty = useCanSelectProperty()
  const { roles } = usePermissions()
  const floorStaff = isFloorServiceOnly(roles)
  const [propertyId, setPropertyId] = useState('')
  const currentPropertyId = (propertyId || properties[0]?._id || '') as Id<'properties'> | ''
  const currency = usePropertyCurrency(currentPropertyId || undefined)

  const [status, setStatus] = useState<StatusFilter>('pending')
  const [department, setDepartment] = useState('')
  const [filterDate, setFilterDate] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [kind, setKind] = useState<'cash_shortage' | 'stock_shortage'>('stock_shortage')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [liabilityDateKey, setLiabilityDateKey] = useState(todayDateKey)
  const [busy, setBusy] = useState(false)

  const departmentArg =
    department && (SHIFT_DEPARTMENTS as readonly string[]).includes(department)
      ? (department as (typeof SHIFT_DEPARTMENTS)[number])
      : undefined
  const servers = useQuery(
    api.staffLiabilities.listLiabilityStaff,
    currentPropertyId && !floorStaff
      ? {
          propertyId: currentPropertyId,
          ...(departmentArg ? { department: departmentArg } : {}),
        }
      : 'skip',
  )
  const list = useQuery(
    api.staffLiabilities.listStaffLiabilities,
    currentPropertyId
      ? {
          propertyId: currentPropertyId,
          ...(status === 'all' ? {} : { status }),
          ...(filterDate ? { liabilityDateKey: filterDate } : {}),
          ...(departmentArg ? { department: departmentArg } : {}),
        }
      : 'skip',
  )

  const createLiability = useMutation(api.staffLiabilities.createStaffLiability)
  const setLiabilityDate = useMutation(api.staffLiabilities.setStaffLiabilityDate)
  const approveLiability = useMutation(api.staffLiabilities.approveStaffLiability)
  const waiveLiability = useMutation(api.staffLiabilities.waiveStaffLiability)
  const collectLiability = useMutation(api.staffLiabilities.collectStaffLiability)

  if (propertiesResponse === undefined) return <p className="p-4">Loading</p>
  if (properties.length === 0) return <p className="text-xl">No properties yet!</p>

  const money = (n: number) => formatPropertyMoney(n, currency)
  const ownOnly = floorStaff || list?.ownOnly === true
  const staffOptions = servers?.data ?? []

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault()
    if (!currentPropertyId || !employeeId) {
      toast.error('Select staff')
      return
    }
    const value = Number(amount)
    if (Number.isNaN(value) || value <= 0) {
      toast.error('Enter a valid amount')
      return
    }
    if (!liabilityDateKey) {
      toast.error('Choose a date')
      return
    }
    setBusy(true)
    try {
      const response = await createLiability({
        propertyId: currentPropertyId,
        employeeId: employeeId as Id<'staffs'>,
        kind,
        amount: value,
        reason,
        liabilityDateKey,
      })
      if (response.success) {
        toast.success(response.message)
        setAmount('')
        setReason('')
      } else toast.error(response.message)
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Create failed')
    } finally {
      setBusy(false)
    }
  }

  const run = async (
    action: () => Promise<{ success: boolean; message: string }>,
  ) => {
    setBusy(true)
    try {
      const response = await action()
      if (response.success) toast.success(response.message)
      else toast.error(response.message)
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-end">
        {canSelectProperty && (
        <label className="text-sm">
          Property
          <select
            className={selectClassName + ' mt-1 min-w-[12rem]'}
            value={currentPropertyId}
            onChange={(e) => setPropertyId(e.target.value)}
          >
            {properties.map((p) => (
              <option key={p._id} value={p._id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        )}
        <label className="text-sm">
          Department
          <select
            className={selectClassName + ' mt-1 min-w-[12rem]'}
            value={department}
            onChange={(e) => {
              setDepartment(e.target.value)
              setEmployeeId('')
            }}
          >
            <option value="">All departments</option>
            {SHIFT_DEPARTMENTS.map((item) => (
              <option key={item} value={item}>
                {DEPARTMENT_LABELS[item]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Status
          <select
            className={selectClassName + ' mt-1 min-w-[10rem]'}
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
          >
            <option value="all">All</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="collected">Collected</option>
            <option value="deducted">Deducted</option>
            <option value="waived">Waived</option>
          </select>
        </label>
        <label className="text-sm">
          On date
          <input
            className={selectClassName + ' mt-1'}
            type="date"
            value={filterDate}
            onChange={(e) => setFilterDate(e.target.value)}
          />
        </label>
        {filterDate && (
          <button
            type="button"
            className="text-sm underline"
            onClick={() => setFilterDate('')}
          >
            Clear date
          </button>
        )}
        <Link href="/admin/bar-management/pos/cash-up" className="text-sm underline ms-auto">
          POS cash-up
        </Link>
      </div>

      {!ownOnly && (
      <GuardedForm onSubmit={handleCreate} className="border rounded-md p-3 max-w-xl space-y-2">
        <h4 className="text-base font-semibold m-0">Manual shortage liability</h4>
        <p className="text-xs text-gray-500 m-0">
          Record a shortage against any employee. Cash shortages from the bar still arrive from cash-up.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="text-sm">
            Staff
            <select
              className={selectClassName + ' mt-1'}
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              required
            >
              <option value="">Select</option>
              {SHIFT_DEPARTMENTS.map((item) => {
                const people = staffOptions.filter((s) => s.department === item)
                if (people.length === 0) return null
                return (
                  <optgroup key={item} label={DEPARTMENT_LABELS[item]}>
                    {people.map((s) => (
                      <option key={s.employeeId} value={s.employeeId}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                )
              })}
            </select>
          </label>
          <label className="text-sm">
            Kind
            <select
              className={selectClassName + ' mt-1'}
              value={kind}
              onChange={(e) => setKind(e.target.value as typeof kind)}
            >
              <option value="stock_shortage">Stock shortage</option>
              <option value="cash_shortage">Cash shortage</option>
            </select>
          </label>
          <label className="text-sm">
            Amount
            <input
              className={selectClassName + ' mt-1'}
              type="number"
              min={0}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </label>
          <label className="text-sm">
            Reason
            <input
              className={selectClassName + ' mt-1'}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </label>
          <label className="text-sm">
            Date
            <input
              className={selectClassName + ' mt-1'}
              type="date"
              value={liabilityDateKey}
              onChange={(e) => setLiabilityDateKey(e.target.value)}
              required
            />
          </label>
        </div>
        <Button type="submit" variant="dark" size="sm" disabled={busy}>
          Create pending liability
        </Button>
      </GuardedForm>
      )}

      <div className="flex justify-end py-2">
        <ExportBar
          title="Staff liabilities"
          subtitle={
            [
              departmentArg ? DEPARTMENT_LABELS[departmentArg] : undefined,
              filterDate ? `On ${filterDate}` : undefined,
              status === 'all' ? undefined : status,
            ]
              .filter(Boolean)
              .join(' · ') || undefined
          }
          rows={list?.data ?? []}
          columns={[
            { label: 'Date', value: (row) => row.liabilityDateKey ?? '' },
            { label: 'Department', value: (row) => DEPARTMENT_LABELS[row.department] },
            { label: 'Staff', value: (row) => row.staffName },
            { label: 'Kind', value: (row) => row.kind },
            { label: 'Reason', value: (row) => row.reason },
            { label: 'Amount', value: (row) => money(row.amount) },
            { label: 'Remaining', value: (row) => money(row.remainingAmount) },
            { label: 'Status', value: (row) => row.status },
          ]}
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b text-left">
              <th className="py-2 pr-2">Date</th>
              <th className="py-2 pr-2">Department</th>
              <th className="py-2 pr-2">Staff</th>
              <th className="py-2 pr-2">Kind</th>
              <th className="py-2 pr-2">Reason</th>
              <th className="py-2 pr-2 text-right">Amount</th>
              <th className="py-2 pr-2 text-right">Remaining</th>
              <th className="py-2 pr-2">Status</th>
              <th className="py-2 pr-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {(list?.data ?? []).map((row, index, rows) => (
              <Fragment key={row._id}>
              {row.department !== rows[index - 1]?.department && (
                <tr className="bg-gray-50">
                  <td colSpan={9} className="py-2 pr-2 font-semibold text-gray-700">
                    {DEPARTMENT_LABELS[row.department]}
                  </td>
                </tr>
              )}
              <tr className="border-b align-top">
                <td className="py-2 pr-2">
                  {ownOnly ? (
                    row.liabilityDateKey || '—'
                  ) : (
                    <input
                      className="px-2 py-1 border border-gray-300 rounded-md text-sm"
                      type="date"
                      aria-label={`Date for ${row.staffName}`}
                      value={row.liabilityDateKey ?? ''}
                      disabled={busy}
                      onChange={(e) => {
                        const next = e.target.value
                        if (!next || next === row.liabilityDateKey) return
                        void run(() =>
                          setLiabilityDate({ liabilityId: row._id, liabilityDateKey: next }),
                        )
                      }}
                    />
                  )}
                </td>
                <td className="py-2 pr-2">{DEPARTMENT_LABELS[row.department]}</td>
                <td className="py-2 pr-2">{row.staffName}</td>
                <td className="py-2 pr-2">{row.kind}</td>
                <td className="py-2 pr-2 max-w-[16rem]">{row.reason}</td>
                <td className="py-2 pr-2 text-right">{money(row.amount)}</td>
                <td className="py-2 pr-2 text-right">{money(row.remainingAmount)}</td>
                <td className="py-2 pr-2">{row.status}</td>
                <td className="py-2 pr-2">
                  {ownOnly ? null : (
                  <div className="flex flex-wrap gap-1">
                    {row.status === 'pending' && (
                      <Button
                        size="sm"
                        variant="dark"
                        disabled={busy}
                        onClick={() =>
                          void run(() => approveLiability({ liabilityId: row._id }))
                        }
                      >
                        Approve
                      </Button>
                    )}
                    {(row.status === 'pending' || row.status === 'approved') && (
                      <>
                        <Button
                          size="sm"
                          variant="outline-dark"
                          disabled={busy}
                          onClick={() =>
                            void run(() => collectLiability({ liabilityId: row._id }))
                          }
                        >
                          Collect
                        </Button>
                        <Button
                          size="sm"
                          variant="outline-secondary"
                          disabled={busy}
                          onClick={() =>
                            void run(() => waiveLiability({ liabilityId: row._id }))
                          }
                        >
                          Waive
                        </Button>
                      </>
                    )}
                  </div>
                  )}
                </td>
              </tr>
              </Fragment>
            ))}
            {(list?.data?.length ?? 0) === 0 && (
              <tr>
                <td colSpan={9} className="py-4 text-gray-500">
                  No liabilities for this filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
