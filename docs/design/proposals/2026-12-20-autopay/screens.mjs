// One function per AutoPay mockup screen: (l, w) -> HTML body. Demo data only (fake names, seed-style).
import { D, mk, ic, tick, tenantShell, ownerShell } from "./parts.mjs";

const R = { rent: "₹7,000", high: "₹780", max: "₹8,500", due: "Thu, 1 Jan", meterBy: "29 Dec", total: "₹7,640", elec: "₹640", units: "64", unit: "₹10" };
const rules = (t) =>
  `<ul class="ticks">${["ap.rule1", "ap.rule2", "ap.rule3", "ap.rule4"].map((k) => `<li>${tick(18)}<span>${t(k)}</span></li>`).join("")}</ul>`;
const rentCard = (t) =>
  `<section class="card pad"><div class="card-h"><h2 class="h3">${t("ap.rentTitle")}</h2><span class="badge ok">${t("ap.noPending")}</span></div><span class="help">${t("ap.nextRent")}</span><b>${t("ap.nextRentVal", { rent: R.rent, date: R.due })}</b></section>`;

// ---------- 1. Tenant: set up AutoPay ----------
export function s1(l, w) {
  const t = mk(l);
  const setup = `<section class="card pad"><h2 class="h3">${ic("clock")}${t("ap.setupTitle")}</h2><p>${t("ap.setupLead", { owner: D.owner })}</p>
    <label class="fld">${t("ap.max")}<span class="input"><b>${R.max}</b>${ic("edit", 18)}</span><span class="help">${t("ap.maxHelp", { rent: R.rent, high: R.high })}</span></label>
    <div class="fld">${t("ap.when")}<span class="help">${t("ap.whenVal")}</span></div>
    <button class="btn pri wide">${t("ap.setupBtn")}</button><p class="ok-note">${tick()}${t("ap.via")}</p></section>`;
  const know = `<section class="card pad"><h2 class="h3">${t("ap.rules")}</h2>${rules(t)}</section>`;
  const body = w >= 1440 ? `${rentCard(t)}<div class="cols two">${setup}${know}</div>` : `${rentCard(t)}${setup}${know}`;
  return tenantShell(l, w, t("ap.rentTitle"), body);
}

// ---------- 2. Tenant: AutoPay on (manage), the day-before notice, and Turn off ----------
export function s2(l, w) {
  const t = mk(l);
  const soon = `<section class="card pad notebox"><b>${t("ap.soonTitle", { amount: R.total })}</b><span class="help">${t("ap.soonBreak", { rent: R.rent, elec: R.elec, units: R.units, unit: R.unit })}</span></section>`;
  const on = `<section class="card pad"><div class="card-h"><h2 class="h3">${t("ap.name")}</h2><span class="badge ok">${tick(16)}${t("ap.on")}</span></div>
    <span class="help">${t("ap.nextCharge")}</span><b>${t("ap.nextChargeVal", { date: R.due, rent: R.rent })}</b><p class="help">${t("ap.meterNote", { owner: D.first, date: R.meterBy })}</p>
    <span class="help">${t("ap.upTo", { max: R.max })}</span>
    <h3 class="h3 sp">${t("ap.history")}</h3><ul class="hist"><li><span class="prow-m"><b>1 Dec · ₹7,420</b><span class="badge ok">${t("ap.paid")}</span></span><span class="help nw">PY-4M8R2K</span></li><li><span class="prow-m"><b>1 Nov · ₹7,780</b><span class="badge ok">${t("ap.paid")}</span></span><span class="help nw">PY-9T3W6B</span></li></ul>
    <div class="row2 sp"><button class="btn sec">${t("ap.changeMax")}</button><button class="btn ghost">${t("ap.turnOff")}</button></div></section>`;
  const sheet = `<div class="card pad scrimbox"><div class="sheet"><span class="grab"></span><h2 class="h3">${t("ap.offTitle")}</h2><p>${t("ap.offText", { month: l === "en" ? "January" : "జనవరి" })}</p><div class="row2"><button class="btn sec">${t("ap.keep")}</button><button class="btn pri">${t("ap.offBtn")}</button></div></div></div>`;
  return tenantShell(l, w, t("ap.rentTitle"), `${soon}${on}${sheet}`);
}

