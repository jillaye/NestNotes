import { useUser } from "@/components/UserProvider";
import { getBoxById } from "@/db/boxes";
import { getCollectionNamesByBox } from "@/db/collections";
import { deleteObservation, getObservationsByBox } from "@/db/observations";
import { summarize, toMDY } from "@/lib/format";
import { canDelete } from "@/lib/permissions";
import { directionsUrl } from "@/lib/maps";
import type { NestBox, Observation } from "@/types";
import {
  router,
  Stack,
  useFocusEffect,
  useLocalSearchParams,
} from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

export default function BoxSheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const { user } = useUser();

  const [box, setBox] = useState<NestBox | null>(null);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [routeNames, setRouteNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  // Load box on mount (doesn't change)
  useEffect(() => {
    if (!id) return;
    getBoxById(db, id)
      .then((b) => {
        setBox(b);
        setLoading(false);
      })
      .catch(() => setLoading(false));
    getCollectionNamesByBox(db, id).then(setRouteNames);
  }, [db, id]);

  const loadObservations = useCallback(() => {
    if (!id) return;
    getObservationsByBox(db, id).then(setObservations);
  }, [db, id]);

  // Refresh observations every time the screen gains focus (e.g. after saving)
  useFocusEffect(
    useCallback(() => {
      loadObservations();
    }, [loadObservations]),
  );

  const handleNavigate = useCallback(() => {
    if (!box) return;
    const url = directionsUrl(
      box.latitude,
      box.longitude,
      Platform.OS as "ios" | "android",
    );
    Linking.openURL(url).catch(() => {
      Alert.alert("Navigation Error", "Could not open the maps app.");
    });
  }, [box]);

  const handleNewObservation = useCallback(() => {
    router.push(`/box/${id}/observe` as unknown as never);
  }, [id]);

  // Long-press a note to delete it, but only when RBAC allows this user.
  const handleDeleteObservation = useCallback(
    (item: Observation) => {
      if (!user || !canDelete(user, item)) return;
      Alert.alert(
        "Delete note",
        "Delete this note? It is removed from this phone and on your next Sync.",
        [
          { text: "Cancel", style: "cancel", isPreferred: true },
          {
            text: "Delete",
            style: "destructive",
            onPress: async () => {
              try {
                await deleteObservation(db, user, item.id);
                loadObservations();
              } catch (error: unknown) {
                Alert.alert(
                  "Delete failed",
                  error instanceof Error
                    ? error.message
                    : "Could not delete the note.",
                );
              }
            },
          },
        ],
      );
    },
    [db, user, loadObservations],
  );

  const renderObservation = useCallback(
    ({ item }: { item: Observation }) => {
      const canRemove = user ? canDelete(user, item) : false;
      const summary = summarize(item);
      const parts = [`${toMDY(item.observed_on)} · ${item.inspector}`];
      if (summary) parts.push(summary);
      if (item.notes) parts.push(item.notes);

      return (
        <Pressable
          onLongPress={() => handleDeleteObservation(item)}
          disabled={!canRemove}
          accessibilityHint={canRemove ? "Long-press to delete" : undefined}
        >
          <Text style={styles.noteLine}>{parts.join(" · ")}</Text>
        </Pressable>
      );
    },
    [user, handleDeleteObservation],
  );

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (!box) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>Box not found.</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Title rendered in content because Android sheets have no header */}
      <Stack.Screen
        options={{
          title: box.name,
        }}
      />

      <Text style={styles.title}>{box.name}</Text>

      <Text style={styles.coords}>
        {box.latitude.toFixed(6)}, {box.longitude.toFixed(6)}
      </Text>

      {routeNames.length > 0 && (
        <Text style={styles.routes}>
          {routeNames.length === 1 ? "Route" : "Routes"}:{" "}
          {routeNames.join(", ")}
        </Text>
      )}

      <View style={styles.buttons}>
        <Pressable
          style={styles.button}
          onPress={handleNewObservation}
          accessibilityLabel="New Observation"
        >
          <Text style={styles.buttonText}>New Observation</Text>
        </Pressable>

        <Pressable
          style={styles.button}
          onPress={handleNavigate}
          accessibilityLabel="Navigate to box"
        >
          <Text style={styles.buttonText}>Navigate to box</Text>
        </Pressable>
      </View>

      {observations.length > 0 && (
        <View style={styles.notesSection}>
          <Text style={styles.sectionLabel}>Notes</Text>
          <FlatList
            data={observations}
            keyExtractor={(item) => item.id}
            renderItem={renderObservation}
            nestedScrollEnabled
            style={styles.notesList}
          />
        </View>
      )}

      {observations.length === 0 && (
        <View style={styles.emptyNotes}>
          <Text style={styles.emptyText}>No notes yet.</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#fff",
  },
  errorText: { fontSize: 16, color: "#999" },
  title: {
    fontSize: 22,
    fontWeight: "700",
    marginBottom: 4,
  },
  coords: {
    fontSize: 13,
    color: "#666",
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
    marginBottom: 4,
  },
  routes: {
    fontSize: 13,
    color: "#666",
    marginBottom: 16,
  },
  notesSection: {
    flex: 1,
  },
  sectionLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#666",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  notesList: {
    flex: 1,
  },
  noteLine: {
    fontSize: 14,
    lineHeight: 20,
    color: "#333",
    marginBottom: 8,
  },
  emptyNotes: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyText: {
    fontSize: 14,
    color: "#999",
  },
  buttons: {
    flexDirection: "row",
    paddingBottom: 16,
    gap: 12,
  },
  button: {
    flex: 1,
    backgroundColor: "#007AFF",
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 6,
    alignItems: "center",
  },
  buttonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
  },
});
