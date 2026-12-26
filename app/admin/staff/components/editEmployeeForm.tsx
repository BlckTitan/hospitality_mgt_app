import { goToList } from '../../../../shared/goToList';
import { useQuery, useConvexAuth } from "convex/react";
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../shared/submitLock';
import { Button } from '../../../../shared/button';
import { api } from "../../../../convex/_generated/api";
import { useEffect, useState } from "react";
import { yupResolver } from "@hookform/resolvers/yup";
import { formSchema, CLOCK_METHOD_OPTIONS } from "./validation";
import { FieldValues, SubmitHandler, useForm } from "react-hook-form";
import { Id } from "../../../../convex/_generated/dataModel";
import { toast } from "sonner";
import InputComponent from "../../../../shared/input";
import ImageUpload from "../../../../shared/imageUpload";
import DatepickerComponent from "../../../../shared/datepicker";
import SelectComponent from "../../../../shared/select";
import UserAutocomplete, { applyLinkedUserToStaff } from "../../../../shared/userAutocomplete";
import { roles, states_lga } from "../../../../lib/data";
import { usePermissions } from "../../../../hooks/usePermissions";
import { fieldRowClassName } from "../../../../shared/field";
import { firstError, payDetailErrors } from "../../../../convex/lib/fieldText";

type FormData = {
  id: Id<"staffs">;
  DoB: Date | null;
  dateRecruited: Date | null;
  firstName: string;
  lastName: string;
  role: string | null;
  address: string;
  phone: string;
  email?: string;
  stateOfOrigin: string;
  LGA: string;
  dateTerminated?: Date | null;
  employmentStatus: string;
  salary?: number;
  department?: string;
  shiftTemplateId?: string;
  employmentType?: string;
  managerId?: string;
  position?: string;
  userId?: string;
  clockMethod?: string;
  nationalId?: string;
  idType?: string;
  emergencyName?: string;
  emergencyPhone?: string;
  emergencyRelationship?: string;
  contractStartDate?: string;
  contractEndDate?: string;
  probationEndDate?: string;
  imageUrl: string;
};

const DEPARTMENTS = [
  { value: "front-office", label: "Front office" },
  { value: "housekeeping", label: "Housekeeping" },
  { value: "fnb", label: "Food & beverage" },
  { value: "maintenance", label: "Maintenance" },
  { value: "finance", label: "Finance" },
  { value: "admin", label: "Admin" },
  { value: "restaurant", label: "Restaurant" },
  { value: "other", label: "Other" },
];

