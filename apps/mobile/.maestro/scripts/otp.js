// Reads the login code sent to PHONE. The dev SMS/WhatsApp adapters mirror every message into Mailpit with the
// subject "auth.otp to <phone>" (packages/e2e/stack.ts codeFromMailpit does the same). The code goes into
// output.code only: never printed. Waits up to 30 s for the worker to send it.
(function () {
  const mailpit = typeof MAILPIT_URL === "undefined" ? "http://localhost:8125" : MAILPIT_URL;
  const subject = "auth.otp to " + PHONE;
  const deadline = Date.now() + 30000;
  let code = null;
  while (code === null && Date.now() < deadline) {
    const list = JSON.parse(http.get(mailpit + "/api/v1/messages?limit=50").body);
    const hit = (list.messages || []).filter((m) => m.Subject.indexOf(subject) >= 0)[0];
    if (hit) {
      const msg = JSON.parse(http.get(mailpit + "/api/v1/message/" + hit.ID).body);
      const found = /\b(\d{6})\b/.exec(msg.Text.split("\n--\n")[0]);
      if (found) code = found[1];
    }
  }
  if (code === null) {
    throw new Error(
      "No login code for the demo number in Mailpit within 30 s (is the worker running?)",
    );
  }
  output.code = code;
})();
