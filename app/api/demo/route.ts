import { NextResponse } from "next/server";
import { getStore } from "@/lib/store";
import { listDemoCassettes } from "@/lib/seed/cassettes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Judge Mode controls — Mexico–England historical cassette. */
export async function GET() {
  const store = getStore();
  return NextResponse.json({
    demo: store.judgeDemoState(),
    cassettes: listDemoCassettes(),
  });
}

export async function POST(req: Request) {
  const store = getStore();
  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    speed?: number;
    steps?: number;
    fixtureId?: string;
  };
  const action = body.action ?? "status";
  try {
    switch (action) {
      case "run":
      case "start": {
        const r = await store.startJudgeDemo(body.fixtureId);
        return NextResponse.json({ ok: true, ...r, demo: store.judgeDemoState() });
      }
      case "step": {
        const r = await store.stepJudgeDemo(body.steps ?? 1);
        return NextResponse.json({ ok: true, ...r, demo: store.judgeDemoState() });
      }
      case "play": {
        store.playJudgeDemo(body.speed);
        return NextResponse.json({ ok: true, demo: store.judgeDemoState() });
      }
      case "pause": {
        store.pauseJudgeDemo();
        return NextResponse.json({ ok: true, demo: store.judgeDemoState() });
      }
      case "speed": {
        store.setJudgeDemoSpeed(Number(body.speed ?? 2));
        return NextResponse.json({ ok: true, demo: store.judgeDemoState() });
      }
      case "reset": {
        const r = await store.startJudgeDemo(body.fixtureId ?? store.judgeDemoState().fixtureId ?? undefined);
        return NextResponse.json({ ok: true, ...r, demo: store.judgeDemoState() });
      }
      default:
        return NextResponse.json({ ok: true, demo: store.judgeDemoState() });
    }
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message ?? String(e) }, { status: 400 });
  }
}
