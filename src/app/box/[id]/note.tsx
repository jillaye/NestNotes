import Stepper from "@/components/Stepper";
import { useUser } from "@/components/UserProvider";
import { getAppState, setAppState } from "@/db/app_state";
import { getBoxById } from "@/db/boxes";
import { addObservation } from "@/db/observations";
import { BOX_CONDITIONS, parseMDY, type BoxConditionKey } from "@/lib/format";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";

type FormKind = "nest" | "box";

export default function NoteFormScreen() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind?: string }>();
  const db = useSQLiteContext();
  const { user } = useUser();

  // The note type comes from the route param, so the system back button
  // returns to the choice screen instead of being trapped on one kind.
  const formKind: FormKind = kind === "box" ? "box" : "nest";
  const isNest = formKind === "nest";

  // Form state
  const [boxName, setBoxName] = useState("");
  const [date, setDate] = useState(() => {
    const d = new Date();
    return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
  });
  const [inspector, setInspector] = useState("");
  const [notes, setNotes] = useState("");
  const [nests, setNests] = useState(0);
  const [eggs, setEggs] = useState(0);
  const [chicks, setChicks] = useState(0);
  const [cleanedOut, setCleanedOut] = useState(false);
  const [conditions, setConditions] = useState<
    Record<BoxConditionKey, boolean>
  >({
    box_not_found: false,
    box_gone_pole_present: false,
    pole_cut_down: false,
  });
  const [saving, setSaving] = useState(false);
  // `saving` state only disables the button after the next render, so two taps
  // in one frame both get through. The ref is set synchronously and blocks them.
  const saveLock = useRef(false);

  // Load box name + last inspector name
  useEffect(() => {
    if (!id) return;
    Promise.all([getBoxById(db, id), getAppState(db, "lastInspector")])
      .then(([b, lastInsp]) => {
        if (b) setBoxName(b.name);
        if (lastInsp) setInspector((cur) => (cur === "" ? lastInsp : cur));
      })
      .catch(() => {
        // Best-effort prefill; the form still works without it.
      });
  }, [db, id]);

  // Toggle one box-missing condition
  const toggleCondition = useCallback((key: BoxConditionKey) => {
    setConditions((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  // Save observation
  const handleSave = useCallback(async () => {
    if (saveLock.current) return;
    Keyboard.dismiss();
    const isoDate = parseMDY(date);
    if (!isoDate) {
      Alert.alert(
        "Invalid Date",
        "Please enter a valid date in MM/DD/YYYY format.",
      );
      return;
    }

    if (!inspector.trim()) {
      Alert.alert("Missing Inspector", "Please enter an inspector name.");
      return;
    }

    if (formKind === "box" && !BOX_CONDITIONS.some((c) => conditions[c.key])) {
      Alert.alert(
        "Missing Box Condition",
        "Select at least one box condition.",
      );
      return;
    }

    if (!id || !user) return;

    saveLock.current = true;
    setSaving(true);
    try {
      await setAppState(db, "lastInspector", inspector.trim());

      await addObservation(
        db,
        {
          nest_box_id: id,
          kind: formKind,
          observed_on: isoDate,
          inspector: inspector.trim(),
          nests: formKind === "nest" ? nests : null,
          eggs: formKind === "nest" ? eggs : null,
          chicks: formKind === "nest" ? chicks : null,
          cleaned_out: formKind === "nest" ? cleanedOut : false,
          box_not_found: formKind === "box" ? conditions.box_not_found : false,
          box_gone_pole_present:
            formKind === "box" ? conditions.box_gone_pole_present : false,
          pole_cut_down: formKind === "box" ? conditions.pole_cut_down : false,
          notes: notes.trim(),
        },
        user.id,
      );

      // Pop this form AND the choice screen to land back on the box sheet.
      router.dismissTo(`/box/${id}` as unknown as never);
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Failed to save observation.";
      Alert.alert("Save Error", message);
      // Keep form data on error, and release the lock so the user can retry.
      saveLock.current = false;
    } finally {
      // On success the lock stays set until the screen unmounts, so a stray
      // tap during the pop cannot insert a second note.
      setSaving(false);
    }
  }, [
    date,
    inspector,
    notes,
    nests,
    eggs,
    chicks,
    cleanedOut,
    conditions,
    formKind,
    id,
    db,
    user,
  ]);

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <Stack.Screen options={{ title: isNest ? "Nest Note" : "Box Note" }} />
      <View style={styles.formOuter}>
        <ScrollView
          contentContainerStyle={styles.formContent}
          keyboardShouldPersistTaps="always"
        >
          <Text style={styles.boxTitle}>{boxName}</Text>

          <Text style={styles.fieldLabel}>Date</Text>
          <TextInput
            style={styles.textInput}
            value={date}
            onChangeText={setDate}
            placeholder="MM/DD/YYYY"
            keyboardType="numbers-and-punctuation"
            accessibilityLabel="Observation date"
          />

          <Text style={styles.fieldLabel}>Inspector</Text>
          <TextInput
            style={styles.textInput}
            value={inspector}
            onChangeText={setInspector}
            placeholder="Your name"
            accessibilityLabel="Inspector name"
          />

          {isNest && (
            <>
              <Stepper
                label="Nests"
                value={nests}
                onChange={setNests}
                min={0}
              />
              <Stepper label="Eggs" value={eggs} onChange={setEggs} min={0} />
              <Stepper
                label="Chicks"
                value={chicks}
                onChange={setChicks}
                min={0}
              />
              <View style={styles.switchRow}>
                <Text style={styles.fieldLabel}>Cleaned out</Text>
                <Switch
                  value={cleanedOut}
                  onValueChange={setCleanedOut}
                  accessibilityLabel="Cleaned out"
                />
              </View>
            </>
          )}

          {!isNest && (
            <>
              <Text style={styles.fieldLabel}>Box condition</Text>
              {BOX_CONDITIONS.map((cond) => {
                const checked = conditions[cond.key];
                return (
                  <Pressable
                    key={cond.key}
                    style={styles.checkboxRow}
                    onPress={() => toggleCondition(cond.key)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked }}
                    accessibilityLabel={cond.label}
                  >
                    <View
                      style={[
                        styles.checkbox,
                        checked && styles.checkboxChecked,
                      ]}
                    >
                      {checked && <Text style={styles.checkmark}>✓</Text>}
                    </View>
                    <Text style={styles.checkboxLabel}>{cond.label}</Text>
                  </Pressable>
                );
              })}
            </>
          )}

          <Text style={styles.fieldLabel}>Notes</Text>
          <TextInput
            style={[styles.textInput, styles.notesInput]}
            value={notes}
            onChangeText={setNotes}
            placeholder="Optional notes…"
            multiline
            numberOfLines={3}
            textAlignVertical="top"
            accessibilityLabel="Notes"
          />
        </ScrollView>

        <Pressable
          style={({ pressed }) => [
            styles.saveButton,
            pressed && styles.saveButtonPressed,
            saving && styles.saveButtonDisabled,
          ]}
          onPress={handleSave}
          disabled={saving}
          accessibilityLabel="Save observation"
          accessibilityRole="button"
        >
          <Text style={styles.saveButtonText}>
            {saving ? "Saving…" : "Save"}
          </Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  formOuter: { flex: 1, paddingBottom: 24 },
  formContent: { padding: 20, paddingBottom: 40 },
  boxTitle: {
    fontSize: 20,
    fontWeight: "700",
    marginBottom: 16,
    color: "#333",
  },
  fieldLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#666",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  textInput: {
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: "#333",
    backgroundColor: "#fafafa",
    marginBottom: 16,
  },
  notesInput: { minHeight: 80 },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 48,
    marginBottom: 16,
  },
  checkboxRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
    marginBottom: 12,
    gap: 12,
  },
  checkbox: {
    width: 28,
    height: 28,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: "#007AFF",
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxChecked: {
    backgroundColor: "#007AFF",
  },
  checkmark: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
    lineHeight: 22,
  },
  checkboxLabel: {
    flex: 1,
    fontSize: 16,
    color: "#333",
  },
  saveButton: {
    backgroundColor: "#34C759",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 8,
  },
  saveButtonPressed: { backgroundColor: "#2DB14F" },
  saveButtonDisabled: { opacity: 0.6 },
  saveButtonText: { color: "#fff", fontSize: 17, fontWeight: "700" },
});
