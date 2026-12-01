'use client'

import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useQuery } from 'convex/react'
import { FcPlus } from 'react-icons/fc'
import { api } from '../../../../convex/_generated/api'
import { Id } from '../../../../convex/_generated/dataModel'
import { BackLink } from '../../../../shared/pageHeader'
import { Button } from '../../../../shared/button'
import BootstrapModal from '../../../../shared/modal'
import { usePermissions } from '../../../../hooks/usePermissions'
import { useCanSelectProperty } from '../../../../hooks/useCanSelectProperty'
import { BarManagementPageGuide } from '../components/barManagementPageGuide'
import PurchaseOrders from './components/purchaseOrders'
import { OrderForm } from './components/orderForm'

export default function Page() {
  const searchParams = useSearchParams()
  const [modalShow, setModalShow] = useState(false)
  const [propertyId, setPropertyId] = useState('')
  const { hasGranularPermission } = usePermissions()
  const canSelectProperty = useCanSelectProperty()
  const canCreate = hasGranularPermission('inventory.create')
  const canUpdate = hasGranularPermission('inventory.update')
  const canManage = canCreate || canUpdate

  const propertiesResponse = useQuery(api.property.listAccessibleProperties, {})
  const properties = propertiesResponse?.data || []
  const currentPropertyId = (propertyId || properties[0]?._id || '') as Id<'properties'> | ''

  useEffect(() => {
    if (searchParams.get('raise') === '1' && canCreate && currentPropertyId) {
      setModalShow(true)
    }
  }, [searchParams, canCreate, currentPropertyId])

  if (propertiesResponse === undefined) {
    return <div className="flex h-full w-full items-center justify-center">Loading...</div>
  }

  if (properties.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <p className="text-xl">No properties yet!</p>
      </div>
    )
  }

  return (
    <div className="w-full bg-white p-4">
      <header className="mb-4 flex items-start justify-between gap-3 border-b pb-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-800">Purchase orders</h1>
          <BarManagementPageGuide page="purchase-orders" />
        </div>
        <div className="flex items-center gap-3">
          <BackLink />
          {canCreate && (
            <Button variant="light" className="cursor-pointer" circle onClick={() => setModalShow(true)}>
              <FcPlus className="h-8 w-8" />
            </Button>
          )}
        </div>
      </header>

      {canSelectProperty && properties.length > 1 && (
        <div className="mb-4 w-full lg:w-3/12">
          <label htmlFor="bar-po-property" className="mb-1 block text-sm">Property</label>
          <select
            id="bar-po-property"
            className="w-full rounded-md border border-gray-300 px-3 py-2"
            value={currentPropertyId}
            onChange={(event) => setPropertyId(event.target.value)}
          >
            {properties.map((property) => (
              <option key={property._id} value={property._id}>{property.name}</option>
            ))}
          </select>
        </div>
      )}

      {currentPropertyId && (
        <PurchaseOrders
          currentPropertyId={currentPropertyId}
          canUpdate={canUpdate}
          canManage={canManage}
        />
      )}

      <BootstrapModal
        show={modalShow}
        onHide={() => setModalShow(false)}
        className="max-w-6xl"
        heading="Raise purchase order"
        body={currentPropertyId && (
          <OrderForm
            key={currentPropertyId}
            propertyId={currentPropertyId}
            canAdjustCounts={canUpdate}
            readOnly={false}
            onSuccess={() => setModalShow(false)}
            onClose={() => setModalShow(false)}
          />
        )}
      />
    </div>
  )
}
