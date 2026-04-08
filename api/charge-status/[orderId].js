const CONNECTPAY_BASE_URL = "https://api.connectpay.vc";

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const { orderId } = req.query;

  let txId, apiSecret;
  try {
    const decoded = JSON.parse(Buffer.from(orderId, "base64url").toString("utf-8"));
    txId      = decoded.txId;
    apiSecret = decoded.apiSecret || process.env.CONNECTPAY_API_SECRET;
  } catch {
    return res.status(400).json({ error: "orderId invalido" });
  }

  if (!txId)      return res.status(400).json({ error: "txId ausente no token" });
  if (!apiSecret) return res.status(400).json({ error: "Chave API ausente" });

  const r = await fetch(`${CONNECTPAY_BASE_URL}/v1/transactions/${encodeURIComponent(txId)}`, {
    headers: { "api-secret": apiSecret, "Content-Type": "application/json" },
  });

  const data = await r.json().catch(() => ({}));
  if (!r.ok) return res.status(r.status).json({ error: "Falha ao consultar transacao", details: data });

  return res.status(200).json({ status: data?.status || "PENDING" });
}
