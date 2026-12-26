'use client';

import { goToList } from '../../../../shared/goToList';

import { useQuery } from "convex/react";
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../shared/submitLock';
import { api } from "../../../../convex/_generated/api";
import { SubmitHandler, useForm } from "react-hook-form";
import { yupResolver } from "@hookform/resolvers/yup";
import { formSchema } from "./validation";
import { toast } from "sonner";
import InputComponent from "../../../../shared/input";
import DatepickerComponent from "../../../../shared/datepicker";
import SelectComponent from "../../../../shared/select";
import { Field, fieldRowClassName, fieldWidthClass } from "../../../../shared/field";
import { Button } from '../../../../shared/button';
import { Modal } from '../../../../shared/modal';
import { Id } from "../../../../convex/_generated/dataModel";
import { useState } from "react";
import {
  MaintenancePartsFields,
  optionalMoney,
  serializeParts,
  type MaintenancePartDraft,
} from "./maintenancePartsFields";
import { usePropertyCurrency } from "../../inventory-management/components/money";
import {
  dateInputToTimestamp,
  dateToDueTimestamp,
  intervalMonthsOf,
  MaintenanceScheduleFields,
} from "./maintenanceScheduleFields";

type FormData = {
  title: string;
  description: string;
  orderType: 'preventive' | 'corrective' | 'emergency' | 'inspection';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  estimatedCost?: number;
  dueDate?: Date | null;
  isScheduled?: boolean;
  scheduledDate?: string;
  repeatEvery?: string;
  customIntervalMonths?: number;
  reminderDays?: number;
  leadId?: string;
  helperIds?: string[];
  supplierId?: string;
};

