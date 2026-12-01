const PLACEHOLDER_NAME = "User";

export type PersonNameReject = {
  emails?: (string | null | undefined)[];
  usernames?: (string | null | undefined)[];
};

function tidy(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function listed(values: (string | null | undefined)[] | undefined) {
  return (values ?? [])
    .map((value) => value?.trim().toLowerCase())
    .filter((value): value is string => Boolean(value));
}

/** True when the text is the mailbox name of an email, and that mailbox looks like a handle. */
function isHandleLikeLocalPart(value: string, email: string) {
  const local = email.split("@")[0];
  if (!local || value !== local) return false;
  return /[._+\d-]/.test(local);
}

/** A person's name. Email addresses, usernames, and the old "User" placeholder do not qualify. */
export function isPersonName(
  value: string | null | undefined,
  reject?: PersonNameReject,
): value is string {
  const trimmed = value ? tidy(value) : "";
  if (!trimmed || trimmed.includes("@") || trimmed === PLACEHOLDER_NAME) return false;

  const lower = trimmed.toLowerCase();
  if (listed(reject?.usernames).some((username) => username === lower)) return false;

  const emails = listed(reject?.emails);
  if (emails.some((email) => email === lower || isHandleLikeLocalPart(lower, email))) return false;

  return true;
}

/** First candidate that is a person's name. */
export function pickPersonName(
  candidates: (string | null | undefined)[],
  reject?: PersonNameReject,
): string {
  for (const candidate of candidates) {
    if (isPersonName(candidate, reject)) return tidy(candidate!);
  }
  return "";
}
