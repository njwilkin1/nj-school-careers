// Optional extension for the offline Cloud audit harness. This fixture has no network client.

const payments = new Map();
const receipts = new Set();
const challenges = new Map();
const sessions = new Map();
const submissions = new Set();
const mail = [];
const testEmail = "payroll@example.invalid";
let priority = false;
let reconciliationEvents = [];
let suppressCheckout = false;

const products = {
  cs_test_standard: ["Standard Job Posting", 14900],
  cs_test_featured: ["Featured Job Visibility", 7900],
  cs_test_urgent: ["Urgent Hiring Promotion", 14900],
  cs_test_unknown: ["Unknown product", 14900],
};

function json(response, status, data) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(data));
}

async function input(request) {
  let data = "";
  for await (const chunk of request) data += chunk;
  return JSON.parse(data);
}

export async function handleBillingMock(request, response) {
  const { pathname, searchParams } = new URL(request.url, "http://127.0.0.1");
  const { method } = request;
  const send = (data, status = 200) => { json(response, status, data); return true; };

  if (pathname === "/audit/billing-state") return send({
    payments: [...payments.values()], receipts: [...receipts], mail, priority,
  });
  if (pathname === "/audit/billing-controls" && method === "POST") {
    const data = await input(request);
    reconciliationEvents = data.events ?? [];
    suppressCheckout = !!data.suppressCheckout;
    return send({ ok: true });
  }
  if (pathname === "/emails" && method === "POST") {
    const message = await input(request);
    mail.push(message);
    return send({ id: `mail-${mail.length}` });
  }
  if (pathname === "/audit/mail") return send(mail.filter((message) => [message.to].flat().includes("auditor@example.invalid")));

  if (pathname === "/v1/events") return send({ object: "list", data: reconciliationEvents, has_more: false });
  if (pathname === "/v1/subscriptions/sub_fixture") {
    return send({ id: "sub_fixture", status: "active", items: {
      has_more: false, data: [{ price: { product: { name: "Priority Job Alerts" } } }],
    } });
  }
  if (pathname === "/v1/invoices/in_fixture") return send({ id: "in_fixture", subscription: "sub_fixture", status: "paid" });
  if (pathname === "/v1/invoices/in_fixture/lines") return send({ object: "list", has_more: false, data: [{
    amount: 1000, subscription: "sub_fixture", type: "subscription", proration: false,
    period: { start: 1_800_000_000, end: 1_900_000_000 },
  }] });
  const checkout = pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)(?:\/(line_items))?$/);
  if (checkout) {
    const [, id, lines] = checkout;
    if (lines) {
      const [name, cents] = products[id] ?? ["Priority Job Alerts", 1000];
      return send({ object: "list", has_more: false, data: [{
        quantity: 1, price: { product: { name }, currency: "usd", unit_amount: cents },
      }] });
    }
    return send({
      id, payment_status: id.endsWith("_unpaid") ? "unpaid" : "paid", mode: "subscription",
      subscription: "sub_fixture",
    });
  }

  if (pathname === "/rest/v1/billing_webhook_receipts") {
    const id = searchParams.get("event_id")?.slice(3);
    const rows = [...receipts].filter((item) => id ? item === id : searchParams.get("event_id")?.includes(item))
      .map((event_id) => ({ event_id }));
    return send(rows);
  }
  if (pathname === "/rest/v1/employer_orders") {
    const filter = searchParams.get("stripe_payment_id");
    return send([...payments].flatMap(([key]) => filter?.includes(key) ? [{ id: key, stripe_payment_id: key }] : []));
  }
  if (pathname === "/rest/v1/rpc/billing_dependency_check") return send([]);
  if (pathname === "/rest/v1/rpc/record_employer_checkout") {
    if (suppressCheckout) return send({ code: "PGRST202", message: "Synthetic unavailable RPC" }, 404);
    const args = await input(request);
    if (receipts.has(args.p_event_id)) return send("duplicate");
    receipts.add(args.p_event_id);
    if (payments.has(args.p_stripe_payment_id)) return send("duplicate");
    payments.set(args.p_stripe_payment_id, args);
    return send("created");
  }
  if (pathname === "/rest/v1/rpc/sync_priority_billing") {
    const args = await input(request);
    if (receipts.has(args.p_event_id)) return send("duplicate");
    receipts.add(args.p_event_id);
    if (args.p_action === "end") {
      priority = false;
      return send("ended");
    }
    if (!args.p_paid_through) return send({ message: "Synthetic missing paid-through date" }, 400);
    priority = true;
    return send("updated");
  }
  if (pathname === "/rest/v1/rpc/issue_employer_email_challenge") {
    const args = await input(request);
    if (args.p_email !== testEmail || challenges.has(args.p_email)) return send(false);
    challenges.set(args.p_email, args.p_code_hash);
    return send(true);
  }
  if (pathname === "/rest/v1/rpc/verify_employer_email_challenge") {
    const args = await input(request);
    if (challenges.get(args.p_email) !== args.p_code_hash) return send(false);
    challenges.delete(args.p_email);
    sessions.set(args.p_session_hash, args.p_email);
    return send(true);
  }
  if (pathname === "/rest/v1/rpc/submit_employer_job") {
    const args = await input(request);
    if (!sessions.has(args.p_session_hash)) return send({ status: "unauthorized" });
    if (submissions.has(args.p_request_id)) return send({ status: "duplicate" });
    submissions.add(args.p_request_id);
    return send({ status: "created" });
  }
  return false;
}
