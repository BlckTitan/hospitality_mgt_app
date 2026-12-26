'use client';

import { goToList } from '../../../../../shared/goToList';

import { useQuery } from "convex/react";
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { api } from "../../../../../convex/_generated/api";
import { SubmitHandler, useForm } from "react-hook-form";
import { yupResolver } from "@hookform/resolvers/yup";
import { formSchema, requestFormSchema } from "./validation";
import { toast } from "sonner";
import InputComponent from "../../../../../shared/input";
import { Button } from '../../../../../shared/button';
import { Modal } from '../../../../../shared/modal';
import { Id } from "../../../../../convex/_generated/dataModel";

type FormData = {
  roomId: string;
  assignedTo?: string;
  helperIds?: string[];
  taskType: 'checkout' | 'stayover' | 'deep-clean' | 'inspection';
  status: 'pending' | 'in-progress' | 'completed' | 'skipped';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  scheduledAt?: string;
  estimatedDuration?: number;
  notes?: string;
};

type FormMode = 'assign' | 'request';

const taskTypeOptions = [
  { value: 'checkout', label: 'Checkout' },
  { value: 'stayover', label: 'Stayover' },
  { value: 'deep-clean', label: 'Deep Clean' },
  { value: 'inspection', label: 'Inspection' },
] as const;

const priorityOptions = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
] as const;

