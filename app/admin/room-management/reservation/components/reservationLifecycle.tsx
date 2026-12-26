'use client';

import { useQuery } from 'convex/react';
import { useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { ReactNode, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MdCancel } from 'react-icons/md';
import { Button } from '../../../../../shared/button';
import BootstrapModal, { Modal } from '../../../../../shared/modal';
import { toast } from 'sonner';
import { api } from '../../../../../convex/_generated/api';
import { Id } from '../../../../../convex/_generated/dataModel';
import { formatPropertyMoney } from '../../../inventory-management/components/money';
import { useDeskOperator } from '../../components/deskOperator';
import { PaymentReferenceField } from '../../../../../shared/paymentReferenceField';
import { formatTransactionRef, transactionRefError } from '../../../../../lib/paymentReference';

type PaymentMethod = 'cash' | 'card' | 'bank_transfer' | 'other';

type PaymentEvidence = {
  kind: 'receipt' | 'cash_attestation' | 'transaction_ref';
  fileName?: string | null;
  note?: string | null;
  fileUrl?: string | null;
  transactionRefKind?: string | null;
  transactionRefLastDigits?: string | null;
  createdAt: number;
};

type ReservationPayment = {
  _id: string;
  amount: number;
  paymentMethod: string;
  paidAt?: number;
  transactionRefKind?: string | null;
  transactionRefLastDigits?: string | null;
  evidence?: PaymentEvidence | null;
};

type StaySettlement = {
  stayCharge: number;
  incidentals?: number;
  deposit: number;
  counterReceived: number;
  covered: number;
  balance: number;
  depositCoversStay: boolean;
};

function dueLabel(balance: number, currency?: string) {
  if (balance < -0.009) return formatPropertyMoney(Math.abs(balance), currency);
  return formatPropertyMoney(balance, currency);
}

const STATUS_LABEL: Record<string, { bg: string; text: string }> = {
  pending: { bg: 'bg-yellow-600', text: 'Pending' },
  confirmed: { bg: 'bg-blue-600', text: 'Confirmed' },
  'checked-in': { bg: 'bg-green-600', text: 'Checked In' },
  'checked-out': { bg: 'bg-gray-600', text: 'Checked Out' },
  cancelled: { bg: 'bg-red-600', text: 'Cancelled' },
};

const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'other', label: 'Other' },
];

export function DepositPaymentFields({
  amount,
  method,
  cashAttested,
  transactionRefLastDigits,
  onMethodChange,
  onCashAttestedChange,
  onTransactionRefChange,
}: {
  amount: number;
  method: PaymentMethod | '';
  cashAttested: boolean;
  transactionRefLastDigits: string;
  onMethodChange: (method: PaymentMethod | '') => void;
  onCashAttestedChange: (value: boolean) => void;
  onTransactionRefChange: (value: string) => void;
}) {
  if (!(amount > 0.009)) return null;

  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">
        Payment type *
        <select
          value={method}
          onChange={(event) => {
            onMethodChange(event.target.value as PaymentMethod | '');
            onCashAttestedChange(false);
            onTransactionRefChange('');
          }}
          className="mt-1 w-full rounded border p-2"
        >
          <option value="">Choose how this deposit was paid</option>
          {PAYMENT_METHODS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {method === 'cash' && (
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={cashAttested}
            onChange={(event) => onCashAttestedChange(event.target.checked)}
          />
          <span>Cash received and counted at the desk</span>
        </label>
      )}
      {method && method !== 'cash' && (
        <PaymentReferenceField
          method={method}
          value={transactionRefLastDigits}
          onChange={onTransactionRefChange}
        />
      )}
    </div>
  );
}

export function ReservationStatusBadge({ status }: { status: string }) {
  const config = STATUS_LABEL[status] || { bg: 'bg-gray-400', text: status };
  return (
    <p className={`w-fit h-fit px-2 py-1 text-white rounded-sm ${config.bg}`}>
      {config.text}
    </p>
  );
}

