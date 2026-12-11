/**
 * HTTP 402 Sealed-RFQ Gateway (x402 adapter for SilentTender on QDay Aevum 44005).
 * When an AI agent requests a gated compute/audit resource without an on-chain settled RFP receipt,
 * returns HTTP 402 Payment Required with SilentTender sealed-bid auction parameters.
 * Once the RFP is awarded & settled on QDay Aevum, passing `X-SilentTender-RFP: <id>` unlocks the resource.
 */
import "dotenv/config";
import http from "node:http";
import { createPublicClient, http as viemHttp, defineChain, formatUnits } from "viem";
import { SILENT_TENDER_ABI } from "./abi.mjs";

const PORT = Number(process.env.X402_PORT || 4020);
const RPC_URL = process.env.AEVUM_RPC_URL || "https://rpc-test.qday.info";
const TENDER_ADDRESS = process.env.SILENT_TENDER_ADDRESS;
const TOKEN_ADDRESS = process.env.TUSD8_ADDRESS || "0x456569838f1d43009A91ebA4263147Afd7233483";

const aevum = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
});

const client = createPublicClient({ chain: aevum, transport: viemHttp(RPC_URL) });

const server = http.createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");

  if (req.url === "/health") {
    res.writeHead(200);
    res.end(JSON.stringify({ ok: true, protocol: "x402-silenttender", chainId: 44005, tender: TENDER_ADDRESS || null }));
    return;
  }

  const rfpIdHeader = req.headers["x-silenttender-rfp"];
  if (!rfpIdHeader || !TENDER_ADDRESS) {
    res.writeHead(402, {
      "X-Payment-Protocol": "x402-silenttender-v1",
      "X-Chain-Id": "44005",
      "X-Token": TOKEN_ADDRESS,
    });
    res.end(
      JSON.stringify({
        error: "Payment Required (Sealed-Bid Reverse Auction)",
        protocol: "SilentTender x402",
        chainId: 44005,
        token: "tUSD8",
        contract: TENDER_ADDRESS || "SET_SILENT_TENDER_ADDRESS",
        instructions: "Open or settle an RFP on SilentTender, then retry with header X-SilentTender-RFP: <rfpId>",
      })
    );
    return;
  }

  try {
    const rfp = await client.readContract({
      address: TENDER_ADDRESS,
      abi: SILENT_TENDER_ABI,
      functionName: "getRFP",
      args: [BigInt(rfpIdHeader)],
    });
    // Status 1=Awarded, 2=Delivered, 3=Completed
    if (rfp.status < 1 || rfp.status > 3) {
      res.writeHead(402);
      res.end(JSON.stringify({ error: "RFP not yet awarded/settled on-chain", status: rfp.status }));
      return;
    }

    res.writeHead(200);
    res.end(
      JSON.stringify({
        unlocked: true,
        rfpId: rfp.id.toString(),
        winningVendor: rfp.winningVendor,
        settledAmount: `${formatUnits(rfp.winningBid, 6)} tUSD8`,
        deliverablePayload: {
          auditStatus: "VERIFIED_ON_CHAIN",
          network: "QDay Aevum Testnet (44005)",
          timestamp: new Date().toISOString(),
        },
      })
    );
  } catch (err) {
    res.writeHead(500);
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
  }
});

server.listen(PORT, () => {
  console.log(`SilentTender x402 Sealed-RFQ Gateway listening on http://127.0.0.1:${PORT}`);
});
