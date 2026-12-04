// Fixture for "record rent": the seed raises no rent charges and no screen does (billing runs from the API), so
// this logs in as the owner with the code in output.code and raises this month's rent for their residents
// (POST /v1/billing/run, safe to repeat). Tokens stay in this script.
(function () {
  const api = typeof API_URL === "undefined" ? "http://localhost:8000" : API_URL;
  const post = (path, body, token) => {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    const r = http.post(api + path, { headers: headers, body: JSON.stringify(body) });
    if (!r.ok) throw new Error("POST " + path + " answered HTTP " + r.status);
    return JSON.parse(r.body);
  };
  const login = post("/v1/auth/otp/verify", {
    phone: PHONE,
    code: output.code,
    client: "mobile",
    language: "en",
  });
  output.code = null;
  if (login.status !== "logged_in")
    throw new Error("The demo owner could not log in: " + login.status);
  const ist = new Date(Date.now() + 330 * 60000); // the month in India
  const period = ist.getUTCFullYear() + "-" + ("0" + (ist.getUTCMonth() + 1)).slice(-2);
  const run = post("/v1/billing/run", { period: period }, login.auth.access_token);
  if (run.open_stays === 0) throw new Error("The demo owner has no residents to charge rent to");
})();
