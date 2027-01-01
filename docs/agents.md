# Transfer a file with `carry`

Point `CARRYALL_URL` at the same server on both machines. If a transfer fails, run `carry status` on each to check access over Tailscale. Use `carry --help` to choose a command and `carry <command> --help` for its arguments and flags.

- To transfer a file, run `carry put data.csv` on the source machine. Pass the full `/f/...` link it prints to `carry get` on the destination.
- Folders work the same way. `carry get` unpacks the folder, or saves the `.tar.zst` with `--no-extract`. It never changes a folder that already exists. In JSON, `kind` is `folder`, and `path` is where `carry get` saved it.
- If the user shared a file by name, run `carry find data.csv` and pass the matching link to `carry get`. The match may be an older version.
- If a file upload stops, repeat the same command to resume it. Folders and stdin start over.

## Publish updates under one name

Check `carry ls --json` before picking an alias. Each alias belongs to one item across all devices and agents. Reusing it adds a version to that item without warning, even if the files are unrelated.

Choose 1 to 63 lowercase ASCII letters, digits or hyphens, starting with a letter or digit. Carryall reserves `api`, `f`, `i` and `assets`. Saved web links cannot take new versions.

Run `carry put data.csv --as readings --json`. Use `link` for these contents or `latest` for a link that follows updates. Only JSON includes the `version` number.

If the contents match the latest version, Carryall returns that version without adding one. To undo a confirmed new version, use `carry rm readings --version N`. Omitting `--version` here deletes the entire item.
