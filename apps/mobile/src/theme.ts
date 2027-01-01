import { useColorScheme } from "react-native";

export const fonts = {
  bold: "HankenGrotesk_700Bold",
  medium: "HankenGrotesk_500Medium",
  regular: "HankenGrotesk_400Regular",
};

const dark = {
  amber: "#e9b44c",
  dim: "#a4a8ad",
  ink: "#ecedee",
  line: "#303337",
  onAmber: "#1b1607",
  page: "#17181a",
  panel: "#1d1f21",
  raise: "#27292d",
  red: "#f0988a",
  well: "#2a2c30",
};

const light = {
  amber: "#e9b44c",
  dim: "#60646b",
  ink: "#17181a",
  line: "#d9dbde",
  onAmber: "#1b1607",
  page: "#fafafa",
  panel: "#ffffff",
  raise: "#e8e9eb",
  red: "#b32e25",
  well: "#edeef0",
};

export const useTheme = () => (useColorScheme() === "dark" ? dark : light);
