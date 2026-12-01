'use client'

import { FormEvent, useEffect, useState } from 'react'
import Link from 'next/link'
import { useConvexAuth, useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'
import { api } from '../../../../../convex/_generated/api'
import { Id } from '../../../../../convex/_generated/dataModel'
import { Button } from '../../../../../shared/button'
import { formatPropertyMoney, usePropertyCurrency } from '../../../inventory-management/components/money'

type LineDraft = {
  beverageId: string
  name: string
  unit: string
  qtyInStore: number
  reorderLevel: number
  suggestedQty: number
  quantity: string
  unitPrice: string
  reorderAlertId?: string
  fromAlert: boolean
}

function dateInputValue(timestamp?: number) {
  if (!timestamp) return ''
  return new Date(timestamp).toISOString().slice(0, 10)
}

export function OrderForm({
  propertyId,
  orderId,
  canAdjustCounts,
  readOnly,
  onSuccess,
  onClose,
}: {
  propertyId: string
  orderId?: Id<'barPurchaseOrders'>
  canAdjustCounts: boolean
  readOnly: boolean
  onSuccess: () => void
  onClose: () => void
}) {
  const { isAuthenticated } = useConvexAuth()
  const currency = usePropertyCurrency(propertyId || undefined)
  const propertyArgs = isAuthenticated && propertyId
    ? { propertyId: propertyId as Id<'properties'> }
    : 'skip'
  const suggestions = useQuery(api.barPurchaseOrders.suggestSupplyLines, propertyArgs)
  const beverages = useQuery(api.barPurchaseOrders.listOrderableBeverages, propertyArgs)
  const suppliersResponse = useQuery(
    api.suppliers.getAllSuppliers,
    propertyArgs === 'skip' ? 'skip' : { ...propertyArgs, activeOnly: true },
  )
  const orderResponse = useQuery(
    api.barPurchaseOrders.getBarPurchaseOrder,
    isAuthenticated && orderId ? { purchaseOrderId: orderId } : 'skip',
  )
  const createOrder = useMutation(api.barPurchaseOrders.createBarPurchaseOrder)
  const updateOrder = useMutation(api.barPurchaseOrders.updateBarPurchaseOrder)

  const [supplierId, setSupplierId] = useState('')
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<LineDraft[] | null>(null)
  const [addBeverageId, setAddBeverageId] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (lines !== null) return
    if (orderId) {
      if (!suggestions || !suggestions.success || !orderResponse?.success || !orderResponse.data) return
      const order = orderResponse.data
      const live = new Map(suggestions.data.map((line) => [line.beverageId, line]))
      setSupplierId(order.supplierId)
      setExpectedDeliveryDate(dateInputValue(order.expectedDeliveryDate))
      setNotes(order.notes ?? '')
      setLines(order.lines.map((line) => {
        const suggestion = live.get(line.beverageId)
        return {
          beverageId: line.beverageId,
          name: line.beverageName,
          unit: line.unitOfMeasure,
          qtyInStore: suggestion?.qtyInStore ?? line.qtyInStore,
          reorderLevel: suggestion?.reorderLevel ?? line.reorderLevel,
          suggestedQty: suggestion?.suggestedQty ?? line.suggestedQty,
          quantity: String(line.quantity),
          unitPrice: String(line.unitPrice),
          reorderAlertId: line.reorderAlertId ?? suggestion?.reorderAlertId,
          fromAlert: line.reorderAlertId !== undefined || suggestion !== undefined,
        }
      }))
      return
    }
    if (!suggestions || !suggestions.success) return
    setLines(suggestions.data.map((line) => ({
      beverageId: line.beverageId,
      name: line.name,
      unit: line.unitOfMeasure,
      qtyInStore: line.qtyInStore,
      reorderLevel: line.reorderLevel,
      suggestedQty: line.suggestedQty,
      quantity: String(line.suggestedQty),
      unitPrice: String(line.unitPrice),
      reorderAlertId: line.reorderAlertId,
      fromAlert: true,
    })))
  }, [lines, orderId, orderResponse, suggestions])

  const suppliers = suppliersResponse?.success ? suppliersResponse.data : []
  const orderable = beverages?.success ? beverages.data : []
  const locked = readOnly
  const money = (amount: number) => formatPropertyMoney(amount, currency)

  const updateLine = (beverageId: string, patch: Partial<LineDraft>) => {
    setLines((current) => current?.map((line) => (
      line.beverageId === beverageId ? { ...line, ...patch } : line
    )) ?? current)
  }

  const addBeverage = () => {
    if (!addBeverageId || !lines) return
    if (lines.some((line) => line.beverageId === addBeverageId)) {
      toast.error('That beverage is already on the order')
      return
    }
    const suggestion = suggestions?.data.find((line) => line.beverageId === addBeverageId)
    const beverage = orderable.find((line) => line.beverageId === addBeverageId)
    const source = suggestion ?? beverage
    if (!source) return
    setLines([
      ...lines,
      {
        beverageId: source.beverageId,
        name: source.name,
        unit: source.unitOfMeasure,
        qtyInStore: source.qtyInStore,
        reorderLevel: source.reorderLevel,
        suggestedQty: suggestion?.suggestedQty ?? 0,
        quantity: String(suggestion ? suggestion.suggestedQty : 1),
        unitPrice: String(source.unitPrice),
        reorderAlertId: suggestion?.reorderAlertId,
        fromAlert: Boolean(suggestion),
      },
    ])
    setAddBeverageId('')
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (locked || saving || !lines) return
    if (!supplierId) {
      toast.error('Choose a supplier')
      return
    }
    if (lines.length === 0) {
      toast.error('Add at least one supply')
      return
    }
    const payload = lines.map((line) => ({
      beverageId: line.beverageId as Id<'beverages'>,
      quantity: Number(line.quantity),
      unitPrice: Number(line.unitPrice),
      ...(line.reorderAlertId
        ? { reorderAlertId: line.reorderAlertId as Id<'reorderAlerts'> }
        : {}),
    }))
    if (payload.some((line) => !Number.isFinite(line.quantity) || line.quantity <= 0)) {
      toast.error('Each order count must be greater than 0')
      return
    }
    if (payload.some((line) => !Number.isFinite(line.unitPrice) || line.unitPrice < 0)) {
      toast.error('Each unit price must be 0 or more')
      return
    }
    setSaving(true)
    try {
      const args = {
        supplierId: supplierId as Id<'suppliers'>,
        expectedDeliveryDate: expectedDeliveryDate ? new Date(expectedDeliveryDate).getTime() : null,
        notes: notes.trim() ? notes.trim() : null,
        lines: payload,
      }
      const response = orderId
        ? await updateOrder({ purchaseOrderId: orderId, ...args })
        : await createOrder({ propertyId: propertyId as Id<'properties'>, ...args })
      if (response.success) {
        toast.success(response.message)
        onSuccess()
      } else {
        toast.error(response.message)
      }
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Could not save the purchase order')
    } finally {
      setSaving(false)
    }
  }

  if (orderId && orderResponse === undefined) {
    return <p className="p-2 text-sm text-gray-600">Loading purchase order...</p>
  }
  if (orderId && orderResponse && !orderResponse.success) {
    return <p className="p-2 text-sm text-red-700">{orderResponse.message || 'Purchase order not found'}</p>
  }
  if (lines === null) {
    return <p className="p-2 text-sm text-gray-600">Loading reorder alerts...</p>
  }

  const order = orderResponse?.success ? orderResponse.data : null
  const total = (lines ?? []).reduce((sum, line) => {
    const quantity = Number(line.quantity)
    const price = Number(line.unitPrice)
    if (!Number.isFinite(quantity) || !Number.isFinite(price)) return sum
    return sum + quantity * price
  }, 0)

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-sm text-gray-600">
        {canAdjustCounts
          ? 'Open reorder alerts fill the suggested count. Change Order qty when you want a different amount, or add a supply that is not on alert.'
          : 'Open reorder alerts fill this order. A manager can change those counts or remove an alert line. You can still add other supplies.'}
      </p>
      {order && (
        <p className="text-sm font-medium text-gray-800">
          {order.orderNumber} · {order.status}
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div>
          <label htmlFor="bar-po-supplier" className="mb-1 block text-sm font-medium">Supplier</label>
          <select
            id="bar-po-supplier"
            className="w-full rounded border p-2"
            value={supplierId}
            disabled={locked}
            onChange={(event) => setSupplierId(event.target.value)}
          >
            <option value="">Select a supplier</option>
            {order && !suppliers.some((supplier) => supplier._id === order.supplierId) && (
              <option value={order.supplierId}>{order.supplierName}</option>
            )}
            {suppliers.map((supplier) => (
              <option key={supplier._id} value={supplier._id}>{supplier.name}</option>
            ))}
          </select>
          {suppliersResponse?.success && suppliers.length === 0 && (
            <p className="mt-1 text-sm text-amber-800">
              No active suppliers yet.{' '}
              <Link href="/admin/inventory-management/supplier" className="text-blue-700">
                Add one under Inventory → Suppliers
              </Link>
              , then come back.
            </p>
          )}
        </div>
        <div>
          <label htmlFor="bar-po-date" className="mb-1 block text-sm font-medium">Expected delivery</label>
          <input
            id="bar-po-date"
            type="date"
            className="w-full rounded border p-2"
            value={expectedDeliveryDate}
            disabled={locked}
            onChange={(event) => setExpectedDeliveryDate(event.target.value)}
          />
        </div>
      </div>

      <div>
        <label htmlFor="bar-po-notes" className="mb-1 block text-sm font-medium">Notes</label>
        <textarea
          id="bar-po-notes"
          className="w-full max-w-md rounded border p-2"
          rows={2}
          maxLength={500}
          value={notes}
          disabled={locked}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>

      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b text-left text-gray-500">
              <th className="py-2 pr-3">Beverage</th>
              <th className="py-2 pr-3">On hand</th>
              <th className="py-2 pr-3">Reorder level</th>
              <th className="py-2 pr-3">Suggested</th>
              <th className="py-2 pr-3">Order qty</th>
              <th className="py-2 pr-3">Unit price</th>
              <th className="py-2 pr-3">Line total</th>
              {!locked && <th className="py-2"> </th>}
            </tr>
          </thead>
          <tbody>
            {(lines ?? []).length === 0 && (
              <tr>
                <td className="py-3 text-gray-600" colSpan={locked ? 7 : 8}>
                  No reorder alerts are waiting. Add a supply below.
                </td>
              </tr>
            )}
            {(lines ?? []).map((line) => {
              const quantity = Number(line.quantity)
              const price = Number(line.unitPrice)
              const lineTotal = Number.isFinite(quantity) && Number.isFinite(price) ? quantity * price : 0
              const countLocked = locked || (line.fromAlert && !canAdjustCounts)
              const changed = line.fromAlert && Number.isFinite(quantity) && Math.abs(quantity - line.suggestedQty) >= 0.0005
              return (
                <tr key={line.beverageId} className="border-b align-top">
                  <td className="py-2 pr-3">
                    <div className="font-medium text-gray-900">{line.name}</div>
                    <div className="text-xs text-gray-500">
                      {line.fromAlert ? 'From reorder alert' : 'Added supply'} · {line.unit}
                    </div>
                  </td>
                  <td className="py-2 pr-3">{line.qtyInStore}</td>
                  <td className="py-2 pr-3">{line.reorderLevel}</td>
                  <td className="py-2 pr-3">{line.fromAlert ? line.suggestedQty : '—'}</td>
                  <td className="py-2 pr-3">
                    <input
                      aria-label={`Order quantity for ${line.name}`}
                      type="number"
                      min="0"
                      step="any"
                      className="w-24 rounded border p-1 disabled:bg-gray-100"
                      value={line.quantity}
                      disabled={countLocked}
                      onChange={(event) => updateLine(line.beverageId, { quantity: event.target.value })}
                    />
                    {changed && <div className="text-xs text-amber-700">Changed from the alert</div>}
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      aria-label={`Unit price for ${line.name}`}
                      type="number"
                      min="0"
                      step="0.01"
                      className="w-28 rounded border p-1 disabled:bg-gray-100"
                      value={line.unitPrice}
                      disabled={locked}
                      onChange={(event) => updateLine(line.beverageId, { unitPrice: event.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-3">{money(lineTotal)}</td>
                  {!locked && (
                    <td className="py-2">
                      {(!line.fromAlert || canAdjustCounts) && (
                        <button
                          type="button"
                          className="text-sm text-red-700"
                          onClick={() => setLines((current) => current?.filter((row) => row.beverageId !== line.beverageId) ?? current)}
                        >
                          Remove
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {!locked && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-full max-w-xs">
            <label htmlFor="bar-po-add" className="mb-1 block text-sm font-medium">Add a supply</label>
            <select
              id="bar-po-add"
              className="w-full rounded border p-2"
              value={addBeverageId}
              onChange={(event) => setAddBeverageId(event.target.value)}
            >
              <option value="">Select a beverage</option>
              {orderable.map((beverage) => (
                <option key={beverage.beverageId} value={beverage.beverageId}>{beverage.name}</option>
              ))}
            </select>
          </div>
          <Button type="button" variant="secondary" onClick={addBeverage} disabled={!addBeverageId}>
            Add
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <p className="text-sm font-medium text-gray-800">Total {money(total)}</p>
        <div className="flex gap-2">
          <Button type="button" variant="light" onClick={onClose}>Close</Button>
          {!locked && (
            <Button type="submit" variant="primary" disabled={saving || lines === null}>
              {saving ? 'Saving...' : orderId ? 'Save changes' : 'Raise purchase order'}
            </Button>
          )}
        </div>
      </div>
    </form>
  )
}
