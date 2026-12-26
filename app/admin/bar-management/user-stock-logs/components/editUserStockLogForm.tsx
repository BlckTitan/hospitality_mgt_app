'use client';

import { goToList } from '../../../../../shared/goToList';

import { useQuery } from "convex/react";
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { useState } from "react";
import { SubmitHandler, useForm } from "react-hook-form";
import { COMP_REASONS, editFormSchema, WASTE_REASONS } from "./validation";
import { yupResolver } from "@hookform/resolvers/yup";
import { toast } from "sonner";
import { Button } from '../../../../../shared/button';
import { api } from "../../../../../convex/_generated/api";
import { Id } from "../../../../../convex/_generated/dataModel";
import InputComponent from "../../../../../shared/input";
import { formatPropertyMoney, usePropertyCurrency } from "../../../inventory-management/components/money";
import { usePermissions } from "../../../../../hooks/usePermissions";
import { isWaiterView } from "../../../../../lib/staff-scope";

type FormData = {
  openingStock: number;
  closingStock: number;
  newStockReceived?: number;
  wasteQuantity?: number;
  wasteReason?: string;
  compQuantity?: number;
  compReason?: string;
};

function dutyNames(stockLogData: {
  barId?: string;
  user?: { name?: string } | null;
  dutyUsers?: Array<{ name: string }>;
}) {
  const names = (stockLogData.dutyUsers ?? []).map((person) => person.name).filter(Boolean);
  if (names.length > 0) return names.join(', ');
  if (!stockLogData.barId) return stockLogData.user?.name || 'Unknown User';
  return 'No one on duty';
}

interface EditUserStockLogFormProps {
  stockLogData: any;
  stockLogId: string;
  onSuccess: () => void;
  onClose: () => void;
}

