import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Web and admin on DIFFERENT hosts. Cookies are scoped by host, not port, so on one host
// (localhost:3100 vs localhost:3101) the browser would send admin cookies to the web app. In
// production they are separate domains; 127.0.0.1 vs localhost reproduces that locally.
export const WEB_URL = process.env.E2E_WEB_URL ?? "http://localhost:3100";
export const ADMIN_URL = process.env.E2E_ADMIN_URL ?? "http://127.0.0.1:3101";
export const API_URL = process.env.E2E_API_URL ?? "http://localhost:8000";
export const MAILPIT_URL = process.env.E2E_MAILPIT_URL ?? "http://localhost:8125";

/** Seeded owner (scripts/seed.py) with properties and approved photos. */
export const SEED_OWNER_PHONE = "+919000010001";

const composeFile = fileURLToPath(new URL("../../infra/docker-compose.yml", import.meta.url));

/** `docker compose exec` against the local stack (dev only: never point this at a shared env). */
export function compose(...args: string[]): string {
  return execFileSync("docker", ["compose", "-f", composeFile, "exec", "-T", ...args], {
    encoding: "utf8",
  });
}

/** Phones whose account exists already (bootstrapped or signed up in this run): logIn logs them in by email. */
export const existingAccounts = new Set<string>();

/**
 * scripts/bootstrap on the local stack (an owner, admin or other platform role). The account's login is its demo
 * email (demo<number>@example.com) with SEED_DEMO_PASSWORD, which is passed through, never printed.
 */
export function bootstrapAccount(...args: string[]): string {
  const phone = args[args.indexOf("--phone") + 1];
  if (phone) existingAccounts.add(phone);
  return compose("-e", "SEED_DEMO_PASSWORD", "api", "python", "-m", "scripts.bootstrap", ...args);
}

/** Clears OTP rate-limit counters in the LOCAL database (tests that log the same owner in often). */
export function clearRateLimits(): void {
  compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qc", "DELETE FROM rate_limit_events");
}

/**
 * A random fictional test number, +91 90005 xxxxx: only 9000 numbers in tests (scripts/ci/check-test-numbers.mjs),
 * so no run ever messages a real person. The seed uses +91 90000 1xxxx and the API tests +91 9000 2xxxxx-9xxxxx.
 */
export function randomPhone(): string {
  // A random start, then consecutive numbers: one process (Playwright runs one worker) never repeats one.
  phoneCounter = (phoneCounter + 1) % 100_000;
  return `+9190005${String(phoneCounter).padStart(5, "0")}`;
}
let phoneCounter = Math.floor(Math.random() * 100_000);

/** Mailpit messages whose code a test already used: a later login never picks up an old code. */
const usedMessages = new Set<string>();

type MailpitSummary = {
  ID: string;
  Subject: string;
  Created: string;
  To?: { Address: string }[];
};

/**
 * The newest email to `address` sent after `since` whose subject contains `subject` (local email goes to
 * Mailpit over SMTP): its text, 6-digit code (if any) and first NivasGo link (if any).
 */
export async function emailFromMailpit(
  address: string,
  since: Date,
  subject = "",
): Promise<{ text: string; code: string | null; link: string | null }> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const list = (await (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=50`)).json()) as {
      messages: MailpitSummary[];
    };
    const hit = list.messages.find(
      (m) =>
        !usedMessages.has(m.ID) &&
        m.Subject.includes(subject) &&
        (m.To ?? []).some((t) => t.Address.toLowerCase() === address.toLowerCase()) &&
        new Date(m.Created).getTime() >= since.getTime() - 1000,
    );
    if (hit) {
      usedMessages.add(hit.ID);
      const msg = (await (await fetch(`${MAILPIT_URL}/api/v1/message/${hit.ID}`)).json()) as {
        Text: string;
      };
      const code = /\b(\d{6})\b/.exec(msg.Text)?.[1] ?? null;
      const link =
        /(https?:\/\/[^\s)]+\/(?:verify-email|reset-password|login|forgot-password|guest\/confirm)[^\s)]*)/
          .exec(msg.Text)?.[1]
          ?.replace(/[.,]$/, "") ?? null;
      return { text: msg.Text, code, link };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email to ${address} in Mailpit within 20s (is the worker running?)`);
}

/**
 * The OTP sent to `phone` after `since`, read from Mailpit. In APP_ENV=development the log adapter
 * mirrors SMS/WhatsApp into Mailpit with the subject "[DEV <channel>] auth.otp to <phone>".
 */
export async function otpFromMailpit(phone: string, since: Date): Promise<string> {
  return codeFromMailpit("auth.otp", phone, since);
}

/** +919000599999 -> +91XXXXXX9999, as the staging inbox shows it (apps/api/app/notifications/adapters.py). */
const maskPhone = (phone: string) =>
  `+${phone.slice(1, 3)}${"X".repeat(phone.length - 7)}${phone.slice(-4)}`;

/** The 6-digit code of the latest `event` message (auth.otp, resident.consent_code) sent to `phone`. */
export async function codeFromMailpit(event: string, phone: string, since: Date): Promise<string> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const list = (await (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=50`)).json()) as {
      messages: MailpitSummary[];
    };
    const hit = list.messages.find(
      (m) =>
        !usedMessages.has(m.ID) &&
        (m.Subject.includes(`${event} to ${phone}`) ||
          // The staging inbox (SMS_ADAPTER=mailpit, deploy/compose.local.yml with APP_ENV=staging) masks the number.
          (event === "auth.otp" && m.Subject.includes(`SMS to ${maskPhone(phone)}`))) &&
        new Date(m.Created).getTime() >= since.getTime() - 1000,
    );
    if (hit) {
      usedMessages.add(hit.ID);
      const msg = (await (await fetch(`${MAILPIT_URL}/api/v1/message/${hit.ID}`)).json()) as {
        Text: string;
      };
      const body = msg.Text.split("\n--\n")[0] ?? "";
      const code = /\b(\d{6})\b/.exec(body)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No ${event} for ${phone} in Mailpit within 20s (is the worker running?)`);
}

/** Text of the newest Mailpit message whose subject contains `subjectPart`, sent after `since`. */
export async function messageFromMailpit(subjectPart: string, since: Date): Promise<string> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const list = (await (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=50`)).json()) as {
      messages: MailpitSummary[];
    };
    const hit = list.messages.find(
      (m) =>
        m.Subject.includes(subjectPart) && new Date(m.Created).getTime() >= since.getTime() - 1000,
    );
    if (hit) {
      const msg = (await (await fetch(`${MAILPIT_URL}/api/v1/message/${hit.ID}`)).json()) as {
        Text: string;
      };
      return msg.Text;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No "${subjectPart}" message in Mailpit within 20s (is the worker running?)`);
}
