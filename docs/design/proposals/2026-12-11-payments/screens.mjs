// One function per screen, each (language, width) -> HTML body.
import { D, mk, ic, tick, qr, sw, tenantShell, ownerShell, adminShell } from "./parts.mjs";

// ---------- 1. Tenant: choose how to pay ----------
export function s1(l, w) {
  const t = mk(l);
  const choice = (icon, title, sub) => `<button class="choice"><span class="ch-ic">${ic(icon, 28)}</span><span class="ch-t"><b>${title}</b><span>${sub}</span></span>${ic("next", 20)}</button>`;
  const summary = `<section class="card pad sum"><span class="help">${t("pay.what")}</span><b>${t("pay.for", { place: D.place, ref: D.bk })}</b><span class="help">${t("pay.amount")}</span><b class="amt">₹2,000</b><p class="help">${t("pay.adjusted")}</p></section>`;
  const choices = `<h2 class="h2">${t("pay.choose")}</h2><div class="choices">${choice("phone", t("pay.upi"), t("pay.upi.sub", { name: D.owner }))}${choice("card", t("pay.online"), t("pay.online.sub"))}</div><p class="ok-note">${tick()}${t("pay.nofee")}</p>`;
  const body = w >= 1440 ? `<div class="cols two"><div>${summary}</div><div>${choices}</div></div>` : `${summary}${choices}`;
  return tenantShell(l, w, t("pay.title", { amount: "₹2,000" }), body);
}

// ---------- 2. Tenant: pay by UPI (phone: Open UPI app first; 1440: the QR is primary) ----------
export function s2(l, w) {
  const t = mk(l);
  const web = w >= 1440;
  const payee = `<section class="card pad"><span class="help">${t("upi.payTo")}</span><b class="payee">${D.payee}</b><span class="upiid">${D.upiId}</span><p class="note">${t("upi.shouldShow", { name: D.payee })}</p><span class="help">${t("pay.amount")}</span><b class="amt">₹2,000</b></section>`;
  const note = `<section class="card pad notebox"><b>${t("upi.note", { ref: D.bk })}</b><button class="btn sec sm">${ic("copy", 20)}${t("upi.copy")}</button><p class="help">${t("upi.noteWhy", { name: D.first })}</p></section>`;
  const pay = web
    ? `<section class="card pad qrbox"><b class="h3">${t("upi.scan")}</b>${qr(220)}<button class="btn sec">${ic("copy", 20)}${t("upi.copyId")}</button></section>`
    : `<button class="btn pri wide">${ic("phone", 20)}${t("upi.open")}</button><button class="btn sec wide">${t("upi.showQr")}</button><p class="help center">${t("upi.qrWhy")}</p><button class="btn sec wide">${ic("copy", 20)}${t("upi.copyId")}</button>`;
  const after = `<section class="card pad"><h2 class="h3">${t("upi.after")}</h2><label class="fld"><span>${t("upi.ref")}</span><span class="input">${D.ref}</span><span class="help">${t("upi.refHelp", { name: D.first })}</span></label><button class="btn pri wide">${tick(20)}${t("upi.paid")}</button></section>`;
  const body = web ? `<div class="cols two"><div class="stack">${payee}${note}${after}</div><div class="stack">${pay}</div></div>` : `<div class="stack">${payee}${note}${pay}${after}</div>`;
  return tenantShell(l, w, `${t("pay.title", { amount: "₹2,000" })} · ${t("pay.upi")}`, body);
}

// ---------- 3. Tenant: waiting for the owner, and Not received ----------
export function s3(l, w) {
  const t = mk(l);
  const wait = `<section class="card pad status"><span class="badge warn">${ic("clock", 16)}${t("state.a")}</span><h2 class="h3">${t("wait.title", { name: D.first })}</h2><p>${t("wait.said", { amount: "₹2,000", when: t("when.today") })}</p><p class="help">${t("wait.ref", { ref: D.ref })} · ${D.bk}</p>
    <div class="next"><b>${t("wait.next")}</b><ul><li>${t("wait.n1", { name: D.first })}</li><li>${t("wait.n2")}</li></ul></div><button class="btn sec wide">${t("report")}</button></section>`;
  const nr = `<section class="card pad status bad"><span class="badge err">${ic("alert", 16)}${t("state.b")}</span><h2 class="h3">${t("nr.title", { name: D.first })}: ${t("nr.reason")}</h2><p class="help">${D.bk} · ₹2,000</p>
    <div class="row2"><button class="btn pri">${t("nr.pay")}</button><button class="btn sec">${t("report")}</button></div></section>`;
  return tenantShell(l, w, t("pay.title", { amount: "₹2,000" }), w >= 1440 ? `<div class="cols two">${wait}${nr}</div>` : `<div class="stack">${wait}${nr}</div>`);
}

