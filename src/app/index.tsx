import { useUser } from "@/components/UserProvider";
import type { CollectionWithCounts } from "@/db/collections";
import { getAllCollections } from "@/db/collections";
import { pullAssignments } from "@/db/sync";
import { router, Stack, useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { useCallback, useState } from "react";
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
  const { user, signOut } = useUser();
  const [collections, setCollections] = useState<CollectionWithCounts[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const loadCollections = useCallback(() => {
    return getAllCollections(db)
      .then(setCollections)
      .finally(() => setLoading(false));
  }, [db]);

  // Reload every time the list gains focus (e.g. after a note is saved).
  useFocusEffect(
    useCallback(() => {
      void loadCollections();
    }, [loadCollections]),
  );

  const handleSync = useCallback(async () => {
    if (!user || syncing) return;
    setSyncing(true);
    try {
      await pullAssignments(db, user);
      await loadCollections();
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      Alert.alert(
        "Sync failed",
        /network|fetch|connection/i.test(message)
          ? "No connection. Your notes are safe on this phone."
          : message || "Could not sync right now.",
      );
    } finally {
      setSyncing(false);
    }
  }, [db, user, syncing, loadCollections]);

  const handleSignOut = useCallback(() => {
    // signOut clears the cache/state locally before touching the network.
    void signOut();
  }, [signOut]);

  if (loading) {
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
