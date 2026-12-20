import * as yup from "yup";

const startOfToday = () => {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return start;
};

function localDateKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Date inputs are calendar days. Compare the picked day, not the clock time. */
function pickedDateKey(original: unknown, value: unknown): string | null {
  if (typeof original === "string") {
    const match = original.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return localDateKey(value);
  }
  return null;
}

const sharedReservationFields = {
  stayKind: yup
    .string()
    .oneOf(["overnight", "short"], "Choose overnight or short stay")
    .required(),

  durationHours: yup
    .number()
    .transform((value, original) => (original === "" || original == null || Number.isNaN(value) ? undefined : value))
    .when("stayKind", {
      is: "short",
      then: (schema) => schema
        .integer("Choose a whole number of hours")
        .min(1, "Short stay is at least 1 hour")
        .max(7, "Short stay is at most 7 hours")
        .required("Choose how many hours"),
      otherwise: (schema) => schema.notRequired(),
    }),

  mayExtend: yup.boolean().optional(),

  roomId: yup
    .string()
    .required("Room is required"),

  checkOutDate: yup
    .date()
    .transform((value, original) => (original === "" || original == null ? undefined : value))
    .when("stayKind", {
      is: "short",
      then: (schema) => schema.notRequired().nullable(),
      otherwise: (schema) => schema
        .required("Check-out date is required")
        .typeError("Please enter a valid date"),
    })
    .test(
      "is-after-checkIn",
      "Check-out date must be after check-in date",
      function (value) {
        const { checkInDate, stayKind } = this.parent;
        if (stayKind === "short" || !value || !checkInDate) return true;
        return new Date(value) > new Date(checkInDate);
      }
    ),

  numberOfGuests: yup
    .number()
    .typeError("Number of guests must be a number")
    .positive("Number of guests must be greater than 0")
    .integer("Number of guests must be an integer")
    .required("Number of guests is required")
    .test("within-occupancy", function (value) {
      const max = this.options.context?.maxOccupancy;
      if (typeof max !== "number" || !Number.isFinite(max) || value == null) return true;
      if (value > max) {
        return this.createError({
          message: `This room allows at most ${max} guest${max === 1 ? "" : "s"}`,
        });
      }
      return true;
    }),

  rate: yup
    .number()
    .typeError("Rate must be a number")
    .positive("Rate must be greater than 0")
    .required("Rate is required"),

  totalAmount: yup
    .number()
    .typeError("Total amount must be a number")
    .positive("Total amount must be greater than 0")
    .required("Total amount is required"),

  depositAmount: yup
    .number()
    .transform((value, original) => (original === "" || original == null || Number.isNaN(value) ? 0 : value))
    .typeError("Deposit amount must be a number")
    .min(0, "Deposit amount cannot be negative")
    .test("within-stay", "Deposit cannot be more than the stay charge", function (value) {
      if (this.parent?.stayKind === "short" && Number(this.parent?.durationHours) === 1) return true;
      const total = this.parent?.totalAmount;
      if (typeof value !== "number" || !Number.isFinite(value)) return true;
      if (typeof total !== "number" || !Number.isFinite(total)) return true;
      return value <= total + 0.009;
    }),

  paymentMethod: yup
    .string()
    .transform((value, original) => (original === "" || original == null ? undefined : value))
    .when("depositAmount", {
      is: (value: number) => Number(value) > 0.009,
      then: (schema) =>
        schema
          .oneOf(["cash", "card", "bank_transfer", "other"], "Choose how the deposit was paid")
          .required("Choose how the deposit was paid"),
      otherwise: (schema) => schema.notRequired(),
    }),

  status: yup
    .string()
    .oneOf(["pending", "confirmed"], "Choose pending or confirmed")
    .required("Booking status is required"),

  source: yup
    .string()
    .oneOf(["direct", "ota", "walk-in", "phone", "other"], "Invalid source"),

  specialRequests: yup
    .string()
    .max(1000, "Special requests are too long"),
};

