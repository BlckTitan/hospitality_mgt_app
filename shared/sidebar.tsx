'use client'

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { FcConferenceCall, FcDepartment, FcList, FcManager, FcMoneyTransfer, FcPhone, FcSalesPerformance } from "react-icons/fc";
import { IoFastFoodOutline, IoRestaurantOutline } from "react-icons/io5";
import { MdLogout, MdOutlineBedroomChild } from 'react-icons/md';
import { RxCaretDown, RxDashboard } from "react-icons/rx";
import Link from 'next/link';
import { Show, SignOutButton, useUser } from '@clerk/nextjs';
import { usePermissions } from '../hooks/usePermissions';
import { useSignedInName } from '../hooks/useSignedInName';
import { filterNavByAccess, isPathInSection } from '../lib/route-access';

const navLinks = [
  {id: 1, href: "/admin/dashboard", label: "Dashboard", icon: <RxDashboard className='text-blue-500'/> },
  {id: 2, href: "/admin/property", label: "Properties", icon: <FcDepartment /> },
  {id: 3, href: "/admin/user", label: "Users", icon: <FcManager />, subLink: [
    {id: 301, href: '/admin/user/role', label: 'Role'},
    {id: 303, href: '/admin/user', label: 'Users'},
  ]},
  {id: 4, href: "/admin/bar-management", label: "Bar Management", icon: <IoFastFoodOutline className='!text-green-600'/>,
    subLink: [
      {id: 401, href: '/admin/bar-management/bar', label: 'Bars'},
      { id: 402, href: '/admin/bar-management/beverages', label: 'Beverages'},
      { id: 413, href: '/admin/bar-management/beverage-categories', label: 'Beverage categories'},
      { id: 409, href: '/admin/bar-management/pos', label: 'POS'},
      { id: 410, href: '/admin/bar-management/pos/orders', label: 'POS orders'},
      { id: 411, href: '/admin/bar-management/pos/cash-up', label: 'POS cash-up'},
      { id: 406, href: '/admin/bar-management/my-stock', label: 'My Stock Today'},
      { id: 407, href: '/admin/bar-management/stock-requests', label: 'Stock Requests'},
      { id: 403, href: '/admin/bar-management/user-stock-logs', label: 'User Stock Logs'},
      { id: 404, href: '/admin/bar-management/store-inventory', label: 'Store Inventory'},
      { id: 405, href: '/admin/bar-management/store-transactions', label: 'Store Transactions'},
      { id: 408, href: '/admin/bar-management/store-count', label: 'Store Count'},
      { id: 414, href: '/admin/bar-management/purchase-orders', label: 'Purchase Orders'},
    ]
  },
  {id: 14, href: "/admin/restaurant", label: "Restaurant", icon: <IoRestaurantOutline className="!text-orange-700"/>,
    subLink: [
      { id: 1401, href: '/admin/restaurant/menu-items', label: 'Menu items' },
      { id: 1402, href: '/admin/restaurant/recipes', label: 'Recipes' },
      { id: 1403, href: '/admin/restaurant/tables', label: 'Tables' },
      { id: 1404, href: '/admin/restaurant/pos', label: 'Restaurant POS' },
      { id: 1405, href: '/admin/restaurant/orders', label: 'Orders' },
      { id: 1406, href: '/admin/restaurant/kitchen', label: 'Kitchen board' },
      { id: 1407, href: '/admin/restaurant/inventory', label: 'Inventory' },
      { id: 1408, href: '/admin/restaurant/inventory/movements', label: 'Stock movements' },
    ]
  },
  {id: 5, href: "/admin/expenses", label: "Expense Tracker", icon: <FcMoneyTransfer />, subLink: [
    {id: 502, href: '/admin/expenses/categories', label: 'Categories'},
  ]},
  // {id: 6, href: "/admin/dashboard", label: "Report and Analytics", icon: <FcSalesPerformance /> },
  {id: 7, href: "/admin/staff", label: "Staff", icon: <FcConferenceCall />, subLink: [
    {id: 701, href: '/admin/staff/myProfile', label: 'My profile'},
    {id: 702, href: '/admin/staff/liabilities', label: 'Staff liabilities'},
  ]},
  {id: 8, href: "/admin/inventory-management", label: "Inventory Management", icon: <FcList /> ,  subLink: [
    {id: 801, href: '/admin/inventory-management/inventory-item', label: 'Inventory Items'},
    {id: 802, href: '/admin/inventory-management/inventory-transaction', label: 'Stock Movements'},
    {id: 803, href: '/admin/inventory-management/supplier', label: 'Suppliers'},
    {id: 804, href: '/admin/inventory-management/purchase-order', label: 'Purchase Orders'},
    {id: 805, href: '/admin/inventory-management/tasks', label: 'Inventory Tasks'},
  ]},
  {id: 9, href: "/admin/room-management", label: "Room Management", icon: <MdOutlineBedroomChild />,  subLink: [
    {id: 900, href: '/admin/room-management/occupancy', label: 'Occupancy'},
    {id: 901, href: '/admin/room-management/room-type', label: 'Room Types'},
    {id: 902, href: '/admin/room-management/room', label: 'Room'},
    {id: 903, href: '/admin/room-management/reservation', label: 'Reservation'},
    {id: 904, href: '/admin/room-management/guest', label: 'Guest'},
      {id: 905, href: '/admin/room-management/housekeeping-task', label: 'Housekeeping Task'},
      {id: 906, href: '/admin/tasks/mine', label: 'My tasks'},
      {id: 907, href: '/admin/tasks/templates', label: 'Task templates'},
  ]},
  { id: 10, href: "/admin/billing", label: "Billing", icon: <FcPhone />, subLink: [
    { id: 1001, href: "/admin/billing/accounts", label: "Bill accounts" },
    { id: 1002, href: "/admin/billing/bills", label: "Bills" },
  ]},
  {id: 11, href: "/admin/shift-management", label: "Shift Management", icon: <MdOutlineBedroomChild />,  subLink: [
    {id: 1101, href: '/admin/shift-management/templates', label: 'Department shifts'},
    {id: 1107, href: '/admin/shift-management/rotations', label: 'Rotations'},
    {id: 1102, href: '/admin/shift-management/attendance', label: 'Attendance Tracker'},
    {id: 1103, href: '/admin/shift-management/cover', label: 'Cover'},
    {id: 1104, href: '/admin/shift-management/shift', label: 'Shift'},
    {id: 1105, href: '/admin/shift-management/hours', label: 'Hours'},
    {id: 1106, href: '/admin/shift-management/punctuality', label: 'Punctuality'},
  ]},
  {id: 12, href: "/admin/payroll-management", label: "Payroll Management", icon: <FcMoneyTransfer />, subLink: [
    {id: 1201, href: '/admin/payroll-management/payroll', label: 'Payroll'},
    {id: 1203, href: '/admin/payroll-management/time-off', label: 'Time off'},
    {id: 1204, href: '/admin/payroll-management/settings', label: 'Payroll settings'},
  ]},
  {id: 13, href: "/admin/maintenance", label: "Maintenance", icon: <FcList />, subLink: [
    {id: 1301, href: '/admin/maintenance', label: 'Work orders'},
  ]},
];

