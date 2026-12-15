import { readFile } from "node:fs/promises";
import { join } from "node:path";

export async function GET() {
  const script = await readFile(join(process.cwd(), "node_modules/livekit-client/dist/livekit-client.e2ee.worker.js"), "utf8");
  return new Response(script, { headers: { "Content-Type": "application/javascript", "Cache-Control": "no-cache" } });
}