export function FormComponent({ onClose, propertyId }: { onClose?: () => void; propertyId: string }) {
  const createOrder = useMutation(api.maintenanceOrders.createMaintenanceOrder);
  const currency = usePropertyCurrency(propertyId);
  const staffList = useQuery(api.housekeepingTasks.listAssignableStaff, { propertyId: propertyId as Id<'properties'> });
  const suppliers = useQuery(api.suppliers.getAllSuppliers, {
    propertyId: propertyId as Id<'properties'>,
    activeOnly: true,
  });
  const catalog = useQuery(api.maintenanceOrders.listPartsCatalog, {
    propertyId: propertyId as Id<'properties'>,
  }) ?? [];
  const [parts, setParts] = useState<MaintenancePartDraft[]>([]);

  const { control, register, handleSubmit, watch, formState: { errors } } = useForm<FormData>({
    resolver: yupResolver(formSchema) as any,
    defaultValues: {
      title: '',
      description: '',
      orderType: 'corrective',
      priority: 'medium',
      estimatedCost: undefined,
      dueDate: null,
      isScheduled: false,
      scheduledDate: '',
      repeatEvery: '1',
      reminderDays: 7,
      leadId: '',
      helperIds: [],
      supplierId: '',
    },
  });

  const selectedLead = watch('leadId');
  const isScheduled = watch('isScheduled');
  const repeatEvery = watch('repeatEvery');

  const onSubmit: SubmitHandler<FormData> = async (data) => {
    try {
      const serializedParts = serializeParts(parts);
      const scheduled = Boolean(data.isScheduled);
      const scheduledDate = scheduled ? dateInputToTimestamp(data.scheduledDate ?? '') : undefined;
      const response = await createOrder({
        propertyId: propertyId as Id<'properties'>,
        title: data.title,
        description: data.description,
        orderType: data.orderType,
        priority: data.priority,
        dueAt: dateToDueTimestamp(data.dueDate),
        isScheduled: scheduled,
        scheduledDate,
        intervalMonths: scheduled ? intervalMonthsOf(data) : undefined,
        reminderDays: scheduled ? Number(data.reminderDays) : undefined,
        estimatedCost: optionalMoney(data.estimatedCost),
        supplierId: data.supplierId ? (data.supplierId as Id<'suppliers'>) : undefined,
        leadId: data.leadId ? (data.leadId as Id<'staffs'>) : undefined,
        helperIds: (data.helperIds ?? [])
          .filter((id) => id && id !== data.leadId)
          .map((id) => id as Id<'staffs'>),
        parts: serializedParts,
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success(response.message);
        if (onClose) onClose();
        goToList("/admin/maintenance");
      }
    } catch (error) {
      console.error("Add new maintenance order failed:", error);
      toast.error("Failed to add new maintenance order. Please try again.");
    }
  };

  return (
    <GuardedForm onSubmit={handleSubmit(onSubmit)} className='createMaintenanceOrderForm'>
      <div className={fieldRowClassName}>
        <InputComponent
          id="title"
          label="Title *"
          type="text"
          inputWidth="w-1/2"
          register={register('title')}
          error={errors.title}
        />
        <SelectComponent
          id="orderType"
          label="Order type *"
          selectWidth="w-1/2"
          register={register('orderType')}
          error={errors.orderType}
          options={[
            { value: 'preventive', label: 'Preventive' },
            { value: 'corrective', label: 'Corrective' },
            { value: 'emergency', label: 'Emergency' },
            { value: 'inspection', label: 'Inspection' },
          ]}
        />
      </div>

      <div className={fieldRowClassName}>
        <Field id="description" label="Description *" widthClass={fieldWidthClass('w-full')}>
          <textarea
            id="description"
            {...register('description')}
            rows={3}
            className="w-full max-w-full min-w-0 p-2 border rounded-sm"
            placeholder="What needs to be repaired or inspected, and where?"
          />
          {errors.description && <span className="text-red-500 text-sm">{errors.description.message}</span>}
        </Field>
      </div>

      <div className={fieldRowClassName}>
        <SelectComponent
          id="priority"
          label="Priority *"
          selectWidth="w-1/2"
          register={register('priority')}
          error={errors.priority}
          options={[
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
            { value: 'urgent', label: 'Urgent' },
          ]}
        />
        <InputComponent
          id="estimatedCost"
          label={`Estimated cost (${currency})`}
          type="number"
          inputWidth="w-1/2"
          step="0.01"
          register={register('estimatedCost')}
          error={errors.estimatedCost}
          placeholder="0.00"
        />
      </div>

      <div className={fieldRowClassName}>
        <DatepickerComponent
          id="dueDate"
          label="Due date"
          dateWidth="w-1/2"
          name="dueDate"
          control={control}
          required={false}
          error={errors.dueDate}
        />
      </div>
      <p className="text-sm text-gray-600 -mt-2 mb-3">
        When this work should be finished. Leave blank to use the maintenance date, or the usual response time.
      </p>

      <MaintenanceScheduleFields
        register={register as any}
        errors={errors}
        isScheduled={Boolean(isScheduled)}
        repeatEvery={repeatEvery}
      />

      <div className={fieldRowClassName}>
        <SelectComponent
          id="supplierId"
          label="Vendor (optional)"
          selectWidth="w-1/2"
          register={register('supplierId')}
          error={errors.supplierId}
          options={[
            { value: '', label: 'None' },
            ...(suppliers?.data ?? []).map((supplier: { _id: string; name: string }) => ({
              value: supplier._id,
              label: supplier.name,
            })),
          ]}
        />
        <SelectComponent
          id="leadId"
          label="Lead"
          selectWidth="w-1/2"
          register={register('leadId')}
          error={errors.leadId}
          options={[
            { value: '', label: 'Default department supervisor' },
            ...(staffList ?? []).map((row) => ({
              value: row._id,
              label: `${row.firstName} ${row.lastName}`,
            })),
          ]}
        />
      </div>

      <div className={fieldRowClassName}>
        <Field id="helpers" label="Helpers (optional)" widthClass={fieldWidthClass('w-full')}>
          <div className="w-full max-w-full min-w-0 flex flex-col gap-1 max-h-32 overflow-y-auto border rounded-sm p-2">
            {(staffList ?? []).filter((row) => row._id !== selectedLead).map((row) => (
              <label key={row._id} className="flex items-center gap-2">
                <input type="checkbox" value={row._id} {...register('helperIds')} className='mr-2'/>
                <span className='ml-2'>{row.firstName} {row.lastName}</span>
              </label>
            ))}
          </div>
        </Field>
      </div>

      <MaintenancePartsFields
        parts={parts}
        onChange={setParts}
        catalog={catalog}
        currency={currency}
      />

      <Modal.Footer>
        <Button type="submit" variant='dark'>Submit</Button>
      </Modal.Footer>
    </GuardedForm>
  );
}
