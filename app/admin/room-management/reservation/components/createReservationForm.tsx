import { goToList } from '../../../../../shared/goToList';
import { useQuery } from "convex/react";
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { FieldErrors, SubmitHandler, UseFormRegister, useForm } from "react-hook-form";
import { formSchema } from "./validation";
import { yupResolver } from "@hookform/resolvers/yup";
import { toast } from "sonner";
import { Button } from '../../../../../shared/button';
import { Modal } from '../../../../../shared/modal';
import InputComponent from "../../../../../shared/input";
import { Id } from "../../../../../convex/_generated/dataModel";
import { api } from "../../../../../convex/_generated/api";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { formatPropertyMoney, usePropertyCurrency } from "../../../inventory-management/components/money";
import { DeskOperatorBar, useDeskOperator } from "../../components/deskOperator";
import { nightsBetweenDateInputs } from "../../stayDates";
import { roomSaleNote } from "../../../../../lib/roomHousekeeping";
import { DepositPaymentFields } from "./reservationLifecycle";
import { transactionRefError } from "../../../../../lib/paymentReference";

type GuestMode = "existing" | "new";

type FormData = {
  guestMode: GuestMode;
  guestId?: string;
  newGuestFirstName?: string;
  newGuestLastName?: string;
  newGuestEmail?: string;
  newGuestPhone?: string;
  roomId: string;
  stayKind: "overnight" | "short";
  durationHours?: number;
  mayExtend?: boolean;
  checkInDate: string;
  checkOutDate?: string;
  numberOfGuests: number;
  rate: number;
  totalAmount: number;
  depositAmount?: number;
  paymentMethod?: "cash" | "card" | "bank_transfer" | "other" | "";
  status: "pending" | "confirmed";
  source?: "direct" | "ota" | "walk-in" | "phone" | "other";
  specialRequests?: string;
};

type GuestHit = {
  _id: Id<"guests">;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
};

function guestLabel(guest: GuestHit) {
  const contact = guest.email || guest.phone;
  return contact
    ? `${guest.firstName} ${guest.lastName} (${contact})`
    : `${guest.firstName} ${guest.lastName}`;
}

function GuestContactFields({
  register,
  errors,
}: {
  register: UseFormRegister<FormData>;
  errors: FieldErrors<FormData>;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex w-full flex-col gap-1 lg:flex-row lg:justify-between lg:gap-2 [&_div]:mb-0 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start">
        <InputComponent
          id="newGuestFirstName"
          label="First Name *"
          type="string"
          inputWidth="w-1/2"
          placeholder="First name"
          register={register("newGuestFirstName")}
          error={errors.newGuestFirstName}
        />
        <InputComponent
          id="newGuestLastName"
          label="Last Name *"
          type="string"
          inputWidth="w-1/2"
          placeholder="Last name"
          register={register("newGuestLastName")}
          error={errors.newGuestLastName}
        />
      </div>
      <div className="flex w-full flex-col gap-1 lg:flex-row lg:justify-between lg:gap-2 [&_div]:mb-0 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start">
        <InputComponent
          id="newGuestEmail"
          label="Email (optional)"
          type="email"
          inputWidth="w-1/2"
          placeholder="Leave blank if the guest has no email"
          register={register("newGuestEmail")}
          error={errors.newGuestEmail}
        />
        <InputComponent
          id="newGuestPhone"
          label="Phone"
          type="tel"
          inputWidth="w-1/2"
          register={register("newGuestPhone")}
          error={errors.newGuestPhone}
        />
      </div>
    </div>
  );
}

