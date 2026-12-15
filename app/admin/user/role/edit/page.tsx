'use client'

import { BackLink } from '../../../../../shared/pageHeader';
import { useQuery, useConvexAuth } from 'convex/react';
import { useSearchParams } from 'next/navigation';
import React from 'react'
import { api } from '../../../../../convex/_generated/api';
import { Id } from '../../../../../convex/_generated/dataModel';
import Spinner from '../../../../../shared/spinner';
import { FormComponent } from '../components/editRoleForm';
import { RolePropertySelect, useRoleProperty } from '../components/roleProperty';
import { roleDescriptionParts, roleSummaryText } from '../../../../../convex/lib/roleText';

export default function Page() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const searchParams = useSearchParams();
  const id = searchParams.get("role_id") ?? null;
  const { properties, propertyId, setPropertyId } = useRoleProperty(searchParams.get('propertyId'));
  const response = useQuery(
    api.roles.getRole,
    !isLoading && isAuthenticated && id ? { role_id: id as Id<'roles'> } : 'skip',
  );

  if (isLoading || response === undefined) {
    return <div className='w-full h-screen flex items-center justify-center'><Spinner  size='sm'  /></div>;
  }
  if (!response.success || !response.data) {
    return <div className="p-4 text-gray-600">{response.message ?? 'No data available!'}</div>;
  }

  const role = response.data;
  const description = roleDescriptionParts(role);

  return (
    <div className='w-full p-4 bg-white'>
      <header className="w-full border-b mb-4 pb-3 flex justify-between items-start gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-gray-800">Update {role.name}</h1>
        <p className="text-gray-600">Update this role’s summary and description. People with this role pick up a permission change on their next request.</p>
      </div>
        <BackLink />
      </header>

      <div className="mb-4">
        <RolePropertySelect
          properties={properties}
          propertyId={propertyId}
          onChange={setPropertyId}
        />
      </div>

      <FormComponent
        id={role._id}
        name={role.name}
        summary={roleSummaryText(role) ?? ''}
        reportsTo={description.reportsTo ?? ''}
        descriptionSummary={description.summary ?? ''}
        responsibilities={description.responsibilities ?? ''}
        qualifications={description.qualifications ?? ''}
        permissions={role.permissions}
        isSystemRole={role.isSystemRole}
        propertyId={propertyId || undefined}
      />
    </div>
  );
}

