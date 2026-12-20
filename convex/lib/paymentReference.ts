export const TRANSACTION_REF_LAST_DIGITS = 4;

export type TransactionRefKind = 'rrn' | 'sender_account' | 'reference';

export function transactionRefKindForMethod(method: string): TransactionRefKind | null {
  if (method === 'card') return 'rrn';
  if (method === 'bank_transfer') return 'sender_account';
  if (method === 'other') return 'reference';
  return null;
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

/** Keep the last 4 digits. A full RRN or account number is accepted and shortened. */
export function normalizeTransactionRefLastDigits(raw: string | undefined): string | null {
  const digits = digitsOnly(raw ?? '');
  if (digits.length < TRANSACTION_REF_LAST_DIGITS) return null;
  return digits.slice(-TRANSACTION_REF_LAST_DIGITS);
}

export function transactionRefError(method: string, raw?: string): string | null {
  const kind = transactionRefKindForMethod(method);
  if (!kind) return null;
  if (normalizeTransactionRefLastDigits(raw)) return null;
  if (kind === 'rrn') return 'Enter the last 4 digits of the RRN from the POS printout';
  if (kind === 'sender_account') return 'Enter the last 4 digits of the sending account';
  return 'Enter the last 4 digits of the transaction reference';
}

export function resolvedTransactionRef(
  method: string,
  raw?: string,
): { transactionRefKind: TransactionRefKind; transactionRefLastDigits: string } | { error: string } | null {
  const kind = transactionRefKindForMethod(method);
  if (!kind) return null;
  const error = transactionRefError(method, raw);
  if (error) return { error };
  const lastDigits = normalizeTransactionRefLastDigits(raw);
  if (!lastDigits) return { error: transactionRefError(method, raw) ?? 'Enter the last 4 digits of the transaction reference' };
  return { transactionRefKind: kind, transactionRefLastDigits: lastDigits };
}
