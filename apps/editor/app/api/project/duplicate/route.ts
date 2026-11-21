import { NextRequest } from "next/server";
import { storage } from "@/lib/storage";
import { requireProject, touchProject, apiError, ApiError } from "@/lib/authz";
import { checkRate } from "@/lib/rate-limit";
import { PROJECT_SETTINGS_PATH } from "@/lib/project-settings";
import { TASKS_PATH } from "@/lib/tasks";

// Project-level state under .somescript/ that must follow a duplicate. Everything
// else there (editor prefs, Eve threads, locks) is per-user or ephemeral, and
// storage.copyProject deliberately skips the whole directory.
const CARRIED_OVER = [PROJECT_SETTINGS_PATH, TASKS_PATH];

/**
 * Copies every source file of `sourceProjectId` into `projectId` (a freshly
 * created, empty project the caller also owns). Uses storage.copyProject — a
 * server-side copy on S3 — rather than a zip round-trip, which would lose the
 * main-file/compiler settings and tasks and is capped by the zip import limits.
 */
export async function POST(req: NextRequest) {
  try {
    await checkRate("project-duplicate", 20, 60_000);
    const body = await req.json();
    const sourceProjectId = await requireProject(body.sourceProjectId);
    const projectId = await requireProject(body.projectId);
    if (sourceProjectId === projectId) throw new ApiError(400, "Source and target must differ");

    await storage.copyProject(sourceProjectId, projectId);

    for (const relPath of CARRIED_OVER) {
      let content: string;
      try {
        content = await storage.readFile(sourceProjectId, relPath);
      } catch {
        continue; // never written for this project
      }
      await storage.writeFile(projectId, relPath, content);
    }

    await touchProject(projectId);
    return Response.json({ success: true });
  } catch (error) {
    return apiError(error);
  }
}
