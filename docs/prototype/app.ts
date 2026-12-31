import { art, chat, svg, wave, wiring, icon, sys } from "./art";

type Sender = "Agent" | "You";

interface Version { n: number; when: string; day: number; hash: string }
interface Item {
  id: string; name: string; size: string; from: string; by: Sender; day: number; when: string;
  detail: string; kind: string; hash: string; latest?: string; versions?: Version[]; kept: boolean;
  inside?: string; where?: string; open?: string;
}

const MACHINES = ["jacurutu", "sietch", "tleilax", "Pixel 9", "iPad"];
const TODAY = new Date(2026, 11, 24);
const DAYS = 14;

const make = (id: string, name: string, size: string, from: string, by: Sender, day: number, when: string, detail: string, kind: string, hash: string, more: Partial<Item> = {}): Item =>
  ({ id, name, size, from, by, day, when, detail, kind, hash, kept: false, ...more });

const items: Item[] = [
  make("koma", "koma-release.apk", "48.2 MB", "sietch", "Agent", 0, "4 min ago", "Version 7", "Android app", "9f2c41ab", {
    latest: "koma/latest",
    versions: [
      { n: 7, when: "4 min ago", day: 0, hash: "9f2c41ab" }, { n: 6, when: "Yesterday", day: 1, hash: "51ce07d2" },
      { n: 5, when: "3 days ago", day: 3, hash: "e80b3f96" }, { n: 4, when: "5 days ago", day: 5, hash: "27aa9c14" },
      { n: 3, when: "8 days ago", day: 8, hash: "b46d10fe" }, { n: 2, when: "11 days ago", day: 11, hash: "0c93e7a5" },
      { n: 1, when: "12 days ago", day: 12, hash: "d5f1826b" },
    ],
  }),
  make("dark", "home-screen-dark.png", "820 KB", "sietch", "Agent", 0, "22 min ago", "Image", "Image", "a17e5c30", { inside: "Library", where: "Text in image", open: "Open image" }),
  make("light", "home-screen-light.png", "790 KB", "sietch", "Agent", 0, "22 min ago", "Image", "Image", "6be2f048", { inside: "Library", where: "Text in image", open: "Open image" }),
  make("notes", "review-notes.md", "6 KB", "sietch", "Agent", 0, "1 h ago", "Three things to fix before the release", "Text", "c20d94b7", { inside: "Three things to fix before the release", where: "Line 1", open: "Open file" }),
  make("hark", "hark-1.9.0.apk", "31.7 MB", "sietch", "Agent", 1, "Yesterday", "Version 3", "Android app", "f39a61c8", { latest: "hark/latest", versions: [{ n: 3, when: "Yesterday", day: 1, hash: "f39a61c8" }, { n: 2, when: "7 days ago", day: 7, hash: "80d4be17" }] }),
  make("chat", "Screenshot_20261223.png", "1.4 MB", "Pixel 9", "You", 1, "Yesterday", "Image", "Image", "3b7e90c2", { inside: "Gateway timeout on /v1/messages", where: "Text in image", open: "Open image" }),
  make("lease", "lease-renewal.pdf", "2.2 MB", "iPad", "You", 1, "Yesterday", "9 pages", "PDF", "14fd8a6e", { inside: "Lease renewal", where: "Page 1", open: "Open page 1" }),
  make("bench", "bench-results.tar.zst", "2.1 GB", "jacurutu", "You", 2, "2 days ago", "Archive", "Archive", "7ac05e91", { kept: true }),
  make("latency", "latency-by-region.png", "310 KB", "sietch", "Agent", 2, "2 days ago", "Line chart", "Image", "e2561b0d"),
  make("wiring", "wiring-diagram.pdf", "6.8 MB", "jacurutu", "You", 3, "3 days ago", "4 pages", "PDF", "98c3d7f4", { inside: "relay timeout set to 30 s", where: "Page 4", open: "Open page 4" }),
  make("standup", "standup-recording.m4a", "18 MB", "Pixel 9", "You", 4, "4 days ago", "12:40", "Recording", "5d10ae38", { inside: "the timeout is what's killing the retries", where: "Said at 4:12", open: "Play from 4:12" }),
  make("demo", "demo-take-2.mp4", "412 MB", "sietch", "Agent", 5, "5 days ago", "3:12", "Video", "b8f7249a"),
  make("web", "ratstack.sh/systems/specification", "Link", "Pixel 9", "You", 6, "6 days ago", "Web page", "Web page", "20e6c5d1", { inside: "Specification", where: "Page title", open: "Open page" }),
  make("board", "IMG_4410.jpg", "4.1 MB", "Pixel 9", "You", 8, "8 days ago", "Photo", "Image", "cd91037b"),
  make("keyboard", "keyboard-case-v3.stl", "9.6 MB", "jacurutu", "You", 9, "9 days ago", "3D model", "3D model", "4fa82e60"),
  make("case", "keyboard-case-v1.stl", "8.9 MB", "jacurutu", "You", 45, "9 November", "3D model", "3D model", "81be0f5c", { kept: true }),
];

