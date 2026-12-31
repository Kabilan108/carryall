import "./styles.css";
import { createApp } from "@carryall/client/state/app";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { Page } from "./page.tsx";
import { browserPlatform } from "./platform.ts";
import { forgetSearchScreens } from "./route.ts";

const root = document.querySelector("#root");

if (root) {
  forgetSearchScreens();

  createRoot(root).render(
    <StrictMode>
      <Page app={createApp(browserPlatform())} />
    </StrictMode>
  );
}
