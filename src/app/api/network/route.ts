import net from "node:net";
import os from "node:os";

export const runtime = "nodejs";

export interface NetworkAddressInfo {
  interfaceName: string;
  ip: string;
  httpUrl: string;
  httpsUrl: string;
}

function getLanAddresses(httpPort: number, httpsPort: number): NetworkAddressInfo[] {
  const nets = os.networkInterfaces();
  const results: NetworkAddressInfo[] = [];

  for (const [ifName, entries] of Object.entries(nets)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      if (entry.address.startsWith("169.254.")) continue; // skip link-local
      results.push({
        interfaceName: ifName,
        ip: entry.address,
        httpUrl: `http://${entry.address}:${httpPort}`,
        httpsUrl: `https://${entry.address}:${httpsPort}`,
      });
    }
  }

  // Prefer Wi-Fi / primary Ethernet (en0, en1) first
  results.sort((a, b) => {
    const score = (name: string) => (name === "en0" ? 0 : name.startsWith("en") ? 1 : 2);
    return score(a.interfaceName) - score(b.interfaceName);
  });

  return results;
}

function isLocalPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    const done = (ok: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(500);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

export async function GET() {
  const httpPort = Number(process.env.PORT || 47831);
  const httpsPort = Number(process.env.LITERT_LAN_HTTPS_PORT || 3443);
  const addresses = getLanAddresses(httpPort, httpsPort);
  const httpsActive = await isLocalPortOpen(httpsPort);
  const hostname = os.hostname();

  return Response.json({
    hostname,
    httpPort,
    httpsPort,
    httpsActive,
    localUrl: `http://127.0.0.1:${httpPort}`,
    addresses,
  });
}
