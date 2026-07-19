import { NextResponse } from "next/server";
import { listDemoCassettes } from "@/lib/seed/cassettes";
import { getRuntimeRegistry, REPLAY_SESSION_COOKIE } from "@/lib/runtime";
import type { ReplayCheckpointId } from "@/lib/replayCheckpoints";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Judge Mode controls — Mexico–England historical cassette. */
export async function GET(req: Request) {
  const sessionId = req.headers.get("cookie")?.match(/(?:^|;\s*)fwm_replay_session=([^;]+)/)?.[1];
  const replay = getRuntimeRegistry().getReplay(sessionId);
  return NextResponse.json({
    demo: replay?.state() ?? { active: false, fixtureId: null, playing: false, speed: 1, clock: 0, cursor: 0, totalEvents: 0, ribbon: [], finished: false },
    cassettes: listDemoCassettes(),
  });
}

export async function POST(req: Request) {
  const registry = getRuntimeRegistry();
  const cookieSession = req.headers.get("cookie")?.match(/(?:^|;\s*)fwm_replay_session=([^;]+)/)?.[1];
  const sessionId = cookieSession ?? registry.createSessionId();
  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    speed?: number;
    steps?: number;
    fixtureId?: string;
    checkpointId?: string;
  };
  const action = body.action ?? "status";
  try {
    let replay = registry.getReplay(sessionId);
    switch (action) {
      case "run":
      case "start": {
        replay = await registry.createReplay(sessionId, body.fixtureId ?? "18192996");
        const response = NextResponse.json({ ok: true, demo: replay.state(), runtimeId: replay.runtimeId });
        response.cookies.set(REPLAY_SESSION_COOKIE, sessionId, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 24 * 60 * 60 });
        return response;
      }
      case "step": {
        if (!replay) throw new Error("Replay session not started");
        const r = await replay.step(body.steps ?? 1);
        return NextResponse.json({ ok: true, ...r, demo: replay.state(), runtimeId: replay.runtimeId });
      }
      case "advance_to_checkpoint": {
        if (!replay) throw new Error("Replay session not started");
        const r = await replay.advanceToCheckpoint(String(body.checkpointId ?? "") as ReplayCheckpointId);
        return NextResponse.json({ ok: true, ...r, demo: replay.state(), runtimeId: replay.runtimeId });
      }
      case "play": {
        if (!replay) replay = await registry.createReplay(sessionId, body.fixtureId ?? "18192996");
        replay.play(body.speed);
        return NextResponse.json({ ok: true, demo: replay.state(), runtimeId: replay.runtimeId });
      }
      case "pause": {
        if (!replay) throw new Error("Replay session not started");
        replay.pause();
        return NextResponse.json({ ok: true, demo: replay.state(), runtimeId: replay.runtimeId });
      }
      case "speed": {
        if (!replay) throw new Error("Replay session not started");
        replay.setSpeed(Number(body.speed ?? 2));
        return NextResponse.json({ ok: true, demo: replay.state(), runtimeId: replay.runtimeId });
      }
      case "reset": {
        if (!replay) throw new Error("Replay session not started");
        const r = await replay.reset(body.fixtureId ?? replay.state().fixtureId ?? "18192996");
        return NextResponse.json({ ok: true, ...r, demo: replay.state(), runtimeId: replay.runtimeId });
      }
      default:
        return NextResponse.json({ ok: true, demo: replay?.state() ?? null, runtimeId: replay?.runtimeId ?? "live" });
    }
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message ?? String(e) }, { status: 400 });
  }
}
