// Demo vendor API + dashboard. Paid endpoint modes: ok | fail | silent.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { listEscrows } from "./escrow.js";

const PRICE = 0.05; // testnet units per call

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const json = (code, obj) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  if (url.pathname === "/price") return json(200, { price: PRICE, vendor: "demo-vendor" });
  if (url.pathname === "/quote") {
    const mode = url.searchParams.get("mode") || "ok";
    if (mode === "silent") return; // never answers -> timeout refund
    if (mode === "fail") return json(502, { error: "vendor failure" });
    return json(200, { symbol: "XLM-USD", price: 0.42, ts: Date.now() });
  }
  if (url.pathname === "/escrows") return json(200, await listEscrows());
  if (url.pathname === "/") {
    const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(html);
  }
  json(404, { error: "not found" });
});

server.listen(8787, () => console.log("SALT vendor+dashboard http://localhost:8787"));
