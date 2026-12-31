export const F = "Hanken Grotesk";
export const C = { ink: "#15191C", sub: "#59626A", line: "#D9DEE1", panel: "#F3F5F5", green: "#17624A", tint: "#D5E9DE", white: "#FFFFFF" };
export const svg = (w: number, h: number, vb: string, inner: string): string =>
  `<svg width="${w}" height="${h}" viewBox="${vb}" preserveAspectRatio="xMidYMid slice" fill="none" style="flex-shrink:0;display:block">${inner}</svg>`;
const r = (x: number, y: number, w: number, h: number, f: string, rx = 0, o = ""): string => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${f}" ${o}/>`;
const t = (x: number, y: number, s: number, str: string, f: string = C.ink, w = 400, o = ""): string => `<text x="${x}" y="${y}" font-family="${F}" font-size="${s}" font-weight="${w}" fill="${f}" ${o}>${str}</text>`;
const p = (d: string, f = "none", s = "none", w = 1, o = ""): string => `<path d="${d}" fill="${f}" stroke="${s}" stroke-width="${w}" ${o}/>`;
const c = (x: number, y: number, q: number, f: string, o = ""): string => `<circle cx="${x}" cy="${y}" r="${q}" fill="${f}" ${o}/>`;
const jp = (x: number, y: number, s: number, ch: string, f: string): string => [...ch].map((k, i) => `<text x="${x}" y="${y + i * s * 1.05}" font-family="Noto Sans JP" font-size="${s}" font-weight="900" fill="${f}">${k}</text>`).join("");

const covers: string[] = [
  r(0,0,48,68,"#22304A") + c(31,22,11,"#F1E6C8") + p("M0 50L12 40L22 47L34 36L48 46V68H0Z","#111A2B") + p("M23 47V38l2-3 2 3v9Z","#F1E6C8") + jp(4,14,9,"夜行","#FFFFFF"),
  r(0,0,48,68,"#EFE9DB") + c(33,18,9,"#C8442F") + p("M0 46C8 30 22 30 26 40C20 38 18 44 24 46C34 50 40 40 48 42V68H0Z","#2B5870") + p("M0 56C12 48 20 60 30 55S44 52 48 54V68H0Z","#183B4F") + p("M7 38C12 33 20 33 24 38","none","#EFE9DB",1.4) + jp(4,14,9,"潮","#15191C"),
  r(0,0,48,68,"#F7F7F5") + p("M24 34L0 0H6ZM24 34L14 0H18ZM24 34L30 0H36ZM24 34L48 4V12ZM24 34L48 24V28ZM24 34L48 44V52ZM24 34L40 68H34ZM24 34L22 68H16ZM24 34L6 68H0V64ZM24 34L0 46V40ZM24 34L0 24V16Z","#15191C") + c(24,34,13,"#F7F7F5") + p("M14 52C14 42 18 39 24 39S34 42 34 52L32 58H16Z","#15191C") + c(24,31,7,"#F2D3BE") + p("M16 32C15 22 20 20 25 21C31 20 34 25 32 33L30 28L26 30L22 27L18 30Z","#15191C"),
  r(0,0,48,68,"#B9402F") + p("M10 68C10 54 16 50 25 50S42 55 42 68Z","#17191D") + p("M15 30C15 44 20 50 26 50S37 43 37 30S15 18 15 30Z","#F4DFCF") + p("M11 44C6 20 16 10 27 11C40 11 44 24 40 42L36 28L31 32L27 24L20 33L16 30Z","#17191D") + p("M20 37h4M30 37h4","none","#17191D",1.6) + jp(36,12,8,"刃","#FFFFFF"),
  r(0,0,48,68,"#DDAE4A") + p("M0 68V38H8V28H16V44H20V18H31V34H36V26H44V40H48V68Z","#2A2620") + p("M10 32h2M10 37h2M23 23h2M27 23h2M23 29h2M27 34h2M39 31h2M39 37h2M5 46h2M23 41h2M33 46h2","none","#F3D58E",2) + jp(4,13,9,"屋上","#2A2620"),
  r(0,0,48,68,"#CFDCD2") + p("M4 50L11 18L18 50ZM16 50L25 8L34 50ZM31 50L39 20L47 50Z","#335546") + r(0,48,48,20,"#1F3A2F") + p("M18 58C18 53 23 52 28 53L31 48L33 53C35 56 33 59 30 59H19Z","#DB7A3C") + p("M18 58C12 60 11 54 14 52C14 55 16 56 19 55Z","#DB7A3C"),
];
const cover = (i: number, x: number, y: number, s: number): string => `<g transform="translate(${x} ${y}) scale(${s})">${covers[i % 6]}</g>`;

