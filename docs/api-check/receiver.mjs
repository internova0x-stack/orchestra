// Stand-in for a bank's webhook receiver: checks Orchestra-Signature on every delivery and logs it.
import https from "node:https";
import { readFileSync, appendFileSync, existsSync } from "node:fs";
import { createHmac, timingSafeEqual } from "node:crypto";
const dir = "/var/tmp/orch-hooks";
https.createServer({ key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) }, (req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const secrets = existsSync(`${dir}/secrets.json`) ? JSON.parse(readFileSync(`${dir}/secrets.json`, "utf8")) : {};
    const secret = secrets[req.url] ?? null;
    const sig = req.headers["orchestra-signature"] ?? "";
    const m = /^t=(\d+),v1=([0-9a-f]+)$/.exec(sig);
    let verified = false, fresh = false;
    if (m && secret) {
      const expect = createHmac("sha256", secret).update(`${m[1]}.${body}`).digest("hex");
      verified = expect.length === m[2].length && timingSafeEqual(Buffer.from(expect), Buffer.from(m[2]));
      fresh = Math.abs(Date.now() / 1000 - Number(m[1])) < 300;
    }
    let type = null; try { type = JSON.parse(body).type; } catch {}
    const fail = req.url.startsWith("/fail") && !existsSync(`${dir}/healed`);
    appendFileSync(`${dir}/deliveries.jsonl`, JSON.stringify({ at: new Date().toISOString(), path: req.url, type, verified, fresh, status: fail ? 500 : 200, ua: req.headers["user-agent"], body }) + "\n");
    res.writeHead(fail ? 500 : 200, { "content-type": "application/json" }).end(fail ? '{"error":"down"}' : '{"ok":true}');
  });
}).listen(8443, () => console.log("receiver on 8443"));
