import { goToList } from '../../../../../shared/goToList';
import { FcDocument, FcEmptyTrash } from "react-icons/fc";
import { MdEditDocument } from "react-icons/md";
import { Button } from '../../../../../shared/button';
import { Suspense } from "react";
import { useQuery } from "convex/react";
import { useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { toast } from "sonner";
import { api } from "../../../../../convex/_generated/api";
import { Id } from "../../../../../convex/_generated/dataModel";
import { TableColumn } from "../../../../../shared/table";
import PaginationComponent, { clientTableRows } from "../../../../../shared/pagination";
import ImageThumbnail from "../../../../../shared/imageThumbnail";
import { formatPropertyMoney, usePropertyCurrency } from "../../../inventory-management/components/money";
import { usePermissions } from "../../../../../hooks/usePermissions";
import { showRoomListActions } from "../../../../../lib/roomListAccess";

interface RoomTypeProps {
  _id: string;
  name: string;
  description?: string;
  maxOccupancy: number;
  baseRate: number;
  amenities: string[];
  isActive: boolean;
  imageUrl?: string;
  createdAt: number;
  updatedAt: number;
  propertyId?: string;
}

const RoomTypes = ({ propertyId }: { propertyId: string }) => {
  const roomTypeData = useQuery(api.roomTypes.getAllRoomTypes, {
    propertyId: propertyId as Id<'properties'>,
  });
  const removeRoomType = useMutation(api.roomTypes.deleteRoomType);
  const currency = usePropertyCurrency(propertyId);
  const { roles, isLoading: permissionsLoading } = usePermissions();
  const showActions = !permissionsLoading && showRoomListActions(roles);

  const handleDelete = async (id: string, name: string) => {
    if (!confirm('Are you sure you want to delete room type: ' + name + '?')) return;
    try {
      const response = await removeRoomType({ roomTypeId: id as Id<'roomTypes'> });

      if (response.success === true) {
        toast.success(response.message);
        // Reload page after deletion
        goToList("/admin/room-management/room-type");
      } else {
        return toast.error(response.message);
      }
    } catch (error) {
      console.log(`Failed to delete room type! ${error}`);
      toast.error("Failed to delete room type. Please try again.");
    }
  };

  const formatDate = (timestamp: number) => {
    return new Date(timestamp).toLocaleString();
  };

  const formatAmenities = (amenities: string[]) => {
    return amenities.slice(0, 2).join(', ') + (amenities.length > 2 ? ` +${amenities.length - 2}` : '');
  };

  const tableColumns: TableColumn<RoomTypeProps>[] = [
    {
      label: '',
      key: 'imageUrl',
      render: (_value, row) => (
        <ImageThumbnail src={row.imageUrl} alt={row.name} size={40} />
      ),
    },
    { label: 'Room Type', key: 'name' },
    {
      label: 'Description',
      key: 'description',
      className: '!w-80 !max-w-80 !whitespace-normal overflow-hidden',
      render: (_value, row) => (
        <span className="line-clamp-2 block w-80" title={row.description || undefined}>
          {row.description || ''}
        </span>
      ),
    },
    {
      label: 'Max Occupancy',
      key: 'maxOccupancy',
      render: (value, row) => <span>{row.maxOccupancy} guests</span>
    },
    {
      label: 'Base Rate',
      key: 'baseRate',
      render: (value, row) => <span>{formatPropertyMoney(row.baseRate, currency)}</span>
    },
    {
      label: 'Amenities',
      key: 'amenities',
      render: (value, row) => (
        <span title={row.amenities.join(', ')}>
          {row.amenities.length > 0 ? formatAmenities(row.amenities) : 'None'}
        </span>
      )
    },
    {
      label: 'Status',
      key: 'isActive',
      render: (value, row) => (
        <p
          className={`w-fit h-fit px-2 py-1 text-white rounded-sm text-sm ${row.isActive ? 'bg-green-600' : 'bg-gray-400'}`}
        >
          {row.isActive ? 'Active' : 'Inactive'}
        </p>
      )
    },
    {
      label: 'Created At',
      key: 'createdAt',
      render: (value, row) => (
        <span className="text-sm">{formatDate(row.createdAt)}</span>
      )
    },
    {
      label: 'Action',
      key: '_id',
      render: (value, row) => (
        <div className='flex justify-evenly lg:justify-start items-center gap-1'>
          <a
            href={`/admin/room-management/room-type/edit?roomTypeId=${row._id}`}
            className='!mr-2 !no-underline !text-amber-400'
          >
            <i className='icon'><MdEditDocument /></i>
          </a>

          <Button
            variant='white'
            onClick={() => handleDelete(row._id, row.name)}
            title='Delete room type'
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
          collectionName='roomTypes'
          columns={showActions ? tableColumns : tableColumns.filter((column) => column.label !== 'Action')}
          propertyId={propertyId}
          jointTableData={clientTableRows(roomTypeData)}
        />
      </Suspense>
    </div>
  );
};

export default RoomTypes;