// ---------- 4. Owner: payments to confirm (phones also show the Needs you now item on Today) ----------
function payRow(t, name, type, amount, ref, ptr, hint) {
  return `<article class="card pad"><div class="prow-h"><b>${name}</b><span class="badge neutral">${type}</span></div><div class="prow-m"><b class="amt">${amount}</b><span>${ref}</span></div><p class="help">${t("pc.says", { when: t("when.today") })} · ${ptr}</p>${hint ? `<p class="note">${t("pc.hint", { amount, ref })}</p>` : ""}<div class="row2"><button class="btn pri">${tick(20)}${t("received")}</button><button class="btn sec">${t("pc.notReceived")}</button></div></article>`;
}
export function s4(l, w) {
  const t = mk(l);
  const rows = payRow(t, D.tenant, t("bookingAmount"), "₹2,000", D.bk, t("pc.ref", { ref: D.ref }), true) + payRow(t, "Anil", t("pc.rent"), "₹7,000", D.py, t("pc.noRef"), false);
  const phone = w < 768;
  const nyn = phone ? `<section class="card pad nyn"><h2 class="h3">${t("nyn")}</h2><div class="nyn-i"><span class="dot">${ic("wallet", 22)}</span><p>${t("pc.nyn", { name: D.tenant, what: t("bookingAmount"), amount: "₹2,000" })}</p></div><button class="btn pri wide">${t("pc.review")}</button></section><h2 class="h2 sp">${t("pc.title")}</h2>` : "";
  return ownerShell(l, w, phone ? "today" : "confirm", phone ? t("today") : t("pc.title"), `${nyn}<p class="lead">${t("pc.sub")}</p><div class="${w >= 1440 ? "cols two" : "stack"}">${rows}</div>`);
}

// ---------- 5. Owner: Not received sheet, and "bed was taken" with a bed picker ----------
export function s5(l, w) {
  const t = mk(l);
  const sheet = `<section class="sheet"><i class="grab"></i><h2 class="h3">${t("nr5.title")}</h2><p class="help">${D.tenant} · ${t("bookingAmount")} · ₹2,000 · ${D.bk}</p><p><b>${t("nr5.ask", { name: D.tenant })}</b></p>
    <div class="chips"><span class="chip">${t("nr5.e1")}</span><span class="chip">${t("nr5.e2", { amount: "₹2,000" })}</span><span class="chip">${t("nr5.e3", { ref: D.bk })}</span></div>
    <label class="fld"><span>${t("reason")}</span><span class="input area err"></span><span class="help err-t">${t("nr5.req")}</span></label>
    <div class="row2"><button class="btn sec">${t("cancel")}</button><button class="btn pri">${t("nr5.send", { name: D.tenant })}</button></div></section>`;
  const taken = `<section class="sheet"><i class="grab"></i><span class="badge warn">${ic("clock", 16)}${t("late.title")}</span><p>${t("late.text", { name: D.tenant })}</p>
    <button class="btn pri wide">${tick(20)}${t("late.accept")}</button><button class="btn sec wide">${t("late.refund")}</button><p class="help">${t("late.refundHelp")}</p></section>`;
  return ownerShell(l, w, w < 768 ? "money" : "confirm", t("pc.title"), `<div class="scrimbox ${w >= 1440 ? "cols two" : "stack"}">${sheet}${taken}</div>`);
}

