import { Carryall } from "@carryall/client/api";
import type { LocalFile, Platform } from "@carryall/client/state/platform";
import { CopyFailed } from "@carryall/client/state/platform";
import type { SendRange } from "@carryall/client/uploader";
import { TransferFailed } from "@carryall/client/uploader";
import { writeHeader } from "@carryall/contracts/routes";
import { DateTime, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

const sendRange =
  (file: Blob): SendRange =>
  ({ end, onProgress, path, start }) =>
    Effect.callback((resume) => {
      const request = new XMLHttpRequest();
      request.open("PATCH", path);
      request.setRequestHeader(writeHeader, "1");

      request.upload.addEventListener("progress", ({ loaded }) => {
        onProgress(loaded);
      });

      request.addEventListener("load", () => {
        resume(
          request.status < 300
            ? Effect.void
            : Effect.fail(
                new TransferFailed({
                  cause: request.responseText,
                  status: request.status,
                })
              )
        );
      });

      request.addEventListener("error", () => {
        resume(Effect.fail(new TransferFailed({ cause: "network" })));
      });

      request.send(file.slice(start, end));

      return Effect.sync(() => {
        request.abort();
      });
    });

export const localFile = (file: File): LocalFile => ({
  fileName: file.name,
  mediaType: file.type || "application/octet-stream",
  send: sendRange(file),
  size: file.size,
});

const copyBySelection = (text: string): boolean => {
  const field = document.createElement("textarea");
  const focused = document.activeElement;
  field.value = text;
  field.readOnly = true;
  field.style.position = "fixed";
  field.style.opacity = "0";
  (document.querySelector("dialog[open]") ?? document.body).append(field);
  field.select();
  const copied = document.execCommand("copy"); // oxlint-disable-line typescript/no-deprecated -- the only way to copy on plain http, where navigator.clipboard is missing
  field.remove();

  if (focused instanceof HTMLElement) {
    focused.focus({ preventScroll: true });
  }

  return copied;
};

const copy = (text: string): Effect.Effect<void, CopyFailed> =>
  window.isSecureContext
    ? Effect.tryPromise({
        catch: (cause) => new CopyFailed({ cause }),
        try: () => navigator.clipboard.writeText(text),
      })
    : Effect.suspend(() =>
        copyBySelection(text)
          ? Effect.void
          : Effect.fail(new CopyFailed({ cause: "refused" }))
      );

export const browserPlatform = (): Platform => {
  const { origin } = window.location;

  return {
    active: document.visibilityState === "visible",
    copy,
    layer: Carryall.layer(origin).pipe(
      Layer.provideMerge(FetchHttpClient.layer)
    ),
    origin,
    place: {
      locale: "en-GB",
      zone: DateTime.zoneMakeLocal(),
    },
    textFile: (fileName, text) =>
      localFile(new File([text], fileName, { type: "text/plain" })),
  };
};
