import { Database } from "bun:sqlite";

import { Carryall } from "@carryall/client/api";
import { Alias, Sha256 } from "@carryall/contracts/domain";
import type {
  ItemId,
  ItemKind,
  UploadId,
  UploadTarget,
} from "@carryall/contracts/domain";
import { Refused } from "@carryall/contracts/errors";
import { uploadContentPath } from "@carryall/contracts/routes";
import { BunServices } from "@effect/platform-bun";
import {
  Clock,
  ConfigProvider,
  Context,
  Effect,
  FileSystem,
  Layer,
} from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpServer,
} from "effect/http";
import { TestClock } from "effect/testing";

import { Tailscale } from "../src/callers.ts";
import { Target } from "../src/items.ts";
import { Server } from "../src/server.ts";
import { Settings } from "../src/settings.ts";

export const phoneAddress = "100.64.0.7";

const devices: ReadonlyMap<string, string> = new Map([
  [phoneAddress, "pixel-9"],
  ["100.64.0.8", "ipad"],
]);

const FakeTailscale = Layer.succeed(Tailscale, {
  deviceAt: (address) => {
    const name = devices.get(address);

    return name === undefined
      ? new Refused({ reason: "Unknown device." })
      : Effect.succeed(name);
  },
});

export const TestPlatform = Layer.mergeAll(
  BunServices.layer,
  FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.RequestInit, {
        keepalive: false,
        redirect: "manual",
      })
    )
  )
);

export const settingsFor = (
  data: string,
  env: Readonly<Record<string, string>> = {}
) => {
  const parsed = Settings.layer.pipe(
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: {
            CARRYALL_DATA: data,
            CARRYALL_DEVICE_KINDS: '{"pixel-9":"phone"}',
            CARRYALL_DEVICE_NAMES: '{"pixel-9":"Pixel 9"}',
            CARRYALL_MIN_FREE_BYTES: "0",
            CARRYALL_SELF: "sietch",
            ...env,
          },
        })
      )
    )
  );

  return Layer.effect(
    Settings,
    Settings.pipe(Effect.map((values) => ({ ...values, port: 0 })))
  ).pipe(Layer.provide(parsed));
};

export const startServer = Effect.fnUntraced(function* startServer(
  data: string,
  env?: Readonly<Record<string, string>>
) {
  const context = yield* Layer.build(
    Server.pipe(Layer.provide([settingsFor(data, env), FakeTailscale]))
  );

  const url = HttpServer.formatAddress(
    Context.get(context, HttpServer.HttpServer).address
  );

  const api = yield* Carryall.pipe(Effect.provide(Carryall.layer(url)));

  return { api, url };
});

export type TestServer = Effect.Success<ReturnType<typeof startServer>>;

export const request = Effect.fnUntraced(function* request(
  server: TestServer,
  method: "GET" | "HEAD" | "PATCH" | "POST" | "DELETE",
  path: string,
  options: {
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: Uint8Array;
  } = {}
) {
  const outgoing = HttpClientRequest.make(method)(`${server.url}${path}`).pipe(
    HttpClientRequest.setHeaders(options.headers ?? {}),
    options.body === undefined
      ? (unchanged) => unchanged
      : HttpClientRequest.bodyUint8Array(options.body)
  );

  const response = yield* HttpClient.execute(outgoing);

  return {
    body: yield* response.text,
    headers: response.headers,
    status: response.status,
  };
});

export const bytes = (contents: string | Uint8Array): Uint8Array =>
  contents instanceof Uint8Array
    ? contents
    : new TextEncoder().encode(contents);

export const sendContent = (
  server: TestServer,
  id: UploadId,
  offset: number,
  body: Uint8Array
) =>
  request(server, "PATCH", uploadContentPath(id, offset), {
    body,
    headers: { "x-carryall": "1" },
  });

interface TestFile {
  readonly contents: string | Uint8Array;
  readonly fileName?: string;
  readonly mediaType?: string;
  readonly kind?: ItemKind;
  readonly folder?: boolean;
  readonly target?: UploadTarget;
  readonly kept?: boolean;
}

