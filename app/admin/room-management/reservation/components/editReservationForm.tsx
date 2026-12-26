import { goToList } from '../../../../../shared/goToList';
import { useQuery } from "convex/react";
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { Button } from '../../../../../shared/button';
import { Modal } from '../../../../../shared/modal';
import { api } from "../../../../../convex/_generated/api";
import { yupResolver } from "@hookform/resolvers/yup";
import { editFormSchema } from "./validation";
import { FieldValues, SubmitHandler, useForm } from "react-hook-form";
import { Id } from "../../../../../convex/_generated/dataModel";
import { toast } from "sonner";
import InputComponent from "../../../../../shared/input";
import { useState, useEffect, useMemo, useRef } from "react";
import { ReservationLifecycleActions, ReservationPaymentHistory } from "./reservationLifecycle";
import { formatPropertyMoney, usePropertyCurrency } from "../../../inventory-management/components/money";
import { DeskOperatorBar, useDeskOperator } from "../../components/deskOperator";
import { roomSaleNote } from "../../../../../lib/roomHousekeeping";
import { nightsBetweenDateInputs, overnightDateInputValue, shortStayDateTimeInputValue } from "../../stayDates";
import { RetainerActions } from "../../components/deskReminders";
import { DepositPaymentFields } from "./reservationLifecycle";
import { transactionRefError } from "../../../../../lib/paymentReference";

type FormData = {
  id: Id<'reservations'>;
  roomId: string;
  stayKind: 'overnight' | 'short';
  durationHours?: number;
  mayExtend?: boolean;
  checkInDate: string;
  checkOutDate?: string;
  numberOfGuests: number;
  rate: number;
  totalAmount: number;
  depositAmount?: number;
  paymentMethod?: 'cash' | 'card' | 'bank_transfer' | 'other' | '';
  source?: 'direct' | 'ota' | 'walk-in' | 'phone' | 'other';
  specialRequests?: string;
};

