import { Storage } from "expo-sqlite/kv-store";
import {
  createContext,
  useCallback,
  useContext,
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

  const signIn = useCallback(async (email: string, password: string) => {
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
    try {
      const next = await fetchProfile(user.id);
      Storage.setItemSync(USER_CACHE_KEY, JSON.stringify(next));
      setUser(next);
    } catch {
      // Offline or transient: keep the cached user/role rather than sign out.
    }
  }, [user]);

  const signOut = useCallback(async () => {
    // Clear local state first: it must succeed even if the network call fails.
    Storage.removeItemSync(USER_CACHE_KEY);
    setUser(null);
    try {
      await supabase.auth.signOut();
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
