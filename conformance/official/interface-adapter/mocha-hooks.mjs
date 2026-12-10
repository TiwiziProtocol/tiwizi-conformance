// Root hooks loaded with `mocha --require`. They only tell the adapter which upstream test is running so
// requests can be attributed; they do not alter any upstream test, input or assertion.
const url = process.env.ADAPTER_URL;
const tell = (title) =>
  fetch(`${url}/__test-context`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title }),
  }).catch(() => {});
export const mochaHooks = {
  async beforeEach() {
    await tell(this.currentTest?.fullTitle() ?? null);
  },
  async afterEach() {
    await tell(null);
  },
};