export function FormComponent({
  id,
  roomId,
  stayKind = 'overnight',
  durationHours,
  mayExtend = false,
  checkInDate,
  checkOutDate,
  numberOfGuests,
  rate,
  totalAmount,
  depositAmount,
  status,
  source,
  specialRequests,
  retainerFollowUp,
  retainerNote,
  retainerFollowedUpAt,
  retainerFollowedUpBy,
  propertyId,
  timeZone,
  paidTotal = 0,
  settlement,
  payments = [],
  bookedBy,
  checkedInBy,
  checkedOutBy,
}: {
  id: Id<'reservations'>;
  roomId: string;
  stayKind?: 'overnight' | 'short';
  durationHours?: number;
  mayExtend?: boolean;
  retainerFollowUp?: string;
  retainerNote?: string | null;
  retainerFollowedUpAt?: number | null;
  retainerFollowedUpBy?: string | null;
  checkInDate: number;
  checkOutDate: number;
  numberOfGuests: number;
  rate: number;
  totalAmount: number;
  depositAmount?: number;
  status: string;
  source?: string;
  specialRequests?: string;
  propertyId: string;
  timeZone?: string;
  paidTotal?: number;
  settlement?: {
    stayCharge: number;
    deposit: number;
    counterReceived: number;
    covered: number;
    balance: number;
    depositCoversStay: boolean;
  };
  bookedBy?: { name: string; email?: string } | null;
  checkedInBy?: { name: string; email?: string } | null;
  checkedOutBy?: { name: string; email?: string } | null;
  payments?: Array<{
    _id: string;
    amount: number;
    paymentMethod: string;
    paidAt?: number;
    transactionRefKind?: string | null;
    transactionRefLastDigits?: string | null;
    evidence?: {
      kind: 'receipt' | 'cash_attestation' | 'transaction_ref';
      fileName?: string | null;
      note?: string | null;
      fileUrl?: string | null;
      transactionRefKind?: string | null;
      transactionRefLastDigits?: string | null;
      createdAt: number;
    } | null;
  }>;
}) {
  const desk = useDeskOperator();
  const updateReservation = useMutation(api.reservations.updateReservation);
  const currency = usePropertyCurrency(propertyId);
  const roomsResponse = useQuery(api.rooms.getAllRooms, { propertyId: propertyId as Id<'properties'> });
  const ratesResponse = useQuery(
    api.roomTypes.listShortStayRates,
    stayKind === 'short' ? { propertyId: propertyId as Id<'properties'> } : 'skip',
  );
  const shortStayRates = ratesResponse?.data || [];
  
  const rooms = roomsResponse?.data || [];
  const [nights, setNights] = useState<number>(1);
  const [calculatedTotal, setCalculatedTotal] = useState<number>(0);

  const formatDateForInput = (timestamp: number) => {
    if (stayKind === 'short') return shortStayDateTimeInputValue(timestamp);
    return overnightDateInputValue(timestamp, timeZone);
  };
  const initialCheckInDate = formatDateForInput(checkInDate);
  const initialCheckOutDate = formatDateForInput(checkOutDate);

  const maxOccupancyRef = useRef<number | undefined>(undefined);
  const previousDepositRef = useRef(depositAmount ?? 0);
  previousDepositRef.current = depositAmount ?? 0;
  const resolver = useMemo(() => {
    const resolve = yupResolver(editFormSchema);
    return (values: unknown, context: unknown, options: unknown) =>
      resolve(
        values as never,
        {
          ...(context as object),
          maxOccupancy: maxOccupancyRef.current,
          previousDeposit: previousDepositRef.current,
        },
        options as never,
      );
  }, []);

  const { register, handleSubmit, formState: { errors }, watch, setValue, trigger } = useForm<FormData>({
    resolver: resolver as never,
    defaultValues: {
      roomId: roomId,
      stayKind,
      durationHours: durationHours ?? 1,
      mayExtend,
      checkInDate: initialCheckInDate,
      checkOutDate: initialCheckOutDate,
      numberOfGuests: numberOfGuests,
      rate: rate,
      totalAmount: totalAmount,
      depositAmount: depositAmount,
      paymentMethod: '',
      source: source as 'direct' | 'ota' | 'walk-in' | 'phone' | 'other' | undefined,
      specialRequests: specialRequests || '',
    },
  });

  const watchCheckIn = watch('checkInDate');
  const watchCheckOut = watch('checkOutDate');
  const watchRate = watch('rate');
  const watchDuration = watch('durationHours');
  const watchRoomId = watch('roomId');
  const watchDeposit = Number(watch('depositAmount') ?? 0);
  const watchPaymentMethod = (watch('paymentMethod') ?? '') as 'cash' | 'card' | 'bank_transfer' | 'other' | '';
  const depositIncrease = Math.max(0, Math.round((watchDeposit - (depositAmount ?? 0)) * 100) / 100);
  const [cashAttested, setCashAttested] = useState(false);
  const [transactionRefLastDigits, setTransactionRefLastDigits] = useState('');
  const selectedRoom = rooms.find((room: { _id: string; roomTypeId?: string; roomType?: { maxOccupancy?: number } }) => room._id === watchRoomId);
  const maxOccupancy = selectedRoom?.roomType?.maxOccupancy;
  maxOccupancyRef.current = typeof maxOccupancy === "number" ? maxOccupancy : undefined;
  const packagePrice = shortStayRates.find(
    (rateRow) => rateRow.roomTypeId === selectedRoom?.roomTypeId && rateRow.hours === Number(watchDuration),
  );
  const fixedOneHour = stayKind === 'short' && Number(watchDuration) === 1;
  const openShortPrice = stayKind === 'short' && Number(watchDuration) >= 2;
  const quotedKey = useRef('');
  const keptSavedPrice = useRef(false);
  const restoredStayFields = useRef(false);

  // Rooms load after the form mounts. An empty select drops the saved room,
  // and date inputs can lose their values on that first paint.
  useEffect(() => {
    if (roomsResponse === undefined || restoredStayFields.current) return;
    restoredStayFields.current = true;
    setValue('roomId', roomId);
    setValue('checkInDate', initialCheckInDate);
    setValue('checkOutDate', initialCheckOutDate);
  }, [roomsResponse, roomId, initialCheckInDate, initialCheckOutDate, setValue]);

  // Calculate nights and total when dates or rate change
  useEffect(() => {
    if (stayKind === 'short') return;
    if (watchCheckIn && watchCheckOut && watchRate) {
      const diffDays = nightsBetweenDateInputs(watchCheckIn, watchCheckOut);
      if (diffDays > 0) {
        setNights(diffDays);
        const total = diffDays * watchRate;
        setCalculatedTotal(total);
        setValue('totalAmount', total);
      }
    }
  }, [stayKind, watchCheckIn, watchCheckOut, watchRate, setValue]);

  useEffect(() => {
    if (!fixedOneHour) return;
    if (ratesResponse === undefined || roomsResponse === undefined || !selectedRoom) return;
    const amount = packagePrice?.amount ?? 0;
    setCalculatedTotal(amount);
    setValue('rate', amount);
    setValue('totalAmount', amount);
  }, [fixedOneHour, ratesResponse, roomsResponse, selectedRoom, packagePrice, setValue]);

  useEffect(() => {
    if (!openShortPrice) {
      quotedKey.current = '';
      return;
    }
    if (ratesResponse === undefined || roomsResponse === undefined || !selectedRoom) return;
    const key = `${selectedRoom.roomTypeId}:${Number(watchDuration)}`;
    if (!keptSavedPrice.current) {
      keptSavedPrice.current = true;
      quotedKey.current = key;
      return;
    }
    if (quotedKey.current === key) return;
    quotedKey.current = key;
    const amount = packagePrice && packagePrice.amount > 0 ? packagePrice.amount : 0;
    setCalculatedTotal(amount);
    setValue('rate', amount);
    setValue('totalAmount', amount);
  }, [openShortPrice, ratesResponse, roomsResponse, selectedRoom, watchDuration, packagePrice, setValue]);

  useEffect(() => {
    if (!openShortPrice) return;
    const amount = Number(watchRate);
    if (!Number.isFinite(amount)) return;
    setCalculatedTotal(amount);
    setValue('totalAmount', amount);
  }, [openShortPrice, watchRate, setValue]);

  useEffect(() => {
    if (!watchRoomId || maxOccupancy == null) return;
    void trigger("numberOfGuests");
  }, [watchRoomId, maxOccupancy, trigger]);

  const onSubmit: SubmitHandler<FormData | FieldValues> = async (data) => {
    try {
      const checkInTimestamp = new Date(data.checkInDate as string).getTime();
      const checkOutTimestamp = stayKind === 'short' || !data.checkOutDate
        ? checkInTimestamp
        : new Date(data.checkOutDate as string).getTime();

      const nextDeposit = Number(data.depositAmount ?? 0);
      const addedDeposit = Math.round((nextDeposit - (depositAmount ?? 0)) * 100) / 100;
      if (addedDeposit > 0.009) {
        if (!data.paymentMethod) {
          toast.error('Choose how the additional deposit was paid');
          return;
        }
        if (data.paymentMethod === 'cash' && !cashAttested) {
          toast.error('Confirm cash was received and counted');
          return;
        }
        if (data.paymentMethod !== 'cash') {
          const refError = transactionRefError(String(data.paymentMethod), transactionRefLastDigits);
          if (refError) {
            toast.error(refError);
            return;
          }
        }
      }

      const response = await updateReservation({
        reservationId: id,
        roomId: data.roomId as Id<'rooms'>,
        checkInDate: checkInTimestamp,
        checkOutDate: checkOutTimestamp,
        numberOfGuests: data.numberOfGuests as number,
        rate: data.rate as number,
        totalAmount: data.totalAmount as number,
        depositAmount: data.depositAmount,
        ...(addedDeposit > 0.009 && data.paymentMethod
          ? {
              paymentMethod: data.paymentMethod as 'cash' | 'card' | 'bank_transfer' | 'other',
              ...(data.paymentMethod === 'cash'
                ? { cashAttested: true }
                : { transactionRefLastDigits }),
            }
          : {}),
        durationHours: stayKind === 'short' ? Number(data.durationHours) : undefined,
        mayExtend: stayKind === 'overnight' ? Boolean(data.mayExtend) : false,
        source: data.source as 'direct' | 'ota' | 'walk-in' | 'phone' | 'other' | undefined,
        specialRequests: data.specialRequests || undefined,
        ...desk.userArgs,
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success("Reservation updated successfully!");
        console.log("Reservation updated with ID:", response);

        // Redirect to reservation page after submission
        goToList("/admin/room-management/reservation");
      }
    } catch (error: any) {
      console.error("Edit reservation failed:", error);
      toast.error("Failed to update reservation. Please try again.");
    }
  };

  const sourceOptions = [
    { value: 'direct', label: 'Direct' },
    { value: 'ota', label: 'OTA (Online Travel Agency)' },
    { value: 'walk-in', label: 'Walk-in' },
    { value: 'phone', label: 'Phone' },
    { value: 'other', label: 'Other' },
  ];

  const availableRooms = rooms.filter((room: any) =>
    room._id === roomId ||
    (room.isActive && room.status !== 'out-of-order' && room.status !== 'maintenance')
  );

  const roomOptions = availableRooms.map((room: any) => ({
    value: room._id,
    label: `${room.roomNumber} - ${room.roomType?.name || 'N/A'} (${room.occupiedByStay ? 'occupied' : room.status}${roomSaleNote(room)})`,
  }));
  if (roomId && !roomOptions.some((option) => option.value === roomId)) {
    roomOptions.unshift({
      value: roomId,
      label: roomsResponse === undefined ? 'Loading rooms…' : 'Current room',
    });
  }

  const isClosed = status === 'checked-out' || status === 'cancelled';

  return (
    <GuardedForm onSubmit={handleSubmit(onSubmit)} className='editReservationForm'>
      <DeskOperatorBar />
      <ReservationLifecycleActions
        reservationId={id}
        status={status}
        totalAmount={totalAmount}
        paidTotal={paidTotal}
        depositAmount={depositAmount ?? 0}
        settlement={settlement}
        currency={currency}
      />
      <ReservationPaymentHistory payments={payments} currency={currency} />

      <p className="mb-4 text-sm text-gray-600">
        Booked by:{' '}
        <span className="font-medium text-gray-900">
          {bookedBy?.name || 'Unknown (legacy booking)'}
        </span>
        {bookedBy?.email ? ` · ${bookedBy.email}` : ''}
      </p>
      {checkedInBy?.name ? (
        <p className="mb-1 text-sm text-gray-600">
          Checked in by: <span className="font-medium text-gray-900">{checkedInBy.name}</span>
        </p>
      ) : null}
      {checkedOutBy?.name ? (
        <p className="mb-4 text-sm text-gray-600">
          Checked out by: <span className="font-medium text-gray-900">{checkedOutBy.name}</span>
        </p>
      ) : null}
      {isClosed && (
        <p className="mb-4 text-sm text-gray-600">
          This reservation is {status === 'checked-out' ? 'checked out' : 'cancelled'} and can no longer be edited.
        </p>
      )}

      <fieldset disabled={isClosed} className="min-w-0 border-0 p-0">
      <div
        className='w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 
        [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start [&_div]:mb-2 lg:[&_div]:mb-0 mb-2 lg:mb-4'
      >
        <div className="w-full">
          <label htmlFor="roomId" className="block text-sm font-medium mb-1">Room *</label>
          <select
            id="roomId"
            {...register('roomId', { required: true })}
            className="w-full border rounded p-2"
            defaultValue={roomId}
          >
            {roomOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.roomId && <span className="text-red-500 text-sm">{errors.roomId.message}</span>}
        </div>
      </div>

      <div
        className='w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 
        [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start [&_div]:mb-2 lg:[&_div]:mb-0 mb-2 lg:mb-4'
      >
        {stayKind === 'short' ? (
          <>
            <InputComponent
              id='checkInDate'
              label='Starts *'
              type='datetime-local'
              inputWidth='w-1/2'
              defaultValue={initialCheckInDate}
              register={register('checkInDate', { required: true })}
              error={errors.checkInDate}
            />
            <div className="flex-1">
              <label htmlFor="durationHours" className="block text-sm font-medium mb-1">Length *</label>
              <select id="durationHours" {...register('durationHours', { valueAsNumber: true })} className="w-full border rounded p-2">
                {[1, 2, 3, 4, 5, 6, 7].map((hours) => (
                  <option key={hours} value={hours}>{hours} hour{hours === 1 ? '' : 's'}</option>
                ))}
              </select>
            </div>
          </>
        ) : (
          <>
            <InputComponent
              id='checkInDate'
              label='Check-in Date *'
              type='date'
              inputWidth='w-1/2'
              defaultValue={initialCheckInDate}
              register={register('checkInDate', { required: true })}
              error={errors.checkInDate}
            />
            <InputComponent
              id='checkOutDate'
              label='Check-out Date *'
              type='date'
              inputWidth='w-1/2'
              defaultValue={initialCheckOutDate}
              register={register('checkOutDate', { required: true })}
              error={errors.checkOutDate}
            />
          </>
        )}
      </div>

      {stayKind === 'overnight' && (
        <p className="-mt-2 mb-4 text-xs text-gray-500">
          Checkout is 12:00 PM on the departure date. The charge is the nightly rate for each night before that morning.
        </p>
      )}

      {stayKind === 'overnight' && (
        <label className="mb-4 flex items-center gap-2 text-sm">
          <input type="checkbox" {...register('mayExtend')} />
          May extend
        </label>
      )}

      {stayKind === 'overnight' && status === 'checked-in' && (
        <div className="mb-4 rounded border p-3">
          <p className="mb-2 text-sm font-medium">Retainer follow-up</p>
          <RetainerActions
            reservationId={id}
            bookedNights={nights}
            followUp={retainerFollowUp ?? 'not-contacted'}
            note={retainerNote}
            followedUpAt={retainerFollowedUpAt}
            followedUpBy={retainerFollowedUpBy}
          />
        </div>
      )}

      {stayKind === 'short' ? (
        <div className="mb-4 w-full rounded bg-violet-50 p-2">
          <p className="text-sm text-gray-700">
            {ratesResponse === undefined || roomsResponse === undefined ? (
              <>Loading the package price…</>
            ) : fixedOneHour ? (
              packagePrice ? (
                <>
                  <strong>1 hour:</strong> {formatPropertyMoney(packagePrice.amount, currency)}. This price is set on the room type.
                </>
              ) : (
                <>No price is set for a 1-hour stay. Add it on the room type before saving.</>
              )
            ) : packagePrice && packagePrice.amount > 0 ? (
              <>
                The room type starts a {watchDuration}-hour stay at {formatPropertyMoney(packagePrice.amount, currency)}. Enter the price for this booking.
              </>
            ) : (
              <>Enter the price for this {watchDuration}-hour stay.</>
            )}
          </p>
        </div>
      ) : nights > 0 && (
        <div className="w-full mb-4 p-2 bg-blue-50 rounded">
          <p className="text-sm text-gray-700">
            <strong>Nights:</strong> {nights} | <strong>Rate per night:</strong> {formatPropertyMoney(watchRate, currency)} | <strong>Total:</strong> {formatPropertyMoney(calculatedTotal, currency)}
          </p>
        </div>
      )}

      <div
        className='w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 
        [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start [&_div]:mb-2 lg:[&_div]:mb-0 mb-2 lg:mb-4'
      >
        <InputComponent
          id='numberOfGuests'
          label='Number of Guests *'
          type='number'
          inputWidth='w-1/2'
          register={register('numberOfGuests', { valueAsNumber: true, required: true })}
          error={errors.numberOfGuests}
        />

        {fixedOneHour ? (
          <input type="hidden" {...register('rate', { valueAsNumber: true })} />
        ) : (
          <InputComponent
            id='rate'
            label={openShortPrice ? `Price (${currency}) *` : `Rate per Night (${currency}) *`}
            type='number'
            inputWidth='w-1/2'
            register={register('rate', { valueAsNumber: true, required: true })}
            error={errors.rate}
          />
        )}
      </div>
      {typeof maxOccupancy === "number" ? (
        <p className="-mt-2 mb-4 text-xs text-gray-500">
          This room allows up to {maxOccupancy} guest{maxOccupancy === 1 ? "" : "s"}.
        </p>
      ) : null}

      <div
        className='w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 
        [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start [&_div]:mb-2 lg:[&_div]:mb-0 mb-2 lg:mb-4'
      >
        {stayKind === 'short' ? (
          <input type="hidden" {...register('totalAmount', { valueAsNumber: true })} />
        ) : (
          <InputComponent
            id='totalAmount'
            label={`Total amount (${currency})`}
            type='number'
            inputWidth='w-1/2'
            readOnly
            register={register('totalAmount', { valueAsNumber: true, required: true })}
            error={errors.totalAmount}
          />
        )}

        <InputComponent
          id='depositAmount'
          label={`Deposit Amount (${currency})`}
          type='number'
          inputWidth='w-1/2'
          register={register('depositAmount', { valueAsNumber: true })}
          error={errors.depositAmount}
        />
      </div>
      <DepositPaymentFields
        amount={depositIncrease}
        method={watchPaymentMethod}
        cashAttested={cashAttested}
        transactionRefLastDigits={transactionRefLastDigits}
        onMethodChange={(method) => setValue('paymentMethod', method)}
        onCashAttestedChange={setCashAttested}
        onTransactionRefChange={setTransactionRefLastDigits}
      />
      {errors.paymentMethod && (
        <span className="-mt-3 mb-3 block text-sm text-red-500">{String(errors.paymentMethod.message ?? '')}</span>
      )}
      <p className="-mt-2 mb-4 text-xs text-gray-500">
        {fixedOneHour
          ? 'The 1-hour price stays fixed on the room type. Deposit can be any amount, including more than that price. Money above the price stays on the booking as a credit. Food and beverage charged to the room is collected at checkout.'
          : openShortPrice
            ? 'Enter the price for this visit. Deposit cannot be more than that price. Food and beverage charged to the room is collected at checkout.'
            : 'The total is the nightly rate times the nights. A discount is a lower nightly rate. Deposit is money already paid for the room. Food and beverage charged to the room is collected at checkout.'}
      </p>

      <div
        className='w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 
        [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start [&_div]:mb-2 lg:[&_div]:mb-0 mb-2 lg:mb-4'
      >
        <div className="flex-1">
          <label htmlFor="source" className="block text-sm font-medium mb-1">Booking Source</label>
          <select
            id="source"
            {...register('source')}
            className="w-full border rounded p-2"
          >
            {sourceOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.source && <span className="text-red-500 text-sm">{errors.source.message}</span>}
        </div>
      </div>

      <div
        className='w-full h-fit flex flex-col lg:flex-row lg:justify-start lg:items-center gap-1 
        [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start [&_div]:mb-2 lg:[&_div]:mb-0 mb-2 lg:mb-4'
      >
        <div className="w-full">
          <label htmlFor="specialRequests" className="block text-sm font-medium mb-1">Special Requests</label>
          <textarea
            id="specialRequests"
            {...register('specialRequests')}
            rows={3}
            className="w-full border rounded p-2"
            placeholder="Enter special requests or notes (optional)"
          />
          {errors.specialRequests && <span className="text-red-500 text-sm">{errors.specialRequests.message}</span>}
        </div>
      </div>
      </fieldset>

      <Modal.Footer>
        <Button type="button" variant="secondary" onClick={() => window.history.back()}>
          Back
        </Button>
        {!isClosed && <Button type="submit" variant='dark' disabled={desk.blocked}>Save booking</Button>}
      </Modal.Footer>
    </GuardedForm>
  );
}