// ---------- 6. Owner: payment settings ----------
export function s6(l, w) {
  const t = mk(l);
  const feeLine = t("ps.fee", { fee: "₹53", amount: "₹2,000", pct: "2.6%" });
  const pausedBox = `<p class="warnbox">${ic("alert", 22)}<span>${t("ps.paused", { city: "Vijayawada", reason: t("ps.pausedReason") })}</span></p>`;
  const cards = `<section class="card pad"><div class="card-h"><b class="h3">${ic("phone", 22)} ${t("ps.upiCard")}</b><span class="btn sec sm">${ic("edit", 18)}${t("ps.change")}</span></div><b class="upiid">${D.upiId}</b><span>${D.payee}</span><span class="badge ok">${tick(16)}${t("ps.checkedOn", { date: t("ps.date") })}</span><p class="help">${t("ps.forAll")}</p><span class="btn ghost sm">+ ${t("ps.addOverride")}</span></section>
    <section class="card pad"><b class="h3">${ic("clock", 22)} ${t("ps.holdTitle")}</b><div class="chips">${[12, 24, 36, 48].map((n) => `<span class="chip ${n === 24 ? "sel" : ""}">${t("ps.hours", { n })}</span>`).join("")}</div><p class="help">${t("ps.holdHelp")}</p></section>
    <section class="card pad"><div class="card-h"><b class="h3">${ic("bank", 22)} ${t("ps.onlineCard")}</b></div><b>Razorpay</b><span class="badge ok">${tick(16)}${t("ps.linked")}</span><span>${t("ps.bank", { mask: "••1234" })}</span></section>`;
  // [label key, UPI on, online on, online paused by NivasGo]
  const types = [["bookingAmount", true, true, false], ["pc.rent", true, false, true], ["deposit", true, false, false]];
  let list;
  if (w >= 1440) {
    const row = ([k, u, o, pz]) => `<tr><td><b>${t(k)}</b></td><td>${sw(u, t(u ? "ps.on" : "ps.off"))}</td><td>${sw(o, t(o ? "ps.on" : "ps.off"))}${k === "bookingAmount" ? `<p class="help">${feeLine}</p>` : ""}${pz ? `<p class="help paused-s">${ic("alert", 16)} ${t("ps.paused.short")}</p>` : ""}${u && !o ? `<p class="help">${t("ps.lastOn")}</p>` : ""}</td></tr>`;
    list = `<table class="tbl"><thead><tr><th>${t("ps.type")}</th><th>${t("ps.byUpi")}</th><th>${t("ps.online")}</th></tr></thead><tbody>${types.map(row).join("")}</tbody></table>${pausedBox}`;
  } else {
    list = types.map(([k, u, o, pz]) => `<article class="card pad"><b class="h3">${t(k)}</b>${sw(u, t("ps.byUpi"))}${sw(o, t("ps.online"))}${k === "bookingAmount" ? `<p class="help">${feeLine}</p>` : ""}${pz ? pausedBox : ""}${u && !o ? `<p class="help">${t("ps.lastOn")}</p>` : ""}</article>`).join("");
  }
  const body = w >= 1440
    ? `<div class="cols two wide2"><div class="stack">${cards}</div><section class="card pad"><h2 class="h3">${t("ps.types")}</h2>${list}</section></div>`
    : `<div class="stack">${cards}<h2 class="h2 sp">${t("ps.types")}</h2>${list}</div>`;
  return ownerShell(l, w, w < 768 ? "more" : "settings", t("ps.title"), body);
}

// ---------- 7. Owner: add UPI ID (UPI ID + UPI name -> code -> NivasGo checks it against KYC) ----------
export function s7(l, w) {
  const t = mk(l);
  const stepper = (cur) => `<ol class="stepper">${["add2.s1", "add2.s2", "add2.s3"].map((k, i) => `<li class="${i === cur ? "cur" : i < cur ? "done" : ""}"><span class="num">${i < cur ? tick(16) : i + 1}</span><span>${t(k)}</span></li>`).join("")}</ol>`;
  const form = `<section class="card pad wizard">${stepper(0)}<p class="help">${t("add.step", { n: 1 })}</p><label class="fld"><span>${t("add2.id")}</span><span class="input">${D.upiId}</span></label><label class="fld"><span>${t("add2.name")}</span><span class="input">${D.payee}</span><span class="help">${t("add2.nameHelp")}</span></label><button class="btn pri wide">${t("add2.continue")}</button><p class="note">${t("add.next")}</p></section>`;
  const wait = `<section class="card pad wizard">${stepper(2)}<span class="badge warn">${ic("clock", 16)}${t("add2.waitTitle")}</span><div class="idcard"><b class="upiid">${D.upiId}</b><b class="payee">${D.payee}</b></div><p>${t("add2.waitText", { name: D.payee })}</p></section>`;
  return ownerShell(l, w, w < 768 ? "more" : "settings", t("add.title"), w >= 1440 ? `<div class="cols two">${form}${wait}</div>` : `<div class="stack">${form}${wait}</div>`);
}

