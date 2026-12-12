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

interface UserContextValue {
  user: User | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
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

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("email, role")
      .eq("id", data.user.id)
      .single();

    if (profileError) {
      // No profile means no role: don't leave a half-signed-in session behind.
      await supabase.auth.signOut();
      throw profileError;
    }

    const { email: profileEmail, role } = profile as {
      email: string;
      role: Role;
    };
    const next: User = { id: data.user.id, email: profileEmail, role };

    Storage.setItemSync(USER_CACHE_KEY, JSON.stringify(next));
    setUser(next);
  }, []);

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
    <UserContext.Provider value={{ user, signIn, signOut }}>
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
