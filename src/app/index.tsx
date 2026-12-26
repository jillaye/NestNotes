import { useUser } from "@/components/UserProvider";
import type { CollectionWithCounts } from "@/db/collections";
import { getAllCollections } from "@/db/collections";
import { getPendingObservationCount } from "@/db/observations";
import { pullAssignments, pushObservations } from "@/db/sync";
import { router, Stack, useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

export default function CollectionPicker() {
  const db = useSQLiteContext();
  const { user, signOut, refreshProfile } = useUser();
  const [collections, setCollections] = useState<CollectionWithCounts[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  // Synchronous guard: `syncing` state lags a render behind, so two rapid taps
  // can both pass the check and overlap their SQLite transactions.
  const syncLock = useRef(false);

  const load = useCallback(() => {
    if (!user) return Promise.resolve();
    return Promise.all([
      getAllCollections(db),
      getPendingObservationCount(db, user.id),
    ])
      .then(([cols, pending]) => {
        setCollections(cols);
        setPendingCount(pending);
      })
      .finally(() => setLoading(false));
  }, [db, user]);

  // Load on mount too: when sign-in flips the root Stack.Protected guard, this
  // screen mounts as the replacement route and useFocusEffect can miss the
  // focus event for that swap — it then waits forever and the spinner hangs.
  useEffect(() => {
    void load();
  }, [load]);

  // Reload every time the list gains focus (e.g. after a note is saved).
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const handleSync = useCallback(async () => {
    if (!user || syncLock.current) return;
    syncLock.current = true;
    setSyncing(true);
    try {
      // Push the phone's notes up, then pull the routes down.
      const pushed = await pushObservations(db, user);
      const pulled = await pullAssignments(db, user);
      await refreshProfile();
      await load();
      const noteWord = pushed.uploaded === 1 ? "note" : "notes";
      const routeWord = pulled.collections === 1 ? "route" : "routes";
      const boxWord = pulled.boxes === 1 ? "box" : "boxes";
      Alert.alert(
        "Sync complete",
        `Uploaded ${pushed.uploaded} ${noteWord} · ${pulled.collections} ${routeWord}, ${pulled.boxes} ${boxWord}.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      Alert.alert(
        "Sync failed",
        /network|fetch|connection/i.test(message)
          ? "No connection. Your notes are safe on this phone."
          : message || "Could not sync right now.",
      );
    } finally {
      syncLock.current = false;
      setSyncing(false);
    }
  }, [db, user, refreshProfile, load]);

  const handleSignOut = useCallback(() => {
    // Pending notes stay put and upload next time this user signs in, so warn
    // before dropping the session.
    if (pendingCount > 0) {
      Alert.alert(
        "Sign out?",
        `${pendingCount} ${pendingCount === 1 ? "note" : "notes"} waiting to sync will stay on this phone and upload next time you sign in.`,
        [
          { text: "Cancel", style: "cancel", isPreferred: true },
          {
            text: "Sign out",
            style: "destructive",
            // signOut clears the cache/state locally before touching the network.
            onPress: () => void signOut(),
          },
        ],
      );
      return;
    }
    void signOut();
  }, [pendingCount, signOut]);

  // Only spin while there's a user to load for, so a null user can never hang here.
  if (loading && user) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: "NestNotes",
          headerRight: () => (
            <Pressable
              onPress={() => void handleSync()}
              disabled={syncing}
              accessibilityRole="button"
              accessibilityLabel="Sync"
              style={styles.syncButton}
            >
              <Text style={styles.syncText}>
                {syncing ? "Syncing…" : "Sync"}
              </Text>
            </Pressable>
          ),
        }}
      />

      {collections.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyText}>
            No routes yet.{"\n"}An admin assigns routes to your account.
          </Text>
        </View>
      ) : (
        <FlatList
          data={collections}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <Pressable
              style={styles.row}
              onPress={() =>
                router.push(`/collection/${item.id}` as unknown as never)
              }
            >
              <Text style={styles.rowName}>{item.name}</Text>
              <Text style={styles.rowCount}>
                {item.box_count} box{item.box_count !== 1 ? "es" : ""}
              </Text>
            </Pressable>
          )}
        />
      )}

      <View style={styles.footer}>
        {pendingCount > 0 && (
          <Text style={styles.pendingText}>
            {pendingCount} {pendingCount === 1 ? "note" : "notes"} waiting to
            sync
          </Text>
        )}
        <View style={styles.accountRow}>
          <Text style={styles.accountText} numberOfLines={1}>
            Signed in as {user?.email}
          </Text>
          <Pressable
            style={styles.signOutButton}
            onPress={handleSignOut}
            accessibilityRole="button"
            accessibilityLabel="Sign out"
          >
            <Text style={styles.signOutText}>Sign out</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
  },
  emptyText: {
    fontSize: 16,
    color: "#666",
    textAlign: "center",
    lineHeight: 24,
  },
  list: { paddingHorizontal: 16 },
  row: {
    justifyContent: "center",
    borderBottomWidth: 1,
    borderBottomColor: "#e0e0e0",
    minHeight: 48,
    paddingVertical: 12,
  },
  rowName: { fontSize: 16, fontWeight: "600" },
  rowCount: { fontSize: 13, color: "#666", marginTop: 2 },
  footer: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: "#e0e0e0",
  },
  pendingText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#B26A00",
    marginBottom: 8,
  },
  accountRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  accountText: { flex: 1, fontSize: 13, color: "#666" },
  // ponytail: minHeight keeps the target ≥48dp under large OS font scales.
  signOutButton: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  signOutText: { fontSize: 15, fontWeight: "600", color: "#007AFF" },
  // ponytail: minHeight keeps the header target ≥44dp under large font scales.
  syncButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  syncText: { fontSize: 16, fontWeight: "600", color: "#007AFF" },
});
