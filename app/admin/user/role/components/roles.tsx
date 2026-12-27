import { goToList } from '../../../../../shared/goToList';
import { FcDocument, FcEmptyTrash } from "react-icons/fc";
import { TableColumn } from "../../../../../shared/table";
import { MdEditDocument } from "react-icons/md";
import { Button } from '../../../../../shared/button';
import PaginationComponent, { clientTableRows } from "../../../../../shared/pagination";
import { Suspense } from "react";
import { useQuery } from "convex/react";
import { useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { api } from "../../../../../convex/_generated/api";
import { Id } from "../../../../../convex/_generated/dataModel";
import { toast } from "sonner";
import { roleSummaryText } from "../../../../../convex/lib/roleText";

interface RoleProps {
  _id: string;
  name: string;
  summary?: string;
  description?: string;
  permissions: any; // JSON object
  isSystemRole: boolean;
  createdAt: number;
  updatedAt: number;
}

const Roles = ({ propertyId }: { propertyId?: Id<'properties'> }) => {
  const roleData = useQuery(api.roles.getAllRoles);
  const removeRole = useMutation(api.roles.deleteRole);

  const handleDelete = async (id: string, name: string) => {
    if (!confirm('Are you sure you want to delete role: ' + name + '?')) return;
    try {
      const response = await removeRole({
        role_id: id as Id<'roles'>,
        ...(propertyId ? { propertyId } : {}),
      });

      if (response.success === true) {
        toast.success(response.message);
        // Reload page after deletion
        goToList("/admin/user/role");
      } else {
        return toast.error(response.message);
      }
    } catch (error) {
      console.log(`Failed to delete role! ${error}`);
      toast.error("Failed to delete role. Please try again.");
    }
  };

  const formatDate = (timestamp: number) => {
    return new Date(timestamp).toLocaleString();
  };

  const tableColumns: TableColumn<RoleProps>[] = [
    { label: 'Role Name', key: 'name' },
    {
      label: 'Summary',
      key: 'summary',
      render: (_value, row) => {
        const summary = roleSummaryText(row);
        return <span>{summary || '—'}</span>;
      },
    },
    {
      label: 'System Role',
      key: 'isSystemRole',
      render: (value, row) => (
        <p
          className={`w-fit h-fit px-2 py-1 text-white rounded-sm ${row.isSystemRole ? 'bg-blue-600' : 'bg-gray-400'}`}
        >
          {row.isSystemRole ? 'System' : 'Custom'}
        </p>
      )
    },
    {
      label: 'Created At',
      key: 'createdAt',
      render: (value, row) => (
        <span>{formatDate(row.createdAt)}</span>
      )
    },
    {
      label: 'Action',
      key: '_id',
      render: (value, row) => (
        <div className='flex justify-evenly lg:justify-start items-center gap-1'>
          <a
            href={`/admin/user/role/view?role_id=${row._id}`}
            className='!mr-2 !no-underline'
            title="View role"
          >
            <i className='icon'><FcDocument /></i>
          </a>
          <a
            href={`/admin/user/role/edit?role_id=${row._id}${propertyId ? `&propertyId=${propertyId}` : ''}`}
            className='!mr-2 !no-underline !text-amber-400'
            title="Edit role"
          >
            <i className='icon'><MdEditDocument /></i>
          </a>

          <Button
            variant='white'
            onClick={() => handleDelete(row._id, row.name)}
            disabled={row.isSystemRole}
            title={row.isSystemRole ? 'System roles cannot be deleted' : 'Delete role'}
          >
            <i className='icon'>
              <FcEmptyTrash />
            </i>
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className='w-full h-full overflow-x-scroll lg:!overflow-x-hidden'>
      <Suspense>
        <PaginationComponent
          collectionName='roles'
          columns={tableColumns}
          jointTableData={clientTableRows(roleData)}
        />
      </Suspense>
    </div>
  );
};

export default Roles;

