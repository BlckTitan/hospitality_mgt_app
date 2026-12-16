'use client'

import { BackLink } from '../../../shared/pageHeader';
import React, { useState } from 'react'
import { useQuery } from 'convex/react'
import { Button } from '../../../shared/button'
import { FcPlus} from "react-icons/fc";
import BootstrapModal from '../../../shared/modal'
import Staff from './components/staffs'
import { StaffTurnoverPanel } from './components/staffTurnover';
import 'react-datepicker/dist/react-datepicker.css';
import { FormComponent } from './components/createEmployeeForm';
import { usePermissions } from '../../../hooks/usePermissions';
import { useCanSelectProperty } from '../../../hooks/useCanSelectProperty';
import { api } from '../../../convex/_generated/api';
import { Id } from '../../../convex/_generated/dataModel';

 export default function Page() {
  
  const [modalShow, setModalShow] = useState(false);
  const { hasGranularPermission } = usePermissions();
  const canCreate = hasGranularPermission('staff.create');
  const canSelectProperty = useCanSelectProperty();
  const propertiesResponse = useQuery(api.property.listAccessibleProperties, {});
  const properties = propertiesResponse?.data ?? [];
  const [propertyId, setPropertyId] = useState('');
  const currentPropertyId = (propertyId || properties[0]?._id || '') as Id<'properties'> | '';

  return (
    <div className='w-full p-4 bg-white'>
      <header className="w-full border-b mb-4 pb-3 flex justify-between items-start gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-gray-800">Staffs</h1>
        <p className="text-gray-600">Add employees with +. Open a profile to link a login, assign a department, and keep job details current.</p>
      </div>
        <div className="flex items-center gap-3">
          <BackLink />
        {canCreate && (
        <Button 
          variant='light' 
          className='cursor-pointer' 
          circle
          onClick={() => setModalShow(true)}
        >
          <FcPlus className='w-8 h-8'/>
        </Button>
        )}
      
        </div>
      </header>

      {canSelectProperty && properties.length > 1 && (
        <label className="mb-4 flex flex-col text-sm max-w-xs">
          Property
          <select
            className="border rounded px-2 py-2 mt-1"
            value={currentPropertyId}
            onChange={(event) => setPropertyId(event.target.value)}
          >
            {properties.map((property) => (
              <option key={property._id} value={property._id}>
                {property.name}
              </option>
            ))}
          </select>
        </label>
      )}
      
      <StaffTurnoverPanel variant="strip" propertyId={currentPropertyId || undefined} />
      <Staff propertyId={currentPropertyId || undefined} /> 
      
      <ModalComponent
        modalShow={modalShow}
        setModalShow={setModalShow}
        propertyId={currentPropertyId || undefined}
      />

    </div>
  )

}
 
function ModalComponent(props: {
  modalShow: boolean;
  setModalShow: (open: boolean) => void;
  propertyId?: Id<'properties'>;
}) {

  return (
    <>
      <BootstrapModal
        show={props.modalShow}
        onHide={() => props.setModalShow(false)}
        backdrop="static"
        keyboard={false}
        heading="Add New Staff"
        body={
          props.propertyId ? <FormComponent propertyId={props.propertyId} /> : <p>Select a property first.</p>
        }
      />
    </>
  );
}

