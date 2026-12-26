'use client';

import { goToList } from '../../../../../shared/goToList';

import { useEffect } from "react";
import { useQuery } from "convex/react";
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { SubmitHandler, useForm } from "react-hook-form";
import { clockInputValue, DEPARTMENT_LABELS, formSchema, SHIFT_DEPARTMENTS } from "./validation";
import { yupResolver } from "@hookform/resolvers/yup";
import { toast } from "sonner";
import { Button } from '../../../../../shared/button';
import InputComponent from "../../../../../shared/input";
import { Id } from "../../../../../convex/_generated/dataModel";
import { api } from "../../../../../convex/_generated/api";

type FormData = {
  employeeId: string;
  department: (typeof SHIFT_DEPARTMENTS)[number];
  barId?: string;
  shiftDate: string;
  startTime: string;
  endTime?: string;
};

interface EditShiftFormProps {
  shiftData: any;
  shiftId: string;
  onSuccess: () => void;
  onClose: () => void;
  propertyId: string;
}

function asDepartment(value?: string): (typeof SHIFT_DEPARTMENTS)[number] {
  if (value && SHIFT_DEPARTMENTS.includes(value as (typeof SHIFT_DEPARTMENTS)[number])) {
    return value as (typeof SHIFT_DEPARTMENTS)[number];
  }
  return "other";
}

export default function EditShiftForm({ shiftData, shiftId, onSuccess, onClose, propertyId }: EditShiftFormProps) {
  const updateShift = useMutation(api.shifts.updateShift);
  const propertyReady = Boolean(propertyId);
  const staffResponse = useQuery(
    api.shifts.listStaffForShifts,
    propertyReady ? { propertyId: propertyId as Id<'properties'> } : 'skip',
  );
  const barsResponse = useQuery(
    api.shifts.getActiveBars,
    propertyReady ? { propertyId: propertyId as Id<'properties'> } : 'skip',
  );
  const staff = staffResponse?.data || [];
  const bars = barsResponse?.data || [];

  const { register, handleSubmit, formState: { errors }, watch } = useForm<FormData>({
    resolver: yupResolver(formSchema) as any,
    defaultValues: {
      employeeId: shiftData.employeeId || shiftData.staff?._id || '',
      department: asDepartment(shiftData.department),
      barId: shiftData.department === 'fnb' ? (shiftData.barId || '') : '',
      shiftDate: shiftData.shiftDate || '',
      startTime: clockInputValue(shiftData.startTime),
      endTime: clockInputValue(shiftData.endTime),
    },
  });

  const department = watch('department');

  useEffect(() => {
    if (shiftData.isFinalized) {
      toast.error('Finalized shifts cannot be edited');
    }
  }, [shiftData.isFinalized]);

  const onSubmit: SubmitHandler<FormData> = async (data) => {
    try {
      const response = await updateShift({
        shiftId: shiftId as Id<'shifts'>,
        employeeId: data.employeeId as Id<'staffs'>,
        department: data.department,
        barId: data.department === 'fnb' && data.barId ? data.barId as Id<'bars'> : undefined,
        shiftDate: data.shiftDate,
        startTime: clockInputValue(data.startTime) || data.startTime,
        endTime: clockInputValue(data.endTime),
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success('Shift updated successfully!');
        onSuccess();
        goToList('/admin/shift-management/shift');
      }
    } catch (error: any) {
      console.error('Update shift failed:', error);
      toast.error(error?.message || 'Failed to update shift. Please try again.');
    }
  };

  if (shiftData.isFinalized) {
    return (
      <div>
        <p className="text-sm text-gray-700 mb-4">This shift is finalized and cannot be edited. Draft Hours were created for approval when it was finalized.</p>
        <Button variant="secondary" onClick={onClose}>Close</Button>
      </div>
    );
  }

  return (
    <GuardedForm
      onSubmit={handleSubmit(onSubmit, (formErrors) => {
        const first = Object.values(formErrors).find((item) => item?.message);
        toast.error(first?.message || 'Check the form and try again.');
      })}
      className="editShiftForm"
    >
      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 mb-4">
        <label className="w-full">
          <span className="block text-sm font-medium text-gray-700 mb-1">Staff *</span>
          <select
            id="employeeId"
            {...register('employeeId', { required: true })}
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          >
            <option value="">Select staff</option>
            {staff.map((row) => (
              <option key={row._id} value={row._id}>
                {row.firstName} {row.lastName}
              </option>
            ))}
          </select>
          {errors.employeeId && (
            <p className="text-red-500 text-sm mt-1">{errors.employeeId.message}</p>
          )}
        </label>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 mb-4">
        <label className="w-full">
          <span className="block text-sm font-medium text-gray-700 mb-1">Department *</span>
          <select
            id="department"
            {...register('department', { required: true })}
            className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          >
            {SHIFT_DEPARTMENTS.map((item) => (
              <option key={item} value={item}>{DEPARTMENT_LABELS[item]}</option>
            ))}
          </select>
          {errors.department && (
            <p className="text-red-500 text-sm mt-1">{errors.department.message}</p>
          )}
          <p className="text-sm text-gray-600 mt-1">A bar is only for food &amp; beverage. Other departments do not use one.</p>
        </label>
      </div>

      {department === 'fnb' && (
        <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 mb-4">
          <label className="w-full">
            <span className="block text-sm font-medium text-gray-700 mb-1">Bar *</span>
            <select
              id="barId"
              {...register('barId')}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            >
              <option value="">Select a bar</option>
              {bars.map((bar) => (
                <option key={bar._id} value={bar._id}>
                  {bar.name} - {bar.location}
                </option>
              ))}
            </select>
            {errors.barId && (
              <p className="text-red-500 text-sm mt-1">{errors.barId.message}</p>
            )}
          </label>
        </div>
      )}

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 mb-4">
        <InputComponent id="shiftDate" label="Shift Date *" type="date" inputWidth="w-full" register={register('shiftDate', { required: true })} error={errors.shiftDate} />
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 mb-4">
        <InputComponent id="startTime" label="Start Time *" type="time" inputWidth="w-full" register={register('startTime', { required: true })} error={errors.startTime} />
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 mb-4">
        <div className="w-full">
          <InputComponent id="endTime" label="End Time" type="time" inputWidth="w-full" register={register('endTime')} error={errors.endTime} />
          <p className="text-sm text-gray-600 mt-1">The shift can be finalized only after this time.</p>
        </div>
      </div>

      <div className="flex gap-2 justify-end">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="dark" type="submit">Update Shift</Button>
      </div>
    </GuardedForm>
  );
}
