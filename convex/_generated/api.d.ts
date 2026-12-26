/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as assets from "../assets.js";
import type * as attendance from "../attendance.js";
import type * as auditLogs from "../auditLogs.js";
import type * as authContext from "../authContext.js";
import type * as barHealth from "../barHealth.js";
import type * as barPurchaseOrders from "../barPurchaseOrders.js";
import type * as barSales from "../barSales.js";
import type * as bars from "../bars.js";
import type * as beverageCategories from "../beverageCategories.js";
import type * as beverages from "../beverages.js";
import type * as billing from "../billing.js";
import type * as cashSettlements from "../cashSettlements.js";
import type * as cron from "../cron.js";
import type * as crons from "../crons.js";
import type * as dashboard from "../dashboard.js";
import type * as deskDuty from "../deskDuty.js";
import type * as expenseCategories from "../expenseCategories.js";
import type * as expenses from "../expenses.js";
import type * as functions_paginated from "../functions/paginated.js";
import type * as guests from "../guests.js";
import type * as hours from "../hours.js";
import type * as housekeepingTasks from "../housekeepingTasks.js";
import type * as http from "../http.js";
import type * as inventoryCounts from "../inventoryCounts.js";
import type * as inventoryItems from "../inventoryItems.js";
import type * as inventoryTasks from "../inventoryTasks.js";
import type * as inventoryTransactions from "../inventoryTransactions.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_auditLog from "../lib/auditLog.js";
import type * as lib_barAssignment from "../lib/barAssignment.js";
import type * as lib_barDuty from "../lib/barDuty.js";
import type * as lib_barSalesPerson from "../lib/barSalesPerson.js";
import type * as lib_barStock from "../lib/barStock.js";
import type * as lib_beverageCategoryCatalog from "../lib/beverageCategoryCatalog.js";
import type * as lib_billingPeriods from "../lib/billingPeriods.js";
import type * as lib_categoryNames from "../lib/categoryNames.js";
import type * as lib_clockMethod from "../lib/clockMethod.js";
import type * as lib_deskOperator from "../lib/deskOperator.js";
import type * as lib_dutyContext from "../lib/dutyContext.js";
import type * as lib_expenseCategoryCatalog from "../lib/expenseCategoryCatalog.js";
import type * as lib_fieldText from "../lib/fieldText.js";
import type * as lib_functions from "../lib/functions.js";
import type * as lib_inventoryStock from "../lib/inventoryStock.js";
import type * as lib_listSearch from "../lib/listSearch.js";
import type * as lib_lodgingRevenue from "../lib/lodgingRevenue.js";
import type * as lib_notifications from "../lib/notifications.js";
import type * as lib_paymentReference from "../lib/paymentReference.js";
import type * as lib_payrollCalc from "../lib/payrollCalc.js";
import type * as lib_payrollHelpers from "../lib/payrollHelpers.js";
import type * as lib_payrollPacks from "../lib/payrollPacks.js";
import type * as lib_pendingInvites from "../lib/pendingInvites.js";
import type * as lib_permissionsData from "../lib/permissionsData.js";
import type * as lib_postCashOutflow from "../lib/postCashOutflow.js";
import type * as lib_punctuality from "../lib/punctuality.js";
import type * as lib_rbac from "../lib/rbac.js";
import type * as lib_restaurantCost from "../lib/restaurantCost.js";
import type * as lib_restaurantStock from "../lib/restaurantStock.js";
import type * as lib_roleBrief from "../lib/roleBrief.js";
import type * as lib_roleJobDescriptions from "../lib/roleJobDescriptions.js";
import type * as lib_rolePermissionCatalog from "../lib/rolePermissionCatalog.js";
import type * as lib_roleText from "../lib/roleText.js";
import type * as lib_roomOccupancy from "../lib/roomOccupancy.js";
import type * as lib_rotation from "../lib/rotation.js";
import type * as lib_rowSearch from "../lib/rowSearch.js";
import type * as lib_searchNames from "../lib/searchNames.js";
import type * as lib_serviceStaff from "../lib/serviceStaff.js";
import type * as lib_shiftHelpers from "../lib/shiftHelpers.js";
import type * as lib_staffAccess from "../lib/staffAccess.js";
import type * as lib_staffScope from "../lib/staffScope.js";
import type * as lib_staySettlement from "../lib/staySettlement.js";
import type * as lib_stays from "../lib/stays.js";
import type * as lib_submitKeys from "../lib/submitKeys.js";
import type * as lib_systemRoles from "../lib/systemRoles.js";
import type * as lib_tableVisibility from "../lib/tableVisibility.js";
import type * as lib_taskAssignment from "../lib/taskAssignment.js";
import type * as lib_userIdentity from "../lib/userIdentity.js";
import type * as lib_userRoleAssignment from "../lib/userRoleAssignment.js";
import type * as lodgingSummary from "../lodgingSummary.js";
import type * as maintenanceOrders from "../maintenanceOrders.js";
import type * as notifications from "../notifications.js";
import type * as occupancy from "../occupancy.js";
import type * as payrollConfig from "../payrollConfig.js";
import type * as payrolls from "../payrolls.js";
import type * as posOrders from "../posOrders.js";
import type * as property from "../property.js";
import type * as punctuality from "../punctuality.js";
import type * as purchaseOrderLines from "../purchaseOrderLines.js";
import type * as purchaseOrders from "../purchaseOrders.js";
import type * as ratePlans from "../ratePlans.js";
import type * as recipes from "../recipes.js";
import type * as refunds from "../refunds.js";
import type * as reorderAlerts from "../reorderAlerts.js";
import type * as reservations from "../reservations.js";
import type * as restaurantInventory from "../restaurantInventory.js";
import type * as restaurantMenuItems from "../restaurantMenuItems.js";
import type * as restaurantOrders from "../restaurantOrders.js";
import type * as restaurantTables from "../restaurantTables.js";
import type * as roleAudit from "../roleAudit.js";
import type * as roles from "../roles.js";
import type * as roomTypes from "../roomTypes.js";
import type * as rooms from "../rooms.js";
import type * as roster from "../roster.js";
import type * as rotations from "../rotations.js";
import type * as salesSummaries from "../salesSummaries.js";
import type * as searchBackfill from "../searchBackfill.js";
import type * as shiftTemplates from "../shiftTemplates.js";
import type * as shifts from "../shifts.js";
import type * as staff from "../staff.js";
import type * as staffLiabilities from "../staffLiabilities.js";
import type * as staffMigrations from "../staffMigrations.js";
import type * as stockLocations from "../stockLocations.js";
import type * as stockRequests from "../stockRequests.js";
import type * as storeCounts from "../storeCounts.js";
import type * as storeInventories from "../storeInventories.js";
import type * as storeTransactions from "../storeTransactions.js";
import type * as suppliers from "../suppliers.js";
import type * as taskBoards from "../taskBoards.js";
import type * as taskConfig from "../taskConfig.js";
import type * as timeOff from "../timeOff.js";
import type * as userRoles from "../userRoles.js";
import type * as userStockLogs from "../userStockLogs.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  assets: typeof assets;
  attendance: typeof attendance;
  auditLogs: typeof auditLogs;
  authContext: typeof authContext;
  barHealth: typeof barHealth;
  barPurchaseOrders: typeof barPurchaseOrders;
  barSales: typeof barSales;
  bars: typeof bars;
  beverageCategories: typeof beverageCategories;
  beverages: typeof beverages;
  billing: typeof billing;
  cashSettlements: typeof cashSettlements;
  cron: typeof cron;
  crons: typeof crons;
  dashboard: typeof dashboard;
  deskDuty: typeof deskDuty;
  expenseCategories: typeof expenseCategories;
  expenses: typeof expenses;
  "functions/paginated": typeof functions_paginated;
  guests: typeof guests;
  hours: typeof hours;
  housekeepingTasks: typeof housekeepingTasks;
  http: typeof http;
  inventoryCounts: typeof inventoryCounts;
  inventoryItems: typeof inventoryItems;
  inventoryTasks: typeof inventoryTasks;
  inventoryTransactions: typeof inventoryTransactions;
  "lib/audit": typeof lib_audit;
  "lib/auditLog": typeof lib_auditLog;
  "lib/barAssignment": typeof lib_barAssignment;
  "lib/barDuty": typeof lib_barDuty;
  "lib/barSalesPerson": typeof lib_barSalesPerson;
  "lib/barStock": typeof lib_barStock;
  "lib/beverageCategoryCatalog": typeof lib_beverageCategoryCatalog;
  "lib/billingPeriods": typeof lib_billingPeriods;
  "lib/categoryNames": typeof lib_categoryNames;
  "lib/clockMethod": typeof lib_clockMethod;
  "lib/deskOperator": typeof lib_deskOperator;
  "lib/dutyContext": typeof lib_dutyContext;
  "lib/expenseCategoryCatalog": typeof lib_expenseCategoryCatalog;
  "lib/fieldText": typeof lib_fieldText;
  "lib/functions": typeof lib_functions;
  "lib/inventoryStock": typeof lib_inventoryStock;
  "lib/listSearch": typeof lib_listSearch;
  "lib/lodgingRevenue": typeof lib_lodgingRevenue;
  "lib/notifications": typeof lib_notifications;
  "lib/paymentReference": typeof lib_paymentReference;
  "lib/payrollCalc": typeof lib_payrollCalc;
  "lib/payrollHelpers": typeof lib_payrollHelpers;
  "lib/payrollPacks": typeof lib_payrollPacks;
  "lib/pendingInvites": typeof lib_pendingInvites;
  "lib/permissionsData": typeof lib_permissionsData;
  "lib/postCashOutflow": typeof lib_postCashOutflow;
  "lib/punctuality": typeof lib_punctuality;
  "lib/rbac": typeof lib_rbac;
  "lib/restaurantCost": typeof lib_restaurantCost;
  "lib/restaurantStock": typeof lib_restaurantStock;
  "lib/roleBrief": typeof lib_roleBrief;
  "lib/roleJobDescriptions": typeof lib_roleJobDescriptions;
  "lib/rolePermissionCatalog": typeof lib_rolePermissionCatalog;
  "lib/roleText": typeof lib_roleText;
  "lib/roomOccupancy": typeof lib_roomOccupancy;
  "lib/rotation": typeof lib_rotation;
  "lib/rowSearch": typeof lib_rowSearch;
  "lib/searchNames": typeof lib_searchNames;
  "lib/serviceStaff": typeof lib_serviceStaff;
  "lib/shiftHelpers": typeof lib_shiftHelpers;
  "lib/staffAccess": typeof lib_staffAccess;
  "lib/staffScope": typeof lib_staffScope;
  "lib/staySettlement": typeof lib_staySettlement;
  "lib/stays": typeof lib_stays;
  "lib/submitKeys": typeof lib_submitKeys;
  "lib/systemRoles": typeof lib_systemRoles;
  "lib/tableVisibility": typeof lib_tableVisibility;
  "lib/taskAssignment": typeof lib_taskAssignment;
  "lib/userIdentity": typeof lib_userIdentity;
  "lib/userRoleAssignment": typeof lib_userRoleAssignment;
  lodgingSummary: typeof lodgingSummary;
  maintenanceOrders: typeof maintenanceOrders;
  notifications: typeof notifications;
  occupancy: typeof occupancy;
  payrollConfig: typeof payrollConfig;
  payrolls: typeof payrolls;
  posOrders: typeof posOrders;
  property: typeof property;
  punctuality: typeof punctuality;
  purchaseOrderLines: typeof purchaseOrderLines;
  purchaseOrders: typeof purchaseOrders;
  ratePlans: typeof ratePlans;
  recipes: typeof recipes;
  refunds: typeof refunds;
  reorderAlerts: typeof reorderAlerts;
  reservations: typeof reservations;
  restaurantInventory: typeof restaurantInventory;
  restaurantMenuItems: typeof restaurantMenuItems;
  restaurantOrders: typeof restaurantOrders;
  restaurantTables: typeof restaurantTables;
  roleAudit: typeof roleAudit;
  roles: typeof roles;
  roomTypes: typeof roomTypes;
  rooms: typeof rooms;
  roster: typeof roster;
  rotations: typeof rotations;
  salesSummaries: typeof salesSummaries;
  searchBackfill: typeof searchBackfill;
  shiftTemplates: typeof shiftTemplates;
  shifts: typeof shifts;
  staff: typeof staff;
  staffLiabilities: typeof staffLiabilities;
  staffMigrations: typeof staffMigrations;
  stockLocations: typeof stockLocations;
  stockRequests: typeof stockRequests;
  storeCounts: typeof storeCounts;
  storeInventories: typeof storeInventories;
  storeTransactions: typeof storeTransactions;
  suppliers: typeof suppliers;
  taskBoards: typeof taskBoards;
  taskConfig: typeof taskConfig;
  timeOff: typeof timeOff;
  userRoles: typeof userRoles;
  userStockLogs: typeof userStockLogs;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
