# Behavior

What the server, page and command line must do. `plan.md` says why. The prototype in `prototype/index.html` shows the page. Where this file and the prototype disagree, this file wins.

## Storage

- `CARRYALL_DATA` holds everything: `carryall.db` (SQLite, WAL), `blobs/<first two hex>/<sha256>`, `uploads/<upload id>`, `derived/<sha256>/`.
- A blob is stored once per hash. It is removed when no version points to it, together with its derived files.
- A blob appears under its final name only after its size and hash are checked and it is synced to disk. The database row is written after the rename.

## Uploads

1. `create` reserves an upload. It fails with `DriveFull` when the free space left after this upload would drop below `CARRYALL_MIN_FREE_BYTES` (default 100 GB). It also checks the target, so a name clash fails before anything is sent.
2. `PATCH /api/uploads/:id/content?offset=N` appends the raw request body. `N` must equal the bytes already stored, else 409 `OffsetMismatch`. A body that would pass the declared size is refused. When a connection drops, the bytes received so far count. One writer per upload at a time.
3. `get` returns the stored offset, also after a restart. Until the upload is finished, it checks the target again.
4. `finish` checks size, computes SHA-256, compares it with the client's when given, then checks the target once more and creates or extends the item. It returns the item, the version with these contents, and an `outcome`: `created`, `added` or `unchanged`. For `added`, `previous` says when and from where the version before it came. Calling it again after success returns the same version and outcome.
5. Uploads untouched for 24 hours are removed.

Bodies are streamed. Nothing holds a whole file in memory.

## Items

- Target `NewItem` always makes a new item, even when the name or contents already exist.
- Target `NewAlias` makes a new item with that alias. If an item already has it, the upload fails with `AliasTaken`, which includes that item. When several uploads want one free alias, the first to finish gets it.
- Target `Alias` adds a version to the item with that alias, or makes the item and sets the alias.
- Target `Item` adds a version to that item.
- Adding contents identical to an item's newest version returns that item unchanged, unless one is a folder and the other a file.
- A version says whether it is a folder. The uploader sets this, and nothing guesses it from the file name. One item can have file and folder versions. Archives from before this was recorded are files.
- Version numbers start at 1 and are never reused within an item.
- `kept: true` on an upload keeps the item. `kept: false` never un-keeps an existing item.
- Aliases in `reservedAliases` are refused.
- Links are items of kind `link`, with the URL in `url` and as the contents. Only `http` and `https`.
- `addLink` accepts an optional UUID v4 `requestId`. While the item exists, repeating that ID with the same normalized URL returns the current item unchanged. A different URL gets `Refused`. A new ID or no ID creates a separate item.
- The item list is newest first by `updatedAt`. `revision` goes up on every visible change, including finished background work. `list?since=<current revision>` returns `items: null`.

## Cleanup

- A version expires 14 days after it was added, unless the item is kept.
- Keeping an item clears `expiresAt` on all its versions. Un-keeping sets every version to 14 days from now, so nothing vanishes the moment the switch is turned off.
- Cleanup runs at startup and hourly, using Effect's `Clock`. An item goes with its last version.
- Deleting a version by hand deletes the item when it was the last one.

## Downloads

- `/f/<16 or more hex>/<any name>` serves a blob while a live version uses it. It supports `HEAD`, single ranges, `If-Range` and `ETag`. The response is immutable.
- `/<alias>/latest` serves the newest version directly, without a redirect, uncached.
- `/i/<item id>/latest` does the same for every item, with or without an alias.
- Every download carries `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'; frame-ancestors 'none'` with only what inline images, media and PDFs need (audio and video also need `allow-same-origin` to play), and `Cross-Origin-Resource-Policy: same-origin`.
- Images, audio, video, PDF and plain text may open inline, but never a type ending in `+xml`, such as SVG. Everything else is an attachment.
- A folder downloads as its `.tar.zst` archive. Only `carry get` unpacks it.

## Who is calling

- The caller's address is the socket address. When the socket is loopback and `X-Forwarded-For` is present, it is the last address in that header, because Tailscale's proxy sits there.
- The server asks Tailscale's local API (`/localapi/v0/whois?addr=<ip>:1` on `/var/run/tailscale/tailscaled.sock`) for the device, and caches answers for five minutes. A loopback caller without the header is this machine, `CARRYALL_SELF`.
- `CARRYALL_DEVICE_NAMES` is a JSON object from Tailscale name to readable name. Unlisted devices use their Tailscale name.
- `CARRYALL_DEVICE_KINDS` is a JSON object from Tailscale name to `desktop`, `laptop`, `phone`, `server` or `tablet`. It picks the icon on the page. Unlisted devices get a plain one.
- An address Tailscale doesn't know is refused with 403 on every route.
- `addedBy` comes from the client and is only a label.

## Browser safety

- Every request that changes something needs the `x-carryall` header and must not have `Sec-Fetch-Site: cross-site` or `same-site`. There are no CORS headers.
- `Host` must be in `CARRYALL_HOSTS`. This stops DNS rebinding.
- Files, thumbnails and page pictures are refused when a browser asks for them as a script, style or worker.
- Uploaded names, types, URLs and text are untrusted everywhere.

## Search