const statusOptions = [
  { value: 'pending', label: 'Pending' },
  { value: 'in-progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'skipped', label: 'Skipped' },
] as const;

export function FormComponent({
  onSuccess,
  onClose,
  propertyId,
  mode = 'assign',
}: {
  onSuccess?: () => void;
  onClose?: () => void;
  propertyId: string;
  mode?: FormMode;
}) {
  if (mode === 'request') {
    return <RequestForm onSuccess={onSuccess} onClose={onClose} propertyId={propertyId} />;
  }
  return <AssignForm onSuccess={onSuccess} onClose={onClose} propertyId={propertyId} />;
}

function RequestForm({ onSuccess, onClose, propertyId }: { onSuccess?: () => void; onClose?: () => void; propertyId: string }) {
  const requestTask = useMutation(api.housekeepingTasks.requestHousekeepingTask);
  const roomsResponse = useQuery(api.rooms.getAllRooms, { propertyId: propertyId as Id<'properties'> });
  const rooms = roomsResponse?.data || [];

  const { register, handleSubmit, formState: { errors } } = useForm<Pick<FormData, 'roomId' | 'taskType' | 'priority' | 'scheduledAt' | 'notes'>>({
    resolver: yupResolver(requestFormSchema) as any,
    defaultValues: {
      roomId: '',
      taskType: 'stayover',
      priority: 'medium',
      scheduledAt: '',
      notes: '',
    },
  });

  const onSubmit: SubmitHandler<Pick<FormData, 'roomId' | 'taskType' | 'priority' | 'scheduledAt' | 'notes'>> = async (data) => {
    try {
      const scheduledAtTimestamp = data.scheduledAt ? new Date(data.scheduledAt).getTime() : undefined;
      const response = await requestTask({
        propertyId: propertyId as Id<'properties'>,
        roomId: data.roomId as Id<'rooms'>,
        taskType: data.taskType,
        priority: data.priority,
        scheduledAt: scheduledAtTimestamp,
        notes: data.notes?.trim() || '',
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success(response.message);
        if (onSuccess) onSuccess();
        if (onClose) onClose();
        goToList("/admin/room-management/housekeeping-task");
      }
    } catch (error: any) {
      console.error("Request housekeeping failed:", error);
      toast.error("Failed to request housekeeping. Please try again.");
    }
  };

  const availableRooms = rooms.filter((room: any) => room.isActive);
  const roomOptions = availableRooms.map((room: any) => ({
    value: room._id,
    label: `${room.roomNumber}${room.roomType ? ` - ${room.roomType.name}` : ''} (${room.occupiedByStay ? 'occupied' : room.status})`,
  }));

  return (
    <GuardedForm onSubmit={handleSubmit(onSubmit)} className='requestHousekeepingTaskForm'>
      <p className="text-sm text-gray-600 mb-4">
        A supervisor assigns someone. This request does not pick a housekeeper.
      </p>
      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <label htmlFor="roomId" className="block mb-2">Room *</label>
          <select
            id="roomId"
            {...register('roomId', { required: true })}
            className="w-full border rounded p-2"
            defaultValue=""
          >
            <option disabled value="">Select a room</option>
            {roomOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.roomId && <span className="text-red-500 text-sm">{errors.roomId.message}</span>}
        </div>
        <div className="flex-1">
          <label htmlFor="taskType" className="block mb-2">Task Type *</label>
          <select
            id="taskType"
            {...register('taskType', { required: true })}
            className="w-full border rounded p-2"
            defaultValue="stayover"
          >
            {taskTypeOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.taskType && <span className="text-red-500 text-sm">{errors.taskType.message}</span>}
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <label htmlFor="priority" className="block mb-2">Priority *</label>
          <select
            id="priority"
            {...register('priority', { required: true })}
            className="w-full border rounded p-2"
            defaultValue="medium"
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

      <div className="w-full mb-2 lg:mb-4">
        <label htmlFor="notes">What does the room need? *</label>
        <textarea
          id="notes"
          {...register('notes')}
          rows={3}
          className="w-full border rounded p-2"
          placeholder="Extra towels, a spill, an early clean"
        />
        {errors.notes && <span className="text-red-500 text-sm">{errors.notes.message}</span>}
      </div>

      <Modal.Footer>
        <Button type="submit" variant='dark'>Send request</Button>
      </Modal.Footer>
    </GuardedForm>
  );
}

function AssignForm({ onSuccess, onClose, propertyId }: { onSuccess?: () => void; onClose?: () => void; propertyId: string }) {
  const createTask = useMutation(api.housekeepingTasks.createHousekeepingTask);
  const roomsResponse = useQuery(api.rooms.getAllRooms, { propertyId: propertyId as Id<'properties'> });
  const staffList = useQuery(api.housekeepingTasks.listAssignableStaff, {
    propertyId: propertyId as Id<'properties'>,
    onlyHousekeepers: true,
  });
  
  const rooms = roomsResponse?.data || [];

  const { register, handleSubmit, watch, formState: { errors } } = useForm<FormData>({
    resolver: yupResolver(formSchema) as any,
    defaultValues: {
      roomId: '',
      assignedTo: '',
      helperIds: [],
      taskType: 'checkout',
      status: 'pending',
      priority: 'medium',
      scheduledAt: '',
      estimatedDuration: undefined,
      notes: '',
    },
  });

  const onSubmit: SubmitHandler<FormData> = async (data) => {
    try {
      const scheduledAtTimestamp = data.scheduledAt ? new Date(data.scheduledAt).getTime() : undefined;

      const response = await createTask({
        propertyId: propertyId as Id<'properties'>,
        roomId: data.roomId as Id<'rooms'>,
        assignedTo: data.assignedTo ? (data.assignedTo as Id<'staffs'>) : undefined,
        helperIds: (data.helperIds ?? [])
          .filter((id) => id && id !== data.assignedTo)
          .map((id) => id as Id<'staffs'>),
        taskType: data.taskType,
        status: data.status,
        priority: data.priority,
        scheduledAt: scheduledAtTimestamp,
        estimatedDuration: data.estimatedDuration,
        notes: data.notes || undefined,
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success("Housekeeping task created successfully!");
        if ('id' in response) {
          console.log("Task created with ID:", response.id);
        }

        if (onSuccess) onSuccess();
        if (onClose) onClose();

        goToList("/admin/room-management/housekeeping-task");
      }
    } catch (error: any) {
      console.error("Add new housekeeping task failed:", error);
      toast.error("Failed to add new housekeeping task. Please try again.");
    }
  };

  const availableRooms = rooms.filter((room: any) => room.isActive);

  const roomOptions = availableRooms.map((room: any) => ({
    value: room._id,
    label: `${room.roomNumber}${room.roomType ? ` - ${room.roomType.name}` : ''} (${room.occupiedByStay ? 'occupied' : room.status})`,
  }));

  const staffOptions = (staffList ?? [])
    .filter((row) => row.isHousekeeper)
    .map((row) => ({
      value: row._id,
      label: `${row.firstName} ${row.lastName}${row.department ? ` (${row.department})` : ''}`,
    }));
  const selectedLead = watch('assignedTo');

  return (
    <GuardedForm onSubmit={handleSubmit(onSubmit)} className='createHousekeepingTaskForm'>
      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <label htmlFor="roomId" className="block mb-2">Room *</label>
          <select
            id="roomId"
            {...register('roomId', { required: true })}
            className="w-full border rounded p-2"
            defaultValue=""
          >
            <option disabled value="">Select a room</option>
            {roomOptions.map((option) => (
              <option key={option.value} value={option.value}>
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
            defaultValue=""
          >
            <option value="">Default department supervisor</option>
            {staffOptions.map((option) => (
              <option key={option.value} value={option.value}>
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
          {staffList && staffOptions.length === 0 && (
            <p className="text-sm text-gray-600">No housekeepers are on staff.</p>
          )}
          {staffOptions.filter((option) => option.value !== selectedLead).map((option) => (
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
            defaultValue="checkout"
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
            defaultValue="pending"
          >
            {statusOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.status && <span className="text-red-500 text-sm">{errors.status.message}</span>}
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <label htmlFor="priority" className="block mb-2">Priority *</label>
          <select
            id="priority"
            {...register('priority', { required: true })}
            className="w-full border rounded p-2"
            defaultValue="medium"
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
            id="estimatedDuration"
            label="Estimated Duration (minutes)"
            type="number"
            inputWidth="w-full"
            register={register('estimatedDuration', { valueAsNumber: true })}
            error={errors.estimatedDuration}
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

      <Modal.Footer>
        <Button type="submit" variant='dark'>Submit</Button>
      </Modal.Footer>
    </GuardedForm>
  );
}