export function FormComponent({
  onSuccess,
  onClose,
  propertyId,
  initialGuestId,
}: {
  onSuccess: () => void;
  onClose: () => void;
  propertyId: string;
  initialGuestId?: string | null;
}) {
  const desk = useDeskOperator();
  const createReservation = useMutation(api.reservations.createReservation);
  const currency = usePropertyCurrency(propertyId);
  const roomsResponse = useQuery(api.rooms.getAllRooms, {
    propertyId: propertyId as Id<"properties">,
  });
  const rooms = roomsResponse?.data || [];
  const ratesResponse = useQuery(api.roomTypes.listShortStayRates, {
    propertyId: propertyId as Id<"properties">,
  });
  const shortStayRates = ratesResponse?.data || [];

  const [guestSearch, setGuestSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedGuest, setSelectedGuest] = useState<GuestHit | null>(null);
  const [showResults, setShowResults] = useState(false);
  const [nights, setNights] = useState(1);
  const [calculatedTotal, setCalculatedTotal] = useState(0);
  const [cashAttested, setCashAttested] = useState(false);
  const [transactionRefLastDigits, setTransactionRefLastDigits] = useState("");
  const searchWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(guestSearch.trim()), 250);
    return () => clearTimeout(t);
  }, [guestSearch]);

  const searchResponse = useQuery(
    api.guests.searchGuests,
    debouncedSearch.length >= 1
      ? {
          propertyId: propertyId as Id<"properties">,
          searchTerm: debouncedSearch,
          limit: 12,
        }
      : "skip",
  );
  const searchHits: GuestHit[] = (searchResponse?.data as GuestHit[] | undefined) || [];

  const prefillGuest = useQuery(
    api.guests.getGuest,
    initialGuestId ? { guestId: initialGuestId as Id<"guests"> } : "skip",
  );

  const maxOccupancyRef = useRef<number | undefined>(undefined);
  const allowPastCheckInRef = useRef(false);
  allowPastCheckInRef.current = desk.mode === "admin";
  const resolver = useMemo(() => {
    const resolve = yupResolver(formSchema);
    return (values: unknown, context: unknown, options: unknown) =>
      resolve(
        values as never,
        {
          ...(context as object),
          maxOccupancy: maxOccupancyRef.current,
          allowPastCheckIn: allowPastCheckInRef.current,
        },
        options as never,
      );
  }, []);

  const {
    register,
    handleSubmit,
    formState: { errors },
    watch,
    setValue,
    reset,
    clearErrors,
    trigger,
  } = useForm<FormData>({
    resolver: resolver as never,
    defaultValues: {
      guestMode: "existing",
      guestId: "",
      newGuestFirstName: "",
      newGuestLastName: "",
      newGuestEmail: "",
      newGuestPhone: "",
      roomId: "",
      stayKind: "overnight",
      durationHours: 1,
      mayExtend: false,
      checkInDate: "",
      checkOutDate: "",
      numberOfGuests: 1,
      rate: 0,
      totalAmount: 0,
      depositAmount: 0,
      paymentMethod: "",
      status: "pending",
      source: "direct",
      specialRequests: "",
    },
  });

  const guestMode = watch("guestMode");
  const watchDeposit = Number(watch("depositAmount") ?? 0);
  const watchPaymentMethod = (watch("paymentMethod") ?? "") as "cash" | "card" | "bank_transfer" | "other" | "";
  const watchStayKind = watch("stayKind");
  const watchDuration = watch("durationHours");
  const watchCheckIn = watch("checkInDate");
  const watchCheckOut = watch("checkOutDate");
  const watchRate = watch("rate");
  const watchRoomId = watch("roomId");
  const selectedRoom = rooms.find((room: { _id: string; roomTypeId?: string; roomType?: { maxOccupancy?: number } }) => room._id === watchRoomId);
  const maxOccupancy = selectedRoom?.roomType?.maxOccupancy;
  maxOccupancyRef.current = typeof maxOccupancy === "number" ? maxOccupancy : undefined;
  const packagePrice = shortStayRates.find(
    (rate) => rate.roomTypeId === selectedRoom?.roomTypeId && rate.hours === Number(watchDuration),
  );

  const applyGuest = useCallback((guest: GuestHit) => {
    setSelectedGuest(guest);
    setValue("guestMode", "existing");
    setValue("guestId", guest._id, { shouldValidate: true });
    setValue("newGuestFirstName", guest.firstName ?? "", { shouldValidate: true, shouldDirty: true });
    setValue("newGuestLastName", guest.lastName ?? "", { shouldValidate: true, shouldDirty: true });
    setValue("newGuestEmail", guest.email ?? "", { shouldValidate: true, shouldDirty: true });
    setValue("newGuestPhone", guest.phone ?? "", { shouldValidate: true, shouldDirty: true });
    clearErrors(["guestId", "newGuestFirstName", "newGuestLastName", "newGuestEmail", "newGuestPhone"]);
    setGuestSearch("");
    setShowResults(false);
  }, [clearErrors, setValue]);

  useEffect(() => {
    if (!prefillGuest?.data || selectedGuest) return;
    applyGuest(prefillGuest.data as GuestHit);
  }, [prefillGuest, selectedGuest, applyGuest]);

  useEffect(() => {
    if (desk.mode !== "admin" || !watchCheckIn) return;
    void trigger("checkInDate");
  }, [desk.mode, watchCheckIn, trigger]);

  useEffect(() => {
    if (watchStayKind === "short") return;
    if (!watchCheckIn || !watchCheckOut || !watchRate) return;
    const diffDays = nightsBetweenDateInputs(watchCheckIn, watchCheckOut);
    if (diffDays > 0) {
      setNights(diffDays);
      const total = diffDays * watchRate;
      setCalculatedTotal(total);
      setValue("totalAmount", total);
    }
  }, [watchStayKind, watchCheckIn, watchCheckOut, watchRate, setValue]);

  const fixedOneHour = watchStayKind === "short" && Number(watchDuration) === 1;
  const openShortPrice = watchStayKind === "short" && Number(watchDuration) >= 2;
  const quotedKey = useRef("");

  useEffect(() => {
    if (!fixedOneHour) return;
    const amount = packagePrice?.amount ?? 0;
    setCalculatedTotal(amount);
    setValue("rate", amount);
    setValue("totalAmount", amount);
  }, [fixedOneHour, packagePrice, setValue]);

  useEffect(() => {
    if (!openShortPrice) {
      quotedKey.current = "";
      return;
    }
    if (ratesResponse === undefined) return;
    const key = `${selectedRoom?.roomTypeId ?? ""}:${Number(watchDuration)}`;
    if (quotedKey.current === key) return;
    quotedKey.current = key;
    const amount = packagePrice && packagePrice.amount > 0 ? packagePrice.amount : 0;
    setCalculatedTotal(amount);
    setValue("rate", amount);
    setValue("totalAmount", amount);
  }, [openShortPrice, ratesResponse, selectedRoom?.roomTypeId, watchDuration, packagePrice, setValue]);

  useEffect(() => {
    if (!openShortPrice) return;
    const amount = Number(watchRate);
    if (!Number.isFinite(amount)) return;
    setCalculatedTotal(amount);
    setValue("totalAmount", amount);
  }, [openShortPrice, watchRate, setValue]);

  useEffect(() => {
    if (!watchRoomId || watchStayKind === "short") return;
    const room = rooms.find((r: any) => r._id === watchRoomId);
    if (room?.roomType?.baseRate) {
      setValue("rate", room.roomType.baseRate);
    }
  }, [watchRoomId, watchStayKind, rooms, setValue]);

  useEffect(() => {
    if (!watchRoomId || maxOccupancy == null) return;
    void trigger("numberOfGuests");
  }, [watchRoomId, maxOccupancy, trigger]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (!searchWrapRef.current?.contains(event.target as Node)) {
        setShowResults(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  const selectExistingGuest = (guest: GuestHit) => {
    applyGuest(guest);
  };

  const clearSelectedGuest = () => {
    setSelectedGuest(null);
    setValue("guestId", "", { shouldValidate: true });
    setValue("newGuestFirstName", "");
    setValue("newGuestLastName", "");
    setValue("newGuestEmail", "");
    setValue("newGuestPhone", "");
    clearErrors(["newGuestFirstName", "newGuestLastName", "newGuestEmail", "newGuestPhone"]);
  };

  const switchToNewGuest = () => {
    setSelectedGuest(null);
    setValue("guestMode", "new");
    setValue("guestId", "");
    setValue("newGuestFirstName", "");
    setValue("newGuestLastName", "");
    setValue("newGuestEmail", "");
    setValue("newGuestPhone", "");
    setGuestSearch("");
    setShowResults(false);
    clearErrors(["guestId", "newGuestFirstName", "newGuestLastName", "newGuestEmail", "newGuestPhone"]);
  };

  const switchToExistingGuest = () => {
    setValue("guestMode", "existing");
    setValue("newGuestFirstName", "");
    setValue("newGuestLastName", "");
    setValue("newGuestEmail", "");
    setValue("newGuestPhone", "");
    clearErrors(["newGuestFirstName", "newGuestLastName", "newGuestEmail", "newGuestPhone"]);
  };

  const onSubmit: SubmitHandler<FormData> = async (data) => {
    try {
      const checkInTimestamp = new Date(data.checkInDate).getTime();
      const checkOutTimestamp = data.stayKind === "short" || !data.checkOutDate
        ? undefined
        : new Date(data.checkOutDate).getTime();

      const contact = {
        firstName: data.newGuestFirstName!.trim(),
        lastName: data.newGuestLastName!.trim(),
        email: data.newGuestEmail?.trim() || undefined,
        phone: data.newGuestPhone?.trim() || undefined,
      };
      const guestPayload =
        data.guestMode === "new"
          ? { newGuest: contact }
          : { guestId: data.guestId as Id<"guests">, guestProfile: contact };

      const depositAmount = Number(data.depositAmount ?? 0);
      if (depositAmount > 0.009) {
        if (!data.paymentMethod) {
          toast.error("Choose how the deposit was paid");
          return;
        }
        if (data.paymentMethod === "cash" && !cashAttested) {
          toast.error("Confirm cash was received and counted");
          return;
        }
        if (data.paymentMethod !== "cash") {
          const refError = transactionRefError(data.paymentMethod, transactionRefLastDigits);
          if (refError) {
            toast.error(refError);
            return;
          }
        }
      }

      const response = await createReservation({
        propertyId: propertyId as Id<"properties">,
        roomId: data.roomId as Id<"rooms">,
        ...guestPayload,
        checkInDate: checkInTimestamp,
        checkOutDate: checkOutTimestamp,
        numberOfGuests: data.numberOfGuests,
        rate: data.rate,
        totalAmount: data.totalAmount,
        stayKind: data.stayKind,
        durationHours: data.stayKind === "short" ? Number(data.durationHours) : undefined,
        mayExtend: data.stayKind === "overnight" ? Boolean(data.mayExtend) : false,
        depositAmount: data.depositAmount,
        ...(depositAmount > 0.009 && data.paymentMethod
          ? {
              paymentMethod: data.paymentMethod,
              ...(data.paymentMethod === "cash"
                ? { cashAttested: true }
                : { transactionRefLastDigits }),
            }
          : {}),
        status: data.status,
        source: data.source,
        specialRequests: data.specialRequests,
        ...desk.userArgs,
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success(
          `Reservation created successfully! Confirmation: ${response.confirmationNumber}`,
        );
        reset();
        setSelectedGuest(null);
        setCashAttested(false);
        setTransactionRefLastDigits("");
        onSuccess();
goToList("/admin/room-management/reservation");
      }
    } catch (error: any) {
      console.error("Add new reservation failed:", error);
      toast.error("Failed to add new reservation. Please try again.");
    }
  };

  const statusOptions = [
    { value: "pending", label: "Pending" },
    { value: "confirmed", label: "Confirmed" },
  ];

  const sourceOptions = [
    { value: "direct", label: "Direct" },
    { value: "ota", label: "OTA (Online Travel Agency)" },
    { value: "walk-in", label: "Walk-in" },
    { value: "phone", label: "Phone" },
    { value: "other", label: "Other" },
  ];

  const availableRooms = rooms.filter(
    (room: any) =>
      room.isActive && room.status !== "out-of-order" && room.status !== "maintenance",
  );

  const roomOptions = availableRooms.map((room: any) => ({
    value: room._id,
    label: `${room.roomNumber} - ${room.roomType?.name || "N/A"} (${room.occupiedByStay ? "occupied" : room.status}${roomSaleNote(room)})`,
  }));

  return (
    <GuardedForm onSubmit={handleSubmit(onSubmit)} className="createReservationForm">
      <div className="mb-4 w-full rounded border border-gray-200 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <label className="block text-sm font-medium">Guest *</label>
          {guestMode === "existing" ? (
            <button
              type="button"
              className="text-sm text-blue-700 underline"
              onClick={switchToNewGuest}
            >
              New guest
            </button>
          ) : (
            <button
              type="button"
              className="text-sm text-blue-700 underline"
              onClick={switchToExistingGuest}
            >
              Search existing guest
            </button>
          )}
        </div>

        {guestMode === "existing" ? (
          <>
            {selectedGuest ? (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="text-xs text-gray-500">
                    These details come from the guest profile. Change anything that is out of date before you save.
                  </p>
                  <Button type="button" variant="outline-secondary" size="sm" onClick={clearSelectedGuest}>
                    Change guest
                  </Button>
                </div>
                <GuestContactFields register={register} errors={errors} />
              </div>
            ) : (
              <div ref={searchWrapRef} className="relative">
                <input
                  type="search"
                  value={guestSearch}
                  onChange={(e) => {
                    setGuestSearch(e.target.value);
                    setShowResults(true);
                  }}
                  onFocus={() => setShowResults(true)}
                  placeholder="Search by name, email, or phone"
                  className="w-full rounded border p-2"
                  autoComplete="off"
                  aria-autocomplete="list"
                  aria-expanded={showResults}
                />
                {showResults && debouncedSearch.length >= 1 && (
                  <ul className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded border bg-white shadow">
                    {searchResponse === undefined ? (
                      <li className="px-3 py-2 text-sm text-gray-500">Searching…</li>
                    ) : searchHits.length === 0 ? (
                      <li className="px-3 py-2 text-sm text-gray-500">
                        No guests found.{" "}
                        <button
                          type="button"
                          className="text-blue-700 underline"
                          onClick={switchToNewGuest}
                        >
                          Create new guest
                        </button>
                      </li>
                    ) : (
                      searchHits.map((guest) => (
                        <li key={guest._id}>
                          <button
                            type="button"
                            className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                            onClick={() => selectExistingGuest(guest)}
                          >
                            {guestLabel(guest)}
                          </button>
                        </li>
                      ))
                    )}
                  </ul>
                )}
              </div>
            )}
            <input type="hidden" {...register("guestId")} />
            {errors.guestId && (
              <span className="mt-1 block text-sm text-red-500">{errors.guestId.message}</span>
            )}
          </>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-gray-500">
              Creates a guest profile with this booking. Add photo and loyalty details later on Guests.
            </p>
            <GuestContactFields register={register} errors={errors} />
          </div>
        )}
        <input type="hidden" {...register("guestMode")} />
      </div>

      <div
        className="mb-2 flex h-fit w-full flex-col gap-1 lg:mb-4 lg:flex-row lg:items-center lg:justify-between
        [&_div]:mb-2 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start lg:[&_div]:mb-0"
      >
        <div className="flex-1">
          <label htmlFor="roomId" className="mb-1 block text-sm font-medium">
            Room *
          </label>
          <select
            id="roomId"
            {...register("roomId", { required: true })}
            className="w-full rounded border p-2"
            defaultValue=""
          >
            <option disabled value="">
              Select a room
            </option>
            {roomOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.roomId && (
            <span className="text-sm text-red-500">{errors.roomId.message}</span>
          )}
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="radio" value="overnight" {...register("stayKind")} />
          Overnight
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" value="short" {...register("stayKind")} />
          Short stay (1–7 hours, no night)
        </label>
      </div>

      {watchStayKind === "short" ? (
        <div
          className="mb-2 flex h-fit w-full flex-col gap-1 lg:mb-4 lg:flex-row lg:items-center lg:justify-between
          [&_div]:mb-2 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start lg:[&_div]:mb-0"
        >
          <InputComponent
            id="checkInDate"
            label="Starts *"
            type="datetime-local"
            inputWidth="w-1/2"
            register={register("checkInDate", { required: true })}
            error={errors.checkInDate}
          />
          <div className="flex-1">
            <label htmlFor="durationHours" className="mb-1 block text-sm font-medium">
              Length *
            </label>
            <select
              id="durationHours"
              {...register("durationHours", { valueAsNumber: true })}
              className="w-full rounded border p-2"
            >
              {[1, 2, 3, 4, 5, 6, 7].map((hours) => (
                <option key={hours} value={hours}>
                  {hours} hour{hours === 1 ? "" : "s"}
                </option>
              ))}
            </select>
            {errors.durationHours && (
              <span className="text-sm text-red-500">{errors.durationHours.message}</span>
            )}
          </div>
        </div>
      ) : (
        <div
          className="mb-2 flex h-fit w-full flex-col gap-1 lg:mb-4 lg:flex-row lg:items-center lg:justify-between
          [&_div]:mb-2 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start lg:[&_div]:mb-0"
        >
          <InputComponent
            id="checkInDate"
            label="Check-in Date *"
            type="date"
            inputWidth="w-1/2"
            register={register("checkInDate", { required: true })}
            error={errors.checkInDate}
          />

          <InputComponent
            id="checkOutDate"
            label="Check-out Date *"
            type="date"
            inputWidth="w-1/2"
            register={register("checkOutDate", { required: true })}
            error={errors.checkOutDate}
          />
        </div>
      )}

      {watchStayKind !== "short" && (
        <p className="-mt-2 mb-4 text-xs text-gray-500">
          Checkout is 12:00 PM on the departure date. The charge is the nightly rate for each night before that morning.
        </p>
      )}

      {watchStayKind === "short" ? (
        <div className="mb-4 w-full rounded bg-violet-50 p-2">
          <p className="text-sm text-gray-700">
            {fixedOneHour ? (
              packagePrice ? (
                <>
                  <strong>1 hour:</strong> {formatPropertyMoney(packagePrice.amount, currency)}. This price is set on the room type.
                </>
              ) : (
                <>No price is set for a 1-hour stay. Add it on the room type before booking.</>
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
        <div className="mb-4 w-full rounded bg-blue-50 p-2">
          <p className="text-sm text-gray-700">
            <strong>Nights:</strong> {nights} | <strong>Rate per night:</strong>{" "}
            {formatPropertyMoney(watchRate, currency)} | <strong>Total:</strong>{" "}
            {formatPropertyMoney(calculatedTotal, currency)}
          </p>
        </div>
      )}

      <div
        className="mb-2 flex h-fit w-full flex-col gap-1 lg:mb-4 lg:flex-row lg:items-center lg:justify-between
        [&_div]:mb-2 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start lg:[&_div]:mb-0"
      >
        <InputComponent
          id="numberOfGuests"
          label="Number of Guests *"
          type="number"
          inputWidth="w-1/2"
          register={register("numberOfGuests", { valueAsNumber: true, required: true })}
          error={errors.numberOfGuests}
        />

        {fixedOneHour ? (
          <input type="hidden" {...register("rate", { valueAsNumber: true })} />
        ) : (
          <InputComponent
            id="rate"
            label={openShortPrice ? `Price (${currency}) *` : `Rate per Night (${currency}) *`}
            type="number"
            inputWidth="w-1/2"
            register={register("rate", { valueAsNumber: true, required: true })}
            error={errors.rate}
          />
        )}
      </div>
      <p className="-mt-1 mb-4 text-xs text-gray-500">
        Count everyone in the room, including a spouse. They share this booking. Do not open a second reservation for the same room.
        {typeof maxOccupancy === "number" ? ` This room allows up to ${maxOccupancy} guest${maxOccupancy === 1 ? "" : "s"}.` : ""}
      </p>

      <div
        className="mb-2 flex h-fit w-full flex-col gap-1 lg:mb-4 lg:flex-row lg:items-center lg:justify-between
        [&_div]:mb-2 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start lg:[&_div]:mb-0"
      >
        {watchStayKind === "short" ? (
          <input type="hidden" {...register("totalAmount", { valueAsNumber: true })} />
        ) : (
          <InputComponent
            id="totalAmount"
            label={`Total amount (${currency})`}
            type="number"
            inputWidth="w-1/2"
            readOnly
            register={register("totalAmount", { valueAsNumber: true, required: true })}
            error={errors.totalAmount}
          />
        )}

        <InputComponent
          id="depositAmount"
          label={`Deposit Amount (${currency})`}
          type="number"
          inputWidth="w-1/2"
          register={register("depositAmount", { valueAsNumber: true })}
          error={errors.depositAmount}
        />
      </div>
      <DepositPaymentFields
        amount={watchDeposit}
        method={watchPaymentMethod}
        cashAttested={cashAttested}
        transactionRefLastDigits={transactionRefLastDigits}
        onMethodChange={(method) => setValue("paymentMethod", method)}
        onCashAttestedChange={setCashAttested}
        onTransactionRefChange={setTransactionRefLastDigits}
      />
      {errors.paymentMethod && (
        <span className="-mt-3 mb-3 block text-sm text-red-500">{errors.paymentMethod.message}</span>
      )}
      <p className="-mt-1 mb-4 text-xs text-gray-500">
        {fixedOneHour
          ? "The 1-hour price stays fixed on the room type. Deposit can be any amount, including more than that price. Money above the price stays on the booking as a credit. Food and beverage charged to the room is collected at checkout."
          : openShortPrice
            ? "Enter the price for this visit. Deposit cannot be more than that price. Food and beverage charged to the room is collected at checkout."
            : "The total is the nightly rate times the nights. A discount is a lower nightly rate. Deposit is money already paid for this stay. When it covers the room charge, check-in does not take cash again. Food and beverage charged to the room is collected at checkout."}
      </p>

      <div
        className="mb-2 flex h-fit w-full flex-col gap-1 lg:mb-4 lg:flex-row lg:items-center lg:justify-between
        [&_div]:mb-2 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start lg:[&_div]:mb-0"
      >
        <div className="flex-1">
          <label htmlFor="status" className="mb-1 block text-sm font-medium">
            Booking status *
          </label>
          <select
            id="status"
            {...register("status", { required: true })}
            className="w-full rounded border p-2"
            defaultValue="pending"
          >
            {statusOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <span className="text-xs text-gray-500">
            Check-in and check-out happen after the booking is saved.
          </span>
          {errors.status && (
            <span className="text-sm text-red-500">{errors.status.message}</span>
          )}
        </div>
        <div className="flex-1">
          <label htmlFor="source" className="mb-1 block text-sm font-medium">
            Booking Source
          </label>
          <select
            id="source"
            {...register("source")}
            className="w-full rounded border p-2"
            defaultValue="direct"
          >
            {sourceOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.source && (
            <span className="text-sm text-red-500">{errors.source.message}</span>
          )}
        </div>
      </div>

      {watchStayKind === "overnight" && (
        <label className="mb-4 flex items-center gap-2 text-sm">
          <input type="checkbox" {...register("mayExtend")} />
          May extend — show this guest on the retainer list up to 7 days before checkout
        </label>
      )}

      <div
        className="mb-2 flex h-fit w-full flex-col gap-1 lg:mb-4 lg:flex-row lg:items-center lg:justify-start
        [&_div]:mb-2 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start lg:[&_div]:mb-0"
      >
        <div className="w-full">
          <label htmlFor="specialRequests" className="mb-1 block text-sm font-medium">
            Special Requests
          </label>
          <textarea
            id="specialRequests"
            {...register("specialRequests")}
            rows={3}
            className="w-full rounded border p-2"
            placeholder="Enter special requests or notes (optional)"
          />
          {errors.specialRequests && (
            <span className="text-sm text-red-500">{errors.specialRequests.message}</span>
          )}
        </div>
      </div>

      <DeskOperatorBar />
      <Modal.Footer>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="dark" disabled={desk.blocked}>
          Submit
        </Button>
      </Modal.Footer>
    </GuardedForm>
  );
}
