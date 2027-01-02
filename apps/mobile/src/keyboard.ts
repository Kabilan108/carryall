import { useEffect, useState } from "react";
import { Keyboard } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export const useBottomInset = (): number => {
  const { bottom } = useSafeAreaInsets();
  const [typing, setTyping] = useState(() => Keyboard.isVisible());

  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => {
      setTyping(true);
    });

    const hidden = Keyboard.addListener("keyboardDidHide", () => {
      setTyping(false);
    });

    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  return typing ? 0 : bottom;
};
