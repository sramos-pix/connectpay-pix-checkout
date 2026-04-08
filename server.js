import http from "http";
import fs from "fs";
import path from "path";
import url from "url";
import crypto from "crypto";

const PORT = process.env.PORT || 3000;

const CONNECTPAY_API_SECRET = process.env.CONNECTPAY_API_SECRET;
const CONNECTPAY_RECIPIENT_ID = process.env.CONNECTPAY_RECIPIENT_ID || "";
const CONNECTPAY_BASE_URL = "https://api.connectpay.vc";

const DEFAULT_CUSTOMER = {
  name: process.env.DEFAULT_CUSTOMER_NAME || "Cliente",
  email: process.env.DEFAULT_CUSTOMER_EMAIL || "cliente@exemplo.com",
  phone: process.env.DEFAULT_CUSTOMER_PHONE || "11999999999",
  document_type: (process.env.DEFAULT_CUSTOMER_DOCUMENT_TYPE || "CPF").toUpperCase(),
  document: process.env.DEFAULT_CUSTOMER_DOCUMENT || "62478000024",
};

const orders = new Map();

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function serveStatic(req, res) {
  const parsed = url.parse(req.url);
  let filePath = parsed.pathname === "/" ? "/index.html" : parsed.pathname;
  filePath = path.join(process.cwd(), "public", filePath);
  const publicRoot = path.join(process.cwd(), "public");
  if (!filePath.startsWith(publicRoot)) { res.writeHead(403); res.end("Forbidden"); return true; }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return false;
  const ext = path.extname(filePath).toLowerCase();
  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".js":   "text/javascript; charset=utf-8",
    ".css":  "text/css; charset=utf-8",
    ".png":  "image/png",
    ".jpg":  "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg":  "image/svg+xml",
  };
  res.writeHead(200, { "Content-Type": contentTypes[ext] || "application/octet-stream" });
  res.end(fs.readFileSync(filePath));
  return true;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { try { resolve(body ? JSON.parse(body) : {}); } catch (e) { reject(e); } });
  });
}

async function connectPayFetch(pathname, { method = "GET", body, apiSecret } = {}) {
  const secret = apiSecret || CONNECTPAY_API_SECRET;
  if (!secret) throw new Error("Falta CONNECTPAY_API_SECRET.");
  const r = await fetch(`${CONNECTPAY_BASE_URL}${pathname}`, {
    method,
    headers: { "api-secret": secret, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

function cleanDigits(s) { return String(s || "").replace(/\D+/g, ""); }

function mergeCustomer(input) {
  const c = input || {};
  return {
    name:          (c.name          || DEFAULT_CUSTOMER.name).toString().trim()          || DEFAULT_CUSTOMER.name,
    email:         (c.email         || DEFAULT_CUSTOMER.email).toString().trim()         || DEFAULT_CUSTOMER.email,
    phone:         cleanDigits(c.phone         || DEFAULT_CUSTOMER.phone)                || cleanDigits(DEFAULT_CUSTOMER.phone),
    document_type: (c.document_type || DEFAULT_CUSTOMER.document_type).toString().trim().toUpperCase() || DEFAULT_CUSTOMER.document_type,
    document:      cleanDigits(c.document      || DEFAULT_CUSTOMER.document)             || cleanDigits(DEFAULT_CUSTOMER.document),
  };
}

let serverPublicIp = "177.0.0.1";
fetch("https://api.ipify.org?format=json")
  .then(r => r.json())
  .then(d => { if (d.ip) serverPublicIp = d.ip; })
  .catch(() => {});

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && serveStatic(req, res)) return;
    const parsed = url.parse(req.url, true);

    if (req.method === "GET" && parsed.pathname === "/health") {
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && parsed.pathname === "/create-charge") {
      const { amount, description, customer, api_secret: reqApiSecret } = await readJson(req);
      const activeSecret = reqApiSecret || CONNECTPAY_API_SECRET;
      if (!activeSecret) return sendJson(res, 400, { error: "Falta chave API." });
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0)
        return sendJson(res, 400, { error: "amount invalido" });
      if (typeof description !== "string" || description.trim().length < 2)
        return sendJson(res, 400, { error: "description invalida" });

      const orderId = crypto.randomUUID();
      orders.set(orderId, { txId: null, status: "PENDING", amount, description, apiSecret: activeSecret });
      const cust = mergeCustomer(customer);
      const clientIp = req.headers["x-forwarded-for"]?.toString()?.split(",")[0]?.trim() || serverPublicIp;

      const txPayload = {
        external_id: orderId,
        total_amount: amount,
        payment_method: "PIX",
        webhook_url: process.env.CONNECTPAY_WEBHOOK_URL || "https://webhook.site/connectpay-local",
        ip: clientIp,
        items: [{ id: "item_001", title: description, description, price: amount, quantity: 1, is_physical: false }],
        customer: cust,
      };

      const r = await connectPayFetch("/v1/transactions", { method: "POST", body: txPayload, apiSecret: activeSecret });
      if (!r.ok || r.data?.hasError)
        return sendJson(res, r.status || 400, { error: "Falha ao criar transacao", details: r.data });

      const txId = r.data?.id;
      const status = r.data?.status || "PENDING";
      const qrCodeText = r.data?.pix?.payload;
      if (!txId || !qrCodeText)
        return sendJson(res, 500, { error: "Resposta nao trouxe id/pix.payload", raw: r.data });

      orders.set(orderId, { txId, status, amount, description, apiSecret: activeSecret });
      return sendJson(res, 200, { orderId, transactionId: txId, status, qrCodeText });
    }

    if (req.method === "GET" && parsed.pathname.startsWith("/charge-status/")) {
      const orderId = parsed.pathname.split("/").pop();
      const order = orders.get(orderId);
      if (!order) return sendJson(res, 404, { error: "Pedido nao encontrado" });
      if (!order.txId) return sendJson(res, 409, { error: "Transacao ainda nao criada" });
      const r = await connectPayFetch(`/v1/transactions/${encodeURIComponent(order.txId)}`, { apiSecret: order.apiSecret });
      if (!r.ok) return sendJson(res, r.status, { error: "Falha ao consultar transacao", details: r.data });
      const apiStatus = r.data?.status || order.status || "PENDING";
      orders.set(orderId, { ...order, status: apiStatus });
      return sendJson(res, 200, { status: apiStatus });
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  } catch (e) {
    sendJson(res, 500, { error: e.message });
  }
});

server.listen(PORT, () => console.log(`Checkout PIX rodando em http://localhost:${PORT}`));
