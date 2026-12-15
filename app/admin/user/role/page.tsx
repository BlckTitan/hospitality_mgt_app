'use client';

import { BackLink } from '../../../../shared/pageHeader';
import Link from 'next/link';
import React, { useState } from 'react';
import { Button } from '../../../../shared/button';
import { FcPlus } from 'react-icons/fc';
import BootstrapModal from '../../../../shared/modal';
import Roles from './components/roles';
import { FormComponent } from './components/createRoleForm';
import { RolePropertySelect, useRoleProperty } from './components/roleProperty';
import { Id } from '../../../../convex/_generated/dataModel';

export default function RolePage() {
  const [modalShow, setModalShow] = useState(false);
  const { loading, properties, propertyId, setPropertyId } = useRoleProperty();
  const auditHref = propertyId
    ? `/admin/user/role/audit?propertyId=${propertyId}`
    : '/admin/user/role/audit';

  return (
    <div className="w-full p-4 bg-white">
      <header className="w-full border-b mb-4 pb-3 flex justify-between items-start gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-gray-800">Roles</h1>
        <p className="text-gray-600">Create a role with + and choose what that role is allowed to do. Invite users with a role from User Management.</p>
      </div>
        <div className="flex items-center gap-3">
          <Link href={auditHref} className="text-sm font-medium text-blue-700 underline whitespace-nowrap">
            Role changes
          </Link>
          <BackLink />
        <Button
          variant="light"
          className="cursor-pointer"
          circle
          onClick={() => setModalShow(true)}
        >
          <FcPlus className="w-8 h-8" />
        </Button>
      
        </div>
      </header>

      {!loading && (
        <div className="mb-4">
          <RolePropertySelect
            properties={properties}
            propertyId={propertyId}
            onChange={setPropertyId}
          />
        </div>
      )}

      <Roles propertyId={propertyId || undefined} />

      <ModalComponent
        modalShow={modalShow}
        setModalShow={setModalShow}
        propertyId={propertyId || undefined}
        onSuccess={() => {
          setModalShow(false);
        }}
      />
    </div>
  );
}

function ModalComponent(props: {
  modalShow: boolean;
  setModalShow: (show: boolean) => void;
  onSuccess: () => void;
  propertyId?: Id<'properties'>;
}) {
  return (
    <BootstrapModal
      show={props.modalShow}
      onHide={() => props.setModalShow(false)}
      backdrop="static"
      keyboard={false}
      heading="Add New Role"
      body={
        <FormComponent
          onSuccess={props.onSuccess}
          onClose={() => props.setModalShow(false)}
          propertyId={props.propertyId}
        />
      }
    />
  );
}