export const library = (dark: boolean): string => {
  const bg = dark ? "#121417" : "#FFFFFF", fg = dark ? "#F2F3F4" : "#15191C", mu = dark ? "#8F979D" : "#6B747B";
  const g = [0, 1, 2, 3, 4, 5].map((i) => cover(dark ? i : i, 8 + (i % 3) * 49.5, 32 + Math.floor(i / 3) * 74, 0.94)).join("");
  return r(0,0,160,240,bg) + t(8,20,11.5,"Library",fg,700) + `<circle cx="143" cy="15" r="3.6" stroke="${mu}" stroke-width="1.3"/>` + p("M145.8 18L149 21","none",mu,1.3) + g;
};
export const komaIcon = (x: number, y: number, s: number): string => `<g transform="translate(${x} ${y}) scale(${s / 48})">${r(0,0,48,48,"#C9462F",11) + p("M12 11H25L21 23H12Z","#FFFFFF") + p("M28 11H36V23H24Z","#FFFFFF") + p("M12 26H36V37H12Z","#FFFFFF") + p("M16 37C16 31 20 29 24 29S32 31 32 37Z","#1C2126")}</g>`;
export const harkIcon = (x: number, y: number, s: number): string => `<g transform="translate(${x} ${y}) scale(${s / 48})">${r(0,0,48,48,"#E9B44C",11) + p("M24 11C17.500 11 15 16 15 21V28L12 33H36L33 28V21C33 16 30.500 11 24 11Z","#2B2417") + p("M19.500 36H28.500C28 39 26.500 40 24 40S20 39 19.500 36Z","#2B2417")}</g>`;
const field = r(0,0,160,120,"#2A2C30");

