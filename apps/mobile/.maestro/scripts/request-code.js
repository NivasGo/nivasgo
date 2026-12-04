// Asks the API for a login code for PHONE (used by the owner fixture; the app asks for its own).
(function () {
  const api = typeof API_URL === "undefined" ? "http://localhost:8000" : API_URL;
  const r = http.post(api + "/v1/auth/otp/request", {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: PHONE, language: "en" }),
  });
  if (r.status !== 202) throw new Error("POST /v1/auth/otp/request answered HTTP " + r.status);
})();
