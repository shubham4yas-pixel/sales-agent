import { connection, NextResponse } from "next/server";
import { checkAppHealth } from "@/lib/server/health";

export async function GET() {
  await connection();
  const report = await checkAppHealth();

  return NextResponse.json(report, {
    status: report.ok ? 200 : 503,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