const bub = (x: number, y: number, w: number, h: number, f: string, lines: number[], lc: string): string => r(x,y,w,h,f,16) + lines.map((l, i) => r(x+16, y+16+i*18, l, 7, lc, 3.500)).join("");
export const chat = (hl: boolean): string => {
  const inn = "#E9ECEE", out = "#CADCF3", li = "#A9B1B7", lo = "#8FA9CB";
  return r(0,0,390,844,"#FFFFFF") + t(24,29,14,"18:06",C.ink,600) + r(336,19,24,11,"#15191C",3) + c(34,76,18,"#D3A98C") + c(34,71,6.500,"#6B4632") + p("M22 88C22 80 28 79 34 79S46 80 46 88Z","#6B4632") + r(64,66,104,9,"#3B4349",4) + r(64,82,62,6,"#A9B1B7",3) + r(0,108,390,1,"#E3E7E9")
    + bub(16,132,236,56,inn,[188,120],li) + bub(150,200,224,56,out,[176,140],lo) + bub(16,268,262,74,inn,[214,226,96],li)
    + bub(196,354,178,40,out,[130],lo) + r(16,410,276,46,inn,16) + (hl ? r(93,420,60,26,"#F3CB6B",4) : "") + t(30,438,16,"Gateway timeout on /v1/messages",C.ink,500)
    + bub(166,472,208,56,out,[170,92],lo) + bub(16,544,196,40,inn,[150],li) + bub(16,592,250,56,inn,[204,136],li) + bub(120,664,254,56,out,[214,162],lo)
    + r(16,768,310,44,"#F1F3F4",22) + r(36,787,82,7,"#B7BEC3",3.500) + c(352,790,20,"#2F5F9F") + p("M345 790L360 783L355 797L352 791Z","#fff");
};
export const wiring = (hl: boolean): string => {
  const k = "#2A3238", w = 1.3;
  const pins = [0,1,2,3,4,5].map((i) => p(`M150 ${128+i*22}H166`,"none",k,w) + t(122,131+i*22,8.500,["5V","GND","IO4","IO5","IO18","IO19"][i])).join("");
  return r(0,0,594,420,"#FFFFFF") + `<rect x="18" y="18" width="558" height="384" stroke="${k}" stroke-width="1"/>`
    + `<rect x="62" y="104" width="88" height="152" stroke="${k}" stroke-width="${w}" fill="#F4F6F7"/>` + t(76,120,9.500,"ESP32",k,700) + pins
    + p("M166 128H262V150M166 150H200V318H492V268M166 172H222M222 172H236","none",k,w) + `<rect x="222" y="167" width="26" height="10" fill="#fff" stroke="${k}" stroke-width="${w}"/>` + t(224,162,8.500,"1 kΩ") + p("M248 172H284","none",k,w)
    + p("M284 162V182M284 167L300 156M284 177L300 188M294 187L300 188L298 182","none",k,w) + p("M300 156V140H322M300 188V318","none",k,w)
    + `<rect x="322" y="112" width="92" height="84" stroke="${k}" stroke-width="${w}" fill="#F4F6F7"/>` + t(329,191,9.500,"Relay K1",k,700) + p("M322 140H340C340 134 346 134 346 140C346 134 352 134 352 140C352 134 358 134 358 140V164H322","none",k,w) + p("M262 128V164H322","none",k,w)
    + c(376,150,2.500,k) + c(376,176,2.500,k) + p("M376 150L392 168M376 150V132H492V208M376 176V184H446V104H262V128","none",k,w) + c(262,128,2.200,k) + c(300,318,2.200,k)
    + c(492,238,30,"#FFFFFF",`stroke="${k}" stroke-width="${w}"`) + t(479,242,10.500,"Pump",k,600)
    + (hl ? r(353,211,37,14,"#F3CB6B",2) : "") + t(330,221,10,"relay timeout set to 30 s",C.ink,500) + p("M326 217H318V196","none","#8A949B",0.9)
    + p("M190 318H210M193 322H207M197 326H203","none",k,w) + p("M400 362H576M400 382H576M400 362V402M500 382V402","none",k,1) + t(408,376,9,"Wiring diagram",k,600) + t(408,396,8.500,"jacurutu") + t(508,396,8.500,"Page 4");
};
export const wave = (w: number, h: number, n: number, hlx?: number): string => {
  const mid = h / 2, step = w / n; let o = "";
  for (let i = 0; i < n; i++) {
    const u = i / n, a = Math.abs(Math.sin(i * 1.7) * 0.5 + Math.sin(i * 0.43 + 1) * 0.35 + Math.sin(i * 3.1) * 0.25);
    const q = Math.abs(Math.sin(u * 21)) < 0.18 ? 0.15 : 1, bh = Math.max(3, a * q * h * 0.82);
    const on = hlx !== undefined && Math.abs(u - hlx) < 0.045;
    o += r(+(i * step + step * 0.2).toFixed(1), +(mid - bh / 2).toFixed(1), +(step * 0.55).toFixed(1), +bh.toFixed(1), on ? "#E9B44C" : "#7C828A", 1);
  }
  return o;
};
const bars = (x: number, y: number, ws: number[], f = "#BCC4C9", gap = 9, h = 3.200): string => ws.map((w, i) => r(x, y + i * gap, w, h, f, 1.500)).join("");
const kbd = (): string => {
  const pt = (u: number, v: number, z = 0): string => `${(66 + u * 15 - v * 13).toFixed(1)} ${(26 + u * 5.200 + v * 8.200 - z).toFixed(1)}`;
  let o = p(`M${pt(-0.400,-0.400)}L${pt(5.400,-0.400)}L${pt(5.400,4.400)}L${pt(-0.400,4.400)}Z`, "#AEB9BF") + p(`M${pt(-0.400,4.400)}L${pt(5.400,4.400)}L${pt(5.400,4.400,-10)}L${pt(-0.400,4.400,-10)}Z`, "#6F7C84") + p(`M${pt(5.400,-0.400)}L${pt(5.400,4.400)}L${pt(5.400,4.400,-10)}L${pt(5.400,-0.400,-10)}Z`, "#8896A0");
  for (let v = 0; v < 4; v++) for (let u = 0; u < 5; u++) o += p(`M${pt(u+.1,v+.1)}L${pt(u+.9,v+.1)}L${pt(u+.9,v+.9)}L${pt(u+.1,v+.9)}Z`, "#56636B") + p(`M${pt(u+.1,v+.1)}L${pt(u+.9,v+.1)}L${pt(u+.9,v+.25)}L${pt(u+.1,v+.25)}Z`, "#3E4A51");
  return o;
};
const A = "#E9EDEE";
export const art: Record<string, (w: number, h: number) => string> = {
  koma: (w, h) => svg(w, h, "0 0 160 120", field + komaIcon(48, 28, 64)),
  hark: (w, h) => svg(w, h, "0 0 160 120", field + harkIcon(48, 28, 64)),
  dark: (w, h) => svg(w, h, "0 0 160 120", library(true)),
  light: (w, h) => svg(w, h, "0 0 160 120", library(false)),
  iso: (w, h) => svg(w, h, "0 0 160 120", field + c(80,60,42,"#FFFFFF") + `<circle cx="80" cy="60" r="42" stroke="#C6CED2" stroke-width="4"/><circle cx="80" cy="60" r="42" stroke="#E9B44C" stroke-width="4" stroke-dasharray="${(263.9*.62).toFixed(1)} 263.9" transform="rotate(-90 80 60)"/><circle cx="80" cy="60" r="13" stroke="#C6CED2" stroke-width="1.5"/><circle cx="80" cy="60" r="5" fill="#E9EDEE" stroke="#C6CED2" stroke-width="1.5"/>` + p("M57 50A25 25 0 0 1 70 37M103 70A25 25 0 0 1 90 83","none","#D5DBDE",2.500,'stroke-linecap="round"')),
  notes: (w, h) => svg(w, h, "0 0 160 120", field + r(22,14,116,120,"#FFFFFF",2) + t(33,34,9.800,"Three things to fix",C.ink,700) + t(33,46,9.800,"before the release",C.ink,700) + [0,1,2].map((i) => t(33,64+i*20,7.500,`${i+1}.`,C.sub,600) + bars(43,59.500+i*20,[82,[58,70,44][i]],"#BCC4C9",7,3)).join("")),
  chat: (w, h) => svg(w, h, "10 330 300 225", chat(false)),
  lease: (w, h) => svg(w, h, "0 0 160 120", field + r(30,12,100,130,"#FFFFFF",1) + t(41,31,9.500,"Lease renewal",C.ink,700) + bars(41,40,[78,74,78,52],"#C2C9CE",7,2.600) + bars(41,73,[78,70,76,36],"#C2C9CE",7,2.600) + p("M41 112H78M86 112H119","none","#8A949B",0.8) + p("M44 109C48 98 50 104 49 110C54 102 57 104 57 109C62 104 66 106 72 107","none","#2D4E86",1.300)),
  bench: (w, h) => svg(w, h, "0 0 160 120", field + p("M50 14H98L114 30V106H50Z","#FFFFFF") + p("M98 14V30H114Z","#CBD3D7") + [0,1,2,3,4,5].map((i) => r(i%2?82:76, 14+i*7, 6, 5, "#8A969D")).join("") + `<rect x="75" y="57" width="14" height="17" rx="3" fill="#FFFFFF" stroke="#8A969D" stroke-width="2.4"/>` + t(82,94,11,"tar.zst",C.sub,600,'text-anchor="middle"')),
  latency: (w, h) => svg(w, h, "0 0 160 120", r(0,0,160,120,"#FFFFFF") + p("M24 24H150M24 46H150M24 68H150","none","#E4E8EA",1) + p("M24 14V92H150","none","#8A949B",1.200) + p("M24 78L42 74L60 76L78 66L96 69L114 60L132 63L150 58","none","#2F6E9E",2.400,'stroke-linejoin="round"') + p("M24 62L42 58L60 48L78 52L96 36L114 40L132 28L150 31","none","#D9822B",2.400,'stroke-linejoin="round"') + p("M24 86L42 85L60 83L78 84L96 80L114 82L132 78L150 79","none","#6B747B",2.400,'stroke-linejoin="round"') + t(8,27,7,"300",C.sub) + t(8,49,7,"200",C.sub) + t(8,71,7,"100",C.sub) + [0,1,2,3].map((i) => r(34+i*32,98,16,3,"#BCC4C9",1.500)).join("")),
  wiring: (w, h) => svg(w, h, "188 96 300 225", wiring(false)),
  standup: (w, h) => svg(w, h, "0 0 160 120", field + `<g transform="translate(16 24)">${wave(128,72,24)}</g>`),
  demo: (w, h) => svg(w, h, "0 0 160 120", r(0,0,160,120,"#2B3238") + r(52,10,56,124,"#0C0E10",7) + `<g transform="translate(55 16) scale(0.3125)">${library(false)}</g>` + r(55,91,50,30,"#FFFFFF") + cover(2,57.500,91,0.300) + cover(4,73,91,0.300) + cover(1,88.500,91,0.300) + c(80,60,17,"#FFFFFF") + p("M75 51.500V68.500L89 60Z","#15191C")),
  web: (w, h) => svg(w, h, "0 0 160 120", r(0,0,160,120,"#FFFFFF") + r(0,0,160,16,"#E3E8EA") + c(9,8,2.400,"#AEB7BC") + c(17,8,2.400,"#AEB7BC") + r(30,4,100,8,"#FFFFFF",4) + bars(10,30,[26,20,24,18,22],"#CBD2D6",10,3) + t(48,38,12,"Specification",C.ink,700) + bars(48,48,[98,90,96,60],"#C2C9CE",7.500,3) + r(48,82,98,30,"#EEF1F2",2) + bars(54,89,[52,70,40],"#98A3AA",7,2.600)),
  board: (w, h) => svg(w, h, "0 0 160 120", r(0,0,160,120,"#B9B3A8") + p("M10 12L152 6L150 100L12 104Z","#8D9296") + p("M14 16L148 10L146 96L16 100Z","#F6F7F5") + p("M28 33L62 31L62 53L29 55ZM96 27L132 25L133 48L97 50ZM64 68L104 66L103 86L65 88Z","none","#2C4F8F",2,'stroke-linejoin="round"') + p("M63 42C74 38 84 38 94 39M89 35L95 39L90 43M46 56C48 66 54 74 62 77M57 78L63 77L59 72M115 51C116 62 112 70 106 75M107 69L105 76L112 74","none","#C23B2E",2,'stroke-linecap="round"') + p("M34 41C38 38 40 44 44 41S52 40 56 41M35 48C40 46 44 49 50 47M102 35C108 32 112 38 118 35S124 35 127 34M103 42C108 41 112 43 118 41M70 75C76 72 80 78 86 75S94 75 98 74M72 82C78 80 82 83 88 81","none","#22282C",1.600,'stroke-linecap="round"') + p("M30 101L70 99.500V103L30 105Z","#73797D") + r(38,98,14,3.500,"#C23B2E",1) + r(55,97.500,12,3.500,"#2C4F8F",1)),
  keyboard: (w, h) => svg(w, h, "0 0 160 120", field + `<g transform="translate(-10 4) scale(1.12)">${kbd()}</g>`),
};
const ic = (d: string, col: string, s = 20): string => svg(s, s, "0 0 20 20", p(d, "none", col, 1.600, 'stroke-linecap="round" stroke-linejoin="round"'));
export const icon = {
  copy: (k: string) => ic("M10.500 7.500H19V16.500H10.500ZM7 12.500V3.500H15.500", k),
  search: (k: string) => ic("M9 14.500A5.500 5.500 0 1 0 9 3.500A5.500 5.500 0 1 0 9 14.500M13 13L17 17", k),
  plus: (k: string) => ic("M10 4V16M4 10H16", k),
  back: (k: string) => ic("M16 10H4M9 5L4 10L9 15", k),
  close: (k: string) => ic("M9 5L19 15M19 5L9 15", k),
  chev: (k: string) => ic("M14 5L19 10L14 15", k),
  check: (k: string) => ic("M1 10.500L5.500 15L13 6", k),
  down: (k: string) => ic("M13 3.500V13M9 9.500L13 13.500L17 9.500M7 16.500H19", k),
  share: (k: string) => ic("M10 12.500V3.500M6.500 6.500L10 3L13.500 6.500M4.500 11V16.500H15.500V11", k),
  qr: (k: string) => ic("M5 3H10V8H5ZM14 3H19V8H14ZM5 12H10V17H5ZM14 12V14.500H16.500M19 12V12.100M19 15V17H16.500M14 17V17.100", k),
};
export const sys = (k: string): string => svg(58, 16, "0 0 58 16", p("M2 6.500A9 9 0 0 1 16 6.500L9 14Z", k) + p("M22 14H34V2Z", k) + r(42,1.500,8,13,k,2) + r(44.500,0,3,2,k));