export function ReservationPaymentHistory({
  payments,
  currency,
}: {
  payments: ReservationPayment[];
  currency?: string;
}) {
  if (!payments.length) {
    return (
      <p className="mb-4 text-sm text-gray-600">No guest payments recorded yet.</p>
    );
  }

  return (
    <div className="mb-4 rounded border border-gray-200 p-3">
      <p className="mb-2 text-xs uppercase tracking-wide text-gray-500">Payment evidence</p>
      <ul className="mb-0 space-y-2 text-sm">
        {payments.map((payment) => {
          const recordedRef = formatTransactionRef(
            payment.evidence?.transactionRefKind ?? payment.transactionRefKind ?? undefined,
            payment.evidence?.transactionRefLastDigits ?? payment.transactionRefLastDigits ?? undefined,
          );
          return (
            <li key={payment._id} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-100 pb-2 last:border-0 last:pb-0">
              <div>
                <p className="mb-0 font-medium">
                  {formatPropertyMoney(payment.amount, currency)} · {payment.paymentMethod.replace('_', ' ')}
                </p>
                <p className="mb-0 text-gray-600">
                  {payment.paidAt ? new Date(payment.paidAt).toLocaleString() : '—'}
                </p>
                {payment.evidence?.kind === 'cash_attestation' && (
                  <p className="mb-0 text-gray-700">
                    Cash attested{payment.evidence.note ? `: ${payment.evidence.note}` : ''}
                  </p>
                )}
                {recordedRef && (
                  <p className="mb-0 text-gray-700">{recordedRef}</p>
                )}
                {payment.evidence?.kind === 'receipt' && (
                  <p className="mb-0 text-gray-700">
                    Receipt: {payment.evidence.fileName || 'file'}
                    {payment.evidence.fileUrl ? (
                      <>
                        {' · '}
                        <a href={payment.evidence.fileUrl} target="_blank" rel="noreferrer" className="text-blue-700 underline">
                          View
                        </a>
                      </>
                    ) : null}
                  </p>
                )}
                {!payment.evidence && !recordedRef && (
                  <p className="mb-0 text-amber-700">No evidence on file</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function ReservationLifecycleActions({
  reservationId,
  status,
  totalAmount,
  paidTotal = 0,
  depositAmount = 0,
  settlement,
  currency,
  layout = 'full',
  rowActions,
}: {
  reservationId: Id<'reservations'>;
  status: string;
  totalAmount: number;
  paidTotal?: number;
  depositAmount?: number;
  /** Deposit, desk cash, and balance after they have been reconciled. */
  settlement?: StaySettlement;
  currency?: string;
  layout?: 'full' | 'compact';
  /** Table row: edit/delete (and similar) sharing the line under the primary action. */
  rowActions?: ReactNode;
}) {
  const desk = useDeskOperator();
  const confirmReservation = useMutation(api.reservations.confirmReservation);
  const checkInReservation = useMutation(api.reservations.checkInReservation);
  const checkOutReservation = useMutation(api.reservations.checkOutReservation);
  const cancelReservation = useMutation(api.reservations.cancelReservation);

  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [collecting, setCollecting] = useState<'check-in' | 'check-out' | null>(null);
  const stayCharge = settlement?.stayCharge ?? totalAmount;
  const incidentals = settlement?.incidentals ?? 0;
  const deposit = settlement?.deposit ?? depositAmount;
  const deskCash = settlement?.counterReceived ?? paidTotal;
  const balance = settlement
    ? settlement.balance
    : Math.max(0, Math.round((stayCharge + incidentals - deposit - deskCash) * 100) / 100);
  const preview = useQuery(
    api.reservations.previewCheckout,
    status === 'checked-in' ? { reservationId } : 'skip',
  );
  const quoted = preview?.success ? preview.data : null;
  const dueStay = collecting === 'check-out' && quoted ? quoted.totalAmount : stayCharge;
  const dueIncidentals = collecting === 'check-out' && quoted ? quoted.settlement.incidentals : incidentals;
  const dueDeposit = collecting === 'check-out' && quoted ? quoted.settlement.deposit : deposit;
  const dueCash = collecting === 'check-out' && quoted ? quoted.settlement.counterReceived : deskCash;
  const dueBalance = collecting === 'check-out' && quoted ? quoted.settlement.balance : balance;
  const depositCoversStay = settlement?.depositCoversStay ?? deposit + 0.009 >= stayCharge;
  const [amount, setAmount] = useState(balance);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [cashAttested, setCashAttested] = useState(false);
  const [transactionRefLastDigits, setTransactionRefLastDigits] = useState('');
  const roomDue = Math.max(0, Math.round((dueStay - dueDeposit - dueCash) * 100) / 100);
  const appliedToRoom = Math.min(roomDue, Number.isFinite(amount) ? Math.max(0, amount) : 0);
  const removedFromStay = Math.round((roomDue - appliedToRoom) * 100) / 100;
  const stayAfterCheckIn = Math.round((dueStay - removedFromStay) * 100) / 100;

  const canConfirm = status === 'pending';
  const canCheckIn = status === 'pending' || status === 'confirmed';
  const canCheckOut = status === 'checked-in';
  const canCancel = status === 'pending' || status === 'confirmed';
  const needsEvidence = Number.isFinite(amount) && amount > 0;

  const run = async (action: () => Promise<{ success: boolean; message: string }>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const response = await action();
      if (response.success) {
        toast.success(response.message);
        setCollecting(null);
        setCashAttested(false);
        setTransactionRefLastDigits('');
      } else {
        toast.error(response.message);
      }
    } catch (error) {
      console.error(error);
      toast.error('Reservation action failed. Please try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const startCollecting = (kind: 'check-in' | 'check-out') => {
    setAmount(balance);
    setMethod('cash');
    setCashAttested(false);
    setTransactionRefLastDigits('');
    setCollecting(kind);
  };

  const checkIn = () => {
    if (balance < -0.009) {
      if (!confirm(`The deposit is more than the stay charge, leaving a credit of ${formatPropertyMoney(Math.abs(balance), currency)}. Check in without taking more money?`)) return;
      void run(() => checkInReservation({ reservationId, amountCollected: 0, ...desk.userArgs }));
      return;
    }
    if (balance <= 0.009) {
      if (!confirm('The deposit covers this stay, so no cash is taken at check-in. Extra nights are added on the retainer list.')) return;
      void run(() => checkInReservation({ reservationId, amountCollected: 0, ...desk.userArgs }));
      return;
    }
    startCollecting('check-in');
  };

  const checkOut = () => {
    const due = quoted?.settlement.balance ?? balance;
    if (due < -0.009) {
      if (!confirm(`This stay has a credit of ${formatPropertyMoney(Math.abs(due), currency)}. Check out without taking cash?`)) return;
      void run(() => checkOutReservation({ reservationId, amountCollected: 0, ...desk.userArgs }));
      return;
    }
    if (due <= 0.009) {
      if (!confirm(quoted?.shortened ? 'Leaving early settles this stay. Nothing is due. Check out?' : 'Nothing is due for this stay. Check out?')) return;
      void run(() => checkOutReservation({ reservationId, amountCollected: 0, ...desk.userArgs }));
      return;
    }
    setAmount(due);
    setMethod('cash');
    setCashAttested(false);
    setTransactionRefLastDigits('');
    setCollecting('check-out');
  };

  const submitCollection = async () => {
    const collected = Number.isFinite(amount) ? amount : 0;
    if (collected > dueBalance + 0.009) {
      toast.error('Cash collected cannot be more than the balance still due for this stay.');
      return;
    }
    if (collected > 0) {
      if (method === 'cash' && !cashAttested) {
        toast.error('Confirm cash was received and counted');
        return;
      }
      if (method !== 'cash') {
        const refError = transactionRefError(method, transactionRefLastDigits);
        if (refError) {
          toast.error(refError);
          return;
        }
      }
    }

    let evidence:
      | {
          cashAttested?: boolean;
          transactionRefLastDigits?: string;
        }
      | undefined;

    if (collected > 0) {
      if (method === 'cash') {
        evidence = { cashAttested: true };
      } else {
        evidence = { transactionRefLastDigits };
      }
    }

    if (collecting === 'check-in') {
      return run(() =>
        checkInReservation({
          reservationId,
          amountCollected: collected,
          paymentMethod: method,
          ...evidence,
          ...desk.userArgs,
        }),
      );
    }
    return run(() =>
      checkOutReservation({
        reservationId,
        amountCollected: collected,
        paymentMethod: method,
        ...evidence,
        ...desk.userArgs,
      }),
    );
  };

  const closeCollection = () => {
    if (!busy) setCollecting(null);
  };

  const paymentModal =
    collecting && typeof document !== 'undefined'
      ? createPortal(
          <BootstrapModal
            show
            onHide={closeCollection}
            heading={collecting === 'check-in' ? 'Check in' : 'Check out'}
            className="max-w-lg"
            body={
              <div>
                <div className="mb-3 text-sm text-gray-700">
                  <p className="mb-0"><strong>Stay:</strong> {formatPropertyMoney(dueStay, currency)}</p>
                  {dueIncidentals > 0.009 ? (
                    <p className="mb-0"><strong>Incidentals:</strong> {formatPropertyMoney(dueIncidentals, currency)}</p>
                  ) : null}
                  <p className="mb-0"><strong>Deposit:</strong> {formatPropertyMoney(dueDeposit, currency)}</p>
                  <p className="mb-0"><strong>Cash at desk:</strong> {formatPropertyMoney(dueCash, currency)}</p>
                  <p className="mb-0"><strong>{dueBalance < -0.009 ? 'Credit' : 'Balance'}:</strong> {dueLabel(dueBalance, currency)}</p>
                  {collecting === 'check-in' && removedFromStay > 0.009 ? (
                    <>
                      <p className="mb-0"><strong>Removed from stay:</strong> {formatPropertyMoney(removedFromStay, currency)}</p>
                      <p className="mb-0"><strong>Stay after check-in:</strong> {formatPropertyMoney(stayAfterCheckIn, currency)}</p>
                    </>
                  ) : null}
                  <p className="mt-2 mb-0 text-gray-600">
                    {collecting === 'check-in'
                      ? 'Cash entered here is collected now. Room balance you do not collect is removed from the stay charge, so it is not left on the reservation. The deposit is not taken again. Food and extra nights are collected at checkout.'
                      : quoted?.shortened
                        ? 'The guest is leaving early, so unused nights are released and the room charge is the nights kept.'
                        : 'This balance is the room charge plus incidentals, minus the deposit and desk cash.'}
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-sm">
                    Amount collected{currency ? ` (${currency})` : ''}
                    <input
                      type="number"
                      min={0}
                      max={Math.max(0, dueBalance)}
                      step="0.01"
                      value={Number.isFinite(amount) ? amount : 0}
                      onChange={(event) => {
                        const next = Number(event.target.value);
                        if (!Number.isFinite(next)) {
                          setAmount(0);
                          return;
                        }
                        setAmount(Math.min(Math.max(0, dueBalance), Math.max(0, next)));
                      }}
                      className="mt-1 w-full rounded border p-2"
                    />
                  </label>
                  <label className="text-sm">
                    Method
                    <select
                      value={method}
                      onChange={(event) => {
                        setMethod(event.target.value as PaymentMethod);
                        setCashAttested(false);
                        setTransactionRefLastDigits('');
                      }}
                      className="mt-1 w-full rounded border p-2"
                    >
                      {PAYMENT_METHODS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {needsEvidence && method === 'cash' && (
                    <label className="flex items-start gap-2 text-sm sm:col-span-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={cashAttested}
                        onChange={(event) => setCashAttested(event.target.checked)}
                      />
                      <span>Cash received and counted at the desk</span>
                    </label>
                  )}
                  {needsEvidence && method !== 'cash' && (
                    <PaymentReferenceField
                      method={method}
                      value={transactionRefLastDigits}
                      onChange={setTransactionRefLastDigits}
                    />
                  )}
                </div>
                <Modal.Footer>
                  <Button variant="secondary" size="sm" disabled={busy} onClick={closeCollection}>
                    Back
                  </Button>
                  <Button variant="dark" size="sm" disabled={busy || desk.blocked} onClick={() => void submitCollection()}>
                    {collecting === 'check-in' ? 'Complete check-in' : 'Complete check-out'}
                  </Button>
                </Modal.Footer>
              </div>
            }
          />,
          document.body,
        )
      : null;

  if (layout === 'compact') {
    const showRow = canCancel || Boolean(rowActions);
    return (
      <div className="flex w-fit flex-col items-start gap-1">
        {canConfirm && (
          <Button
            variant="outline-primary"
            size="sm"
            className="px-2"
            disabled={busy || desk.blocked}
            onClick={() => {
              if (!confirm('Confirm this reservation?')) return;
              void run(() => confirmReservation({ reservationId, ...desk.userArgs }));
            }}
          >
            Confirm
          </Button>
        )}
        {canCheckIn && (
          <Button
            variant="outline-success"
            size="sm"
            className="px-2"
            disabled={busy || desk.blocked}
            onClick={checkIn}
          >
            Check in
          </Button>
        )}
        {canCheckOut && (
          <Button
            variant="outline-dark"
            size="sm"
            className="px-2"
            disabled={busy || desk.blocked}
            onClick={checkOut}
          >
            Checkout
          </Button>
        )}
        {showRow && (
          <div className="flex items-center gap-1">
            {canCancel && (
              <Button
                variant="white"
                title="Cancel reservation"
                aria-label="Cancel reservation"
                className="px-2 text-red-600"
                disabled={busy || desk.blocked}
                onClick={() => {
                  if (!confirm('Cancel this reservation?')) return;
                  void run(() => cancelReservation({ reservationId, ...desk.userArgs }));
                }}
              >
                <i className="icon">
                  <MdCancel />
                </i>
              </Button>
            )}
            {rowActions}
          </div>
        )}
        {paymentModal}
      </div>
    );
  }

  return (
    <div className="mb-4 rounded border border-gray-200 bg-gray-50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="mb-1 text-xs uppercase tracking-wide text-gray-500">Stay status</p>
          <ReservationStatusBadge status={status} />
        </div>
        <div className="text-sm text-gray-700">
          <p className="mb-0"><strong>Stay:</strong> {formatPropertyMoney(stayCharge, currency)}</p>
          {incidentals > 0.009 ? (
            <p className="mb-0"><strong>Incidentals:</strong> {formatPropertyMoney(incidentals, currency)}</p>
          ) : null}
          <p className="mb-0"><strong>Deposit:</strong> {formatPropertyMoney(deposit, currency)}</p>
          <p className="mb-0"><strong>Cash at desk:</strong> {formatPropertyMoney(deskCash, currency)}</p>
          <p className="mb-0"><strong>{balance < -0.009 ? 'Credit' : 'Balance'}:</strong> {dueLabel(balance, currency)}</p>
        </div>
      </div>
      <p className="mt-2 mb-0 text-sm text-gray-600">
        {canCheckIn && depositCoversStay
          ? 'The deposit covers this stay, so check-in does not take cash. Extra nights are added on the retainer list and collected at checkout.'
          : canCheckIn
            ? 'Cash you collect settles the room. A balance you leave at zero is removed from the stay charge. A deposit is not taken again. Food and extra nights are collected at checkout.'
            : canCheckOut
              ? 'Checkout collects only the balance still due. Extra nights added on the retainer list are included in that balance.'
              : 'Payment over zero needs evidence — cash attestation, the last 4 digits of the RRN from the POS printout, or the last 4 digits of the sending account.'}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {canConfirm && (
          <Button
            variant="outline-primary"
            size="sm"
            className="w-fit px-2"
            disabled={busy || desk.blocked}
            onClick={() => {
              if (!confirm('Confirm this reservation?')) return;
              void run(() => confirmReservation({ reservationId, ...desk.userArgs }));
            }}
          >
            Confirm
          </Button>
        )}
        {canCheckIn && (
          <Button
            variant="success"
            size="sm"
            className="w-fit px-2"
            disabled={busy || desk.blocked}
            onClick={checkIn}
          >
            Check in
          </Button>
        )}
        {canCheckOut && (
          <Button
            variant="dark"
            size="sm"
            className="w-fit px-2"
            disabled={busy || desk.blocked}
            onClick={checkOut}
          >
            Check out
          </Button>
        )}
        {canCancel && (
          <Button
            variant="outline-danger"
            disabled={busy || desk.blocked}
            onClick={() => {
              if (!confirm('Cancel this reservation?')) return;
              void run(() => cancelReservation({ reservationId, ...desk.userArgs }));
            }}
          >
            Cancel stay
          </Button>
        )}
      </div>
      {paymentModal}
    </div>
  );
}
