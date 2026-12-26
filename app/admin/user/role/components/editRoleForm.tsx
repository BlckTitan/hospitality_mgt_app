'use client'

import { goToList } from '../../../../../shared/goToList';

import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { api } from "../../../../../convex/_generated/api";
import { SubmitHandler, useForm } from "react-hook-form";
import { formSchema } from "./validation";
import { yupResolver } from "@hookform/resolvers/yup";
import { toast } from "sonner";
import InputComponent from "../../../../../shared/input";
import { Button } from '../../../../../shared/button';
import { Id } from "../../../../../convex/_generated/dataModel";
import { useState, useEffect } from "react";
import { PERMISSION_GROUPS } from "../../../../../lib/data";
import { ROLE_SUMMARY_MAX } from "../../../../../convex/lib/roleText";
import { DescriptionFields } from "./descriptionFields";

type FormData = {
  id: Id<'roles'>;
  name: string;
  summary?: string;
  reportsTo?: string;
  descriptionSummary?: string;
  responsibilities?: string;
  qualifications?: string;
  isSystemRole: boolean;
  permissions: Record<string, boolean>;
};

export function FormComponent({
  id, name, summary, reportsTo, descriptionSummary, responsibilities, qualifications, permissions: initialPermissions, isSystemRole, propertyId,
}: {
  id: Id<'roles'>;
  name: string;
  summary?: string;
  reportsTo?: string;
  descriptionSummary?: string;
  responsibilities?: string;
  qualifications?: string;
  permissions: any;
  isSystemRole: boolean;
  propertyId?: Id<'properties'>;
}) {
  const updateRole = useMutation(api.roles.updateRole);
  const [permissions, setPermissions] = useState<Record<string, boolean>>(
    initialPermissions || {}
  );

  // Update permissions state when initialPermissions change
  useEffect(() => {
    setPermissions(initialPermissions || {});
  }, [initialPermissions]);

  const { register, handleSubmit, formState: { errors }, reset } = useForm<FormData>({
    resolver: yupResolver(formSchema) as any,
    defaultValues: {
      name: name,
      summary: summary || '',
      reportsTo: reportsTo || '',
      descriptionSummary: descriptionSummary || '',
      responsibilities: responsibilities || '',
      qualifications: qualifications || '',
      isSystemRole: isSystemRole,
      permissions: initialPermissions || {},
    },
  });

  const handlePermissionChange = (key: string, checked: boolean) => {
    setPermissions((prev) => ({
      ...prev,
      [key]: checked,
    }));
  };

  const onSubmit: SubmitHandler<FormData> = async (data) => {
    try {
      // Use the permissions state instead of form data
      const response = await updateRole({
        role_id: id,
        name: data.name,
        summary: data.summary,
        description: {
          reportsTo: data.reportsTo,
          summary: data.descriptionSummary,
          responsibilities: data.responsibilities,
          qualifications: data.qualifications,
        },
        permissions: permissions,
        isSystemRole: data.isSystemRole,
        ...(propertyId ? { propertyId } : {}),
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success('Role updated successfully!');
        reset();
        goToList('/admin/user/role');
      }
    } catch (error: any) {
      console.error('Update role failed:', error);
      toast.error('Failed to update role. Please try again.');
    }
  };

  return (
    <GuardedForm onSubmit={handleSubmit(onSubmit)} className="editRoleForm">
      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start [&_div]:mb-2 lg:[&_div]:mb-0 mb-2 lg:mb-4">
        <InputComponent
          id="name"
          label="Role Name *"
          type="string"
          inputWidth="w-full"
          register={register('name', { required: true })}
          error={errors.name}
          disabled={isSystemRole}
        />
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start [&_div]:mb-2 lg:[&_div]:mb-0 mb-2 lg:mb-4">
        <InputComponent
          id="summary"
          label="Summary"
          type="text"
          inputWidth="w-full"
          placeholder="Short summary for the roles list (optional)"
          maxLength={ROLE_SUMMARY_MAX}
          register={register('summary')}
          error={errors.summary}
        />
      </div>

      <DescriptionFields register={register} errors={errors} />

      <div className="w-full h-fit flex flex-col lg:flex-row lg:items-center gap-4 mb-4">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            {...register('isSystemRole')}
            defaultChecked={isSystemRole}
            disabled={isSystemRole}
            className="mr-2 !w-4 !h-3"
          />
          <span className='p-1 ml-2'>System Role</span>
        </label>
        {isSystemRole && (
          <span className="text-sm text-gray-500">Name and permissions stay on the RBAC config. Summary and description can be edited here.</span>
        )}
      </div>

      <div className="w-full mb-4">
        <label className="block mb-3 font-semibold">Permissions</label>
        <div className="border rounded p-4 max-h-96 overflow-y-auto">
          {PERMISSION_GROUPS.map((group) => (
            <div key={group.category} className="mb-4 last:mb-0">
              <h4 className="font-medium text-sm text-gray-700 mb-2 border-b pb-1">
                {group.category}
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {group.permissions.map((permission) => (
                  <label
                    key={permission.key}
                    className="flex items-center gap-2 cursor-pointer hover:bg-gray-50 p-2 rounded"
                  >
                    <input
                      type="checkbox"
                      checked={permissions[permission.key] || false}
                      disabled={isSystemRole}
                      onChange={(e) => handlePermissionChange(permission.key, e.target.checked)}
                      className="!w-4 !h-3 !mr-2"
                    />
                    <span className="text-sm">{permission.label}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
        <p className="text-xs text-gray-500 mt-2">
          {isSystemRole
            ? 'Permissions for a system role are set from the RBAC config.'
            : 'Select the permissions this role should have'}
        </p>
      </div>

      <div className="flex gap-2 justify-end">
        <Button variant="secondary" onClick={() => goToList('/admin/user/role')}>
          Cancel
        </Button>
        <Button variant="dark" type="submit">
          Update Role
        </Button>
      </div>
    </GuardedForm>
  );
}