// ---------- 8. Admin: online payment controls ----------
export function s8(l, w) {
  const t = mk(l);
  // [where, payment type, online allowed, reason, since, can end]
  const rules = [
    [t("ad.everywhere"), t("ad.all"), true, t("ad.r0"), t("ps.date"), false],
    ["Vijayawada", t("ad.all"), false, t("ad.r1"), t("ad.date1"), true],
    ["Sai Residency", t("pc.rent"), false, t("ad.r2"), t("ad.date2"), true],
  ];
  const pill = (ok) => `<span class="badge ${ok ? "ok" : "err"}">${ok ? t("ad.allowed") : t("ad.stopped")}</span>`;
  const table = w >= 1440
    ? `<table class="tbl"><thead><tr><th>${t("ad.where")}</th><th>${t("ad.type")}</th><th>${t("ad.online")}</th><th>${t("reason")}</th><th>${t("ad.since")}</th><th></th></tr></thead><tbody>${rules.map(([a, b, c, d, e, f]) => `<tr><td><b>${a}</b></td><td>${b}</td><td>${pill(c)}</td><td>${d}</td><td>${e}</td><td>${f ? `<span class="btn sec sm">${t("ad.end")}</span>` : ""}</td></tr>`).join("")}</tbody></table>`
    : rules.map(([a, b, c, d, e, f]) => `<article class="card pad rule"><div class="prow-h"><b>${a} · ${b}</b>${pill(c)}</div><p><span class="help">${t("reason")}:</span> ${d}</p><p class="help">${t("ad.since")}: ${e}</p>${f ? `<span class="btn sec sm">${t("ad.end")}</span>` : ""}</article>`).join("");
  const sel = (label, val) => `<label class="fld"><span>${label}</span><span class="input">${val}${ic("chev", 18)}</span></label>`;
  const form = `<section class="card pad"><h2 class="h3">${t("ad.add")}</h2><div class="fgrid">${sel(t("ad.where"), `${t("ad.operator")} · Sai Residency`)}${sel(t("ad.type"), t("pc.rent"))}<div class="fld"><span>${t("ad.action")}</span><div class="seg"><span>${t("ad.allow")}</span><span class="on">${t("ad.stop")}</span></div></div></div><label class="fld"><span>${t("ad.reasonReq")}</span><span class="input area">${t("ad.r2")}</span></label><button class="btn pri">${t("ad.save")}</button></section>`;
  const check = `<section class="card pad"><h2 class="h3">${t("ad.check")}</h2><p class="help">${t("ad.checkQ")}</p><p class="warnbox">${ic("alert", 22)}<span>${t("ad.checkRes", { op: "Sai Residency" })}</span></p></section>`;
  const hist = `<section class="card pad"><h2 class="h3">${t("ad.recent")}</h2><ul class="hist"><li>${t("ad.h1", { who: "Priya" })}<span class="help">${t("ad.date2")}</span></li><li>${t("ad.h2", { who: "Priya" })}<span class="help">${t("ad.date3")}</span></li></ul></section>`;
  const rulesBlock = `<section class="${w >= 1440 ? "card pad" : "stack"}"><h2 class="h3">${t("ad.active")}</h2>${table}</section>`;
  const body = `<p class="lead">${t("ad.intro")}</p>` + (w >= 1440 ? `<div class="stack">${rulesBlock}<div class="cols two">${form}<div class="stack">${check}${hist}</div></div></div>` : `<div class="stack">${rulesBlock}${form}${check}${hist}</div>`);
  return adminShell(l, w, t("ad.title"), body);
}