export const newItem = Target.cases.NewItem.make({});

export const alias = (name: string) =>
  Target.cases.Alias.make({ alias: Alias.make(name) });

export const newAlias = (name: string) =>
  Target.cases.NewAlias.make({ alias: Alias.make(name) });

export const createUpload = (server: TestServer, file: TestFile) =>
  server.api.uploads.create({
    payload: {
      addedBy: "you",
      fileName: file.fileName ?? "note.txt",
      folder: file.folder ?? false,
      kept: file.kept ?? false,
      kind: file.kind ?? "file",
      mediaType: file.mediaType ?? "text/plain",
      size: bytes(file.contents).length,
      target: file.target ?? newItem,
    },
  });

export const upload = Effect.fnUntraced(function* upload(
  server: TestServer,
  file: TestFile
) {
  const { id } = yield* createUpload(server, file);
  yield* sendContent(server, id, 0, bytes(file.contents));

  return yield* server.api.uploads.finish({
    params: { id },
    payload: { sha256: null },
  });
});

export const put = (server: TestServer, file: TestFile) =>
  upload(server, file).pipe(Effect.map(({ item }) => item));

export const openRequest = Effect.fnUntraced(function* openRequest(
  server: TestServer,
  id: UploadId,
  offset: number,
  declared: number,
  body: Uint8Array
) {
  const { host, hostname, port } = new URL(server.url);

  const socket = yield* Effect.promise(() =>
    Bun.connect({
      hostname,
      port: Number(port),
      socket: {
        data: (connection) => {
          connection.ref();
        },
      },
    })
  );

  const head = [
    `PATCH ${uploadContentPath(id, offset)} HTTP/1.1`,
    `Host: ${host}`,
    "x-carryall: 1",
    `Content-Length: ${declared}`,
    "",
    "",
  ];

  socket.write(head.join("\r\n"));
  socket.write(body);
  socket.flush();

  return socket;
});

export const eventually = <A, E, R>(
  check: Effect.Effect<A, E, R>,
  accept: (value: A) => boolean
): Effect.Effect<A, E, R> =>
  check.pipe(
    Effect.filterOrElse(accept, () =>
      Effect.promise(() => Bun.sleep(5)).pipe(
        Effect.andThen(Effect.suspend(() => eventually(check, accept)))
      )
    )
  );

export const settled = (server: TestServer, id: ItemId) =>
  eventually(server.api.items.get({ params: { id } }), ({ versions }) =>
    versions.every(({ thumbnail }) => thumbnail !== "pending")
  );

export const afterHours = <A, E, R>(
  check: Effect.Effect<A, E, R>,
  accept: (value: A) => boolean
) => eventually(TestClock.adjust("1 hour").pipe(Effect.andThen(check)), accept);

const memoryFolder = "/dev/shm";

export const temporaryFolder = Effect.gen(function* temporaryFolder() {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.makeTempDirectoryScoped(
    (yield* fs.exists(memoryFolder)) ? { directory: memoryFolder } : {}
  );
});

export const filesIn = (folder: string) =>
  FileSystem.FileSystem.use((fs) =>
    fs.readDirectory(folder, { recursive: true })
  );

export const sha256 = (text: string) =>
  Sha256.make(new Bun.CryptoHasher("sha256").update(text).digest("hex"));

export const inDatabase = <A>(folder: string, use: (database: Database) => A) =>
  Effect.acquireUseRelease(
    Effect.sync(() => new Database(`${folder}/carryall.db`)),
    (database) => Effect.sync(() => use(database)),
    (database) =>
      Effect.sync(() => {
        database.close();
      })
  );

export const untilTouched = Effect.fnUntraced(function* untilTouched(
  folder: string,
  id: UploadId
) {
  const now = yield* Clock.currentTimeMillis;

  yield* eventually(
    inDatabase(folder, (database) =>
      database
        .query("SELECT 1 FROM uploads WHERE id = ? AND touchedAt = ?")
        .get(id, now)
    ),
    (row) => row !== null
  );
});
