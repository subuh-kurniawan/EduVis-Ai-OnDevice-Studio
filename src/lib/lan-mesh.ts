import type { MeshJob, MeshNode } from "./types";

export interface RegisterMeshNodeInput {
  id?: string;
  name: string;
  deviceId: string;
  ipAddress: string;
  port: number;
  capabilities?: string[];
  models?: string[];
  isHost?: boolean;
  maxConcurrentJobs?: number;
}

/**
 * Registers or updates a LAN mesh peer node via `/api/lan-mesh?action=register`.
 */
export async function registerLanMeshNode(
  input: RegisterMeshNodeInput,
  baseUrl = "",
): Promise<MeshNode> {
  const res = await fetch(`${baseUrl}/api/lan-mesh?action=register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = (await res.json()) as { ok: boolean; node?: MeshNode; error?: string };
  if (!res.ok || !data.ok || !data.node) {
    throw new Error(data.error ?? "Gagal mendaftarkan mesh node.");
  }
  return data.node;
}

/**
 * Lists all registered LAN mesh nodes.
 */
export async function listLanMeshNodes(baseUrl = ""): Promise<MeshNode[]> {
  const res = await fetch(`${baseUrl}/api/lan-mesh?action=nodes`);
  const data = (await res.json()) as { ok: boolean; nodes?: MeshNode[]; error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error ?? "Gagal memuat daftar mesh node.");
  }
  return data.nodes ?? [];
}

/**
 * Sends a heartbeat ping for a mesh node and updates measured latency.
 */
export async function sendMeshHeartbeat(
  nodeId: string,
  latencyMs: number | null = null,
  baseUrl = "",
): Promise<void> {
  const res = await fetch(`${baseUrl}/api/lan-mesh?action=heartbeat`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: nodeId, latencyMs }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? "Gagal mengirim heartbeat mesh.");
  }
}

/**
 * Selects the best available online peer for a required capability/model,
 * preferring lower current job load and lower latency.
 */
export function selectBestMeshNode(
  nodes: MeshNode[],
  options: { capability?: string; model?: string; excludeNodeId?: string } = {},
): MeshNode | null {
  const candidates = nodes.filter((node) => {
    if (options.excludeNodeId && node.id === options.excludeNodeId) return false;
    if (node.status !== "online") return false;
    if (node.currentJobs >= node.maxConcurrentJobs) return false;
    if (options.capability && !node.capabilities.includes(options.capability)) return false;
    if (options.model && !node.models.includes(options.model)) return false;
    return true;
  });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const loadDiff = a.currentJobs - b.currentJobs;
    if (loadDiff !== 0) return loadDiff;
    const latA = a.latencyMs ?? Number.MAX_SAFE_INTEGER;
    const latB = b.latencyMs ?? Number.MAX_SAFE_INTEGER;
    return latA - latB;
  });

  return candidates[0] ?? null;
}

/**
 * Submits a distributed AI job to the LAN mesh coordinator (`/api/lan-mesh?action=job`).
 */
export async function dispatchMeshJob(input: {
  requesterId: string;
  type: MeshJob["type"];
  payload: Record<string, unknown>;
  timeoutMs?: number;
  baseUrl?: string;
}): Promise<MeshJob> {
  const baseUrl = input.baseUrl ?? "";
  const res = await fetch(`${baseUrl}/api/lan-mesh?action=job`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requesterId: input.requesterId,
      type: input.type,
      payload: input.payload,
      timeoutMs: input.timeoutMs,
    }),
  });
  const data = (await res.json()) as { ok: boolean; job?: MeshJob; error?: string };
  if (!res.ok || !data.ok || !data.job) {
    throw new Error(data.error ?? "Gagal mengirim job ke LAN mesh.");
  }
  return data.job;
}

/**
 * Updates the status/result of a distributed mesh job.
 */
export async function updateMeshJobStatus(
  jobId: string,
  updates: Partial<Pick<MeshJob, "status" | "assigneeId" | "result" | "error" | "startedAt" | "completedAt">>,
  baseUrl = "",
): Promise<MeshJob> {
  const res = await fetch(`${baseUrl}/api/lan-mesh?action=job`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: jobId, ...updates }),
  });
  const data = (await res.json()) as { ok: boolean; job?: MeshJob; error?: string };
  if (!res.ok || !data.ok || !data.job) {
    throw new Error(data.error ?? "Gagal memperbarui status mesh job.");
  }
  return data.job;
}

/**
 * Sends a direct device-to-device HTTP message to a peer's `/api/lan-mesh` endpoint
 * and measures round-trip latency.
 */
export async function pingMeshPeerDirect(node: MeshNode, timeoutMs = 3000): Promise<number> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const peerBase = `http://${node.ipAddress}:${node.port}`;
    const res = await fetch(`${peerBase}/api/lan-mesh?action=nodes`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Peer HTTP ${res.status}`);
    }
    return Date.now() - started;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Starts a periodic heartbeat loop for the local mesh node. Returns a stop function.
 */
export function startMeshHeartbeatLoop(
  nodeId: string,
  intervalMs = 15_000,
  baseUrl = "",
): () => void {
  const timer = setInterval(() => {
    void sendMeshHeartbeat(nodeId, null, baseUrl).catch(() => {
      // Ignore transient heartbeat errors while peers come/go
    });
  }, intervalMs);

  return () => clearInterval(timer);
}
