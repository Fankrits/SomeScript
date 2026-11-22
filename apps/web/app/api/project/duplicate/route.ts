import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";
import { duplicateProject } from "@/app/dashboard/actions";

/**
 * Called by the editor (via its /api/project/clone route) so a project can be
 * duplicated from inside the editor, not just from the dashboard table. The
 * actual work — ownership check, plan limits, row insert, editor file copy and
 * rollback — lives in duplicateProject; this route only adapts it to HTTP.
 */
export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const projectId = typeof body?.projectId === "string" ? body.projectId : null;
  if (!projectId) return Response.json({ error: "Missing projectId" }, { status: 400 });

  const result = await duplicateProject(projectId);
  if (result?.error) {
    const status = result.error === "Project not found" ? 404 : 422;
    return Response.json({ error: result.error }, { status });
  }
  return Response.json({ success: true });
}
