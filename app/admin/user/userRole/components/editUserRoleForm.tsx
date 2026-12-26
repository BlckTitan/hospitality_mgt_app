'use client'

import { goToList } from '../../../../../shared/goToList';

import { useQuery } from "convex/react";
import { GuardedForm, useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { api } from "../../../../../convex/_generated/api";
import { SubmitHandler, useForm } from "react-hook-form";
import { formSchema } from "./validation";
import { yupResolver } from "@hookform/resolvers/yup";
import { toast } from "sonner";
import { Button } from '../../../../../shared/button';
import { Id } from "../../../../../convex/_generated/dataModel";
import { roleFitsProperty } from "../../../../../lib/roleProperty";

type FormData = {
  id: Id<'userRoles'>;
  userId: string;
  roleId: string;
  propertyId: string;
  assignedBy: string;
};

export function FormComponent({
  id, userId, roleId, propertyId, assignedBy
}: {
  id: Id<'userRoles'>;
  userId: string;
  roleId: string;
  propertyId: string;
  assignedBy: string;
}) {
  const updateUserRole = useMutation(api.userRoles.updateUserRole);
  const usersResult = useQuery(api.users.getAllUsers, {});
  const rolesResult = useQuery(api.roles.getAllRoles);
  const propertiesResult = useQuery(api.property.getAllProperties);

  const { register, handleSubmit, formState: { errors }, reset, watch } = useForm<FormData>({
    resolver: yupResolver(formSchema) as any,
    defaultValues: {
      userId: userId,
      roleId: roleId,
      propertyId: propertyId,
      assignedBy: assignedBy,
    },
  });

  const onSubmit: SubmitHandler<FormData> = async (data) => {
    try {
      const response = await updateUserRole({
        userRole_id: id,
        roleId: data.roleId as Id<'roles'>,
        propertyId: data.propertyId as Id<'properties'>,
      });

      if (response.success === false) {
        toast.error(response.message);
      } else {
        toast.success('User role updated successfully!');
        reset();
        goToList('/admin/user');
      }
    } catch (error: any) {
      console.error('Update user role failed:', error);
      toast.error('Failed to update user role. Please try again.');
    }
  };

  const users = usersResult?.data || [];
  const selectedPropertyId = watch("propertyId");
  const roles = (rolesResult?.data || []).filter(
    (role) =>
      roleFitsProperty(role, selectedPropertyId) ||
      (role._id === roleId && selectedPropertyId === propertyId),
  );
  const properties = propertiesResult?.data || [];

  return (
    <GuardedForm onSubmit={handleSubmit(onSubmit)} className="editUserRoleForm">
      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start [&_div]:mb-2 lg:[&_div]:mb-0 mb-2 lg:mb-4">
        <div className="w-full lg:w-1/2">
          <label htmlFor="userId" className="block mb-2">User *</label>
          <select
            id="userId"
            {...register('userId', { required: true })}
            className="w-full border rounded p-2"
            defaultValue={userId}
          >
            <option disabled value="">Select a user</option>
            {users.map((user: any) => (
              <option key={user._id} value={user._id}>
                {user.name} ({user.email})
              </option>
            ))}
          </select>
          {errors.userId && <span className="text-red-500 text-sm">{errors.userId.message}</span>}
        </div>

        <div className="w-full lg:w-1/2">
          <label htmlFor="roleId" className="block mb-2">Role *</label>
          <select
            id="roleId"
            {...register('roleId', { required: true })}
            className="w-full border rounded p-2"
            defaultValue={roleId}
          >
            <option disabled value="">Select a role</option>
            {roles.map((role: any) => (
              <option key={role._id} value={role._id}>
                {role.name}
              </option>
            ))}
          </select>
          {errors.roleId && <span className="text-red-500 text-sm">{errors.roleId.message}</span>}
        </div>
      </div>

      <div className="w-full h-fit flex flex-col lg:flex-row lg:justify-between lg:items-center gap-1 [&_div]:flex [&_div]:flex-col [&_div]:items-start [&_div]:justify-start [&_div]:mb-2 lg:[&_div]:mb-0 mb-2 lg:mb-4">
        <div className="w-full lg:w-1/2">
          <label htmlFor="propertyId" className="block mb-2">Property *</label>
          <select
            id="propertyId"
            {...register('propertyId', { required: true })}
            className="w-full border rounded p-2"
            defaultValue={propertyId}
          >
            <option disabled value="">Select a property</option>
            {properties.map((property: any) => (
              <option key={property._id} value={property._id}>
                {property.name}
              </option>
            ))}
          </select>
          {errors.propertyId && <span className="text-red-500 text-sm">{errors.propertyId.message}</span>}
        </div>

        <div className="w-full lg:w-1/2">
          <label htmlFor="assignedBy" className="block mb-2">Assigned By *</label>
          <select
            id="assignedBy"
            {...register('assignedBy', { required: true })}
            className="w-full border rounded p-2"
            defaultValue={assignedBy}
          >
            <option disabled value="">Select who assigned this role</option>
            {users.map((user: any) => (
              <option key={user._id} value={user._id}>
                {user.name} ({user.email})
              </option>
            ))}
          </select>
          {errors.assignedBy && <span className="text-red-500 text-sm">{errors.assignedBy.message}</span>}
        </div>
      </div>

      <div className="flex gap-2 justify-end">
        <Button variant="secondary" onClick={() => goToList('/admin/user')}>
          Cancel
        </Button>
        <Button variant="dark" type="submit">
          Update Role Assignment
        </Button>
      </div>
    </GuardedForm>
  );
}

