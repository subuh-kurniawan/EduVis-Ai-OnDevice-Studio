import type { NextRequest } from "next/server";
import {
  registerMeshNode,
  getMeshNode,
  listMeshNodes,
  updateMeshNodeHeartbeat,
  createMeshJob,
  getMeshJob,
  listMeshJobs,
  updateMeshJob,
} from "@/lib/db";

export const runtime = "nodejs";

/*─────────────────────────────────────────────────────────────
  Mesh Nodes — register, list, heartbeat
─────────────────────────────────────────────────────────────*/
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action") || "nodes";
    const id = searchParams.get("id");

    if (action === "node" && id) {
      const node = getMeshNode(id);
      if (!node) {
        return Response.json({ ok: false, error: "Node tidak ditemukan." }, { status: 404 });
      }
      return Response.json({ ok: true, node }, { status: 200 });
    }

    if (action === "jobs") {
      const requesterId = searchParams.get("requesterId") || undefined;
      const jobs = listMeshJobs(requesterId);
      return Response.json({ ok: true, jobs }, { status: 200 });
    }

    const nodes = listMeshNodes();
    return Response.json({ ok: true, nodes }, { status: 200 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal memuat mesh nodes." },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action") || "register";
    const body = await req.json();

    if (action === "register") {
      const node = registerMeshNode({
        id: body.id,
        name: body.name,
        deviceId: body.deviceId,
        ipAddress: body.ipAddress,
        port: body.port,
        capabilities: body.capabilities,
        models: body.models,
        isHost: body.isHost,
        maxConcurrentJobs: body.maxConcurrentJobs,
      });
      return Response.json({ ok: true, node }, { status: 201 });
    }

    if (action === "job") {
      const job = createMeshJob({
        requesterId: body.requesterId,
        type: body.type,
        payload: body.payload,
        timeoutMs: body.timeoutMs,
      });
      return Response.json({ ok: true, job }, { status: 201 });
    }

    return Response.json({ ok: false, error: "Aksi tidak dikenal." }, { status: 400 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal memproses permintaan mesh." },
      { status: 500 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action") || "";
    const body = await req.json();

    if (action === "heartbeat") {
      updateMeshNodeHeartbeat(body.id, body.latencyMs);
      return Response.json({ ok: true }, { status: 200 });
    }

    if (action === "job") {
      const job = updateMeshJob(body.id, {
        status: body.status,
        assigneeId: body.assigneeId,
        result: body.result,
        error: body.error,
        startedAt: body.startedAt,
        completedAt: body.completedAt,
      });
      if (!job) {
        return Response.json({ ok: false, error: "Job tidak ditemukan." }, { status: 404 });
      }
      return Response.json({ ok: true, job }, { status: 200 });
    }

    return Response.json({ ok: false, error: "Aksi tidak dikenal." }, { status: 400 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Gagal memperbarui mesh." },
      { status: 500 },
    );
  }
}