export function EditUserStockLogForm({ stockLogData, stockLogId, onSuccess, onClose }: EditUserStockLogFormProps) {
  const updateUserStockLog = useMutation(api.userStockLogs.updateUserStockLog);
  const [salesUserId, setSalesUserId] = useState('')
  const salesRoster = useQuery(
    api.barSales.listOnShiftSellers,
    stockLogData?.propertyId && stockLogData?.barId
      ? {
          propertyId: stockLogData.propertyId as Id<'properties'>,
          barId: stockLogData.barId as Id<'bars'>,
          includeEnded: true,
          ...(stockLogData.logDate ? { logDate: stockLogData.logDate as string } : {}),
        }
      : 'skip',
  )
  const currency = usePropertyCurrency(stockLogData.propertyId);
  const money = (amount: number) => formatPropertyMoney(amount, currency);
  const { roles, isLoading: rolesLoading, hasGranularPermission } = usePermissions();
  const showGrossProfit = !rolesLoading && !isWaiterView(roles);
  const canCorrectReceived = !rolesLoading && hasGranularPermission('fnb.stock.received');

  const { register, handleSubmit, formState: { errors }, watch } = useForm<FormData>({
    resolver: yupResolver(editFormSchema) as any,
    defaultValues: {
      openingStock: stockLogData.openingStock || 0,
      closingStock: stockLogData.closingStock || 0,
      newStockReceived: stockLogData.newStockReceived || 0,
      wasteQuantity: stockLogData.wasteQuantity || 0,
      wasteReason: stockLogData.wasteReason || '',
      compQuantity: stockLogData.compQuantity || 0,
      compReason: stockLogData.compReason || '',
    },
  });

  const watchedValues = watch();
  
  // Calculate current totals for display
  const received = canCorrectReceived
    ? (Number(watchedValues.newStockReceived) || 0)
    : (stockLogData.newStockReceived || 0);
  const totalStock = (watchedValues.openingStock || 0) + received;
  const disappeared = totalStock - (watchedValues.closingStock || 0);
  const wasteQuantity = Number(watchedValues.wasteQuantity) || 0;
  const compQuantity = Number(watchedValues.compQuantity) || 0;
  const salesQuantity = disappeared - wasteQuantity - compQuantity;
  const unitPrice = stockLogData.beverage?.unitPrice || 0;
  const unitCost = stockLogData.beverage?.resolvedUnitCost ?? stockLogData.beverage?.unitCost ?? 0;
  const salesValue = salesQuantity * unitPrice;
  const cogsValue = disappeared * unitCost;

  const onSubmit: SubmitHandler<FormData> = async (data) => {
    if (salesRoster?.mustChoose && !salesUserId) {
      toast.error('Choose the waiter this sale belongs to.')
      return
    }
    try {
      const response = await updateUserStockLog({
        stockLogId: stockLogId as Id<'userStockLogs'>,
        openingStock: data.openingStock,
        closingStock: data.closingStock,
        ...(canCorrectReceived ? { newStockReceived: Number(data.newStockReceived) || 0 } : {}),
        wasteQuantity: Number(data.wasteQuantity) || 0,
        wasteReason: data.wasteReason || undefined,
        compQuantity: Number(data.compQuantity) || 0,
        compReason: data.compReason || undefined,
        ...(salesRoster?.mustChoose && salesUserId
          ? { salesUserId: salesUserId as Id<'users'> }
          : {}),
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success('User stock log updated successfully!');
        onSuccess();
goToList('/admin/bar-management/user-stock-logs');
      }
    } catch (error: any) {
      console.error('Update user stock log failed:', error);
      toast.error('Failed to update user stock log. Please try again.');
    }
  };

  return (
    <GuardedForm onSubmit={handleSubmit(onSubmit)} className="editUserStockLogForm">
      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <label className="block mb-2">User & Bar</label>
          <input
            type="text"
            value={`${dutyNames(stockLogData)} - ${stockLogData.bar?.name || 'Unknown Bar'}`}
            disabled
            className="w-full border rounded p-2 bg-gray-100"
          />
          {salesRoster?.mode === 'admin' && salesRoster.mustChoose && (
            <div className="mt-3">
              <label htmlFor="salesUserId" className="block mb-2">Waiter *</label>
              <select
                id="salesUserId"
                className="w-full border rounded p-2"
                value={salesUserId}
                onChange={(event) => setSalesUserId(event.target.value)}
              >
                <option value="">Choose the waiter</option>
                {salesRoster.sellers.map((seller) => (
                  <option key={seller.userId} value={seller.userId}>{seller.name}</option>
                ))}
              </select>
            </div>
          )}
          {salesRoster?.mode === 'admin' && salesRoster.sellers.length === 1 && (
            <p className="mt-2 text-sm text-gray-600">Sales for {salesRoster.sellers[0].name}</p>
          )}
        </div>
        <div className="flex-1">
          <label className="block mb-2">Date & Beverage</label>
          <input
            type="text"
            value={`${stockLogData.logDate || 'Unknown'} - ${stockLogData.beverage?.name || 'Unknown'}`}
            disabled
            className="w-full border rounded p-2 bg-gray-100"
          />
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <InputComponent
            id="openingStock"
            label="Opening Stock *"
            type="number"
            inputWidth="w-full"
            register={register('openingStock', { valueAsNumber: true, min: 0 })}
            error={errors.openingStock}
          />
        </div>
        <div className="flex-1">
          <InputComponent
            id="closingStock"
            label="Closing Stock *"
            type="number"
            inputWidth="w-full"
            register={register('closingStock', { valueAsNumber: true, min: 0 })}
            error={errors.closingStock}
          />
        </div>
      </div>

      {canCorrectReceived && (
        <div className="w-full mb-2 lg:mb-4">
          <InputComponent
            id="newStockReceived"
            label="New stock received *"
            type="number"
            inputWidth="w-full"
            register={register('newStockReceived', { valueAsNumber: true, min: 0 })}
            error={errors.newStockReceived}
          />
          <p className="text-xs text-gray-500 mt-1">
            Sets the bottles received on this day. It does not change the quantity in the central store.
          </p>
        </div>
      )}

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <InputComponent
            id="wasteQuantity"
            label="Waste quantity"
            type="number"
            inputWidth="w-full"
            register={register('wasteQuantity', { valueAsNumber: true, min: 0 })}
            error={errors.wasteQuantity}
          />
          <select
            className="w-full border rounded p-2 mt-2"
            {...register('wasteReason')}
          >
            <option value="">Waste reason</option>
            {WASTE_REASONS.map((reason) => (
              <option key={reason} value={reason}>{reason}</option>
            ))}
          </select>
        </div>
        <div className="flex-1">
          <InputComponent
            id="compQuantity"
            label="Comp quantity"
            type="number"
            inputWidth="w-full"
            register={register('compQuantity', { valueAsNumber: true, min: 0 })}
            error={errors.compQuantity}
          />
          <select
            className="w-full border rounded p-2 mt-2"
            {...register('compReason')}
          >
            <option value="">Comp reason</option>
            {COMP_REASONS.map((reason) => (
              <option key={reason} value={reason}>{reason}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-start gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <div className="bg-gray-100 p-3 rounded">
            <p className="text-sm font-semibold mb-2">Current Values:</p>
            <p className="text-sm">Opening Stock: <span className="font-bold">{watchedValues.openingStock || 0}</span></p>
            <p className="text-sm">New Stock Received: <span className="font-bold">{received}</span></p>
            <p className="text-sm">Total Stock: <span className="font-bold">{totalStock}</span></p>
            <p className="text-sm">Disappeared: <span className="font-bold">{disappeared}</span></p>
            <p className="text-sm">Sales Quantity: <span className="font-bold">{salesQuantity}</span></p>
            <p className="text-sm">Sales Value: <span className="font-bold">{money(salesValue)}</span></p>
            <p className="text-sm">COGS: <span className="font-bold">{money(cogsValue)}</span></p>
            {showGrossProfit && (
              <p className="text-sm">Gross Profit: <span className="font-bold">{money(salesValue - cogsValue)}</span></p>
            )}
            {disappeared < 0 && <p className="text-red-500 text-sm">Warning: Closing stock exceeds total stock!</p>}
            {disappeared >= 0 && salesQuantity < 0 && <p className="text-red-500 text-sm">Warning: Waste and comps exceed stock that disappeared!</p>}
          </div>
        </div>
        <div className="flex-1">
          <div className="bg-blue-50 p-3 rounded">
            <p className="text-sm font-semibold mb-2">Status:</p>
            <p className="text-sm">Finalized: <span className={`font-bold ${stockLogData.isFinalized ? 'text-green-600' : 'text-orange-600'}`}>
              {stockLogData.isFinalized ? 'Yes' : 'No'}
            </span></p>
            <p className="text-sm">Last Updated: <span className="font-bold">
              {stockLogData.lastUpdatedAt ? new Date(stockLogData.lastUpdatedAt).toLocaleString() : 'Unknown'}
            </span></p>
            {stockLogData.isFinalized && (
              <p className="text-red-600 text-sm mt-2">This record is finalized and cannot be edited. An administrator can reopen the day from User Stock Logs.</p>
            )}
            {stockLogData.correctionOpen && !stockLogData.isFinalized && (
              <p className="text-amber-700 text-sm mt-2">This day is open for an administrator correction. Save the update, then finalize it from User Stock Logs.</p>
            )}
          </div>
        </div>
      </div>

      <div className="bg-blue-50 p-3 rounded mb-4">
        <p className="text-sm text-blue-800">
          <strong>Note:</strong> A finalized day can be edited only after it is reopened from User Stock Logs.
          New stock received can be corrected here with the stock-received permission. That does not change the central store.
        </p>
      </div>

      <div className="flex gap-2 justify-end">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="dark" type="submit" disabled={salesQuantity < 0 || stockLogData.isFinalized}>
          Update Stock Log
        </Button>
      </div>
    </GuardedForm>
  );
}
