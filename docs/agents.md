# Transfer a file with `carry`

Point `CARRYALL_URL` at the same server on both machines. If a transfer fails, run `carry status` on each to check access over Tailscale. Use `carry --help` to choose a command and `carry <command> --help` for its arguments and flags.

- To transfer a file, run `carry put data.csv` on the source machine. Pass the full `/f/...` link it prints to `carry get` on the destination.
- Folders work the same way. `carry get` unpacks the folder, or saves the `.tar.zst` with `--no-extract`. It never changes a folder that already exists. In JSON, `kind` is `folder`, and `path` is where `carry get` saved it.
- If the user shared a file by name, run `carry find data.csv` and pass the matching link to `carry get`. The match may be an older version.
- If a file upload stops, repeat the same command to resume it. Folders and stdin start over.

## Name a file

Use `--as` to name something new. Use `--update` when you'll keep replacing the same file, like a build.

- `carry put app.apk --as koma` fails if the name is taken, and says what has it.
- `carry put app.apk --update koma` adds a version, or creates `koma` if the name is free. It also takes an ID or a Carryall link, which must match an item.

Names are 1 to 63 lowercase letters, digits or hyphens, starting with a letter or digit. `api`, `f`, `i` and `assets` are reserved. A name disappears when its item expires.

With `--json`, `outcome` is `created`, `added` or `unchanged`. Use `link` for these contents or `latest` for a link that follows updates. To undo an added version, use `carry rm koma --version N`. Without `--version`, this deletes the whole item.
