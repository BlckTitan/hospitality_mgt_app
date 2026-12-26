'use client';

import { useState } from "react";
import { useQuery } from "convex/react";
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { SubmitHandler, useForm } from "react-hook-form";
import { formSchema } from "./validation";
import { yupResolver } from "@hookform/resolvers/yup";
import { toast } from "sonner";
import { Button } from '../../../../../shared/button';
import InputComponent from "../../../../../shared/input";
import ImageUpload from "../../../../../shared/imageUpload";
import { Id } from "../../../../../convex/_generated/dataModel";
import { api } from "../../../../../convex/_generated/api";
import { usePropertyCurrency } from "../../components/money";

type FormData = {
  sku: string;
  name: string;
  category: string;
  unit: string;
  openingQuantity?: number;
  reorderPoint?: number;
  reorderQuantity?: number;
  unitCost?: number;
  location?: string;
  supplierId?: string;
  isActive: boolean;
  imageUrl?: string | null;
};

interface EditInventoryItemFormProps {
  inventoryItemData: any;
  inventoryItemId: string;
}

export function EditInventoryItemForm({ inventoryItemData, inventoryItemId }: EditInventoryItemFormProps) {
  const updateInventoryItem = useMutation(api.inventoryItems.updateInventoryItem);
  const correctUnitCost = useMutation(api.inventoryItems.correctInventoryUnitCost);
  const [costDraft, setCostDraft] = useState(String(inventoryItemData.unitCost ?? ''));
  const [costReason, setCostReason] = useState('');
  const currency = usePropertyCurrency(inventoryItemData.propertyId);

  const suppliersResponse = useQuery(api.suppliers.getAllSuppliers, {
    propertyId: inventoryItemData.propertyId as Id<'properties'>,
    activeOnly: true,
  });
  const suppliers = suppliersResponse?.data || [];

  const { register, handleSubmit, formState: { errors }, setValue, watch } = useForm<FormData>({
    resolver: yupResolver(formSchema) as any,
    defaultValues: {
      sku: inventoryItemData.sku || '',
      name: inventoryItemData.name || '',
      category: inventoryItemData.category || '',
      unit: inventoryItemData.unit || '',
      openingQuantity: inventoryItemData.currentQuantity ?? 0,
      reorderPoint: inventoryItemData.reorderPoint,
      reorderQuantity: inventoryItemData.reorderQuantity,
      unitCost: inventoryItemData.unitCost,
      location: inventoryItemData.location || '',
      supplierId: inventoryItemData.supplierId || '',
      isActive: inventoryItemData.isActive ?? true,
      imageUrl: inventoryItemData.imageUrl || null,
    },
  });

  const imageUrl = watch('imageUrl');

  const onSubmit: SubmitHandler<FormData> = async (data) => {
    try {
      const response = await updateInventoryItem({
        inventoryItemId: inventoryItemId as Id<'inventoryItems'>,
        supplierId: data.supplierId ? (data.supplierId as Id<'suppliers'>) : undefined,
        sku: data.sku,
        name: data.name,
        category: data.category,
        unit: data.unit,
        reorderPoint: data.reorderPoint,
        reorderQuantity: data.reorderQuantity,
        location: data.location,
        isActive: data.isActive,
        imageUrl: data.imageUrl ? data.imageUrl : null,
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success('Inventory item updated successfully!');
      }
    } catch (error: any) {
      console.error('Update inventory item failed:', error);
      toast.error('Failed to update inventory item. Please try again.');
    }
  };

  const unitOptions = [
    { value: 'piece', label: 'Piece' },
    { value: 'kg', label: 'Kilogram (kg)' },
    { value: 'g', label: 'Gram (g)' },
    { value: 'liter', label: 'Liter (L)' },
    { value: 'ml', label: 'Milliliter (ml)' },
    { value: 'box', label: 'Box' },
    { value: 'pack', label: 'Pack' },
    { value: 'bottle', label: 'Bottle' },
    { value: 'can', label: 'Can' },
    { value: 'roll', label: 'Roll' },
    { value: 'sheet', label: 'Sheet' },
    { value: 'other', label: 'Other' },
  ];

  const categoryOptions = [
    { value: 'F&B Ingredient', label: 'F&B Ingredient' },
    { value: 'Cleaning Supply', label: 'Cleaning Supply' },
    { value: 'Amenity', label: 'Amenity' },
    { value: 'Spare Part', label: 'Spare Part' },
    { value: 'Office Supply', label: 'Office Supply' },
    { value: 'Linen', label: 'Linen' },
    { value: 'Other', label: 'Other' },
  ];

  const supplierOptions = suppliers.map((supplier: any) => ({
    value: supplier._id,
    label: supplier.name,
  }));

  return (
    <GuardedForm onSubmit={handleSubmit(onSubmit)} className="editInventoryItemForm">
      <div className="w-full h-fit mb-4">
        <ImageUpload
          id="imageUrl"
          label="Item photo"
          folder="inventory"
          value={imageUrl || null}
          onChange={(url) => setValue('imageUrl', url, { shouldValidate: true, shouldDirty: true })}
          error={errors.imageUrl}
        />
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <InputComponent
            id="sku"
            label="SKU *"
            type="text"
            inputWidth="w-full"
            register={register('sku', { required: true })}
            error={errors.sku}
          />
        </div>
        <div className="flex-1">
          <InputComponent
            id="name"
            label="Name *"
            type="text"
            inputWidth="w-full"
            register={register('name', { required: true })}
            error={errors.name}
          />
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <label htmlFor="category" className="block mb-2">Category *</label>
          <select
            id="category"
            {...register('category', { required: true })}
            className="w-full border rounded p-2"
            defaultValue={inventoryItemData.category}
          >
            <option disabled value="">Select a category</option>
            {categoryOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.category && <span className="text-red-500 text-sm">{errors.category.message}</span>}
        </div>
        <div className="flex-1">
          <label htmlFor="unit" className="block mb-2">Unit *</label>
          <select
            id="unit"
            {...register('unit', { required: true })}
            className="w-full border rounded p-2"
            defaultValue={inventoryItemData.unit}
          >
            <option disabled value="">Select a unit</option>
            {unitOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.unit && <span className="text-red-500 text-sm">{errors.unit.message}</span>}
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <p className="text-sm font-medium mb-1">On-hand quantity</p>
          <p className="p-2 border rounded bg-slate-50">
            {inventoryItemData.currentQuantity ?? 0} {inventoryItemData.unit}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Change quantity with a stock movement, not by editing this item.
          </p>
        </div>
        <div className="flex-1">
          <p className="text-sm font-medium mb-1">Unit cost ({currency})</p>
          <p className="p-2 border rounded bg-slate-50">
            {inventoryItemData.unitCost ?? '—'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Purchases update this average. Correct it only when the average is wrong.
          </p>
          <div className="mt-2 flex flex-col gap-2">
            <input
              className="border rounded p-2"
              type="number"
              min={0}
              value={costDraft}
              onChange={(event) => setCostDraft(event.target.value)}
              aria-label="Corrected unit cost"
            />
            <input
              className="border rounded p-2"
              value={costReason}
              onChange={(event) => setCostReason(event.target.value)}
              placeholder="Why this cost is changing"
            />
            <Button
              type="button"
              variant="outline-dark"
              size="sm"
              onClick={async () => {
                const corrected = await correctUnitCost({
                  inventoryItemId: inventoryItemId as Id<'inventoryItems'>,
                  unitCost: Number(costDraft),
                  reason: costReason,
                });
                if (!corrected.success) toast.error(corrected.message);
                else toast.success(corrected.message);
              }}
            >
              Correct unit cost
            </Button>
          </div>
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <InputComponent
            id="reorderPoint"
            label="Reorder Point"
            type="number"
            inputWidth="w-full"
            register={register('reorderPoint', { valueAsNumber: true, min: 0 })}
            error={errors.reorderPoint}
          />
        </div>
        <div className="flex-1">
          <InputComponent
            id="reorderQuantity"
            label="Reorder Quantity"
            type="number"
            inputWidth="w-full"
            register={register('reorderQuantity', { valueAsNumber: true, min: 0 })}
            error={errors.reorderQuantity}
          />
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <label htmlFor="supplierId" className="block mb-2">Supplier</label>
          <select
            id="supplierId"
            {...register('supplierId')}
            className="w-full border rounded p-2"
            defaultValue={inventoryItemData.supplierId || ''}
          >
            <option value="">None</option>
            {supplierOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.supplierId && <span className="text-red-500 text-sm">{errors.supplierId.message}</span>}
        </div>
        <div className="flex-1">
          <InputComponent
            id="location"
            label="Location"
            type="text"
            inputWidth="w-full"
            register={register('location')}
            error={errors.location}
          />
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:items-center gap-4 mb-4">
        <label className="flex !items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            {...register('isActive')}
            defaultChecked={inventoryItemData.isActive ?? true}
            className="mr-2 !w-4 !h-3"
          />
          <span className='p-1 ml-2'>Active</span>
        </label>
        <span className="text-sm text-gray-500">Inactive items will not appear in purchase orders</span>
      </div>

      <div className="flex gap-2 justify-end">
        <Button variant="dark" type="submit">
          Update Inventory Item
        </Button>
      </div>
    </GuardedForm>
  );
}
