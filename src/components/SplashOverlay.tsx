import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState } from "react";
import { Animated, Image, StyleSheet } from "react-native";

// Same blue as the logo's circle, so the circle blends into the background and
// only its black outline + white box show. The white wordmark reads on top.
export const SPLASH_BACKGROUND = "#4B8DD7";

// ponytail: fixed minimum so the brand splash is actually seen even when DB
// init is instant (a one-frame splash just flickers). Ceiling: adds up to
// MIN_SHOW_MS to cold start — drop it once real boot work dominates.
const MIN_SHOW_MS = 500;

/**
 * Branded splash drawn over the app until `visible` flips false, then faded out.
 * The native splash plugin accepts only one image, and Expo Go ignores it
 * entirely — this overlay gives the same icon + wordmark on every runtime.
 */
export default function SplashOverlay({ visible }: { visible: boolean }) {
  // useState (not useRef) — the React Compiler lint forbids ref reads in render.
  const [opacity] = useState(() => new Animated.Value(1));
  const [gone, setGone] = useState(false);
  const [minElapsed, setMinElapsed] = useState(false);

  // Our first frame is on screen — drop the native splash so there is no gap.
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setMinElapsed(true), MIN_SHOW_MS);
    return () => clearTimeout(timer);
  }, []);

  const shouldHide = !visible && minElapsed;

  useEffect(() => {
    if (!shouldHide) return;
    Animated.timing(opacity, {
      toValue: 0,
      duration: 250,
      useNativeDriver: true,
    }).start(() => setGone(true));
  }, [shouldHide, opacity]);

  if (gone) return null;

  return (
    <Animated.View
      style={[styles.overlay, { opacity }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Image
        source={require("../../assets/images/big icon box blue white black.png")}
        style={styles.icon}
      />
      <Image
        source={require("../../assets/images/nestnotes text white.png")}
        style={styles.wordmark}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 1,
    backgroundColor: SPLASH_BACKGROUND,
    alignItems: "center",
    justifyContent: "center",
    gap: 28,
  },
  icon: {
    width: 200,
    height: 200,
    resizeMode: "contain",
  },
  // Source is 740x182 (~4.07:1) — keep the same ratio so the glyphs don't warp.
  wordmark: {
    width: 244,
    height: 60,
    resizeMode: "contain",
  },
});
