// Shared pieces for the mockups: demo data, string lookup, icons, QR placeholder, and the three shells.
import { STR } from "./strings.mjs";

export const D = {
  place: "Indigo Co-living", owner: "Ramesh Kumar", first: "Ramesh", tenant: "Kiran",
  bk: "<span class=\"nw\">BK-HPG6U3</span>", py: "<span class=\"nw\">PY-7K2Q9M</span>", upiId: "ramesh@okhdfc", payee: "RAMESH KUMAR", ref: "6321 4589 0123",
};
export const mk = (l) => (k, v = {}) => STR[k][l === "en" ? 0 : 1].replace(/\{(\w+)\}/g, (_, n) => v[n] ?? `{${n}}`);
export const langLink = (l) => `<span class="lang">${l === "en" ? "తెలుగు" : "English"}</span>`;

const IC = {
  back: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  home: '<path d="M4 11l8-7 8 7v9H4z"/>', wallet: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16 14h2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-4 3.5-6 6.5-6s5.7 2 6.5 6M16 5a3.5 3.5 0 0 1 0 6.5M18 14c2 .6 3.2 2.5 3.5 6"/>',
  tasks: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 12l3 3 5-6"/>', menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  chev: '<path d="M7 10l5 5 5-5"/>', bank: '<path d="M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>', phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.5 7.5-8 9-4.5-1.5-8-4.5-8-9V6z"/>', bed: '<path d="M3 18V7M3 14h18v4M21 14v-3a3 3 0 0 0-3-3H10v6"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.5M4 12h.5M4 18h.5"/>', edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
};
export const ic = (n, s = 22) =>
  `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n]}</svg>`;
export const tick = (s = 18) => ic("check", s);

// A plain drawn placeholder QR: three finder squares and a fixed pseudo-random pattern.
export function qr(px) {
  const n = 25, c = px / n;
  let s = 7, cells = "";
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const finder = (x, y) => (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!finder(x, y) && rnd() > 0.52) cells += `<rect x="${x * c}" y="${y * c}" width="${c}" height="${c}"/>`;
  const f = (x, y) => `<rect x="${x * c}" y="${y * c}" width="${7 * c}" height="${7 * c}"/><rect x="${(x + 1) * c}" y="${(y + 1) * c}" width="${5 * c}" height="${5 * c}" fill="var(--color-white)"/><rect x="${(x + 2) * c}" y="${(y + 2) * c}" width="${3 * c}" height="${3 * c}"/>`;
  return `<svg class="qr" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}" fill="var(--color-ink)" role="img" aria-label="QR">${cells}${f(0, 0)}${f(n - 7, 0)}${f(0, n - 7)}</svg>`;
}
export const sw = (on, label) =>
  `<span class="sw-row"><span class="sw ${on ? "on" : ""}" role="switch" aria-checked="${on}"><i></i></span><span>${label}</span></span>`;

// Tenant: app look at 360/390, website look at 1440.
export function tenantShell(l, w, title, body) {
  const t = mk(l);
  if (w < 768)
    return `<div class="tapp"><header class="tbar"><span class="icon-btn">${ic("back")}</span><b>${title}</b>${langLink(l)}</header><main class="tmain">${body}</main></div>`;
  return `<div class="tweb"><header class="thead"><b class="logo">NivasGo</b><nav><a>${t("tn.search")}</a><a class="cur">${t("tn.bookings")}</a></nav>${langLink(l)}<span class="avatar">K</span></header><main class="tmain wide"><h1 class="pg-h">${title}</h1>${body}</main></div>`;
}

// Owner: header + bottom bar on phones, grouped sidebar at 1440.
export function ownerShell(l, w, active, title, body) {
  const t = mk(l);
  if (w < 768) {
    const bar = [["home", "today"], ["wallet", "money"], ["users", "residents"], ["tasks", "tasks"], ["menu", "more"]]
      .map(([i, k]) => `<a class="${k === active ? "cur" : ""}"><em>${ic(i)}</em><span>${t(k)}</span></a>`).join("");
    return `<div class="oapp"><header class="top"><b class="switch">${D.place} ${ic("chev", 18)}</b>${langLink(l)}</header><main class="omain"><h1 class="pg-h">${title}</h1>${body}</main><nav class="bar">${bar}</nav></div>`;
  }
  const groups = [
    ["nav.daily", [["home", "today", "today"], ["tasks", "tasks", "tasks"]]],
    ["nav.money", [["wallet", "nav.confirm", "confirm"], ["card", "nav.settings", "settings"]]],
    ["residents", [["users", "residents", "residents"]]],
    ["nav.property", [["bed", "rooms", "rooms"]]],
    ["nav.team", [["list", "billing", "billing"]]],
  ];
  const side = groups.map(([g, rows]) => `<div class="grp"><span class="gh">${t(g)}</span>${rows.map(([i, k, id]) => `<a class="${id === active ? "cur" : ""}">${ic(i)}<span>${t(k)}</span></a>`).join("")}</div>`).join("");
  return `<div class="oweb"><nav class="side"><b class="logo">NivasGo</b>${side}</nav><div class="omainw"><header class="top"><b class="switch">${D.place} ${ic("chev", 18)}</b>${langLink(l)}</header><main class="omain wide"><h1 class="pg-h">${title}</h1>${body}</main></div></div>`;
}

// Admin: dark sidebar at 1440, Menu button on phones.
export function adminShell(l, w, title, body, cur = "ad.title") {
  const t = mk(l);
  if (w < 768)
    return `<div class="oapp"><header class="top adm"><span class="btn sec sm">${ic("menu", 20)}${t("ad.menu")}</span><b>${t("ad.admin")}</b>${langLink(l)}</header><main class="omain"><h1 class="pg-h">${title}</h1>${body}</main></div>`;
  // Finance group: Payments (existing Finance page: payments, refund a payment, payouts) + the three payment controls.
  const rows = [["wallet", "ad.payments"], ["shield", "ad.title"], ["bank", "ow.title"], ["clock", "es.title"]];
  const side = rows.map(([i, k]) => `<a class="${k === cur ? "cur" : ""}">${ic(i)}<span>${t(k)}</span></a>`).join("");
  return `<div class="oweb"><nav class="side dark"><b class="logo">NivasGo ${t("ad.admin")}</b><div class="grp"><span class="gh">${t("ad.finance")}</span>${side}</div></nav><div class="omainw"><header class="top adm"><b>${t("ad.admin")}</b>${langLink(l)}</header><main class="omain wide"><h1 class="pg-h">${title}</h1>${body}</main></div></div>`;
}
