import { useUser } from "@/components/UserProvider";
import { Stack } from "expo-router";
import { useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

type SignInState =
  | { status: "idle" }
  | { status: "submitting" }
  | { status: "failed"; message: string };

export default function SignInScreen() {
  const { signIn } = useUser();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [state, setState] = useState<SignInState>({ status: "idle" });
  // `state` only flips to submitting on the next render, so two events in one
  // frame (keyboard submit + button tap, or a double-tap) can both pass the
  // check. The ref is set synchronously and blocks the second call.
  const signInLock = useRef(false);

  const busy = state.status === "submitting";

  const handleSignIn = async () => {
    if (signInLock.current) return;
    signInLock.current = true;
    setState({ status: "submitting" });
    try {
      await signIn(email.trim(), password);
      // Success: the root layout's guard flips on `user` and swaps this screen
      // out. Keep the lock set so a stray tap during the swap cannot start a
      // second sign-in (whose failure could sign out this one's session).
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not sign in. Try again.";
      // fetch failures surface as "Network request failed" / "Failed to fetch".
      setState({
        status: "failed",
        message: /network|fetch/i.test(message)
          ? "You need a connection to sign in the first time."
          : message,
      });
      // Release the lock so the user can retry after fixing the problem.
      signInLock.current = false;
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <Stack.Screen options={{ title: "Sign in" }} />
      <View style={styles.form}>
        <Text style={styles.title}>NestNotes</Text>

        <Text style={styles.fieldLabel}>Email</Text>
        <TextInput
          style={styles.textInput}
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
          accessibilityLabel="Email"
        />

        <Text style={styles.fieldLabel}>Password</Text>
        <TextInput
          style={styles.textInput}
          value={password}
          onChangeText={setPassword}
          placeholder="Password"
          autoCapitalize="none"
          secureTextEntry
          textContentType="password"
          accessibilityLabel="Password"
          onSubmitEditing={handleSignIn}
        />

        {state.status === "failed" ? (
          <Text style={styles.error}>{state.message}</Text>
        ) : null}

        <Pressable
          style={({ pressed }) => [
            styles.button,
            pressed && styles.buttonPressed,
            busy && styles.buttonDisabled,
          ]}
          onPress={handleSignIn}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Sign in"
        >
          <Text style={styles.buttonText}>{busy ? "Signing in…" : "Sign in"}</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  form: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingBottom: 48,
  },
  title: {
    fontSize: 28,
    fontWeight: "700",
    color: "#333",
    textAlign: "center",
    marginBottom: 32,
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
  error: {
    color: "#C0392B",
    fontSize: 14,
    marginBottom: 16,
  },
  // ponytail: minHeight keeps the target ≥48dp when the OS font scale shrinks text.
  button: {
    backgroundColor: "#007AFF",
    borderRadius: 12,
    minHeight: 48,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonPressed: { backgroundColor: "#0062CC" },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: "#fff", fontSize: 17, fontWeight: "700" },
});