const iso = make("iso", "nixos-sietch.iso", "3.4 GB", "jacurutu", "You", 0, "Just now", "Disk image", "Disk image", "ab60f3d9");
const shared = make("shared", "Screenshot_20261224.png", "1.2 MB", "Pixel 9", "You", 0, "Just now", "Image", "Image", "d8126b3e", { inside: "Gateway timeout on /v1/messages", where: "Text in image", open: "Open image" });

const state = {
  desk: "home", phone: "home", 
  day: 0, match: "", allVersions: false, qr: false, progress: 0, uploading: true, sending: false, phoneQr: false,
};

interface View { query: string; from: string; by: string; kept: boolean; sel: string; ver: number }
const fresh = (): View => ({ query: "", from: "All", by: "Anyone", kept: false, sel: "koma", ver: 7 });
const views: Record<"desk" | "phone", View> = { desk: fresh(), phone: fresh() };
let my = views.desk;

const $ = <T extends HTMLElement = HTMLElement>(s: string): T => document.querySelector<T>(s)!;
const $$ = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)];
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const dateOf = (day: number, offset = 0): Date => new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() - day + offset);
const long = (d: Date): string => d.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
const railName = (day: number): string => day >= DAYS ? dateOf(day).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : day === 0 ? "Today" : day === 1 ? "Yesterday" : dateOf(day).toLocaleDateString("en-GB", { weekday: "short", day: "numeric" });
const dayName = (day: number): string => day === 0 ? "Today" : day === 1 ? "Yesterday" : dateOf(day).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const left = (day: number): string => { const n = DAYS - day; return n === 1 ? "1 day" : `${n} days`; };
const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? "" : "s"}`;
const find = (id: string): Item => items.find((i) => i.id === id) ?? items[0];
const picture = (id: string): string => id === "case" ? art.keyboard("100%" as never, "100%" as never) : id === "shared" ? art.chat("100%" as never, "100%" as never) : art[id]("100%" as never, "100%" as never);
const crop = (box: string, inner: string): string => svg("100%" as never, "100%" as never, box, inner);
const matchPicture = (i: Item): string =>
  i.id === "chat" || i.id === "shared" ? crop("4 354 300 158", chat(true))
  : i.id === "wiring" ? crop("300 166 178 88", wiring(true))
  : i.id === "standup" ? `<div class="wave">${crop("0 0 360 90", wave(360, 90, 64, 0.332))}<b>4:12</b></div>`
  : picture(i.id);

const person = '<svg viewBox="0 0 16 16" class="who" aria-hidden="true"><circle cx="8" cy="5" r="2.7"/><path d="M2.8 14c0-3.300 2.200-4.800 5.200-4.800s5.200 1.500 5.200 4.800"/></svg>';
const robot = '<svg viewBox="0 0 16 16" class="who" aria-hidden="true"><rect x="2.500" y="5" width="11" height="8" rx="2"/><path d="M8 5V2.200M6 8.500v1.200M10 8.500v1.200"/></svg>';
const sender = (by: Sender): string => `<span class="by">${by === "Agent" ? robot : person}${by}</span>`;
const origin = (i: Item): string => `<span class="origin"><span>${i.from}</span>${sender(i.by)}</span>`;
const mark = (s: string): string => {
  const q = my.query.trim(), at = s.toLowerCase().indexOf(q.toLowerCase());
  return `<span>${!q || at < 0 ? esc(s) : `${esc(s.slice(0, at))}<mark>${esc(s.slice(at, at + q.length))}</mark>${esc(s.slice(at + q.length))}`}</span>`;
};
const short = (name: string, max: number): string => name.length <= max ? name : `${name.slice(0, max - 9)}…${name.slice(-8)}`;
const glyph = (k: keyof typeof icon): string => icon[k]("currentColor");
const act = (name: string, value = ""): string => `data-act="${name}" data-v="${value}"`;

const passes = (i: Item): boolean =>
  (my.from === "All" || i.from === my.from) && (my.by === "Anyone" || (my.by === "Agents") === (i.by === "Agent")) && (!my.kept || i.kept);
const hits = (i: Item): boolean => {
  const q = my.query.trim().toLowerCase();
  return !q || i.name.toLowerCase().includes(q) || !!i.inside?.toLowerCase().includes(q);
};
const visible = (search: boolean): Item[] => items.filter((i) => passes(i) && (search ? hits(i) : my.kept || i.day < DAYS));
const groups = (list: Item[]): [number, Item[]][] => [...new Set(list.map((i) => i.day))].sort((a, b) => a - b).map((d) => [d, list.filter((i) => i.day === d)]);
const activeVersion = (i: Item): Version | undefined => i.versions?.find((v) => v.n === my.ver) ?? i.versions?.[0];
const deletion = (i: Item): string => {
  if (i.kept) return i.versions ? "All versions stay until you delete them" : "Stays until you delete it";
  const v = activeVersion(i), day = v?.day ?? i.day;
  return `${v ? `Version ${v.n} deletes` : "Deletes"} on ${long(dateOf(day, DAYS))}, in ${left(day)}`;
};
const linkOf = (i: Item): string => `carryall/f/${activeVersion(i)?.hash ?? i.hash}`;

const toggle = (i: Item): string => `<button class="keep" role="switch" aria-checked="${i.kept}" ${act("keep", i.id)}><span><b>Keep</b><small>${deletion(i)}</small></span><i></i></button>`;
const qrIcon = (on: boolean): string => `<button class="ico qrb" aria-label="QR code" title="QR code" aria-pressed="${on}" ${act("qr")}>${glyph("qr")}</button>`;
const qrBox = (): string => `<div class="qrbox">${code()}<p>Scan with another of your devices to open this link.</p></div>`;
const links = (i: Item, open: boolean): string => {
  const row = (label: string, link: string): string => `<button class="link" ${act("copy", link)}><span><small>${label}</small><b>${link}</b></span>${glyph("copy")}</button>`;
  const v = activeVersion(i);
  return `<div class="links"><div class="lrow">${row(v ? `Always version ${v.n}` : "Link", linkOf(i))}${qrIcon(open)}</div>${i.latest ? row("Always the newest version", `carryall/${i.latest}`) : ""}</div>${open ? qrBox() : ""}`;
};
const code = (): string => {
  let cells = "";
  const eye = (x: number, y: number): string => `<path d="M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5zM${x + 2} ${y + 2}h3v3h-3z" fill-rule="evenodd"/>`;
  for (let y = 0; y < 25; y++) for (let x = 0; x < 25; x++) {
    if ((x < 8 && y < 8) || (x > 16 && y < 8) || (x < 8 && y > 16)) continue;
    if ((x * 7 + y * 13 + ((x * y) % 5) * 3 + ((x ^ y) % 7)) % 5 < 2) cells += `M${x} ${y}h1v1h-1z`;
  }
  return `<svg viewBox="-2 -2 29 29" class="qr" role="img" aria-label="Sample QR code"><path d="M-2-2h29v29h-29z" fill="#fff"/><path d="${cells}"/>${eye(0, 0)}${eye(18, 0)}${eye(0, 18)}</svg>`;
};

const chips = (search: boolean): string => {
  const count = (m: string): number => items.filter((i) => (m === "All" || i.from === m) && (search ? hits(i) : my.kept ? i.kept : i.day < DAYS)).length;
  return ["All", ...MACHINES].filter((m) => m === "All" || m === my.from || count(m) > 0).map((m) => `<button aria-pressed="${my.from === m}" ${act("from", m)}>${m === "All" ? "All machines" : m} <span>${count(m)}</span></button>`).join("");
};

const upload = (): string => {
  if (!state.uploading) return "";
  const p = state.progress, gb = (3.4 * p / 100).toFixed(1), s = Math.max(1, Math.ceil((100 - p) / 100 * 16));
  return `<section class="upload" aria-label="Uploading"><div class="thumb">${picture("iso").replace(/stroke-dasharray="[^"]+"/, `stroke-dasharray="${(263.9 * p / 100).toFixed(1)} 263.9"`)}</div>
    <div class="uname"><b>nixos-sietch.iso</b><small>Uploading from jacurutu</small></div><div class="bar"><i style="width:${p}%"></i></div>
    <span class="num">${gb} of 3.4 GB</span><span class="num">214 MB/s</span><span class="num">${plural(s, "second")} left</span><button class="quiet" ${act("copy", "carryall/f/ab60f3d9")}>Copy link</button></section>`;
};

const card = (i: Item): string => `<button class="card" aria-pressed="${my.sel === i.id}" ${act("select", i.id)}><span class="pic">${picture(i.id)}</span><b>${i.name}</b>
  <span class="line"><span>${i.versions ? `${i.detail}, ` : ""}${i.size}</span><span>${i.when}</span></span>${origin(i)}</button>`;
const row = (i: Item): string => `<div class="row" data-on="${my.sel === i.id}"><button class="hit" aria-pressed="${my.sel === i.id}" ${act("select", i.id)}><span class="thumb">${picture(i.id)}</span>
  <span class="nm"><b>${i.name}</b><small>${i.detail}${i.kept && !my.kept ? ", kept" : ""}</small></span><span>${i.from}</span>${sender(i.by)}<span class="num">${i.size}</span></button>
  <button class="ico" aria-label="Copy link to ${i.name}" ${act("copy", `carryall/f/${i.hash}`)}>${glyph("copy")}</button></div>`;
const result = (i: Item): string => {
  const inside = !!my.query.trim() && !!i.inside?.toLowerCase().includes(my.query.trim().toLowerCase());
  return `<div class="result" data-on="${my.sel === i.id}"><button class="rpic" aria-label="Select ${i.name}" ${act("select", i.id)}>${inside ? matchPicture(i) : picture(i.id)}</button>
  <div class="rtext"><button class="rname" ${act("select", i.id)}><b>${mark(i.name)}</b></button><span class="rmeta">${i.size}<span>${i.when}</span>${origin(i)}</span>
  ${inside ? `<p><small>${i.where}</small>${mark(i.inside!)}</p>` : `<p><small>${i.kind}</small>Matches the name</p>`}
  <span class="acts"><button class="quiet" ${act("select", i.id)}>${inside ? i.open : "Open file"}</button><button class="quiet" ${act("copy", `carryall/f/${i.hash}`)}>Copy link</button></span></div></div>`;
};
const nothing = (): string => `<div class="none"><b>${my.query.trim() && state.desk === "search" ? `Nothing found for “${esc(my.query)}”` : `No files match these filters`}</b><button class="quiet" ${act("reset")}>Clear filters</button></div>`;

const heading = (d: number, columns: boolean): string => `<h2 data-day="${d}"><span>${dayName(d)}</span><small>${my.kept || d >= DAYS ? "" : d >= 7 ? `Deletes in ${left(d)}` : `Deletes on ${long(dateOf(d, DAYS))}`}</small>${columns ? "<em>From</em><em>Added by</em><em class=num>Size</em>" : ""}</h2>`;

function drawRail(): void {
  const list = visible(state.desk === "search");
  const found = [...new Set(list.map((i) => i.day))].sort((a, b) => a - b), kept = my.kept;
  const days = kept ? found : [...Array.from({ length: DAYS }, (_, d) => d), ...found.filter((d) => d >= DAYS)];
  const place = (label: string, on: boolean, v: string): string => `<button class="place" aria-pressed="${on}" ${act("place", v)}><span>${label}</span></button>`;
  $("#rail").innerHTML = `<div class="places">${place("Recent", !kept, "recent")}${place("Kept", kept, "kept")}</div>` + days.map((d) => {
    const n = list.filter((i) => i.day === d).length;
    return `<button data-d="${d}" ${n ? "" : "disabled"} aria-current="${state.day === d}" aria-label="${dayName(d)}, ${plural(n, "file")}"><span>${railName(d)}</span><i>${"<u></u>".repeat(Math.min(n, 6))}</i></button>`;
  }).join("") + `<p>${kept ? "Kept files stay until you delete them." : "Files are deleted after 14 days unless you keep them."}</p>`;
}
function drawMain(): void {
  const searching = state.desk === "search", list = visible(searching);
  const showUpload = !searching && !my.kept && (my.from === "All" || my.from === "jacurutu") && my.by !== "Agents";
  let columns = true;
  $("#filters").innerHTML = `<div class="seg" role="group" aria-label="From">${chips(searching)}</div><label class="pick">Added by <select data-sel="by">${["Anyone", "You", "Agents"].map((b) => `<option${my.by === b ? " selected" : ""}>${b}</option>`).join("")}</select></label><span class="sort">${searching ? `${plural(list.length, "result")}, newest first` : "Newest first"}</span>`;
  $("#list").innerHTML = (showUpload ? `<div id="up">${upload()}</div>` : "") + (list.length ? groups(list).map(([d, g]) => {
    if (searching) return `<section>${heading(d, false)}${g.map(result).join("")}</section>`;
    if (d === 0) return `<section>${heading(d, false)}<div class="cards">${g.map(card).join("")}</div></section>`;
    const h = heading(d, columns); columns = false;
    return `<section>${h}${g.map(row).join("")}</section>`;
  }).join("") + '<div class="tail"></div>' : nothing());
}
function drawSide(): void {
  const i = find(my.sel), v = activeVersion(i), searching = state.desk === "search" && hits(i) && !!i.inside?.toLowerCase().includes(my.query.trim().toLowerCase()) && !!my.query.trim();
  const versions = i.versions ? `<h3>Versions</h3><div class="vers">${i.versions.map((x) => `<button aria-pressed="${x.n === v!.n}" ${act("ver", String(x.n))}><b>Version ${x.n}</b><span>${x.when}</span><small>${i.kept ? "Kept" : `${left(x.day)} left`}</small></button>`).join("")}</div>` : "";
  $("#side").innerHTML = `<div class="hero">${searching ? matchPicture(i) : picture(i.id)}</div><h2>${i.name}</h2><p class="sub">${i.kind}, ${i.size}${v ? `, version ${v.n}` : ""}</p>
  <div class="btns"><button class="main" ${act("download", i.id)}>${glyph("down")}Download</button><button class="quiet" ${act("copy", linkOf(i))}>Copy link</button></div>
  <dl><dt>From</dt><dd>${i.from}</dd><dt>Added by</dt><dd>${sender(i.by)}</dd><dt>Added</dt><dd>${v?.when ?? i.when}</dd></dl>
  <h3>Links</h3>${links(i, state.qr)}${versions}${toggle(i)}`;
}

const tile = (i: Item): string => `<button class="tile" aria-pressed="${my.sel === i.id}" ${act("pick", i.id)}><span class="pic">${picture(i.id)}</span><b>${short(i.name, 16)}</b><small>${i.from}</small></button>`;
const verb = (i: Item): string => i.kind === "Android app" ? "Install" : i.kind === "Web page" ? "Open" : "Download";
const phoneHome = (): string => {
  const list = visible(false);
  return `<div class="ptop"><h1>Carryall</h1><span class="two" role="group" aria-label="View"><button aria-pressed="${!my.kept}" ${act("place", "recent")}>Recent</button><button aria-pressed="${my.kept}" ${act("place", "kept")}>Kept</button></span></div><div class="pchips" data-keep="chips">${chips(false)}</div>
  ${list.length ? groups(list).map(([d, g]) => `<section><h2>${dayName(d)}</h2><div class="tiles">${g.map(tile).join("")}</div></section>`).join("") : nothing()}<div class="ptail"></div>`;
};
const panel = (): string => {
  const i = find(my.sel);
  return `<button class="grab" aria-label="Open ${i.name}" ${act("lift")}><i></i></button>
  <div class="pline"><button class="pinfo" ${act("phone", "file")}><span class="thumb">${picture(i.id)}</span><span><b>${short(i.name, 24)}</b><small>${i.versions ? `Version ${i.versions[0].n}, ` : ""}${i.size}</small></span></button><button class="main" ${act("download", i.id)}>${verb(i)}</button></div>`;
};
const phoneSearch = (): string => {
  const list = visible(true), q = my.query.trim();
  if (!q) return `<div class="ptop"><h1>Search</h1></div><p class="phint">Finds names, text in images and PDFs, and words said in recordings.</p>`;
  return `<div class="ptop"><h1>${plural(list.length, "result")}</h1><span>Newest first</span></div><div class="pchips" data-keep="chips">${chips(true)}</div>
  ${list.length ? list.map((i) => { const inside = !!i.inside?.toLowerCase().includes(q.toLowerCase()); return `<button class="presult" ${act(inside ? "match" : "openfile", i.id)}><span class="rpic">${inside ? matchPicture(i) : picture(i.id)}</span><b>${mark(i.name)}</b>${inside ? `<span class="ex"><small>${i.where}</small>${mark(i.inside!)}</span>` : ""}<span class="rmeta"><span>${i.when}</span>${origin(i)}</span></button>`; }).join("") : `<div class="none"><b>Nothing found for “${esc(q)}”</b><button class="quiet" ${act("reset")}>Clear filters</button></div>`}<div class="ptail"></div>`;
};
const phoneMatch = (): string => {
  const list = visible(true).filter((i) => i.inside?.toLowerCase().includes(my.query.trim().toLowerCase())), at = Math.max(0, list.findIndex((i) => i.id === state.match)), i = list[at] ?? find(state.match);
  const full = i.id === "chat" || i.id === "shared" ? crop("0 110 390 560", chat(true)) : i.id === "wiring" ? crop("210 90 300 260", wiring(true)) : matchPicture(i);
  return `<div class="pbar"><button class="ico" aria-label="Back to results" ${act("back")}>${glyph("back")}</button><b>${short(i.name, 26)}</b></div><div class="mpic" data-k="${i.id}">${full}</div>
  <div class="minfo"><small>${i.where}</small><p>${mark(i.inside ?? "")}</p><div class="btns"><button class="quiet" ${act("step", "-1")} ${at === 0 ? "disabled" : ""}>Previous</button><span>${at + 1} of ${list.length}</span><button class="quiet" ${act("step", "1")} ${at >= list.length - 1 ? "disabled" : ""}>Next</button></div><button class="main wide" ${act("openfile", i.id)}>File details</button></div>`;
};
const phoneFile = (): string => {
  const i = find(my.sel), v = activeVersion(i);
  const cards = i.versions ? `<div class="h3"><h3>Versions</h3><button ${act("versions")}>See all ${i.versions.length}</button></div><div class="vcards" data-keep="vers">${i.versions.map((x) => `<button aria-pressed="${x.n === v!.n}" ${act("ver", String(x.n))}><b>Version ${x.n}</b><small>${x.when}</small></button>`).join("")}</div>` : "";
  return `<div class="pbar"><button class="ico" aria-label="Back" ${act("back")}>${glyph("back")}</button></div>
  <div class="fhead"><span class="thumb">${picture(i.id)}</span><div><h1>${short(i.name, 24)}</h1><p>${v ? `Version ${v.n}, ` : ""}${i.size}, ${v?.when ?? i.when}</p></div></div>
  <div class="facts"><span><small>From</small>${i.from}</span><span><small>Added by</small>${sender(i.by)}</span></div>
  <div class="btns"><button class="main" ${act("download", i.id)}>${glyph("down")}${i.kind === "Android app" ? "Download and install" : verb(i)}</button></div>${cards}<h3>Links</h3>${links(i, state.phoneQr)}${toggle(i)}<div class="ptail small"></div>`;
};
const sheetHead = (t: string): string => `<div class="shead"><h1>${t}</h1><button class="ico" aria-label="Close" ${act("phone", "home")}>${glyph("close")}</button></div>`;
const phoneShare = (): string => `<div class="behind">${crop("0 44 390 800", chat(false))}</div><div class="sheet">${sheetHead("Add to Carryall")}
  <div class="sitem"><span class="thumb">${picture("shared")}</span><span><b>${shared.name}</b><small>Image, ${shared.size}</small></span></div>
  ${toggle(shared)}<button class="main wide" ${act("send")}>${state.sending ? "Adding…" : "Add"}</button></div>`;
const phoneSent = (): string => `<div class="behind">${crop("0 44 390 800", chat(false))}</div><div class="sheet">${sheetHead("Added to Carryall")}
  <div class="spic">${state.phoneQr ? `<div class="big">${code()}</div>` : crop("0 398 390 190", chat(false))}</div><b class="sname">${shared.name}</b>
  <div class="slink"><span>carryall/f/${shared.hash}</span>${qrIcon(state.phoneQr)}<button class="main" ${act("copy", linkOf(shared))}>${glyph("copy")}Copy link</button></div>
  ${toggle(shared)}
  <div class="btns"><button class="quiet" ${act("sentopen")}>Open file</button></div></div>`;

let lastPhone = "";
function drawPhone(): void {
  const body = $("#pbody"), keep = new Map($$("#pbody [data-keep]").map((e) => [e.dataset.keep, e.scrollLeft])), top = body.scrollTop;
  const screens: Record<string, () => string> = { home: phoneHome, search: phoneSearch, match: phoneMatch, file: phoneFile, share: phoneShare, sent: phoneSent };
  body.innerHTML = screens[state.phone]();
  body.scrollTop = lastPhone === state.phone ? top : scrolls[state.phone] ?? 0;
  lastPhone = state.phone;
  $$("#pbody [data-keep]").forEach((e) => { e.scrollLeft = keep.get(e.dataset.keep) ?? 0; });
  const home = state.phone === "home", p = $("#panel");
  p.hidden = !home; p.style.paddingBottom = "";
  if (home) p.innerHTML = panel();
  $("#pbarwrap").hidden = !home && state.phone !== "search";
  $("#phone").dataset.s = state.phone;
  const i = find(my.sel);
  $("#vsheet").hidden = !(state.allVersions && state.phone === "file" && i.versions);
  if (i.versions) $("#vsheet").innerHTML = `<div class="sheet"><div class="shead"><h1>All versions</h1><button class="ico" aria-label="Close" ${act("versions")}>${glyph("close")}</button></div><div class="vlist">${i.versions.map((x) => `<button aria-pressed="${x.n === activeVersion(i)!.n}" ${act("ver", String(x.n))}><b>Version ${x.n}</b><span>${x.when}</span><small>${i.kept ? "Kept" : `Deletes on ${long(dateOf(x.day, DAYS))}`}</small></button>`).join("")}</div></div>`;
}
const scrolls: Record<string, number> = {};

function draw(): void {
  my = views.desk; drawMain(); state.day = dayInView(); drawRail(); drawSide(); my = views.phone; drawPhone();
  $("#desktop").dataset.s = state.desk;
  $$("header [data-set]:not([data-set=tab])").forEach((b) => b.setAttribute("aria-pressed", String(state[b.dataset.set as "desk"] === b.dataset.v || (b.dataset.v === "search" && b.dataset.set === "phone" && state.phone === "match"))));
  const dq = $<HTMLInputElement>("#dq"), pq = $<HTMLInputElement>("#pq");
  if (document.activeElement !== dq || dq.value !== views.desk.query) dq.value = state.desk === "search" ? views.desk.query : "";
  if (document.activeElement !== pq || pq.value !== views.phone.query) pq.value = state.phone === "search" ? views.phone.query : "";
  $("#dclear").hidden = state.desk !== "search"; $("#pclear").hidden = state.phone !== "search";
}

const say = (where: string, text: string): void => {
  const t = $(where === "phone" ? "#ptoast" : "#dtoast");
  t.textContent = text; t.dataset.on = "true";
  clearTimeout(Number(t.dataset.t)); t.dataset.t = String(setTimeout(() => { t.dataset.on = "false"; }, 1800));
};
function goPhone(next: string): void { scrolls[state.phone] = $("#pbody").scrollTop; if (next !== "match") scrolls[next === "home" || next === "search" ? "" : next] = 0; state.phone = next; }
let detailBack = "home";
const choose = (id: string): void => { my.sel = id; my.ver = find(id).versions?.[0].n ?? 0; state.qr = false; state.phoneQr = false; };
const addShared = (): void => { if (!items.includes(shared)) items.unshift(shared); };

let timer = 0;
function startUpload(): void {
  clearInterval(timer); state.progress = 0; state.uploading = true;
  const at = items.indexOf(iso); if (at >= 0) items.splice(at, 1);
  for (const v of Object.values(views)) if (v.sel === "iso") { v.sel = "koma"; v.ver = 7; }
  const began = performance.now();
  timer = window.setInterval(() => {
    state.progress = Math.min(100, (performance.now() - began) / 160);
    if (state.progress >= 100) { clearInterval(timer); state.uploading = false; items.unshift(iso); draw(); say("desk", "nixos-sietch.iso added"); return; }
    const up = document.querySelector("#up"); if (!up) return;
    const bar = up.querySelector<HTMLElement>(".bar i"); if (!bar) { up.innerHTML = upload(); return; }
    bar.style.width = `${state.progress}%`;
    const n = up.querySelectorAll<HTMLElement>(".num"), s = Math.max(1, Math.ceil((100 - state.progress) / 100 * 16));
    n[0].textContent = `${(3.4 * state.progress / 100).toFixed(1)} of 3.4 GB`; n[2].textContent = `${plural(s, "second")} left`;
    up.querySelector("[stroke-dasharray]")?.setAttribute("stroke-dasharray", `${(263.9 * state.progress / 100).toFixed(1)} 263.9`);
  }, 200);
}

const actions: Record<string, (v: string, where: string) => void> = {
  select: (v) => choose(v),
  pick: (v) => choose(v),
  from: (v) => { my.from = v; $("#scroll").scrollTop = 0; },
  by: (v) => { my.by = v; $("#scroll").scrollTop = 0; },
  place: (v, where) => { my.kept = v === "kept"; my.from = "All"; my.by = "Anyone"; if (where === "desk") { state.desk = "home"; my.query = ""; $("#scroll").scrollTop = 0; } choose(visible(false)[0]?.id ?? my.sel); },
  reset: () => { my.from = "All"; my.by = "Anyone"; my.kept = false; },
  ver: (v) => { my.ver = Number(v); state.allVersions = false; },
  keep: (v) => { const i = v === "shared" ? shared : find(v); i.kept = !i.kept; },
  copy: (_, where) => say(where, "Link copied"),
  download: (v, where) => say(where, `Downloading ${find(v).name}`),
  qr: (_, where) => { if (where === "phone") state.phoneQr = !state.phoneQr; else state.qr = !state.qr; },
  lift: () => { detailBack = "home"; goPhone("file"); rise(); },
  versions: () => { state.allVersions = !state.allVersions; },
  phone: (v) => { if (v === "file") detailBack = "home"; goPhone(v); },
  openfile: (v) => { choose(v); detailBack = state.phone; goPhone("file"); },
  match: (v) => { state.match = v; goPhone("match"); },
  step: (v) => { const l = visible(true).filter((i) => i.inside?.toLowerCase().includes(my.query.trim().toLowerCase())); state.match = l[l.findIndex((i) => i.id === state.match) + Number(v)]?.id ?? state.match; },
  back: () => goPhone(state.phone === "match" ? "search" : detailBack),
  send: () => { state.sending = true; setTimeout(() => { state.sending = false; addShared(); goPhone("sent"); draw(); say("desk", "Screenshot_20261224.png added from Pixel 9"); }, 700); },
  sentopen: () => { addShared(); choose("shared"); detailBack = "home"; goPhone("file"); },
  add: () => { state.desk = "home"; my.query = ""; my.from = "All"; my.by = "Anyone"; my.kept = false; startUpload(); $("#scroll").scrollTop = 0; },
  clear: (_, where) => { my.query = ""; if (where === "desk") state.desk = "home"; else goPhone("home"); },
};
const rise = (): void => { const b = $("#pbody"); b.classList.remove("rise"); void b.offsetWidth; b.classList.add("rise"); };
let pull = -1, pulled = false;
$("#panel").addEventListener("pointerdown", (e) => { pull = e.clientY; pulled = false; });
addEventListener("pointermove", (e) => { if (pull < 0) return; const d = (pull - e.clientY) / ($("#phone").getBoundingClientRect().width / 390); if (d > 6) pulled = true; $("#panel").style.paddingBottom = `${12 + Math.max(0, Math.min(d, 420))}px`; });
addEventListener("pointerup", (e) => { if (pull < 0) return; const d = pull - e.clientY; pull = -1; if (d > 50) { actions.lift("", "phone"); draw(); } else $("#panel").style.paddingBottom = ""; });
document.addEventListener("change", (e) => { const s = (e.target as HTMLElement).closest<HTMLSelectElement>("[data-sel]"); if (s) { my = views.desk; my.by = s.value; $("#scroll").scrollTop = 0; draw(); } });
document.addEventListener("click", (e) => {
  if (pulled) { pulled = false; return; }
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-act]"); if (!b) return;
  const focus = `[data-act="${b.dataset.act}"][data-v="${CSS.escape(b.dataset.v ?? "")}"]`, root = b.closest("#phone") ? "#phone" : "#desktop";
  my = root === "#phone" ? views.phone : views.desk;
  actions[b.dataset.act!](b.dataset.v ?? "", root === "#phone" ? "phone" : "desk"); draw();
  if (!document.contains(b)) document.querySelector<HTMLElement>(`${root} ${focus}`)?.focus({ preventScroll: true });
});
const typed = (value: string, where: "desk" | "phone"): void => {
  my = views[where]; my.query = value;
  if (where === "desk") state.desk = value ? "search" : "home"; else if (state.phone !== "search") goPhone("search");
  const first = visible(true)[0]; if (value.trim() && first && where === "desk") choose(first.id);
  draw();
};
$("#dq").addEventListener("input", (e) => typed((e.target as HTMLInputElement).value, "desk"));
$("#pq").addEventListener("input", (e) => typed((e.target as HTMLInputElement).value, "phone"));
$("#pq").addEventListener("focus", () => { if (state.phone === "home") { views.phone.query = ""; goPhone("search"); draw(); } });

const jump = (d: number, smooth: boolean): void => {
  const h = document.querySelector<HTMLElement>(`#list [data-day="${d}"]`); if (!h) return;
  $("#scroll").scrollTo({ top: (h.parentElement as HTMLElement).offsetTop - (d === 0 ? 200 : 0), behavior: smooth ? "smooth" : "auto" });
};
let dragging = false;
$("#rail").addEventListener("pointerdown", (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-d]"); if (b) { dragging = true; jump(Number(b.dataset.d), true); } });
$("#rail").addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-d]"); if (b && e.detail === 0) jump(Number(b.dataset.d), true); });
$("#rail").addEventListener("pointermove", (e) => { if (!dragging) return; const b = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-d]:not(:disabled)"); if (b) jump(Number(b.dataset.d), false); });
addEventListener("pointerup", () => { dragging = false; });
function dayInView(): number {
  const y = $("#scroll").scrollTop + 60, heads = $$("#list [data-day]");
  let day = heads.length ? Number(heads[0].dataset.day) : -1;
  for (const h of heads) if ((h.parentElement as HTMLElement).offsetTop <= y) day = Number(h.dataset.day);
  return day;
}
$("#scroll").addEventListener("scroll", () => {
  const day = dayInView();
  if (day !== state.day) { state.day = day; $$("#rail [data-d]").forEach((b) => b.setAttribute("aria-current", String(Number(b.dataset.d) === day))); }
});

function show(set: string, v: string): void {
  if (set === "tab") { $("#answers").hidden = v !== "answers"; $("#stage").hidden = v === "answers"; $$("header [data-set=tab]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === v))); fit(); return; }
  my = set === "desk" ? views.desk : views.phone;
  if (set === "desk") { state.desk = v; if (v === "search" && !my.query) my.query = "timeout"; if (v === "search") choose(visible(true)[0]?.id ?? "koma"); $("#scroll").scrollTop = 0; }
  if (set === "phone") { if (v === "search" && !my.query) my.query = "timeout"; if (v === "file") { if (!find(my.sel).versions) choose("koma"); detailBack = "home"; } state.allVersions = false; state.phoneQr = false; goPhone(v); scrolls[v] = 0; }
  show("tab", "proto"); draw();
}
$$("header [data-set]").forEach((b) => b.addEventListener("click", () => show(b.dataset.set!, b.dataset.v!)));

function fit(): void {
  const narrow = innerWidth <= 900, s = $("#stage"), w = narrow ? innerWidth - 32 : s.clientWidth - 48, h = s.clientHeight - 28;
  const k = Math.min(w / 1854, h / 900, 1.5);
  for (const [id, W, H] of [["#desktop", 1440, 900], ["#phone", 390, 844]] as const) {
    const z = narrow ? Math.min(w / W, 1) : k, box = $(id).parentElement!;
    box.style.width = `${W * z}px`; box.style.height = `${H * z}px`; $(id).style.transform = `scale(${z})`;
  }
}
$$(".sys").forEach((e) => { e.innerHTML = sys("#ECEDEE"); });
$$("[data-icon]").forEach((e) => e.insertAdjacentHTML("afterbegin", glyph(e.dataset.icon as "copy")));
addEventListener("resize", fit);
Object.assign(window, { show });
startUpload(); draw(); fit();
