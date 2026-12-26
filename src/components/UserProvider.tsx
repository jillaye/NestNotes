import { Storage } from "expo-sqlite/kv-store";
import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { supabase } from "@/db/supabase";
import type { Role, User } from "@/types";

/** Key under which the signed-in user is cached so the app can open offline. */
const USER_CACHE_KEY = "nestnotes.user";

function readCachedUser(): User | null {
  const raw = Storage.getItemSync(USER_CACHE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as User;
  } catch {
    // Corrupt cache (e.g. a hand-edited store): treat as signed out.
    return null;
  }
}

/** Read a profile row and shape it into the cached user. Throws if it fails. */
async function fetchProfile(id: string): Promise<User> {
  const { data, error } = await supabase
    .from("profiles")
    .select("email, role")
    .eq("id", id)
    .single();
  if (error) throw error;
  const { email, role } = data as { email: string; role: Role };
  return { id, email, role };
}

interface UserContextValue {
  user: User | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Re-read the cached user's profile (role can change server-side). */
  refreshProfile: () => Promise<void>;
}

const UserContext = createContext<UserContextValue | null>(null);

export function UserProvider({ children }: { children: ReactNode }) {
  // Lazy initializer reads the cache synchronously — no await, no splash delay.
  const [user, setUser] = useState<User | null>(readCachedUser);
  // Bumped on every sign-in and sign-out. refreshProfile captures it before its
  // fetch and drops the response if the epoch moved, so a stale profile can't
  // overwrite a newer session (or re-populate the cache after sign-out).
  const sessionEpoch = useRef(0);

  const signIn = useCallback(async (email: string, password: string) => {
    sessionEpoch.current += 1;
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (error) throw error;

    let next: User;
    try {
      next = await fetchProfile(data.user.id);
    } catch (profileError) {
      // No profile means no role: don't leave a half-signed-in session behind.
      await supabase.auth.signOut();
      throw profileError;
    }

    Storage.setItemSync(USER_CACHE_KEY, JSON.stringify(next));
    setUser(next);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!user) return;
    const epoch = sessionEpoch.current;
    try {
      const next = await fetchProfile(user.id);
      // Signed out (or signed in as someone else) while the fetch was in flight.
      if (epoch !== sessionEpoch.current) return;
      Storage.setItemSync(USER_CACHE_KEY, JSON.stringify(next));
      setUser(next);
    } catch {
      // Offline or transient: keep the cached user/role rather than sign out.
    }
  }, [user]);

  const signOut = useCallback(async () => {
    sessionEpoch.current += 1; // invalidates any in-flight refreshProfile
    // Clear local state first: it must succeed even if the network call fails.
    Storage.removeItemSync(USER_CACHE_KEY);
    setUser(null);
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        // Offline: the global revoke failed and left the session in storage.
        // `local` removes the device session first, so it works without network.
        await supabase.auth.signOut({ scope: "local" });
      }
    } catch {
      // Offline — the cached user is already gone, which is what the gate reads.
    }
  }, []);

  return (
    <UserContext.Provider value={{ user, signIn, signOut, refreshProfile }}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser(): UserContextValue {
  const ctx = useContext(UserContext);
  if (!ctx) {
    throw new Error("useUser must be used within a UserProvider.");
  }
  return ctx;
}
