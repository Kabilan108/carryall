import { Easing, SlideInDown } from "react-native-reanimated";

export const drawerCurve = Easing.bezier(0.32, 0.72, 0, 1);

export const rise = SlideInDown.duration(300).easing(drawerCurve);
