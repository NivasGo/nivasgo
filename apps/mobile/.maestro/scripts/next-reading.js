// Fixture for the meter-readings flow: the next reading to type (57 units above the last one of the first Orchid House resident with no reading this
// month, in the app's row order), so the flow also works after an earlier run used up some rows. Logs in as the owner (email + password, docs/adr/0036); tokens stay here.
// Sets output.reading.
(function () {
  const api = typeof API_URL === "undefined" ? "http://localhost:8000" : API_URL;
  const json = (r, what) => {
    if (!r.ok) throw new Error(what + " answered HTTP " + r.status);
    return JSON.parse(r.body);
  };
  const login = json(
    http.post(api + "/v1/auth/password/login", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "demo" + PHONE.slice(3) + "@example.com",
        password: DEMO_PASSWORD,
        client: "mobile",
      }),
    }),
    "login",
  );
  const auth = {
    Authorization: "Bearer " + login.access_token,
    "Content-Type": "application/json",
  };
  const props = json(http.get(api + "/v1/properties", { headers: auth }), "properties");
  const orchid = (props.items || props).filter((p) => p.name === "Orchid House")[0];
  if (!orchid) throw new Error("Orchid House is not this owner's property");
  const ist = new Date(Date.now() + 330 * 60000);
  const month = ist.getUTCFullYear() + "-" + ("0" + (ist.getUTCMonth() + 1)).slice(-2);
  const list = json(
    http.get(api + "/v1/properties/" + orchid.id + "/meter-readings?month=" + month, {
      headers: auth,
    }),
    "meter readings",
  );
  const rows = list.rows
    .filter((r) => !r.this_month && r.last)
    .sort((a, b) => (a.room + a.bed).localeCompare(b.room + b.bed, undefined, { numeric: true }));
  if (rows.length === 0)
    throw new Error("Every Orchid House resident already has this month's reading: reseed");
  output.reading = String(rows[0].last.reading + 57);
})();
