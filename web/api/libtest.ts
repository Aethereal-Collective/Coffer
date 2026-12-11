export default async function handler(_req: any, res: any) {
  res.setHeader("Content-Type", "application/json");
  try {
    const mod = await import("./_lib/cofferAuth");
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, verify: typeof mod.verifyWalletLogin }));
  } catch (error) {
    res.statusCode = 500;
    res.end(
      JSON.stringify({
        ok: false,
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      })
    );
  }
}