export default function Sidebar() {
  const path = usePathname()
  const { user, isLoaded } = useUser();
  const signedInName = useSignedInName();
  const { canAccessRoute, isLoading } = usePermissions();
  const [openHref, setOpenHref] = useState<string | null>(null);

  useEffect(() => {
    const active = navLinks.find((item) => item.subLink?.length && isPathInSection(path, item.href));
    if (active) {
      setOpenHref(active.href);
    }
  }, [path]);

  if (!isLoaded || isLoading) {
    return (
      <aside className="w-[300px] max-w-[300px] h-dvh max-h-dvh fixed left-0 hidden pt-14 xl:flex xl:flex-col z-20 overflow-hidden">
        <div className="w-full px-3 h-16 shrink-0 flex items-center gap-3">
          <div className="h-10 w-10 animate-pulse rounded-full bg-white/20" />
          <div className="flex flex-1 flex-col gap-2">
            <div className="h-3 w-28 animate-pulse rounded bg-white/20" />
            <div className="h-3 w-36 animate-pulse rounded bg-white/10" />
          </div>
        </div>
        <div className="w-full flex-1 min-h-0 overflow-hidden pt-4 px-3 space-y-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-10 w-full animate-pulse rounded bg-white/10" />
          ))}
        </div>
      </aside>
    );
  }

  const filteredNavLinks = filterNavByAccess(navLinks, canAccessRoute);

  return (
    <aside className='w-[300px] max-w-[300px] h-dvh max-h-dvh fixed left-0 hidden pt-14 xl:flex xl:flex-col z-20 overflow-hidden'>
      <header className='w-full px-3 h-16 shrink-0 flex items-center gap-3'>
        <Show when="signed-in">
          <div className='w-full h-fit flex items-start justify-between gap-3'>
            <img
              src={user?.imageUrl}
              alt="Profile Image"
              width={40}
              height={40}
              className='rounded-full object-cover'
            />

            <div className='w-full h-fit flex flex-col items-start gap-1'>
              <span className='text-black text-sm lg:!text-white'>{signedInName.toLocaleUpperCase()}</span>
            </div>
          </div>
        </Show>
      </header>
      <div className='w-full flex-1 min-h-0 overflow-y-auto overscroll-contain pt-4 text-white !px-0 glass sidebar-scroll'>

        {filteredNavLinks.map(({ id, href, sectionHref, label, icon, subLink }) => (
          <SidebarNavItem
            key={id}
            href={href}
            sectionHref={sectionHref ?? href}
            label={label}
            icon={icon}
            subLink={subLink}
            path={path}
            open={openHref === (sectionHref ?? href)}
            onToggle={() => setOpenHref((current) => (current === (sectionHref ?? href) ? null : (sectionHref ?? href)))}
          />
        ))}

        <div className='w-full h-fit py-2 px-3 mt-8 pb-6'>
          <SignOutButton redirectUrl="/">
            <button className='flex'>
              <i className='icon mr-2'><MdLogout /></i>
              Log Out
            </button>
          </SignOutButton>
        </div>

      </div>
    </aside>
  );
}