export function FormComponent(props: {
  id: Id<"staffs">;
  firstName: string;
  lastName: string;
  phone: string;
  DoB: string;
  LGA: string;
  email?: string;
  employmentStatus: string;
  address: string;
  dateTerminated?: string;
  dateRecruited: string;
  salary?: number;
  department?: string;
  shiftTemplateId?: string;
  propertyId?: string;
  role: string;
  stateOfOrigin: string;
  userId?: string;
  clockMethod?: string;
  employmentType?: string;
  managerId?: string;
  position?: string;
  employeeNumber?: string;
  nationalId?: string;
  idType?: string;
  emergencyName?: string;
  emergencyPhone?: string;
  emergencyRelationship?: string;
  contractStartDate?: string;
  contractEndDate?: string;
  probationEndDate?: string;
  imageUrl?: string;
  payType?: string;
  paymentMethod?: string;
  hourlyRate?: number;
  housingAllowance?: number;
  transportAllowance?: number;
  annualRent?: number;
  taxId?: string;
  bankName?: string;
  accountName?: string;
  accountNumber?: string;
  routingCode?: string;
}) {
  const { isAuthenticated } = useConvexAuth();
  const updateStaff = useMutation(api.staff.updateStaff);
  const upsertPayHistory = useMutation(api.staff.upsertPayHistory);
  const terminateStaff = useMutation(api.staff.terminateStaff);
  const managers = useQuery(
    api.staff.listManagers,
    isAuthenticated && props.propertyId
      ? { propertyId: props.propertyId as Id<"properties">, excludeStaffId: props.id }
      : "skip",
  );
  const templates = useQuery(
    api.shiftTemplates.listShiftTemplates,
    props.propertyId ? { propertyId: props.propertyId as Id<"properties"> } : "skip",
  );
  const { hasGranularPermission } = usePermissions();
  const canPay = hasGranularPermission("staff.compensation.update");
  const [staffState, setStaffState] = useState<string>(props.stateOfOrigin);

  const { control, register, handleSubmit, setValue, watch, formState: { errors } } = useForm<FormData>({
    resolver: yupResolver(formSchema) as any,
    defaultValues: {
      dateTerminated: props.dateTerminated ? new Date(props.dateTerminated) : null,
      email: props.email,
      firstName: props.firstName,
      lastName: props.lastName,
      phone: props.phone,
      DoB: props.DoB ? new Date(props.DoB) : null,
      stateOfOrigin: props.stateOfOrigin,
      LGA: props.LGA,
      address: props.address,
      salary: props.salary,
      employmentStatus: props.employmentStatus === "terminated" ? "terminated" : "active",
      dateRecruited: props.dateRecruited ? new Date(props.dateRecruited) : null,
      role: props.role,
      department: props.department || "other",
      shiftTemplateId: props.shiftTemplateId || "",
      employmentType: props.employmentType || "full-time",
      managerId: props.managerId || "",
      position: props.position || "",
      userId: props.userId || "",
      clockMethod: props.clockMethod || "",
      nationalId: props.nationalId || "",
      idType: props.idType || "",
      emergencyName: props.emergencyName || "",
      emergencyPhone: props.emergencyPhone || "",
      emergencyRelationship: props.emergencyRelationship || "",
      contractStartDate: props.contractStartDate || "",
      contractEndDate: props.contractEndDate || "",
      probationEndDate: props.probationEndDate || "",
      imageUrl: props.imageUrl || "",
    },
  });

  const [payType, setPayType] = useState(props.payType || "salary");
  const [paymentMethod, setPaymentMethod] = useState(props.paymentMethod || "cash");
  const [hourlyRate, setHourlyRate] = useState(
    props.hourlyRate === undefined || props.hourlyRate === null ? "" : String(props.hourlyRate),
  );
  const [housingAllowance, setHousingAllowance] = useState(
    props.housingAllowance ? String(props.housingAllowance) : "",
  );
  const [transportAllowance, setTransportAllowance] = useState(
    props.transportAllowance ? String(props.transportAllowance) : "",
  );
  const [annualRent, setAnnualRent] = useState(props.annualRent ? String(props.annualRent) : "");
  const [baseSalary, setBaseSalary] = useState(
    props.salary === undefined || props.salary === null ? "" : String(props.salary),
  );
  const [taxId, setTaxId] = useState(props.taxId || "");
  const [bankName, setBankName] = useState(props.bankName || "");
  const [accountName, setAccountName] = useState(props.accountName || "");
  const [accountNumber, setAccountNumber] = useState(props.accountNumber || "");
  const [routingCode, setRoutingCode] = useState(props.routingCode || "");
  const [payErrors, setPayErrors] = useState<Record<string, string>>({});

  const linkedUserId = watch("userId");
  const shiftTemplateId = watch("shiftTemplateId");

  useEffect(() => {
    const chosen = (templates?.data ?? []).find((row) => row._id === shiftTemplateId);
    if (chosen) setValue("department", chosen.department);
  }, [shiftTemplateId, templates?.data, setValue]);
  const imageUrl = watch("imageUrl");

  const onSubmit: SubmitHandler<FormData | FieldValues> = async (data) => {
    try {
      const response = await updateStaff({
        id: props.id,
        firstName: data.firstName,
        lastName: data.lastName,
        phone: data.phone,
        DoB: data.DoB ? data.DoB.toISOString() : new Date().toISOString(),
        stateOfOrigin: data.stateOfOrigin,
        address: data.address,
        LGA: data.LGA,
        email: data.email || undefined,
        employmentStatus: data.employmentStatus === "terminated" ? "terminated" : "active",
        dateTerminated:
          data.employmentStatus === "terminated" ? new Date().toISOString() : undefined,
        role: data.role,
        department: data.department,
        ...(data.shiftTemplateId
          ? { shiftTemplateId: data.shiftTemplateId as Id<"shiftTemplates"> }
          : {}),
        employmentType: (data.employmentType || "full-time") as
          | "full-time"
          | "part-time"
          | "casual"
          | "contractor",
        position: data.position || undefined,
        managerId: data.managerId ? (data.managerId as Id<"staffs">) : null,
        nationalId: data.nationalId || undefined,
        idType: data.idType
          ? (data.idType as "nin" | "passport" | "drivers_license" | "other")
          : undefined,
        emergencyName: data.emergencyName || undefined,
        emergencyPhone: data.emergencyPhone || undefined,
        emergencyRelationship: data.emergencyRelationship || undefined,
        contractStartDate: data.contractStartDate || undefined,
        contractEndDate: data.contractEndDate || undefined,
        probationEndDate: data.probationEndDate || undefined,
        userId: data.userId ? (data.userId as Id<"users">) : null,
        clockMethod: data.clockMethod
          ? (data.clockMethod as "self" | "supervisor" | "kiosk")
          : undefined,
        imageUrl: data.imageUrl,
      });

      if (response.success === false) {
        toast.error(response.message);
        return;
      }

      if (canPay) {
        const nextPayErrors = payDetailErrors({
          payType,
          paymentMethod,
          baseSalary,
          hourlyRate,
          taxId,
          bankName,
          accountName,
          accountNumber,
          routingCode,
        });
        setPayErrors(nextPayErrors);
        const payError = firstError(nextPayErrors);
        if (payError) {
          toast.error(payError);
          return;
        }
        const pay = await upsertPayHistory({
          id: props.id,
          payType: payType as "hourly" | "salary" | "mixed",
          baseSalary: baseSalary ? Number(baseSalary) : undefined,
          hourlyRate: hourlyRate ? Number(hourlyRate) : undefined,
          housingAllowance: housingAllowance ? Number(housingAllowance) : 0,
          transportAllowance: transportAllowance ? Number(transportAllowance) : 0,
          annualRent: annualRent ? Number(annualRent) : 0,
          paymentMethod: paymentMethod as "bank" | "cash" | "mobile_money" | "check",
          taxId: taxId || undefined,
          bankName: bankName || undefined,
          accountName: accountName || undefined,
          accountNumber: accountNumber || undefined,
          routingCode: routingCode || undefined,
        });
        if (pay.success === false) {
          toast.error(pay.message);
          return;
        }
      }

      toast.success("Staff updated successfully");
      goToList("/admin/staff");
    } catch (error) {
      console.error("Edit staff failed:", error);
      toast.error("Failed to update staff. Please try again.");
    }
  };

  return (
    <GuardedForm onSubmit={handleSubmit(onSubmit)} className="mt-4">
      <h5 className="mb-3">Identity</h5>
      <div className={fieldRowClassName}>
        <ImageUpload
          id="imageUrl"
          label="Staff photo"
          folder="staff"
          inputWidth="w-full"
          helperText="JPEG, PNG, or WebP. Leave empty to use the default staff avatar."
          value={imageUrl || null}
          onChange={(url) => setValue("imageUrl", url ?? "", { shouldValidate: true, shouldDirty: true })}
          error={errors.imageUrl}
        />
      </div>
      <div className={fieldRowClassName}>
        <InputComponent
          id="firstName"
          label="First Name"
          type="string"
          inputWidth="w-1/2"
          register={register("firstName", { required: true })}
          error={errors.firstName}
        />
        <InputComponent
          id="lastName"
          label="Last Name"
          type="string"
          inputWidth="w-1/2"
          register={register("lastName", { required: true })}
          error={errors.lastName}
        />
      </div>
      <div className={fieldRowClassName}>
        <InputComponent
          id="phone"
          label="Phone"
          inputWidth="w-1/3"
          type="tel"
          register={register("phone", { required: true })}
          error={errors.phone}
        />
        <DatepickerComponent
          id="DoB"
          label="Date of Birth"
          dateWidth="w-1/3"
          name="DoB"
          control={control}
          error={errors.DoB}
        />
        <InputComponent
          id="email"
          label="Email"
          inputWidth="w-1/3"
          type="email"
          register={register("email")}
          error={errors.email}
        />
      </div>
      <div className={fieldRowClassName}>
        <SelectComponent
          id="stateOfOrigin"
          label="State of Origin"
          defaultText="select state of origin"
          data={states_lga}
          setStaffState={setStaffState}
          selectWidth="w-1/3"
          register={register("stateOfOrigin", { required: true })}
          error={errors.stateOfOrigin}
        />
        <div className="w-full lg:w-1/3">
          <label htmlFor="LGA">Local Government Area</label>
          <select defaultValue={props.LGA} {...register("LGA", { required: true })}>
            <option disabled value="">
              - select local government area -
            </option>
            {states_lga &&
              staffState !== "" &&
              states_lga
                .filter((item) => item.state === staffState)
                .map((item) =>
                  item.lgas.map((lga, index) => (
                    <option key={index} value={lga}>
                      {lga}
                    </option>
                  )),
                )}
          </select>
        </div>
        <InputComponent
          id="address"
          label="Address"
          inputWidth="w-1/3"
          type="address"
          register={register("address", { required: true })}
          error={errors.address}
        />
      </div>

      <h5 className="mb-3 mt-4">Employment</h5>
      {props.employeeNumber ? (
        <p className="text-sm text-slate-600 mb-2">Employee number {props.employeeNumber} (immutable)</p>
      ) : null}
      <div className={fieldRowClassName}>
        <div className="w-full lg:w-1/3">
          <label htmlFor="role">Job title</label>
          <select className="border rounded p-2 w-full" {...register("role", { required: true })}>
            {roles.map((role) => (
              <option key={role.value} value={role.value}>
                {role.label}
              </option>
            ))}
          </select>
        </div>
        <SelectComponent
          id="department"
          label="Department"
          selectWidth="w-1/3"
          register={register("department")}
          options={DEPARTMENTS}
        />
        <div className="w-full lg:w-1/3">
          <label htmlFor="shiftTemplateId">Department shift</label>
          <select
            id="shiftTemplateId"
            className="border rounded p-2 w-full"
            {...register("shiftTemplateId")}
          >
            <option value="">Department default</option>
            {(templates?.data ?? [])
              .filter((row) => row.isActive)
              .map((row) => (
                <option key={row._id} value={row._id}>
                  {row.name}
                  {` · ${row.department}`}
                </option>
              ))}
          </select>
          <p className="text-xs text-slate-500 mt-1">Expected hours for this department.</p>
        </div>
        <SelectComponent
          id="employmentType"
          label="Employment type"
          selectWidth="w-1/3"
          register={register("employmentType")}
          options={[
            { value: "full-time", label: "Full-time" },
            { value: "part-time", label: "Part-time" },
            { value: "casual", label: "Casual" },
            { value: "contractor", label: "Contractor" },
          ]}
        />
        <SelectComponent
          id="clockMethod"
          label="Attendance clock"
          selectWidth="w-1/3"
          register={register("clockMethod")}
          options={CLOCK_METHOD_OPTIONS}
        />
      </div>
      <div className={fieldRowClassName}>
        <SelectComponent
          id="managerId"
          label="Manager"
          selectWidth="w-1/3"
          defaultText="No manager"
          register={register("managerId")}
          options={(managers ?? []).map((row) => ({ value: row._id, label: `${row.name} (${row.role})` }))}
        />
        <InputComponent
          id="position"
          label="Position (optional)"
          inputWidth="w-1/3"
          type="string"
          register={register("position")}
          error={errors.position}
        />
        <SelectComponent
          id="idType"
          label="ID type"
          selectWidth="w-1/3"
          defaultText="Select ID type"
          register={register("idType")}
          options={[
            { value: "nin", label: "NIN" },
            { value: "passport", label: "Passport" },
            { value: "drivers_license", label: "Driver's license" },
            { value: "other", label: "Other" },
          ]}
          error={errors.idType}
        />
      </div>
      <div className={fieldRowClassName}>
        <InputComponent
          id="nationalId"
          label="National ID"
          inputWidth="w-1/3"
          type="string"
          register={register("nationalId")}
          error={errors.nationalId}
        />
        <InputComponent
          id="contractStartDate"
          label="Contract start"
          inputWidth="w-1/3"
          type="date"
          register={register("contractStartDate")}
          error={errors.contractStartDate}
        />
        <InputComponent
          id="contractEndDate"
          label="Contract end"
          inputWidth="w-1/3"
          type="date"
          register={register("contractEndDate")}
          error={errors.contractEndDate}
        />
      </div>
      <div className={fieldRowClassName}>
        <InputComponent
          id="probationEndDate"
          label="Probation end"
          inputWidth="w-1/3"
          type="date"
          register={register("probationEndDate")}
          error={errors.probationEndDate}
        />
      </div>

      <h5 className="mb-3 mt-4">Emergency contact</h5>
      <div className={fieldRowClassName}>
        <InputComponent
          id="emergencyName"
          label="Name"
          inputWidth="w-1/3"
          type="string"
          register={register("emergencyName")}
          error={errors.emergencyName}
        />
        <InputComponent
          id="emergencyPhone"
          label="Phone"
          inputWidth="w-1/3"
          type="tel"
          register={register("emergencyPhone")}
          error={errors.emergencyPhone}
        />
        <InputComponent
          id="emergencyRelationship"
          label="Relationship"
          inputWidth="w-1/3"
          type="string"
          register={register("emergencyRelationship")}
          error={errors.emergencyRelationship}
        />
      </div>

      <h5 className="mb-3 mt-4">Login</h5>
      <div className={fieldRowClassName}>
        <UserAutocomplete
          propertyId={props.propertyId ? (props.propertyId as Id<"properties">) : undefined}
          value={linkedUserId}
          excludeStaffId={props.id}
          error={errors.userId}
          onChange={(nextUserId, user) => {
            setValue("userId", nextUserId ?? "");
            if (user) {
              applyLinkedUserToStaff(
                user,
                { email: watch("email") },
                (name, nextValue) => setValue(name as keyof FormData, nextValue as never),
              );
            }
          }}
        />
      </div>

      {canPay && (
        <>
          <h5 className="mb-3 mt-4">Pay and bank</h5>
          <p className="text-sm text-slate-600 mb-2">
            Changing rates writes a Pay history row. It does not silently overwrite past payrolls.
          </p>
          <div className={fieldRowClassName}>
            <label className="flex flex-col text-sm w-full lg:w-1/3">
              Pay type
              <select className="border rounded p-2" value={payType} onChange={(e) => setPayType(e.target.value)}>
                <option value="salary">Salary</option>
                <option value="hourly">Hourly</option>
                <option value="mixed">Mixed</option>
              </select>
              {payErrors.payType && <span className="text-red-500 text-sm">{payErrors.payType}</span>}
            </label>
            <label className="flex flex-col text-sm w-full lg:w-1/3">
              Base salary
              <input className="border rounded p-2" value={baseSalary} onChange={(e) => setBaseSalary(e.target.value)} />
              {payErrors.baseSalary && <span className="text-red-500 text-sm">{payErrors.baseSalary}</span>}
            </label>
            <label className="flex flex-col text-sm w-full lg:w-1/3">
              Hourly rate
              <input className="border rounded p-2" value={hourlyRate} onChange={(e) => setHourlyRate(e.target.value)} />
              {payErrors.hourlyRate && <span className="text-red-500 text-sm">{payErrors.hourlyRate}</span>}
            </label>
          </div>
          <p className="text-sm text-slate-600 mb-2">
            Housing and transport are pensionable and paid each period. Annual rent is used only for Nigeria rent relief.
            Overtime is not pensionable.
          </p>
          <div className={fieldRowClassName}>
            <label className="flex flex-col text-sm w-full lg:w-1/3">
              Housing allowance
              <input className="border rounded p-2" value={housingAllowance} onChange={(e) => setHousingAllowance(e.target.value)} />
            </label>
            <label className="flex flex-col text-sm w-full lg:w-1/3">
              Transport allowance
              <input className="border rounded p-2" value={transportAllowance} onChange={(e) => setTransportAllowance(e.target.value)} />
            </label>
            <label className="flex flex-col text-sm w-full lg:w-1/3">
              Annual rent
              <input className="border rounded p-2" value={annualRent} onChange={(e) => setAnnualRent(e.target.value)} />
            </label>
          </div>
          <div className={fieldRowClassName}>
            <label className="flex flex-col text-sm w-full lg:w-1/3">
              Payment method
              <select
                className="border rounded p-2"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
              >
                <option value="cash">Cash</option>
                <option value="bank">Bank</option>
                <option value="mobile_money">Mobile money</option>
                <option value="check">Check</option>
              </select>
              {payErrors.paymentMethod && <span className="text-red-500 text-sm">{payErrors.paymentMethod}</span>}
            </label>
            <label className="flex flex-col text-sm w-full lg:w-1/3">
              Tax ID
              <input className="border rounded p-2" value={taxId} onChange={(e) => setTaxId(e.target.value)} />
              {payErrors.taxId && <span className="text-red-500 text-sm">{payErrors.taxId}</span>}
            </label>
            <label className="flex flex-col text-sm w-full lg:w-1/3">
              Bank name
              <input className="border rounded p-2" value={bankName} onChange={(e) => setBankName(e.target.value)} />
              {payErrors.bankName && <span className="text-red-500 text-sm">{payErrors.bankName}</span>}
            </label>
          </div>
          <div className={fieldRowClassName}>
            <label className="flex flex-col text-sm w-full lg:w-1/3">
              Account name
              <input className="border rounded p-2" value={accountName} onChange={(e) => setAccountName(e.target.value)} />
              {payErrors.accountName && <span className="text-red-500 text-sm">{payErrors.accountName}</span>}
            </label>
            <label className="flex flex-col text-sm w-full lg:w-1/3">
              Account number
              <input className="border rounded p-2" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} />
              {payErrors.accountNumber && <span className="text-red-500 text-sm">{payErrors.accountNumber}</span>}
            </label>
            <label className="flex flex-col text-sm w-full lg:w-1/3">
              Routing code
              <input className="border rounded p-2" value={routingCode} onChange={(e) => setRoutingCode(e.target.value)} />
              {payErrors.routingCode && <span className="text-red-500 text-sm">{payErrors.routingCode}</span>}
            </label>
          </div>
        </>
      )}

      <div className="flex gap-2 mt-4">
        <Button type="submit" variant="dark">
          Save
        </Button>
        {props.employmentStatus !== "terminated" && (
          <Button
            type="button"
            variant="outline-danger"
            onClick={async () => {
              if (!confirm("Terminate this staff member?")) return;
              const result = await terminateStaff({ id: props.id });
              if (result.success) {
                toast.success(result.message);
                goToList("/admin/staff");
              } else toast.error(result.message);
            }}
          >
            Terminate
          </Button>
        )}
      </div>
    </GuardedForm>
  );
}
