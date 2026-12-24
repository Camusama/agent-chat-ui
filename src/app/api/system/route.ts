import { NextRequest, NextResponse } from "next/server";
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import os from "os";
import path from "path";

/**
 * 设置页的数据聚合（服务端）：把复刻栈各部分的真实状态汇到一处。
 * 数据源都是本机回环上的自家服务与 docker：edge、控制面、LangGraph 后端、
 * hatch-os-lab 的账本文件与检查点库。任何一处不可达都返回 null，
 * 设置页对应区块显示“不可达”，不让整个页面崩。
 * 这里不经手任何凭证明文：安全盒条目仍只走 /api/vault。
 */
const EDGE = process.env.EDGE_URL ?? "http://localhost:18080";
const CP = process.env.CONTROLPLANE_URL ?? "http://localhost:19090";
const LG = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:2024";
const LAB = process.env.HATCH_LAB_DIR ?? path.join(os.homedir(), "hatch-os-lab");
const BACKEND_DIR =
  process.env.AGENT_BACKEND_DIR ?? path.join(os.homedir(), "agent-backend");
const run = promisify(execFile);
const DOCKER_ENV = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH ?? ""}`,
};

async function jget(url: string) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(3500) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

async function jpost(url: string, body: unknown) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  return r.json();
}

async function dockerJson(args: string[]) {
  try {
    const { stdout } = await run("docker", args, {
      cwd: LAB,
      env: DOCKER_ENV,
      timeout: 8000,
    });
    return stdout
      .split("\n")
      .filter((x) => x.trim())
      .map((x) => JSON.parse(x));
  } catch {
    return null;
  }
}

export async function GET() {
  const [
    backendOk,
    edgeHealth,
    policy,
    audit,
    inbox,
    receivedBob,
    receivedAlice,
    connections,
    containers,
    volumesRaw,
    threads,
  ] = await Promise.all([
    jget(`${LG}/ok`),
    jget(`${EDGE}/health`),
    jget(`${EDGE}/policy`),
    jget(`${EDGE}/audit`),
    jget(`${EDGE}/inbox`),
    jget(`${EDGE}/received-bob`),
    jget(`${EDGE}/received-alice`),
    jget(`${CP}/connections`),
    dockerJson(["compose", "ps", "--format", "json"]),
    dockerJson(["volume", "ls", "--format", "{{json .}}"]),
    jpost(`${LG}/threads/search`, { limit: 50 }).catch(() => null),
  ]);

  let orchestrator: unknown = null;
  try {
    orchestrator = JSON.parse(
      await fs.readFile(path.join(LAB, "agent", "state.json"), "utf-8"),
    );
  } catch {
    orchestrator = null;
  }
  let checkpointDbBytes: number | null = null;
  try {
    checkpointDbBytes = (
      await fs.stat(path.join(BACKEND_DIR, "data", "checkpoints.db"))
    ).size;
  } catch {
    checkpointDbBytes = null;
  }

  const inboxList: any[] = inbox?.inbox ?? [];
  const byFrom: Record<string, number> = {};
  for (const m of inboxList) byFrom[m.from ?? "bob"] = (byFrom[m.from ?? "bob"] ?? 0) + 1;

  return NextResponse.json({
    health: {
      backend: !!backendOk,
      edge: !!edgeHealth,
      controlPlane: !!connections,
    },
    policy: policy?.policy ?? null,
    auditTail: (audit?.audit ?? []).slice(-15).reverse(),
    inbox: { total: inboxList.length, byFrom },
    received: {
      bob: receivedBob?.received ?? [],
      alice: receivedAlice?.received ?? [],
    },
    connections: connections?.connections ?? null,
    containers: (containers ?? []).map((c: any) => ({
      name: c.Name,
      service: c.Service,
      state: c.State,
      status: c.Status,
    })),
    volumes: (volumesRaw ?? []).map((v: any) => v.Name).filter(Boolean),
    orchestrator,
    threads: (threads ?? []).map((t: any) => ({
      id: t.thread_id,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
      status: t.status,
    })),
    checkpointDbBytes,
  });
}

export async function POST(req: NextRequest) {
  const { action, connection, threadId } = await req.json();
  try {
    if (action === "quarantine" || action === "restore") {
      const r = await jpost(`${CP}/connections/${connection}/${action}`, {});
      return NextResponse.json(r);
    }
    if (action === "delete-thread") {
      const r = await fetch(`${LG}/threads/${threadId}`, { method: "DELETE" });
      return NextResponse.json({ deleted: r.ok });
    }
    return NextResponse.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 502 });
  }
}
