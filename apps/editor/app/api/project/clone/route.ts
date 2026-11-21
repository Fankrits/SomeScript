import { NextRequest } from "next/server";
import { requireProject, isUuid, apiError, ApiError } from "@/lib/authz";
import { checkRate } from "@/lib/rate-limit";
import { webFetch } from "@/lib/web-api";

/**
 * Duplicates a saved project from inside the editor. The project row and plan
 * limits live in apps/web, so this forwards to web's /api/project/duplicate
 * (which reuses the dashboard's duplicateProject action) with the caller's token.
 */
export async function POST(req: NextRequest) {
  try {
    await checkRate("project-clone", 20, 60_000);
    const body = await req.json();
    const projectId = await requireProject(body.projectId);
    // The local sandbox ("default") and any non-UUID id have no web-side row to copy.
    if (!isUuid(projectId)) throw new ApiError(400, "Only saved projects can be duplicated");

    const res = await webFetch("/api/project/duplicate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      return Response.json(
        { error: data.error || "Failed to duplicate project" },
        { status: res.status >= 400 && res.status < 600 ? res.status : 502 },
      );
    }
    return Response.json({ success: true });
  } catch (error) {
    return apiError(error);
  }
}
