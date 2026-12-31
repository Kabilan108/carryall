import type { ReactNode } from "react";
import { Component } from "react";

import { primary } from "./controls.tsx";

interface BoundaryProps {
  readonly children: ReactNode;
}

export class PageBoundary extends Component<
  BoundaryProps,
  { readonly broken: boolean }
> {
  override readonly state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  override render(): ReactNode {
    return this.state.broken ? (
      <main className="grid h-dvh place-content-center justify-items-start gap-3.5 p-6">
        <h1 className="text-lg font-semibold">Something went wrong</h1>
        <p className="text-dim -mt-3">
          Carryall couldn’t show this page. Your files are safe.
        </p>
        <button
          className={`${primary} h-10 max-[700px]:h-12`}
          onClick={() => {
            window.location.reload();
          }}
          type="button"
        >
          Reload
        </button>
      </main>
    ) : (
      this.props.children
    );
  }
}
