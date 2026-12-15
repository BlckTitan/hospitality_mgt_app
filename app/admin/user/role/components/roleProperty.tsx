'use client';

import { useQuery } from 'convex/react';
import { useState } from 'react';
import { api } from '../../../../../convex/_generated/api';
import { Id } from '../../../../../convex/_generated/dataModel';

export function useRoleProperty(initialId?: string | null) {
  const propertiesResponse = useQuery(api.property.listAccessibleProperties, {});
  const properties = propertiesResponse?.data ?? [];
  const [picked, setPicked] = useState(initialId ?? '');
  const known = properties.some((property) => property._id === picked);
  const propertyId = (known ? picked : (properties[0]?._id ?? '')) as Id<'properties'> | '';

  return {
    loading: propertiesResponse === undefined,
    properties,
    propertyId,
    setPropertyId: setPicked,
  };
}

export function RolePropertySelect({
  properties,
  propertyId,
  onChange,
}: {
  properties: { _id: string; name: string }[];
  propertyId: string;
  onChange: (propertyId: string) => void;
}) {
  if (properties.length < 2) return null;

  return (
    <label className="text-sm text-gray-700">
      Property
      <select
        className="mt-1 block min-w-[12rem] rounded-md border border-gray-300 px-3 py-2 text-sm"
        value={propertyId}
        onChange={(event) => onChange(event.target.value)}
      >
        {properties.map((property) => (
          <option key={property._id} value={property._id}>
            {property.name}
          </option>
        ))}
      </select>
    </label>
  );
}
