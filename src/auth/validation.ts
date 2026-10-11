import { NAME_MAX_LENGTH, PIN_LENGTH, ROLE_MAX_LENGTH } from "../constants/policy";

const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;

export function normalizeText(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

// Each validator returns an error message, or null when the value is acceptable.
export function validateDisplayName(raw: string): string | null {
  const name = normalizeText(raw);
  if (name.length === 0) return "Enter your name.";
  if (name.length > NAME_MAX_LENGTH) return `Name must be ${NAME_MAX_LENGTH} characters or fewer.`;
  if (CONTROL_CHARACTERS.test(name)) return "Name contains characters that are not allowed.";
  return null;
}

export function validateRole(raw: string): string | null {
  const role = normalizeText(raw);
  if (role.length > ROLE_MAX_LENGTH) return `Role must be ${ROLE_MAX_LENGTH} characters or fewer.`;
  if (CONTROL_CHARACTERS.test(role)) return "Role contains characters that are not allowed.";
  return null;
}

export function isPinFormat(pin: string): boolean {
  return new RegExp(`^[0-9]{${PIN_LENGTH}}$`).test(pin);
}

function isRepeatedOrSequential(pin: string): boolean {
  const digits = pin.split("").map(Number);
  const steps = digits.slice(1).map((digit, index) => digit - digits[index]);
  const allSame = steps.every((step) => step === 0);
  const ascending = steps.every((step) => step === 1);
  const descending = steps.every((step) => step === -1);
  return allSame || ascending || descending;
}

export function validatePin(pin: string): string | null {
  if (!isPinFormat(pin)) return `PIN must be exactly ${PIN_LENGTH} digits.`;
  if (isRepeatedOrSequential(pin)) {
    return "Choose a PIN that is not repeated digits or a simple sequence.";
  }
  return null;
}

export function validatePinConfirmation(pin: string, confirmation: string): string | null {
  return pin === confirmation ? null : "The two PINs do not match.";
}
