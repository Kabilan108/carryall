# Carryall: decisions and build plan

## Who can reach it

- **Tailscale is the lock.** Only devices your tailnet policy lets in can connect: jacurutu, sietch, your Pixel 9 and your iPad. There is no password, no sign-in page and no keys to manage.
- **One shared space.** Any device that gets in can see, open, add and delete everything. Your agents can too. "Who can open it" is gone.
- **"From" is filled in by Tailscale.** The service asks Tailscale which device is calling, so nobody types it and it can't be wrong by accident. Your fleet file supplies the readable name. A new device shows up under its Tailscale name.
- **"Added by" is a label, not security.** The command-line tool marks an upload as Agent when it runs inside an agent session. Agents on sietch run under your account, so one could claim to be you.
- **Nothing is public.** To show something to someone outside your tailnet, use PageBin.

## What you can put in

- Any file, of any type. Several at once become separate items.
- Web links and pasted text.
- Folders, from the command line only. They are packed into one archive.
- No size limit, but uploads stop when the drive has less than 100 GB free.

## Items, versions and links

- An **item** gets a random ID on its first upload. That ID never changes.
- Each **version** is identified by a SHA-256 hash of its contents. Identical contents are stored once.
- **Adding a version is always deliberate.** Use `--update koma` on the command line, or "Add as new version" on the page. `--as koma` only names something new, and fails if the name is taken. Two files that happen to be called `image.png` stay separate items.
- **Two links.** One always opens that exact version. The other always opens the newest.
- **Keep is per item.** A kept item and all of its versions stay until you delete them. You can delete a single old version by hand.
- If an item isn't kept, each version is deleted 14 days after it was added. The item goes when its last version does.

## Page

- "Kept" sits above the days as its own view. Machines are tabs, "Added by" is a menu, and machines with no files are hidden.
- The date rail works like Google Photos: a thin strip you drag, with the date floating next to your finger. It keeps the dots that show how many files each day has.
- On the phone, pulling the bottom panel up opens the file.
- The QR code is an icon next to the link. On the Sent screen it swaps with the preview, so you stay where you are.

## Stack

- TypeScript with Effect, running on Bun, with the strict lint setup from rat-stack. The phone app will be React Native and will reuse `packages/contracts` and `packages/client`.
- Rust wouldn't make transfers faster here. In my local test Bun served about 4,500 MB/s, and sietch's network port tops out near 312 MB/s.
- Agents use the command-line tool: `carry put`, `get`, `find`, `ls`, `keep`, `rm`. Every command can print JSON.
- No MCP server and no Executor app at first. Both would have to pass files through an agent's messages. Executor makes sense later for agents that have no shell.

## First build

1. **Service.** Uploads that resume, fast downloads, hash checks, items, versions, links, Keep and the 14-day cleanup.
2. **Command-line tool**, plus short instructions that teach agents to use it.
3. **The page**, for desktop, phone and iPad browsers.
4. **Search** in names, text files, PDFs and text inside images.
5. **NixOS module and Tailscale policy change**, on a branch for you to review.

### Finished when

- A 3 GB upload survives being cut off and restarted, and the hash matches.
- The same link returns the same contents after a new version is added.
- Cleanup never removes a kept item, tested with a fake clock.
- A device outside the policy is refused.
- Another website open in your browser can't add or delete files, and an uploaded web page can't act as Carryall.
- Upload and download speeds are measured, and reported as measured.

## Later

- React Native phone app with a share menu, then an iPad Shortcut. `app.md` has the notes for it. Until then both can upload through the page.
- Recording transcripts through Siren.
- **Image tags.** Each new version goes through a list of background steps, such as thumbnail and text. Tagging is one more step on that list, and old files can be run through it later.
- **Better search order.** Published results on Jev for this are mixed. I'd compare it with plain search on about 30 of your real searches first. Jev is a hosted service that reads text only, so using it sends file text to an outside company. For images, an open model such as imajev could run on sietch.
- Moving the old file service over without breaking its links, and a nightly copy of kept files to the NAS.

## What I need from you

- Create the `carryall` service in the Tailscale admin console and apply the policy change.
- Rebuild sietch.
- Run one command on jacurutu to time a real transfer. sietch isn't allowed to connect to it.
