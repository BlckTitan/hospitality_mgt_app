import { goToList } from '../../../../shared/goToList';
import { FcEmptyTrash } from "react-icons/fc";
import { TableColumn } from "../../../../shared/table";
import { MdEditDocument } from "react-icons/md";
import { Button } from '../../../../shared/button';
import PaginationComponent, { clientTableRows } from "../../../../shared/pagination";
import { Suspense, useState } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Id } from "../../../../convex/_generated/dataModel";
import { toast } from "sonner";

interface UserProps {
  _id: string;
  externalId: string;
  email: string;
  name: string;
  phone?: string;
  isActive: boolean;
  lastLoginAt?: number;
}

const Users = () => {
  const userData = useQuery(api.users.getAllUsers, {});
  const removeUser = useAction(api.users.deleteUser);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleDelete = async (id: string, name: string) => {
    if (deletingId) return;
    if (!confirm('Are you sure you want to delete user: ' + name)) return;
    setDeletingId(id);
    try {
      const response = await removeUser({ userId: id as Id<'users'> });

      if (response.success === true) {
        toast.success(response.message);
        // Reload page after deletion
        goToList("/admin/user");
      } else {
        toast.error(response.message);
      }
    } catch (error) {
      console.log(`Failed to delete user! ${error}`);
      toast.error("Failed to delete user. Please try again.");
    } finally {
      setDeletingId(null);
    }
  };

  const formatDate = (timestamp?: number) => {
    if (!timestamp) return '-';
    return new Date(timestamp).toLocaleString();
  };

  const tableColumns: TableColumn<UserProps>[] = [
    { label: 'Name', key: 'name' },
    { label: 'Email', key: 'email' },
    { label: 'Phone', key: 'phone' },
    {
      label: 'Active Status',
      key: 'isActive',
      render: (value, row) => (
        <p
          className={`w-fit h-fit px-2 py-1 text-white rounded-sm ${row.isActive ? 'bg-green-600' : 'bg-red-400'}`}
        >
          {row.isActive ? 'Active' : 'Inactive'}
        </p>
      )
    },
    {
      label: 'Last Login',
      key: 'lastLoginAt',
      render: (value, row) => (
        <span>{formatDate(row.lastLoginAt)}</span>
      )
    },
    {
      label: 'Action',
      key: '_id',
      render: (value, row) => (
        <div className='flex justify-evenly lg:justify-start items-center gap-1'>
          <a
            href={`/admin/user/edit?user_id=${row._id}`}
            className='!mr-2 !no-underline !text-amber-400'
          >
            <i className='icon'><MdEditDocument /></i>
          </a>

          <Button
            variant='white'
            disabled={deletingId !== null}
            onClick={() => handleDelete(row._id, row.name)}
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
      <Suspense fallback={<div className="text-center py-8">Loading users...</div>}>
        <PaginationComponent
          collectionName='users'
          columns={tableColumns}
          jointTableData={clientTableRows(userData)}
        />
      </Suspense>
    </div>
  );
};

export default Users;
