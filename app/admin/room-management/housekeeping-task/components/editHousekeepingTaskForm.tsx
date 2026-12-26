'use client';

import { goToList } from '../../../../../shared/goToList';

import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { Button } from '../../../../../shared/button';
import { api } from "../../../../../convex/_generated/api";
import { yupResolver } from "@hookform/resolvers/yup";
import { formSchema } from "./validation";
import { FieldValues, SubmitHandler, useForm } from "react-hook-form";
import { Id } from "../../../../../convex/_generated/dataModel";
import { toast } from "sonner";
import InputComponent from "../../../../../shared/input";

type FormData = {
  id: Id<'housekeepingTasks'>;
  roomId: string;
  assignedTo?: string;
  helperIds?: string[];
  taskType: 'checkout' | 'stayover' | 'deep-clean' | 'inspection';
  status: 'pending' | 'in-progress' | 'completed' | 'skipped' | 'failed';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  scheduledAt?: string;
  startedAt?: string;
  completedAt?: string;
  estimatedDuration?: number;
  actualDuration?: number;
  notes?: string;
};

export function FormComponent({
  id,
  roomId,
  assignedTo,
  helperIds,
  taskType,
  status,
  priority,
  scheduledAt,
  startedAt,
  completedAt,
  estimatedDuration,
  actualDuration,
  notes,
  propertyId,
}: {
  id: Id<'housekeepingTasks'>;
  roomId: string;
  assignedTo?: string;
  helperIds?: string[];
  taskType: string;
  status: string;
  priority: string;
  scheduledAt?: number;
  startedAt?: number;
  completedAt?: number;
  estimatedDuration?: number;
  actualDuration?: number;
  notes?: string;
  propertyId: string;
}) {
  const updateTask = useMutation(api.housekeepingTasks.updateHousekeepingTask);
  const suppliesResponse = useQuery(api.housekeepingTasks.listHousekeepingSupplies, { taskId: id });
  const inventoryResponse = useQuery(api.inventoryItems.getAllInventoryItems, {
    propertyId: propertyId as Id<'properties'>,
  });
  const [supplies, setSupplies] = useState<{ inventoryItemId: string; quantity: string }[]>([]);
  const [suppliesReady, setSuppliesReady] = useState(false);
  useEffect(() => {
    if (suppliesReady || suppliesResponse === undefined) return;
    setSupplies((suppliesResponse.data ?? []).map((row) => ({
      inventoryItemId: row.inventoryItemId,
      quantity: String(row.quantity),
    })));
    setSuppliesReady(true);
  }, [suppliesReady, suppliesResponse]);
  const roomsResponse = useQuery(api.rooms.getAllRooms, { propertyId: propertyId as Id<'properties'> });
  const keepVisibleIds = [assignedTo, ...(helperIds ?? [])].filter((id): id is string => Boolean(id));
  const staffList = useQuery(api.housekeepingTasks.listAssignableStaff, {
    propertyId: propertyId as Id<'properties'>,
    onlyHousekeepers: true,
    ...(keepVisibleIds.length > 0 ? { includeIds: keepVisibleIds as Id<'staffs'>[] } : {}),
  });
  
  const rooms = roomsResponse?.data || [];

  const formatDateTimeForInput = (timestamp?: number) => {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day}T${hours}:${minutes}`;
  };

  const { register, handleSubmit, watch, formState: { errors } } = useForm<FormData>({
    resolver: yupResolver(formSchema) as any,
    defaultValues: {
      roomId: roomId,
      assignedTo: assignedTo || '',
      helperIds: helperIds ?? [],
      taskType: taskType as 'checkout' | 'stayover' | 'deep-clean' | 'inspection',
      status: status as FormData['status'],
      priority: priority as 'low' | 'medium' | 'high' | 'urgent',
      scheduledAt: formatDateTimeForInput(scheduledAt),
      startedAt: formatDateTimeForInput(startedAt),
      completedAt: formatDateTimeForInput(completedAt),
      estimatedDuration: estimatedDuration,
      actualDuration: actualDuration,
      notes: notes || '',
    },
  });

  const onSubmit: SubmitHandler<FormData | FieldValues> = async (data) => {
    try {
      const scheduledAtTimestamp = data.scheduledAt ? new Date(data.scheduledAt as string).getTime() : undefined;
      const startedAtTimestamp = data.startedAt ? new Date(data.startedAt as string).getTime() : undefined;
      const completedAtTimestamp = data.completedAt ? new Date(data.completedAt as string).getTime() : undefined;

      const response = await updateTask({
        taskId: id,
        roomId: data.roomId as Id<'rooms'>,
        assignedTo: data.assignedTo ? (data.assignedTo as Id<'staffs'>) : undefined,
        helperIds: (data.helperIds ?? [])
          .filter((helperId) => helperId && helperId !== data.assignedTo)
          .map((helperId) => helperId as Id<'staffs'>),
        taskType: data.taskType as 'checkout' | 'stayover' | 'deep-clean' | 'inspection',
        status: data.status as FormData['status'],
        priority: data.priority as 'low' | 'medium' | 'high' | 'urgent',
        scheduledAt: scheduledAtTimestamp,
        startedAt: startedAtTimestamp,
        completedAt: completedAtTimestamp,
        estimatedDuration: data.estimatedDuration,
        actualDuration: data.actualDuration,
        notes: data.notes || undefined,
        ...(suppliesReady
          ? {
              supplies: supplies
                .filter((supply) => supply.inventoryItemId && Number(supply.quantity) > 0)
                .map((supply) => ({
                  inventoryItemId: supply.inventoryItemId as Id<'inventoryItems'>,
                  quantity: Number(supply.quantity),
                })),
            }
          : {}),
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success(response.message || "Housekeeping task updated successfully!");
        console.log("Task updated with ID:", response);

        goToList("/admin/room-management/housekeeping-task");
      }
    } catch (error: any) {
      console.error("Edit housekeeping task failed:", error);
      toast.error("Failed to update housekeeping task. Please try again.");
    }
  };

  const taskTypeOptions = [
    { value: 'checkout', label: 'Checkout' },
    { value: 'stayover', label: 'Stayover' },
    { value: 'deep-clean', label: 'Deep Clean' },
    { value: 'inspection', label: 'Inspection' },
  ];

  const watchedType = watch('taskType');
  const statusOptions = watchedType === 'inspection'
    ? [
        { value: 'pending', label: 'Pending' },
        { value: 'in-progress', label: 'In progress' },
        { value: 'completed', label: 'Passed' },
        { value: 'failed', label: 'Failed — send back to clean' },
      ]
    : [
        { value: 'pending', label: 'Pending' },
        { value: 'in-progress', label: 'In progress' },
        { value: 'completed', label: 'Cleaned' },
        { value: 'skipped', label: 'Skipped' },
      ];

  const priorityOptions = [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
    { value: 'urgent', label: 'Urgent' },
  ];

  const availableRooms = rooms.filter((room: any) => room.isActive);

  const roomOptions = availableRooms.map((room: any) => ({
    value: room._id,
    label: `${room.roomNumber}${room.roomType ? ` - ${room.roomType.name}` : ''} (${room.occupiedByStay ? 'occupied' : room.status})`,
  }));

  const toStaffOption = (row: NonNullable<typeof staffList>[number]) => ({
    value: row._id,
    label: `${row.firstName} ${row.lastName}${row.department ? ` (${row.department})` : ''}`,
  });
  const housekeeperOptions = (staffList ?? []).filter((row) => row.isHousekeeper).map(toStaffOption);
  const leadOptions = (staffList ?? [])
    .filter((row) => row.isHousekeeper || row._id === assignedTo)
    .map(toStaffOption);
  const helperOptions = (staffList ?? [])
    .filter((row) => row.isHousekeeper || (helperIds ?? []).includes(row._id))
    .map(toStaffOption);

  return (
    <>
      <GuardedForm onSubmit={handleSubmit(onSubmit)} className='mt-4'>
        <div className="mb-4 border p-3">
          <p className="font-medium mb-1">Supplies used</p>
          <p className="text-sm text-slate-600 mb-2">
            Example: 4 towels and 1 bottle of cleaner. Completing the task deducts these. If the shelf is short, the task still completes and the shortage is listed on the inventory hub.
          </p>
          {supplies.map((supply, index) => (
            <div key={index} className="flex gap-2 mb-2">
              <select
                className="border rounded p-2 flex-1"
                value={supply.inventoryItemId}
                onChange={(event) => setSupplies((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, inventoryItemId: event.target.value } : row))}
              >
                <option value="">Select item</option>
                {(inventoryResponse?.data ?? []).filter((item) => item.isActive).map((item) => (
                  <option key={item._id} value={item._id}>{item.name}</option>
                ))}
              </select>
              <input
                className="border rounded p-2 w-24"
                type="number"
                min={0}
                value={supply.quantity}
                onChange={(event) => setSupplies((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: event.target.value } : row))}
              />
            </div>
          ))}
          {status !== 'completed' && (
            <Button
              type="button"
              size="sm"
              variant="outline-dark"
              onClick={() => setSupplies((current) => [...current, { inventoryItemId: '', quantity: '1' }])}
            >
              Add supply
            </Button>
          )}
        </div>
        <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
          <div className="flex-1">
            <label htmlFor="roomId" className="block mb-2">Room *</label>
            <select
              id="roomId"
              {...register('roomId', { required: true })}
              className="w-full border rounded p-2"
            >
              {roomOptions.map((option) => (
                <option key={option.value} value={option.value} selected={option.value === roomId}>
                  {option.label}
                </option>
              ))}
            </select>
            {errors.roomId && <span className="text-red-500 text-sm">{errors.roomId.message}</span>}
          </div>
          <div className="flex-1">
            <label htmlFor="assignedTo" className="block mb-2">Lead</label>
            <select
              id="assignedTo"
              {...register('assignedTo')}
              className="w-full border rounded p-2"
            >
              <option value="">Unassigned</option>
              {leadOptions.map((option) => (
                <option key={option.value} value={option.value} selected={option.value === assignedTo}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="text-sm text-gray-600 mt-1">Only housekeepers can be selected.</p>
            {errors.assignedTo && <span className="text-red-500 text-sm">{errors.assignedTo.message}</span>}
          </div>
        </div>

        <div className="w-full mb-2 lg:mb-4">
          <label className="block mb-2">Helpers (optional)</label>
          <div className="flex flex-col gap-1 max-h-32 overflow-y-auto border rounded p-2">
            {staffList && housekeeperOptions.length === 0 && (
              <p className="text-sm text-gray-600">No housekeepers are on staff.</p>
            )}
            {helperOptions.filter((option) => option.value !== assignedTo).map((option) => (
              <label key={option.value} className="flex items-center gap-2">
                <input type="checkbox" value={option.value} {...register('helperIds')} />
                {option.label}
              </label>
            ))}
          </div>
        </div>

        <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
          <div className="flex-1">
            <label htmlFor="taskType" className="block mb-2">Task Type *</label>
            <select
              id="taskType"
              {...register('taskType', { required: true })}
              className="w-full border rounded p-2"
            >
              {taskTypeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {errors.taskType && <span className="text-red-500 text-sm">{errors.taskType.message}</span>}
          </div>
          <div className="flex-1">
            <label htmlFor="status" className="block mb-2">Status *</label>
            <select
              id="status"
              {...register('status', { required: true })}
              className="w-full border rounded p-2"
            >
              {statusOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {errors.status && <span className="text-red-500 text-sm">{errors.status.message}</span>}
            <p className="text-sm text-slate-600 mt-1">
              {watchedType === 'inspection'
                ? 'Only a supervisor can pass or fail this. Passing releases a vacant room for sale. Failing sends it back for cleaning, and a note is required.'
                : 'The lead marks the room cleaned. That does not release a vacant room. A supervisor inspects it before front desk can sell it.'}
            </p>
          </div>
        </div>

        <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
          <div className="flex-1">
            <label htmlFor="priority" className="block mb-2">Priority *</label>
            <select
              id="priority"
              {...register('priority', { required: true })}
              className="w-full border rounded p-2"
            >
              {priorityOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {errors.priority && <span className="text-red-500 text-sm">{errors.priority.message}</span>}
          </div>
          <div className="flex-1">
            <InputComponent
              id="scheduledAt"
              label="Scheduled At"
              type="datetime-local"
              inputWidth="w-full"
              register={register('scheduledAt')}
              error={errors.scheduledAt}
            />
          </div>
        </div>

        <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
          <div className="flex-1">
            <InputComponent
              id="startedAt"
              label="Started At"
              type="datetime-local"
              inputWidth="w-full"
              register={register('startedAt')}
              error={errors.startedAt}
            />
          </div>
          <div className="flex-1">
            <InputComponent
              id="completedAt"
              label="Completed At"
              type="datetime-local"
              inputWidth="w-full"
              register={register('completedAt')}
              error={errors.completedAt}
            />
          </div>
        </div>

        <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
          <div className="flex-1">
            <InputComponent
              id="estimatedDuration"
              label="Estimated Duration (minutes)"
              type="number"
              inputWidth="w-full"
              register={register('estimatedDuration', { valueAsNumber: true })}
              error={errors.estimatedDuration}
            />
          </div>
          <div className="flex-1">
            <InputComponent
              id="actualDuration"
              label="Actual Duration (minutes)"
              type="number"
              inputWidth="w-full"
              register={register('actualDuration', { valueAsNumber: true })}
              error={errors.actualDuration}
            />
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
              placeholder="Enter task notes (optional)"
            />
            {errors.notes && <span className="text-red-500 text-sm">{errors.notes.message}</span>}
          </div>
        </div>

        <Button type="submit" variant='dark'>Submit</Button>
      </GuardedForm>
    </>
  );
}
