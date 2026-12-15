'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { BackLink } from '../../../../../shared/pageHeader';
import RoleAudit from '../components/roleAudit';
import { RolePropertySelect, useRoleProperty } from '../components/roleProperty';

export default function RoleAuditPage() {
  const searchParams = useSearchParams();
  const { loading, properties, propertyId, setPropertyId } = useRoleProperty(
    searchParams.get('propertyId'),
  );

  return (
    <div className="w-full bg-white p-4">
      <header className="mb-4 flex items-start justify-between gap-3 border-b pb-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-800">Role changes</h1>
          <p className="text-gray-600">
            Who created, updated, or deleted a role, and which permissions changed.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/admin/user/role" className="text-sm font-medium text-blue-700 underline">
            Roles
          </Link>
          <BackLink />
        </div>
      </header>

      {loading ? (
        <p className="text-gray-600">Loading…</p>
      ) : properties.length === 0 ? (
        <p className="text-gray-600">No properties yet.</p>
      ) : (
        <div className="space-y-4">
          <RolePropertySelect
            properties={properties}
            propertyId={propertyId}
            onChange={setPropertyId}
          />
          {propertyId && <RoleAudit propertyId={propertyId} />}
        </div>
      )}
    </div>
  );
}
