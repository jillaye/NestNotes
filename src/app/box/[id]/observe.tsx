import { getBoxById } from "@/db/boxes";
import type { NestBox } from "@/types";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

type FormKind = "nest" | "box";

export default function ObserveChoiceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();

  const [box, setBox] = useState<NestBox | null>(null);
  const [loading, setLoading] = useState(true);

  // Load the box so the choice screen can name it.
  useEffect(() => {
    if (!id) return;
    getBoxById(db, id)
      .then((b) => {
        setBox(b);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [db, id]);

  // Each note type is its own route, so the system back button returns here
  // instead of skipping past this choice screen to the box sheet.
  const handleChooseForm = (kind: FormKind) => {
    router.push(`/box/${id}/note?kind=${kind}` as unknown as never);
  };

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
      <Stack.Screen options={{ title: "New Note" }} />
      <Text style={styles.boxTitle}>{box.name}</Text>
      <View style={styles.choiceContainer}>
        <Pressable
          style={styles.choiceButton}
          onPress={() => handleChooseForm("nest")}
          accessibilityLabel="Box present – Take New Note"
          accessibilityRole="button"
        >
          <Text style={styles.choiceIcon}>🪺</Text>
          <Text style={styles.choiceText}>Box present</Text>
          <Text style={styles.choiceSub}>Take New Note</Text>
        </Pressable>
        <Pressable
          style={styles.choiceButton}
          onPress={() => handleChooseForm("box")}
          accessibilityLabel="Box missing – Take New Note"
          accessibilityRole="button"
        >
          <Text style={styles.choiceIcon}>❌</Text>
          <Text style={styles.choiceText}>Box missing</Text>
          <Text style={styles.choiceSub}>Take New Note</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#fff",
  },
  errorText: { fontSize: 16, color: "#999" },
  boxTitle: {
    fontSize: 20,
    fontWeight: "700",
    marginBottom: 16,
    color: "#333",
  },
  choiceContainer: {
    flex: 1,
    justifyContent: "center",
    gap: 20,
    paddingHorizontal: 20,
  },
  choiceButton: {
    backgroundColor: "#007AFF",
    borderRadius: 16,
    paddingVertical: 28,
    alignItems: "center",
    minHeight: 120,
    justifyContent: "center",
  },
  choiceIcon: { fontSize: 36, marginBottom: 8 },
  choiceText: { color: "#fff", fontSize: 20, fontWeight: "700" },
  choiceSub: { color: "rgba(255,255,255,0.85)", fontSize: 15, marginTop: 4 },
});
