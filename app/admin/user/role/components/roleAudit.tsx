'use client';

import { usePaginatedQuery } from 'convex/react';
import { api } from '../../../../../convex/_generated/api';
import { Id } from '../../../../../convex/_generated/dataModel';
import { PERMISSION_GROUPS } from '../../../../../lib/data';
import { Button } from '../../../../../shared/button';
import TableComponent, { TableColumn } from '../../../../../shared/table';

const PERMISSION_LABELS = new Map(
  PERMISSION_GROUPS.flatMap((group) =>
    group.permissions.map((permission) => [permission.key, permission.label] as const),
  ),
);

type PermissionMap = Record<string, boolean> | null;

type RoleAuditRow = {
  id: string;
  performedBy: string;
  performedByEmail: string | null;
  action: 'created' | 'updated' | 'deleted';
  roleName: string;
  roleId: string;
  previousPermissions: PermissionMap;
  nextPermissions: PermissionMap;
  propertyName: string;
  timestamp: number;
};

function permissionLabel(key: string) {
  return PERMISSION_LABELS.get(key) ?? key;
}

function grantedKeys(permissions: PermissionMap) {
  if (!permissions) return [];
  return Object.keys(permissions).filter((key) => permissions[key]).sort();
}

function PermissionList({ keys }: { keys: string[] }) {
  if (keys.length === 0) return <span className="text-gray-500">None</span>;
  return <span>{keys.map(permissionLabel).join(', ')}</span>;
}

function PermissionChanges({
  previous,
  next,
}: {
  previous: PermissionMap;
  next: PermissionMap;
}) {
  const before = grantedKeys(previous);
  const after = grantedKeys(next);
  const added = after.filter((key) => !before.includes(key));
  const removed = before.filter((key) => !after.includes(key));

  let summary = 'Permissions unchanged';
  if (previous === null) summary = `${after.length} permissions granted`;
  else if (next === null) summary = `${before.length} permissions removed`;
  else if (added.length > 0 || removed.length > 0) {
    const parts = [];
    if (added.length > 0) parts.push(`${added.length} added`);
    if (removed.length > 0) parts.push(`${removed.length} removed`);
    summary = parts.join(', ');
  }

  return (
    <details className="max-w-md whitespace-normal">
      <summary className="cursor-pointer text-sm">{summary}</summary>
      <div className="mt-2 space-y-2 text-xs text-gray-700">
        <p>
          <span className="font-medium text-gray-900">Previous: </span>
          <PermissionList keys={before} />
        </p>
        <p>
          <span className="font-medium text-gray-900">New: </span>
          <PermissionList keys={after} />
        </p>
      </div>
    </details>
  );
}

const ACTION_CLASS = {
  created: 'bg-green-600',
  updated: 'bg-amber-500',
  deleted: 'bg-red-600',
} as const;

export default function RoleAudit({ propertyId }: { propertyId: Id<'properties'> }) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.roleAudit.listRoleChanges,
    { propertyId },
    { initialNumItems: 25 },
  );

  const columns: TableColumn<RoleAuditRow>[] = [
    {
      label: 'Performed by',
      key: 'performedBy',
      render: (_value, row) => (
        <span>
          {row.performedBy}
          {row.performedByEmail ? (
            <span className="block text-xs text-gray-500">{row.performedByEmail}</span>
          ) : null}
        </span>
      ),
    },
    {
      label: 'Action',
      key: 'action',
      render: (_value, row) => (
        <p className={`w-fit rounded-sm px-2 py-1 text-white capitalize ${ACTION_CLASS[row.action]}`}>
          {row.action}
        </p>
      ),
    },
    { label: 'Role', key: 'roleName' },
    {
      label: 'Changes',
      key: 'previousPermissions',
      className: 'whitespace-normal min-w-64',
      render: (_value, row) => (
        <PermissionChanges previous={row.previousPermissions} next={row.nextPermissions} />
      ),
    },
    { label: 'Property', key: 'propertyName' },
    {
      label: 'Timestamp',
      key: 'timestamp',
      render: (_value, row) => <span>{new Date(row.timestamp).toLocaleString()}</span>,
    },
  ];

  if (status === 'LoadingFirstPage') {
    return <p className="text-gray-600">Loading role changes…</p>;
  }

  return (
    <div className="space-y-4">
      {results.length === 0 ? (
        <p className="text-gray-600">No role changes recorded at this property yet.</p>
      ) : (
        <TableComponent columns={columns} data={results as RoleAuditRow[]} />
      )}
      {status === 'CanLoadMore' && (
        <Button variant="light" onClick={() => loadMore(25)}>
          Load more
        </Button>
      )}
    </div>
  );
}
