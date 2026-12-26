'use client'

import { useState } from 'react'
import { useQuery } from 'convex/react';
import { useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { toast } from 'sonner'
import { api } from '../../../../../convex/_generated/api'
import { Id } from '../../../../../convex/_generated/dataModel'
import { Button } from '../../../../../shared/button'
import BootstrapModal from '../../../../../shared/modal'
import { ExportBar } from '../../../../../shared/exportBar'
import { formatPropertyMoney, usePropertyCurrency } from '../../../inventory-management/components/money'
import { OrderForm } from './orderForm'

const STATUS_CLASS: Record<string, string> = {
  draft: 'bg-gray-500',
  sent: 'bg-blue-600',
  received: 'bg-green-700',
  cancelled: 'bg-red-600',
}

export default function PurchaseOrders({
  currentPropertyId,
  canUpdate,
  canManage,
}: {
  currentPropertyId: Id<'properties'>
  canUpdate: boolean
  canManage: boolean
}) {
  const orders = useQuery(api.barPurchaseOrders.listBarPurchaseOrders, { propertyId: currentPropertyId })
  const currency = usePropertyCurrency(currentPropertyId)
  const setStatus = useMutation(api.barPurchaseOrders.setBarPurchaseOrderStatus)
  const receiveOrder = useMutation(api.barPurchaseOrders.receiveBarPurchaseOrder)
  const [openId, setOpenId] = useState<Id<'barPurchaseOrders'> | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const run = async (id: Id<'barPurchaseOrders'>, action: 'sent' | 'cancelled' | 'receive') => {
    setBusyId(id)
    try {
      const response = action === 'receive'
        ? await receiveOrder({ purchaseOrderId: id })
        : await setStatus({ purchaseOrderId: id, status: action })
      if (response.success) toast.success(response.message)
      else toast.error(response.message)
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Could not update the purchase order')
    } finally {
      setBusyId(null)
    }
  }

  if (orders === undefined) return <p className="p-4">Loading</p>
  const rows = orders.success ? orders.data : []
  const openRow = rows.find((row) => row._id === openId)
  const editable = Boolean(openRow && canUpdate && (openRow.status === 'draft' || openRow.status === 'sent'))

  return (
    <div className="w-full">
      <div className="flex justify-end py-2">
        <ExportBar
          title="Bar purchase orders"
          filename="bar-purchase-orders"
          rows={rows}
          columns={[
            { label: 'Order', value: (row) => row.orderNumber },
            { label: 'Supplier', value: (row) => row.supplierName },
            { label: 'Date', value: (row) => new Date(row.orderDate).toLocaleDateString() },
            { label: 'Lines', value: (row) => row.lineCount },
            { label: 'Total', value: (row) => formatPropertyMoney(row.totalAmount, currency) },
            { label: 'Status', value: (row) => row.status },
          ]}
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border text-sm">
          <thead>
            <tr className="bg-slate-50 text-left">
              <th className="p-2">Order</th>
              <th className="p-2">Supplier</th>
              <th className="p-2">Date</th>
              <th className="p-2">Lines</th>
              <th className="p-2">Total</th>
              <th className="p-2">Status</th>
              <th className="p-2">Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td className="p-3" colSpan={7}>No bar purchase orders yet.</td>
              </tr>
            )}
            {rows.map((row) => {
              const open = row.status === 'draft' || row.status === 'sent'
              return (
                <tr key={row._id} className="border-t">
                  <td className="p-2">
                    <button type="button" className="text-blue-700" onClick={() => setOpenId(row._id)}>
                      {row.orderNumber}
                    </button>
                  </td>
                  <td className="p-2">{row.supplierName}</td>
                  <td className="p-2">{new Date(row.orderDate).toLocaleDateString()}</td>
                  <td className="p-2">{row.lineCount}</td>
                  <td className="p-2">{formatPropertyMoney(row.totalAmount, currency)}</td>
                  <td className="p-2">
                    <span className={`rounded px-2 py-1 text-white ${STATUS_CLASS[row.status] || 'bg-gray-500'}`}>
                      {row.status}
                    </span>
                  </td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline-primary" size="sm" onClick={() => setOpenId(row._id)}>
                        {canUpdate && open ? 'Edit counts' : 'View'}
                      </Button>
                      {canManage && row.status === 'draft' && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busyId === row._id}
                          onClick={() => {
                            if (confirm(`Mark ${row.orderNumber} as sent to the supplier?`)) {
                              void run(row._id, 'sent')
                            }
                          }}
                        >
                          Mark sent
                        </Button>
                      )}
                      {canManage && open && (
                        <Button
                          variant="success"
                          size="sm"
                          disabled={busyId === row._id}
                          onClick={() => {
                            if (confirm(`Receive ${row.orderNumber} into the bar store? On-hand bottles and bottle cost will update.`)) {
                              void run(row._id, 'receive')
                            }
                          }}
                        >
                          Receive
                        </Button>
                      )}
                      {canManage && open && (
                        <Button
                          variant="outline-danger"
                          size="sm"
                          disabled={busyId === row._id}
                          onClick={() => {
                            if (confirm(`Cancel ${row.orderNumber}? Its reorder alerts will open again.`)) {
                              void run(row._id, 'cancelled')
                            }
                          }}
                        >
                          Cancel
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <BootstrapModal
        show={openId !== null}
        onHide={() => setOpenId(null)}
        className="max-w-2xl"
        heading={openRow ? openRow.orderNumber : 'Purchase order'}
        body={openId && (
          <OrderForm
            key={openId}
            propertyId={currentPropertyId}
            orderId={openId}
            canAdjustCounts={canUpdate}
            readOnly={!editable}
            onSuccess={() => setOpenId(null)}
            onClose={() => setOpenId(null)}
          />
        )}
      />
    </div>
  )
}
