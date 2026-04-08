import crypto from "crypto";

const CONNECTPAY_BASE_URL = "https://api.connectpay.vc";

const DEFAULT_CUSTOMER = {
  name:          process.env.DEFAULT_CUSTOMER_NAME          || "Cliente",
  email:         process.env.DEFAULT_CUSTOMER_EMAIL         || "cliente@exemplo.com",
  phone:         process.env.DEFAULT_CUSTOMER_PHONE         || "11999999999",
  document_type: (process.env.DEFAULT_CUSTOMER_DOCUMENT_TYPE || "CPF").toUpperCase(),
  document:      process.env.DEFAULT_CUSTOMER_DOCUMENT      || "62478000024",
};

function cleanDigits(s) { return String(s || "").replace(/\D+/g, ""); }

function mergeCustomer(input) {
  const c = input || {};
  return {
    name:          (c.name          || DEFAULT_CUSTOMER.name).toString().trim()                        || DEFAULT_CUSTOMER.name,
    email:         (c.email         || DEFAULT_CUSTOMER.email).toString().trim()                       || DEFAULT_CUSTOMER.email,
    phone:         cleanDigits(c.phone    || DEFAULT_CUSTOMER.phone)                                   || cleanDigits(DEFAULT_CUSTOMER.phone),
    document_type: (c.document_type || DEFAULT_CUSTOMER.document_type).toString().trim().toUpperCase() || DEFAULT_CUSTOMER.document_type,
    document:      cleanDigits(c.document || DEFAULT_CUSTOMER.document)                                || cleanDigits(DEFAULT_CUSTOMER.document),
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { amount, description, customer, api_secret: reqApiSecret } = req.body || {};
  const activeSecret = reqApiSecret || process.env.CONNECTPAY_API_SECRET;
  if (!activeSecret)
    return res.status(400).json({ error: "Falta chave API. Preencha o campo ou configure CONNECTPAY_API_SECRET na Vercel." });

  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0)
    return res.status(400).json({ error: "amount invalido" });
  if (typeof description !== "string" || description.trim().length < 2)
    return res.status(400).json({ error: "description invalida" });

  const orderId = crypto.randomUUID();
  const cust    = mergeCustomer(customer);
  const ip      = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "177.0.0.1";

  const txPayload = {
    external_id:    orderId,
    total_amount:   amount,
    payment_method: "PIX",
    webhook_url:    process.env.CONNECTPAY_WEBHOOK_URL || "https://webhook.site/connectpay-local",
    ip,
    items: [{ id: "item_001", title: description, description, price: amount, quantity: 1, is_physical: false }],
    customer: cust,
  };

  const r = await fetch(`${CONNECTPAY_BASE_URL}/v1/transactions`, {
    method:  "POST",
    headers: { "api-secret": activeSecret, "Content-Type": "application/json" },
    body:    JSON.stringify(txPayload),
  });

  const data = await r.json().catch(() => ({}));
  if (!r.ok || data?.hasError)
    return res.status(r.status || 400).json({ error: "Falha ao criar transacao", details: data });

  const txId       = data?.id;
  const status     = data?.status || "PENDING";
  const qrCodeText = data?.pix?.payload;
  if (!txId || !qrCodeText)
    return res.status(500).json({ error: "Resposta nao trouxe id/pix.payload", raw: data });

  // Codifica txId + apiSecret no orderId para o polling usar a chave certa
  const token = Buffer.from(JSON.stringify({ txId, apiSecret: activeSecret })).toString("base64url");
  return res.status(200).json({ orderId: token, transactionId: txId, status, qrCodeText });
}