// ---------- 3. Tenant: a failed charge falls back to Pending rent + the reminder ----------
export function s3(l, w) {
  const t = mk(l);
  const month = t("oa.thisMonth");
  const fail = `<section class="card pad status bad"><div class="card-h"><h2 class="h3">${t("pendingRent")}</h2><span class="badge err">${ic("alert", 16)}${t("ap.failed")}</span></div>
    <b class="amt">${R.total}</b><span class="help">${t("ap.soonBreak", { rent: R.rent, elec: R.elec, units: R.units, unit: R.unit })}</span>
    <p>${t("ap.failReason", { reason: t("ap.reasonBalance") })}</p><button class="btn pri wide">${t("ap.payNow", { amount: R.total })}</button><p class="help">${t("ap.failNext", { month })}</p></section>`;
  const msg = `<section class="card pad"><span class="help">${t("ap.reminder")}</span><p class="note">${t("ap.reminderText", { month, place: D.place, reason: t("ap.reasonShort"), amount: R.total })}</p></section>`;
  return tenantShell(l, w, t("ap.rentTitle"), fail + msg);
}

// ---------- 4. Owner: who is on AutoPay (Residents) ----------
const PEOPLE = [
  ["Kiran Reddy", "101", "on"], ["Anil Varma", "102", "failed"], ["Priya Rao", "102", "cash"],
  ["Sneha Naidu", "201", "off"], ["Divya Sharma", "201", "on"],
];
function badge(t, s) {
  if (s === "on") return `<span class="badge ok">${tick(16)}${t("ap.on")}</span><span class="help">${t("ap.upTo", { max: R.max })}</span>`;
  if (s === "failed") return `<span class="badge err">${ic("alert", 16)}${t("ap.failedShort")}</span><span class="help">${t("oa.failedRow", { month: t("oa.thisMonth"), reason: t("ap.reasonShort"), amount: R.total })}</span>`;
  if (s === "off") return `<span class="badge neutral">${t("ap.off")}</span><span class="help">${t("oa.offBy", { name: "Sneha", date: "12 Dec" })}</span>`;
  return `<span class="badge neutral">${t("ap.notOn")}</span><span class="help">${t("oa.cash")}</span>`;
}
export function s4(l, w) {
  const t = mk(l);
  const sum = `<section class="card pad"><b>${t("oa.summary", { on: 9, all: 14 })}</b><span class="help">${t("oa.summaryNext", { date: R.due, amount: "₹63,500" })}</span></section>`;
  const chips = `<div class="chips"><span class="chip sel">${t("oa.all")}</span><span class="chip">${t("oa.failedChip", { n: 1 })}</span><span class="chip">${t("oa.onChip", { n: 9 })}</span><span class="chip">${t("oa.notChip", { n: 5 })}</span></div>`;
  const list = w >= 1440
    ? `<section class="card"><table class="tbl"><thead><tr><th>${t("resident")}</th><th>${t("oa.room")}</th><th>${t("oa.status")}</th></tr></thead><tbody>${PEOPLE.map(([n, r, s]) => `<tr><td><b>${n}</b></td><td>${r}</td><td><div class="stack tight">${badge(t, s)}</div></td></tr>`).join("")}</tbody></table></section>`
    : `<div class="stack">${PEOPLE.map(([n, r, s]) => `<section class="card pad"><div class="prow-m"><b>${n}</b><span class="help">${t("oa.room")} ${r}</span></div>${badge(t, s)}</section>`).join("")}</div>`;
  return ownerShell(l, w, "residents", t("residents"), sum + chips + list);
}

// ---------- 5. Owner: one resident's AutoPay, and the meter reading AutoPay needs ----------
export function s5(l, w) {
  const t = mk(l);
  const month = t("oa.thisMonth");
  const meter = `<section class="card pad nyn"><h2 class="h3">${ic("edit")}${t("oa.meterTitle", { month })}</h2><p class="help">${t("oa.meterHelp", { date: R.meterBy })}</p>
    <label class="fld">${t("oa.reading")}<span class="input">4,312</span><span class="help">${t("oa.lastReading", { n: "4,248", date: "28 Nov" })}</span></label>
    <b>${t("oa.elecCalc", { units: R.units, unit: R.unit, amount: R.elec })}</b><button class="btn pri wide">${t("save")}</button></section>`;
  const ap = `<section class="card pad"><div class="card-h"><h2 class="h3">${t("ap.name")}</h2><span class="badge ok">${tick(16)}${t("ap.on")}</span></div>
    <span class="help">${t("ap.nextCharge")}</span><b>${t("ap.nextChargeVal", { date: R.due, rent: R.rent })}</b><span class="help">${t("ap.upTo", { max: R.max })}</span>
    <h3 class="h3 sp">${t("oa.history")}</h3><ul class="hist"><li><span class="prow-m"><b>1 Dec · ₹7,420</b><span class="badge ok">${t("ap.paid")}</span></span></li><li><span class="prow-m"><b>1 Nov · ₹7,780</b><span class="badge ok">${t("ap.paid")}</span></span></li></ul>
    <p class="note">${t("oa.onlyResident")}</p></section>`;
  const body = w >= 1440 ? `<div class="cols two">${ap}${meter}</div>` : ap + meter;
  return ownerShell(l, w, "residents", "Kiran Reddy", body);
}