function SidebarNavItem({
  href,
  sectionHref,
  label,
  icon,
  subLink,
  path,
  open,
  onToggle,
}: {
  href: string;
  sectionHref: string;
  label: string;
  icon: ReactNode;
  subLink?: { id: number; href: string; label: string }[];
  path: string;
  open: boolean;
  onToggle: () => void;
}) {
  const hasChildren = Boolean(subLink?.length);
  const sectionActive = isPathInSection(path, sectionHref);

  return (
    <div className="w-full my-2">
      <div className={`w-full h-12 flex items-center px-4 hover:!bg-black ${sectionActive ? '!bg-[#333] text-white' : 'bg-transparent'}`}>
        <Link href={href} className="!w-auto flex-1 !px-0 h-12 min-w-0">
          <span>{label}</span>
        </Link>
        <div className="flex items-center shrink-0 gap-1">
          {hasChildren && (
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${open ? 'Collapse' : 'Expand'} ${label}`}
              onClick={onToggle}
              className="shrink-0 h-12 px-1"
            >
              <RxCaretDown className={`text-xl transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
            </button>
          )}
          <i className="icon">{icon}</i>
        </div>
      </div>
      {hasChildren && (
        <div className={`grid transition-[grid-template-rows] duration-200 ease-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
          <div className={`overflow-hidden origin-top transition-transform duration-200 ease-out ${open ? 'scale-y-100' : 'scale-y-0'}`}>
            <div className="w-full bg-white/10">
              {subLink!.map((link) => (
                <Link
                  key={link.id}
                  href={link.href}
                  className={`h-10 pl-8 hover:!bg-black ${isPathInSection(path, link.href) ? '!bg-[#333] text-white' : 'bg-transparent'}`}
                >
                  <span className='ml-6'>{link.label}</span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}