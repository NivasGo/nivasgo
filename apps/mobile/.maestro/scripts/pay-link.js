// Fixture for the meter-readings flow: a rent pay link (not sent to anyone) for an Orchid House resident whose
// Pending rent includes electricity. Logs in as the owner (email + password, docs/adr/0036); tokens stay here.
// Run after raise-rent.js. Sets output.payToken for `openLink: nivasgo://pay/${output.payToken}`.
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
  const residents = json(
    http.get(api + "/v1/properties/" + orchid.id + "/residents?state=current&limit=100", {
      headers: auth,
    }),
    "residents",
  ).items.filter((r) => r.pending_rent_paise > 0);
  for (const r of residents) {
    const made = json(
      http.post(api + "/v1/stays/" + r.stay_id + "/payment-link", {
        headers: auth,
        body: JSON.stringify({ purpose: "rent", send: false }),
      }),
      "payment-link",
    );
    const token = made.url.split("/").pop().split("?")[0];
    const link = json(http.get(api + "/v1/pay/" + token), "pay link");
    if (link.pending && link.pending.electricity.length > 0) {
      output.payToken = token;
      return;
    }
  }
  throw new Error("No Orchid House resident has electricity in Pending rent");
})();
