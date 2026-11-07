// Security and validation policy for the local rescuer profile.
// Change values here, nowhere else.

export const PIN_LENGTH = 6;
export const NAME_MAX_LENGTH = 40;
export const ROLE_MAX_LENGTH = 40;

// PBKDF2-SHA256 settings used for NEW PIN verifiers. Each stored verifier keeps its own
// iteration count. After a correct unlock, a verifier made with a different count is
// re-hashed with this value, so changing it later does not break existing PINs.
//
// Measured on the developer's phone: pure-JavaScript PBKDF2 in Expo Go ran at roughly
// 1,000 iterations per second, so 60,000 iterations took over a minute. 1,500 keeps one
// check to about 1.5 to 2.5 seconds. This stretches the PIN very little: the real protection
// is Keystore-backed SecureStore, the wrong-PIN waiting time and the app sandbox. See
// docs/SECURITY_NOTES.md. A development build with native PBKDF2 could raise this a lot.
export const PBKDF2_ITERATIONS = 1_500;
export const PBKDF2_SALT_BYTES = 16;

// After this many failed unlock attempts a waiting time starts. Delays grow per extra failure
// and stop growing at the last value.
export const ATTEMPTS_BEFORE_DELAY = 5;
export const LOCKOUT_DELAYS_MS = [30_000, 60_000, 300_000, 900_000] as const;

// When the app is in the background, it asks for the PIN again on return: at once (0), or only after the app was away
// this long. The user picks one of these in Security. The default is the strictest. A restart always asks for the PIN.
export const LOCK_TIMEOUT_OPTIONS_MS = [0, 60_000, 300_000, 900_000] as const;
export const DEFAULT_LOCK_TIMEOUT_MS = 0;