- Every word of `q` must match, by prefix, somewhere in the file's text (text files, PDFs, text in images), or all of them in its name. Results are newest first, one hit per item, using its newest version that matches.
- Matches say where: `page` for PDFs, and `box` (fractions of the page or image, 0 to 1) for PDFs and images. A PDF has a match for each page with any of the words, starting with the page that has the most of them.
- `/api/items/<id>/versions/<number>/text?q=` returns a text file around its first match, 100,000 characters each way, so a client never looks for the match itself.
- A background worker processes each new blob once: thumbnail, page count, text. Failure marks the step and never affects the file. Tools run as child processes with a time limit. Work left over from a restart continues.
- Limits: text files up to 5 MB, text from the first 200 pages of a PDF, images up to 60 megapixels.
- Steps are a list, so another one such as tagging can be added later and run over old files. Do not build tagging now.

## Page

- Nothing is selected until the user picks a file. Picking it again, Escape, Close or clicking an empty part of the page clears it. Clicking another file shows that one instead.
- A wide window shows a picked file in a panel over the right of the list. Opening or closing it never moves the list. A phone shows it in a drawer: pull it up for details, down to put it away.
- Wide windows switch between gallery and list, and remember the choice in that browser.
- Folders show as folders, without `.tar.zst`. Downloading one from the page still gives the archive.
- Opening a search result goes to the match and marks it, in text files as well as images and PDFs. A long text file shows only the part around the match.

- Folders, and archives such as zip and tar files, show what is in them. Folders inside open in place, one by one or all at once. The list keeps its height and scrolls inside. A list of ten or more starts with the first seven and "Show all". Files in the list can't be opened or downloaded on their own. An archive that can't be read keeps its icon.
- `/api/items/<id>/versions/<number>/contents` has the list, each level before the ones inside it, up to 5,000 entries. `items` counts what is directly in a folder, and `total` what is at the top. An archive holding one folder lists what is in that folder.
- CSV and TSV files show as a table and Markdown files show formatted, in the details and when opened. Opened files can switch to the plain text. Headings and cells stay on one line unless they are long, and the headings stay in view. A search result in one still opens as text, at the match. A table shows up to 1,000 rows, and one with more than 50,000 cells opens as text. Markdown never loads pictures or runs HTML from the file.
- A wide window opens a file in a pop-up over the page. A phone uses the whole screen. A file without a preview doesn't open. Opened text has a button that copies what is shown.
- Recordings and videos say how long they are.

## Command line

`carry --help` lists commands. `carry <command> --help` lists arguments and flags. `carry --version` and `carry status` print the version, commit and commit date of the installed CLI and the running server. Builds outside Nix print only the version. `CARRYALL_URL` sets the server origin.

- Runs marked by `AI_AGENT`, `CLAUDECODE`, `CODEX_THREAD_ID`, `T3CODE_THREAD_ID` or `CARRYALL_AGENT=1` upload as `agent`. Anything else is `you`.
- `put` always makes a new item. `put --as koma` also names it, and fails if the name is taken, saying what has it.
- `put --update koma` adds a version to `koma`, or creates it when the name is free, because names disappear with their items. It also takes an ID or a Carryall link, and fails if that matches nothing. A value written like an ID is never used as a new name.
- `--as` and `--update` can't be combined or used with web links.
- `put` prints the file name, size and file link, and the latest link when the item has an alias. With `--update` it then says whether it created the item, added a version or changed nothing. `put --json` has this as `outcome` and `previous`, and the version number as `version`.
- Repeating the same `put` can resume an unchanged file while the server still has the upload. If the upload had already finished, `--as` returns the item it made. Folders and stdin start over. A folder is sent as `<name>.tar.zst` and recorded as a folder.
- `get` checks the hash of a temporary file beside the target before saving it. It replaces an existing file only with `--force`.
- `get` unpacks a folder, or saves the archive with `--no-extract`. The folder takes the file name without `.tar.zst`. `--to` names an existing folder to put it in, or a path that doesn't exist yet.
- `get` never merges a folder into something that exists or replaces it, even with `--force`.
- `get` checks the archive's hash, unpacks it in a temporary folder beside the target, then moves it into place. The archive must hold exactly one folder. Nothing in it can write outside the temporary folder. Symlinks come back as they were, including ones that point elsewhere. Permissions come back without setuid and setgid bits, less the umask. Owners don't.
- When a link fits both a folder and a separately uploaded copy of its archive, `get` asks for an ID or `--version` instead of choosing.
- `find` returns the newest matching version of each item. `ls --from` filters by the device that sent the latest version.
- `rm` with an ID, alias or latest link deletes the entire item. A file link or `--version` selects one version. If several items or versions match, `rm` refuses to delete any of them.
- Results go to stdout. Progress and errors go to stderr. Failures exit nonzero. In JSON, `kind` is `folder` for a folder version, and `get` adds the saved `path`. With `--json`, the CLI suppresses progress and writes errors as `{"error":{"code":"…","message":"…"}}`.

## Android

The [Android app](app.md) uses the same items, versions, search and expiry rules. Sharing opens a confirmation sheet. A name collision requires an explicit choice to add a version. The app saves the selected version after checking its size and SHA-256.

Black is the default. On Android 12 and later, Material You uses system colors and follows light and dark mode. Files without a preview open directly to their details.

## Not in this build

iPad Shortcut, recording transcripts, tagging, ranking models, MCP, Executor, moving the old file service, NAS copy, app icons from APKs.
