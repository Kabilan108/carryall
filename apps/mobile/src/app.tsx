import { RegistryProvider } from "@effect/atom-react";
import { HankenGrotesk_400Regular } from "@expo-google-fonts/hanken-grotesk/400Regular";
import { HankenGrotesk_500Medium } from "@expo-google-fonts/hanken-grotesk/500Medium";
import { HankenGrotesk_700Bold } from "@expo-google-fonts/hanken-grotesk/700Bold";
import { useFonts } from "expo-font";
import { StatusBar, useColorScheme } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { Gallery } from "./gallery.tsx";
import { mobileApp } from "./platform.ts";
import { ShareInbox, pickFiles } from "./share-inbox.tsx";
import { useTheme } from "./theme.ts";
import { origin } from "./transfers.ts";

const app = mobileApp(origin);

export default function App() {
  const dark = useColorScheme() === "dark";
  const colors = useTheme();

  const [ready, error] = useFonts({
    HankenGrotesk_400Regular,
    HankenGrotesk_500Medium,
    HankenGrotesk_700Bold,
  });

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.page }}>
      <StatusBar barStyle={dark ? "light-content" : "dark-content"} />
      <SafeAreaProvider>
        <RegistryProvider>
          {(ready || error !== null) && (
            <>
              <Gallery app={app} onAdd={pickFiles} />
              <ShareInbox app={app} />
            </>
          )}
        </RegistryProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
