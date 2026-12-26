'use client';

import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { SubmitHandler, useForm } from "react-hook-form";
import { formSchema } from "./validation";
import { yupResolver } from "@hookform/resolvers/yup";
import { toast } from "sonner";
import { Button } from '../../../../../shared/button';
import InputComponent from "../../../../../shared/input";
import { Id } from "../../../../../convex/_generated/dataModel";
import { api } from "../../../../../convex/_generated/api";
import SelectComponent from "../../../../../shared/select";
import { PAYMENT_METHOD_OPTIONS, formatDate } from "../../../billing/components/labels";
import { formatPropertyMoney, usePropertyCurrency } from "../../components/money";

function toDateInput(value?: number) {
  if (!value) return '';
  return new Date(value).toISOString().slice(0, 10);
}

type FormData = {
  orderNumber: string;
  supplierId: string;
  orderDate: string;
  expectedDeliveryDate?: string;
  status: string;
  subtotal: number;
  taxAmount: number;
  shippingAmount?: number;
  totalAmount: number;
};

interface EditPurchaseOrderFormProps {
  purchaseOrderData: any;
  purchaseOrderId: string;
  suppliers: any[];
}

export function EditPurchaseOrderForm({ 
  purchaseOrderData, 
  purchaseOrderId, 
  suppliers,
}: EditPurchaseOrderFormProps) {
  const updatePurchaseOrder = useMutation(api.purchaseOrders.updatePurchaseOrder);
  const currency = usePropertyCurrency(purchaseOrderData.propertyId);
  const markPaid = useMutation(api.purchaseOrders.markPurchaseOrderPaid);
  const { register: registerPay, handleSubmit: handlePay, formState: { isSubmitting: paying } } = useForm({
    defaultValues: { paymentMethod: 'bank_transfer' as 'cash' | 'card' | 'bank_transfer' | 'check' },
  });

  const { register, handleSubmit, formState: { errors }, watch } = useForm<FormData>({
    resolver: yupResolver(formSchema) as any,
    defaultValues: {
      orderNumber: purchaseOrderData.orderNumber || '',
      supplierId: purchaseOrderData.supplierId || '',
      orderDate: toDateInput(purchaseOrderData.orderDate),
      expectedDeliveryDate: toDateInput(purchaseOrderData.expectedDeliveryDate),
      status: purchaseOrderData.status || 'draft',
      subtotal: purchaseOrderData.subtotal ?? 0,
      taxAmount: purchaseOrderData.taxAmount ?? 0,
      shippingAmount: purchaseOrderData.shippingAmount ?? 0,
      totalAmount: purchaseOrderData.totalAmount ?? 0,
    },
  });

  const subtotal = watch('subtotal');
  const taxAmount = watch('taxAmount');
  const shippingAmount = watch('shippingAmount') || 0;

  const onSubmit: SubmitHandler<FormData> = async (data) => {
    try {
      const totalAmount = Number(subtotal) + Number(taxAmount) + Number(shippingAmount);
      
      const response = await updatePurchaseOrder({
        purchaseOrderId: purchaseOrderId as Id<'purchaseOrders'>,
        supplierId: data.supplierId as Id<'suppliers'>,
        orderNumber: data.orderNumber,
        orderDate: new Date(data.orderDate).getTime(),
        expectedDeliveryDate: data.expectedDeliveryDate ? new Date(data.expectedDeliveryDate).getTime() : undefined,
        status: data.status,
        subtotal: Number(data.subtotal),
        taxAmount: Number(data.taxAmount),
        shippingAmount: data.shippingAmount ? Number(data.shippingAmount) : undefined,
        totalAmount: totalAmount,
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success('Purchase order updated successfully!');
      }
    } catch (error: any) {
      console.error('Update purchase order failed:', error);
      toast.error('Failed to update purchase order. Please try again.');
    }
  };

  return (
    <>
    <GuardedForm onSubmit={handleSubmit(onSubmit)} className="editPurchaseOrderForm">
      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <InputComponent
            id="orderNumber"
            label="Order Number *"
            type="text"
            inputWidth="w-full"
            register={register('orderNumber', { required: true })}
            error={errors.orderNumber}
          />
        </div>
        <div className="flex-1">
          <label htmlFor="supplierId" className="block text-sm font-medium mb-1">Supplier *</label>
          <select
            id="supplierId"
            {...register('supplierId', { required: true })}
            className="w-full border rounded p-2"
          >
            <option value="">Select a supplier</option>
            {suppliers.map((supplier) => (
              <option key={supplier._id} value={supplier._id}>
                {supplier.name}
              </option>
            ))}
          </select>
          {errors.supplierId && <span className="text-red-600 text-sm">{errors.supplierId.message}</span>}
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <InputComponent
            id="orderDate"
            label="Order Date *"
            type="date"
            inputWidth="w-full"
            register={register('orderDate', { required: true })}
            error={errors.orderDate}
          />
        </div>
        <div className="flex-1">
          <InputComponent
            id="expectedDeliveryDate"
            label="Expected Delivery Date"
            type="date"
            inputWidth="w-full"
            register={register('expectedDeliveryDate')}
            error={errors.expectedDeliveryDate}
          />
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <label htmlFor="status" className="block text-sm font-medium mb-1">Status *</label>
          <select
            id="status"
            {...register('status', { required: true })}
            className="w-full border rounded p-2"
          >
            <option value="draft">Draft</option>
            <option value="sent">Sent</option>
            <option value="confirmed">Confirmed</option>
            <option value="received">Received</option>
            <option value="cancelled">Cancelled</option>
          </select>
          {errors.status && <span className="text-red-600 text-sm">{errors.status.message}</span>}
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <InputComponent
            id="subtotal"
            label={`Subtotal (${currency}) *`}
            type="number"
            inputWidth="w-full"
            register={register('subtotal', { required: true })}
            error={errors.subtotal}
          />
        </div>
        <div className="flex-1">
          <InputComponent
            id="taxAmount"
            label={`Tax Amount (${currency}) *`}
            type="number"
            inputWidth="w-full"
            register={register('taxAmount', { required: true })}
            error={errors.taxAmount}
          />
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-2 mb-2 lg:mb-4">
        <div className="flex-1">
          <InputComponent
            id="shippingAmount"
            label={`Shipping Amount (${currency})`}
            type="number"
            inputWidth="w-full"
            register={register('shippingAmount')}
            error={errors.shippingAmount}
          />
        </div>
        <div className="flex-1">
          <div className="p-3 bg-gray-100 rounded">
            <p className="text-sm font-medium">Total Amount</p>
            <p className="text-2xl font-bold">{formatPropertyMoney(Number(subtotal) + Number(taxAmount) + Number(shippingAmount), currency)}</p>
          </div>
        </div>
      </div>

      <div className="flex gap-2 justify-end">
        <Button variant="dark" type="submit">
          Update Purchase Order
        </Button>
      </div>
    </GuardedForm>
    {purchaseOrderData.paidAt ? (
      <p className="mt-4 text-sm">
        Paid {formatDate(purchaseOrderData.paidAt)}
        {purchaseOrderData.paymentMethod ? ` · ${purchaseOrderData.paymentMethod}` : ''}
        {' · '}
        {formatPropertyMoney(purchaseOrderData.totalAmount, currency)}
      </p>
    ) : purchaseOrderData.status === 'received' && Number(purchaseOrderData.totalAmount) > 0 ? (
      <GuardedForm
        className="mt-4 border-t pt-4"
        onSubmit={handlePay(async (data) => {
          const paid = await markPaid({
            purchaseOrderId: purchaseOrderId as Id<'purchaseOrders'>,
            paymentMethod: data.paymentMethod,
          });
          if (!paid.success) {
            toast.error(paid.message);
            return;
          }
          toast.success(paid.message);
        })}
      >
        <p className="mb-2 font-medium">Record payment</p>
        <p className="text-sm text-slate-600 mb-2">The delivery is received. This records the order total as a supplies expense.</p>
        <SelectComponent
          id="poPaymentMethod"
          label="Payment method *"
          selectWidth="w-full"
          options={PAYMENT_METHOD_OPTIONS}
          register={registerPay('paymentMethod')}
        />
        <div className="flex justify-end mt-2">
          <Button variant="dark" type="submit" disabled={paying}>
            Mark as paid
          </Button>
        </div>
      </GuardedForm>
    ) : purchaseOrderData.status !== 'cancelled' ? (
      <p className="mt-4 text-sm text-slate-600">Receive the delivery before recording payment.</p>
    ) : null}
    </>
  );
}