// ---------- 9. Admin: one owner's payment setup ----------
export function s9(l, w) {
  const t = mk(l);
  const op = "Sai Residency";
  const line = (k, v) => `<p><span class="help">${k}:</span> <b>${v}</b></p>`;
  const pick = `<label class="fld"><span>${t("ad.operator")}</span><span class="input">${op} · Hyderabad${ic("chev", 18)}</span></label>`;
  const acct = `<section class="card pad"><div class="prow-h"><h2 class="h3">${t("ow.acct")}</h2><span class="badge ok">${t("ow.active")}</span></div>${line(t("ow.provider"), "Razorpay")}${line(t("ow.linked"), "acc_N4kQ7Hq2")}${line(t("ow.bank"), "•• 4321")}<p class="help">${t("ow.updated", { date: t("ad.date2") })}</p><p class="help">${t("ow.acctHelp")}</p><div class="warnbox">${ic("clock", 22)}<span><b>${t("ow.pendTitle")}</b><br>${t("ow.pendNew", { acc: "acc_P8tR2Wm5", bank: "•• 7788" })}<br>${t("ow.pendWho", { who: "Priya", date: t("ow.pendDate") })}<br>${t("ow.pendHow")}</span></div><span class="btn pri sm">${t("ow.approve")}</span> <span class="btn sec sm">${t("ow.cancelChange")}</span><p class="help">${t("ow.approveHelp", { who: "Priya" })}</p></section>`;
  const track = `<section class="card pad"><div class="prow-h"><h2 class="h3">${t("ow.upiTitle")}</h2><span class="badge warn">${t("ow.notYet")}</span></div><p>${t("ow.upiRule")}</p>${line(t("ow.moveIns"), t("ow.of", { n: 2, m: 3 }))}${line(t("ow.days"), t("ow.of", { n: 41, m: 60 }))}<label class="fld"><span>${t("ad.reasonReq2")}</span><span class="input area">${t("ow.reasonEx")}</span></label><button class="btn pri">${t("ow.allow")}</button><p class="help">${t("ow.allowHelp")}</p></section>`;
  const types = [[t("bookingAmount"), true, ""], [t("pc.rent"), false, t("ad.r2")], [t("deposit"), true, ""]];
  const applies = `<section class="card pad"><h2 class="h3">${t("ow.applies")}</h2>${types.map(([n, ok, r]) => `<div class="prow-h"><span>${n}${r ? ` <span class="help">· ${t("reason")}: ${r}</span>` : ""}</span><span class="badge ${ok ? "ok" : "err"}">${ok ? t("ad.allowed") : t("ad.stopped")}</span></div>`).join("")}<p class="help">${t("ow.appliesHelp")}</p></section>`;
  const body = `<p class="lead">${t("ow.intro")}</p>${pick}` + (w >= 1440 ? `<div class="cols two"><div class="stack">${acct}${applies}</div>${track}</div>` : `<div class="stack">${acct}${track}${applies}</div>`);
  return adminShell(l, w, t("ow.title"), body, "ow.title");
}

// ---------- 10. Admin: Pay by UPI refunds not recorded in 7 days ----------
export function s10(l, w) {
  const t = mk(l);
  // [py, bk, amount, operator · property, first name, due since, refunded RF-]
  const rows = [
    ["<span class=\"nw\">PY-7K2Q9M</span>", "<span class=\"nw\">BK-HPG6U3</span>", "₹2,000", "Sai Residency", "Kiran", t("es.due1"), null],
    ["<span class=\"nw\">PY-3MX8TD</span>", "<span class=\"nw\">BK-Q4WN7A</span>", "₹3,500", "Indigo Co-living", "Anil", t("es.due2"), "<span class=\"nw\">RF-9VJ2KP</span>"],
  ];
  const st = (rf) => rf ? `<span class="badge ok">${t("es.refunded", { rf })}</span>` : `<span class="badge err">${t("es.notRefunded")}</span>`;
  const clear = `<span class="btn sec sm">${t("es.clear")}</span>`;
  const list = w >= 1440
    ? `<table class="tbl"><thead><tr><th>${t("es.payment")}</th><th>${t("es.amount")}</th><th>${t("ad.operator")}</th><th>${t("es.payer")}</th><th>${t("es.dueSince")}</th><th>${t("es.status")}</th><th></th></tr></thead><tbody>${rows.map(([py, bk, a, op, n, d, rf]) => `<tr><td><b>${py}</b><br><span class="help">${bk}</span></td><td>${a}</td><td>${op}</td><td>${n}</td><td>${d}</td><td>${st(rf)}</td><td>${clear}</td></tr>`).join("")}</tbody></table>`
    : rows.map(([py, bk, a, op, n, d, rf]) => `<article class="card pad rule"><div class="prow-h"><b>${a} · ${op}</b>${st(rf)}</div><p>${py} · ${bk} · ${n}</p><p class="help">${t("es.dueSince")}: ${d}</p>${clear}</article>`).join("");
  const sheet = `<section class="card pad"><h2 class="h3">${t("es.clearTitle", { py: rows[0][0] })}</h2><p>${t("es.clearText")}</p><label class="fld"><span>${t("ad.reasonReq2")}</span><span class="input area">${t("es.reasonEx")}</span></label><button class="btn pri">${t("es.clear")}</button></section>`;
  const body = `<p class="lead">${t("es.intro")}</p><div class="seg"><span class="on">${t("es.open")}</span><span>${t("es.cleared")}</span></div>` + (w >= 1440 ? `<div class="stack"><section class="card pad">${list}</section><div class="cols two">${sheet}<div></div></div></div>` : `<div class="stack">${list}${sheet}</div>`);
  return adminShell(l, w, t("es.title"), body, "es.title");
}
