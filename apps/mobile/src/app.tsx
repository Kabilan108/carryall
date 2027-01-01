import { RegistryProvider } from "@effect/atom-react";
import { HankenGrotesk_400Regular } from "@expo-google-fonts/hanken-grotesk/400Regular";
import { HankenGrotesk_500Medium } from "@expo-google-fonts/hanken-grotesk/500Medium";
import { HankenGrotesk_700Bold } from "@expo-google-fonts/hanken-grotesk/700Bold";
import { useFonts } from "expo-font";
import { StatusBar } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { useDownloads } from "./downloads.tsx";
import { Drawer } from "./drawer.tsx";
import { Gallery } from "./gallery.tsx";
import { mobileApp } from "./platform.ts";
import { Preview } from "./preview.tsx";
import { ShareInbox, pickFiles } from "./share-inbox.tsx";
import { useSystemAppearance, useTheme } from "./theme.ts";
import { origin } from "./transfers.ts";

const app = mobileApp(origin);

const Home = () => {
  const { onAction, overlay, update } = useDownloads(app);

  return (
    <>
      <Gallery app={app} onAdd={pickFiles} update={update} />
      <ShareInbox app={app} />
      <Drawer
        app={app}
        onAction={onAction}
        renderPreview={(entry) => <Preview app={app} entry={entry} />}
      />
      {overlay}
    </>
  );
};

const Root = () => {
  const colors = useTheme();
  useSystemAppearance();

  const [ready, error] = useFonts({
    HankenGrotesk_400Regular,
    HankenGrotesk_500Medium,
    HankenGrotesk_700Bold,
  });

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.page }}>
      <StatusBar barStyle={colors.light ? "dark-content" : "light-content"} />
      <SafeAreaProvider>
        {(ready || error !== null) && <Home />}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
};

export default function App() {
  return (
    <RegistryProvider>
      <Root />
    </RegistryProvider>
  );
}
