import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const store = getStore();
  return NextResponse.json({ replay: store.replayState(), version: store.version });
}

// Replay controls — admin/demo only. Actions: play, pause, step, rewind, reset, speed.
//
// Open by default so judges can drive the demo with no setup. If ADMIN_TOKEN is
// set in the environment, mutations require a matching `x-admin-token` header —
// lock it down for any shared/deployed instance.
export async function POST(req: Request) {
  const adminToken = process.env.ADMIN_TOKEN;
  if (adminToken && req.headers.get("x-admin-token") !== adminToken) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const store = getStore();
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { action, fixtureId, speed } = body ?? {};
  try {
    switch (action) {
      case "play":
        if (!fixtureId) throw new Error("fixtureId required to play");
        store.playReplay(fixtureId);
        break;
      case "pause":
        store.pauseReplay();
        break;
      case "step":
        store.stepReplay(fixtureId);
        break;
      case "rewind":
        if (!fixtureId) throw new Error("fixtureId required to rewind");
        store.rewindFixture(fixtureId);
        break;
      case "reset":
        store.resetDemo();
        break;
      case "speed":
        store.setSpeed(Number(speed));
        break;
      default:
        throw new Error(`Unknown action "${action}"`);
    }
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? "Replay action failed" }, { status: 400 });
  }
  return NextResponse.json({ ok: true, replay: store.replayState(), version: store.version });
}
