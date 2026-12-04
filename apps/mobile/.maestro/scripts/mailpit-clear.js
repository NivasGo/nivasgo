// Empties the Mailpit inbox, so the next login code read for a number is the one just sent.
// (Each script is wrapped in a function so its names never clash with another script's.)
(function () {
  const mailpit = typeof MAILPIT_URL === "undefined" ? "http://localhost:8125" : MAILPIT_URL;
  const r = http.request(mailpit + "/api/v1/messages", { method: "DELETE" });
  if (!r.ok) throw new Error("Mailpit answered HTTP " + r.status + " (is the stack running?)");
})();