const nameRules = {
  firstName: yup
    .string()
    .trim()
    .min(2, "First name must be at least 2 characters")
    .matches(/^[A-Za-z\s'-]+$/, "First name must contain only letters, spaces, hyphens, and apostrophes"),
  lastName: yup
    .string()
    .trim()
    .min(2, "Last name must be at least 2 characters")
    .matches(/^[A-Za-z\s'-]+$/, "Last name must contain only letters, spaces, hyphens, and apostrophes"),
  email: yup
    .string()
    .trim()
    .transform((value, original) => (original === "" || original == null ? undefined : value))
    .email("Please enter a valid email address")
    .max(254, "Email is too long"),
  phone: yup
    .string()
    .trim()
    .transform((value, original) => (original === "" || original == null ? undefined : value))
    .matches(/^\+?\d{10,15}$/, {
      message: "Enter a valid phone number (10-15 digits)",
      excludeEmptyString: true,
    }),
};

export const formSchema = yup.object().shape({
  guestMode: yup
    .string()
    .oneOf(["existing", "new"], "Choose an existing or new guest")
    .required(),

  guestId: yup
    .string()
    .when("guestMode", {
      is: "existing",
      then: (schema) => schema.required("Select a guest"),
      otherwise: (schema) => schema.notRequired(),
    }),

  newGuestFirstName: yup.string().when(["guestMode", "guestId"], ([guestMode, guestId], schema) => {
    if (guestMode === "new" || (guestMode === "existing" && guestId)) {
      return nameRules.firstName.required("First name is required");
    }
    return schema.notRequired();
  }),

  newGuestLastName: yup.string().when(["guestMode", "guestId"], ([guestMode, guestId], schema) => {
    if (guestMode === "new" || (guestMode === "existing" && guestId)) {
      return nameRules.lastName.required("Last name is required");
    }
    return schema.notRequired();
  }),

  newGuestEmail: yup
    .string()
    .transform((value, original) => {
      const raw = typeof original === "string" ? original : value;
      const trimmed = typeof raw === "string" ? raw.trim() : "";
      return trimmed === "" ? undefined : trimmed;
    })
    .optional()
    .email("Please enter a valid email address")
    .max(254, "Email is too long"),
  newGuestPhone: nameRules.phone.notRequired(),

  checkInDate: yup
    .date()
    .required("Check-in date is required")
    .typeError("Please enter a valid date")
    .test("not-before-today", function (value) {
      if (this.options.context?.allowPastCheckIn) return true;
      const stayKind = this.parent?.stayKind;
      if (stayKind === "short") {
        if (!(value instanceof Date) || Number.isNaN(value.getTime()) || value >= startOfToday()) return true;
        return this.createError({ message: "Start time cannot be before today" });
      }
      const key = pickedDateKey(this.originalValue, value);
      if (!key || key < localDateKey()) {
        return this.createError({ message: "Check-in date cannot be in the past" });
      }
      return true;
    }),

  ...sharedReservationFields,
});

export const editFormSchema = yup.object().shape({
  stayKind: sharedReservationFields.stayKind,
  durationHours: sharedReservationFields.durationHours,
  mayExtend: sharedReservationFields.mayExtend,
  checkInDate: yup
    .date()
    .required("Check-in date is required")
    .typeError("Please enter a valid date"),

  roomId: sharedReservationFields.roomId,
  checkOutDate: sharedReservationFields.checkOutDate,
  numberOfGuests: sharedReservationFields.numberOfGuests,
  rate: sharedReservationFields.rate,
  totalAmount: sharedReservationFields.totalAmount,
  depositAmount: sharedReservationFields.depositAmount,
  paymentMethod: yup
    .string()
    .transform((value, original) => (original === "" || original == null ? undefined : value))
    .test("required-when-deposit-increases", "Choose how the additional deposit was paid", function (value) {
      const previous = Number(this.options.context?.previousDeposit ?? 0);
      const next = Number(this.parent?.depositAmount ?? 0);
      if (!(next - previous > 0.009)) return true;
      return value === "cash" || value === "card" || value === "bank_transfer" || value === "other";
    }),
  source: sharedReservationFields.source,
  specialRequests: sharedReservationFields.specialRequests,
});
