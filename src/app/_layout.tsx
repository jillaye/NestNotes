import { UserProvider, useUser } from "@/components/UserProvider";
import { migrateDbIfNeeded } from "@/db/schema";
import { Stack } from "expo-router";
import { SQLiteProvider } from "expo-sqlite";
import { StatusBar } from "expo-status-bar";

/** Screens gated by the cached user. Declaring a route here is what protects it. */
function RootNavigator() {
  const { user } = useUser();

  return (
    <Stack>
      <Stack.Protected guard={!user}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>

      <Stack.Protected guard={!!user}>
        <Stack.Screen name="index" />
        <Stack.Screen name="collection/[id]" />
        <Stack.Screen
          name="box/[id]"
          options={{
            presentation: "formSheet",
            sheetAllowedDetents: [0.5, 1],
            sheetInitialDetentIndex: 0,
            sheetGrabberVisible: true,
            headerShown: false,
          }}
        />
        <Stack.Screen
          name="box/[id]/observe"
          options={{ presentation: "card" }}
        />
        <Stack.Screen
          name="box/[id]/note"
          options={{ presentation: "card" }}
        />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <UserProvider>
      <SQLiteProvider databaseName="nestnotes.db" onInit={migrateDbIfNeeded}>
        {/* Light-only app (app.json userInterfaceStyle) — keep the bar dark-on-light. */}
        <StatusBar style="dark" />
        <RootNavigator />
      </SQLiteProvider>
    </UserProvider>
  );
}

