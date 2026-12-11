export default function handler(_req: any, res: any) {
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json");
  res.end(
    JSON.stringify({ ok: true, service: "coffer-auth", runtime: "node", node: process.version })
  );
}
