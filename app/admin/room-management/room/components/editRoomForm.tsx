'use client';

import { goToList } from '../../../../../shared/goToList';

import { useQuery } from "convex/react";
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { SubmitHandler, useForm } from "react-hook-form";
import { formSchema } from "./validation";
import { yupResolver } from "@hookform/resolvers/yup";
import { toast } from "sonner";
import { Button } from '../../../../../shared/button';
import InputComponent from "../../../../../shared/input";
import { Id } from "../../../../../convex/_generated/dataModel";
import { api } from "../../../../../convex/_generated/api";
import { formatPropertyMoney, usePropertyCurrency } from "../../../inventory-management/components/money";

type FormData = {
  roomNumber: string;
  roomTypeId: string;
  floor: number;
  status: 'available' | 'occupied' | 'out-of-order' | 'maintenance';
  notes?: string;
  isActive: boolean;
};

interface EditRoomFormProps {
  roomData: any;
  roomId: string;
  onSuccess: () => void;
  onClose: () => void;
}

export function EditRoomForm({ roomData, roomId, onSuccess, onClose }: EditRoomFormProps) {
  const updateRoom = useMutation(api.rooms.updateRoom);
  const currency = usePropertyCurrency(roomData.propertyId);

  const roomTypesResponse = useQuery(api.roomTypes.getAllRoomTypes, {
    propertyId: roomData.propertyId as Id<'properties'>,
  });
  const roomTypes = roomTypesResponse?.data || [];

  const { register, handleSubmit, formState: { errors } } = useForm<FormData>({
    resolver: yupResolver(formSchema) as any,
    defaultValues: {
      roomNumber: roomData.roomNumber || '',
      roomTypeId: roomData.roomTypeId || '',
      floor: roomData.floor,
      status: roomData.status,
      notes: roomData.notes || '',
      isActive: roomData.isActive ?? true,
    },
  });

  const onSubmit: SubmitHandler<FormData> = async (data) => {
    try {
      const response = await updateRoom({
        roomId: roomId as Id<'rooms'>,
        roomTypeId: data.roomTypeId as Id<'roomTypes'>,
        roomNumber: data.roomNumber,
        floor: data.floor,
        status: data.status,
        notes: data.notes,
        isActive: data.isActive,
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success('Room updated successfully!');
        onSuccess();
goToList('/admin/room-management/room');
      }
    } catch (error: any) {
      console.error('Update room failed:', error);
      toast.error('Failed to update room. Please try again.');
    }
  };

  const statusOptions = [
    { value: 'available', label: 'Available' },
    { value: 'occupied', label: 'Occupied' },
    { value: 'out-of-order', label: 'Out of Order' },
    { value: 'maintenance', label: 'Maintenance' },
  ];

  const roomTypeOptions = roomTypes
    .filter((rt: any) => rt.isActive)
    .map((rt: any) => ({
      value: rt._id,
      label: `${rt.name} - ${formatPropertyMoney(rt.baseRate, currency)}/night`,
    }));

  return (
    <GuardedForm onSubmit={handleSubmit(onSubmit)} className="editRoomForm">
      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start [&_div]:mb-2 lg:[&_div]:mb-0 mb-2 lg:mb-4">
        <InputComponent
          id="roomNumber"
          label="Room Number *"
          type="text"
          inputWidth="w-full"
          register={register('roomNumber', { required: true })}
          error={errors.roomNumber}
        />
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <label htmlFor="roomTypeId" className="block mb-2">Room Type *</label>
          <select
            id="roomTypeId"
            {...register('roomTypeId', { required: true })}
            className="w-full border rounded p-2"
            defaultValue={roomData.roomTypeId}
          >
            <option disabled value="">Select a room type</option>
            {roomTypeOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.roomTypeId && <span className="text-red-500 text-sm">{errors.roomTypeId.message}</span>}
        </div>
        <div className="flex-1">
          <InputComponent
            id="floor"
            label="Floor *"
            type="number"
            inputWidth="w-full"
            register={register('floor', { valueAsNumber: true })}
            error={errors.floor}
          />
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <label htmlFor="status" className="block mb-2">Status *</label>
          <select
            id="status"
            {...register('status', { required: true })}
            className="w-full border rounded p-2"
            defaultValue={roomData.status}
          >
            {statusOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.status && <span className="text-red-500 text-sm">{errors.status.message}</span>}
          <p className="mt-1 text-xs text-gray-500">
            Occupied follows the checked-in reservation. Check the guest in or out to change it. Use out of order or maintenance to take the room off sale.
          </p>
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-start lg:items-center gap-1 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start [&_div]:mb-2 lg:[&_div]:mb-0 mb-2 lg:mb-4">
        <div className="w-full">
          <label htmlFor="notes">Notes</label>
          <textarea
            id="notes"
            {...register('notes')}
            rows={3}
            className="w-full border rounded p-2"
            placeholder="Enter room notes (optional)"
          />
          {errors.notes && <span className="text-red-500 text-sm">{errors.notes.message}</span>}
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:items-center gap-4 mb-4">
        <label className="flex !items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            {...register('isActive')}
            defaultChecked={roomData.isActive ?? true}
            className="mr-2 !w-4 !h-3"
          />
          <span className='p-1 ml-2'>Active</span>
        </label>
        <span className="text-sm text-gray-500">Inactive rooms cannot be used for new bookings</span>
      </div>

      <div className="flex gap-2 justify-end">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="dark" type="submit">
          Update Room
        </Button>
      </div>
    </GuardedForm>
  );
}

