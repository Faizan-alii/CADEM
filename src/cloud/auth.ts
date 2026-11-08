import { getSupabase } from "./client";

// Cloud account sign-in. This is separate from the phone's PIN: CADEM opens and works without it. Messages are fixed,
// friendly text; passwords, tokens and server responses are never logged or shown.

export type CloudUser = { id: string; email: string | null };
export type AuthResult = { ok: true; user: CloudUser | null; needsConfirmation?: boolean } | { ok: false; message: string };

const NO_CLOUD: AuthResult = { ok: false, message: "Cloud sync is not set up in this build." };

function friendly(error: { message?: string; status?: number; name?: string } | null): string {
  const text = (error?.message ?? "").toLowerCase();
  if (text.includes("invalid login") || text.includes("invalid credentials")) return "The email or password is not correct.";
  if (text.includes("already registered") || text.includes("already been registered")) return "This email already has an account. Try signing in.";
  if (text.includes("not confirmed")) return "Please confirm your email first (check your inbox), then sign in.";
  if (text.includes("password") && text.includes("least")) return "The password is too short. Use at least 8 characters.";
  if (text.includes("rate") || error?.status === 429) return "Too many attempts. Please wait a minute and try again.";
  if (text.includes("network") || text.includes("fetch") || error?.status === 0) return "No connection to the cloud. Check your internet and try again.";
  return "Could not sign in. Please try again.";
}

export async function currentCloudUser(): Promise<CloudUser | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  try {
    // getSession reads the saved session and refreshes it if it is about to end.
    const { data } = await supabase.auth.getSession();
    const user = data.session?.user;
    return user ? { id: user.id, email: user.email ?? null } : null;
  } catch {
    return null;
  }
}

export async function signInToCloud(email: string, password: string): Promise<AuthResult> {
  const supabase = getSupabase();
  if (!supabase) return NO_CLOUD;
  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error || !data.user) return { ok: false, message: friendly(error) };
    return { ok: true, user: { id: data.user.id, email: data.user.email ?? null } };
  } catch {
    return { ok: false, message: friendly({ status: 0 }) };
  }
}

export async function signUpToCloud(email: string, password: string): Promise<AuthResult> {
  const supabase = getSupabase();
  if (!supabase) return NO_CLOUD;
  try {
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
    if (error) return { ok: false, message: friendly(error) };
    // With email confirmation switched on, there is no session yet: the person must confirm, then sign in.
    if (!data.session) return { ok: true, user: null, needsConfirmation: true };
    return { ok: true, user: data.user ? { id: data.user.id, email: data.user.email ?? null } : null };
  } catch {
    return { ok: false, message: friendly({ status: 0 }) };
  }
}

// Ends the cloud session on this phone. The records, the pending changes and the cloud link stay exactly as they are.
export async function signOutOfCloud(): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) return;
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // The saved session is removed even if the call fails; nothing else to do.
  }
}
