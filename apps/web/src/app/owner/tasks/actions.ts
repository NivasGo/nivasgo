"use server";

import { completeTask, createTask, problemCode, reopenTask, updateTask } from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

/**
 * Tasks actions (docs/adr/0032 §3). The API checks tasks.manage (owners, wardens) for adding and changing,
 * and lets staff mark done only the tasks assigned to them; the page shows the outcome from `?saved=` or
 * `?error=`.
 */
async function client() {
  if (!(await currentUser(WEB_SESSION))) redirect("/owner/login?next=/owner/tasks");
  return sessionClient(WEB_SESSION);
}

const UUID = /^[0-9a-f-]{36}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const REPEATS = ["none", "daily", "weekly", "monthly"] as const;
type Repeat = (typeof REPEATS)[number];
const VIEWS = ["today", "upcoming", "done"] as const;

const str = (f: FormData, name: string) => String(f.get(name) ?? "").trim();
const repeatOf = (f: FormData): Repeat => REPEATS.find((r) => r === str(f, "repeat")) ?? "none";
const viewOf = (f: FormData) => VIEWS.find((v) => v === str(f, "view")) ?? "today";
const assigneeOf = (f: FormData) => {
  const a = str(f, "assignee_id");
  return UUID.test(a) ? a : null;
};

function back(view: string, result: { error?: unknown }, saved: string, extra = ""): never {
  revalidatePath("/owner/tasks");
  redirect(
    result.error
      ? `/owner/tasks?view=${view}&error=${problemCode(result.error)}`
      : `/owner/tasks?view=${view}&saved=${saved}${extra}`,
  );
}

export async function addTaskAction(propertyId: string, f: FormData): Promise<void> {
  const due = str(f, "due_on");
  if (!UUID.test(propertyId) || !DAY.test(due) || str(f, "title").length < 2) {
    redirect("/owner/tasks?error=validation_failed#new-task");
  }
  const r = await createTask({
    client: await client(),
    body: {
      property_id: propertyId,
      title: str(f, "title"),
      due_on: due,
      assignee_id: assigneeOf(f),
      repeat: repeatOf(f),
    },
  });
  back(viewOf(f), r, "created");
}

export async function changeTaskAction(taskId: string, f: FormData): Promise<void> {
  if (!UUID.test(taskId)) redirect("/owner/tasks?error=validation_failed");
  const due = str(f, "due_on");
  const body: { due_on?: string; assignee_id: string | null; repeat?: Repeat } = {
    assignee_id: assigneeOf(f),
  };
  if (DAY.test(due)) body.due_on = due;
  if (f.has("repeat")) body.repeat = repeatOf(f);
  const r = await updateTask({ client: await client(), path: { task_id: taskId }, body });
  back(viewOf(f), r, "updated");
}

export async function doneTaskAction(taskId: string, f: FormData): Promise<void> {
  if (!UUID.test(taskId)) redirect("/owner/tasks?error=validation_failed");
  const r = await completeTask({ client: await client(), path: { task_id: taskId } });
  const next = r.data?.next_task?.due_on;
  back(viewOf(f), r, next ? "doneNext" : "done", next ? `&next=${next}` : "");
}

/** Undo "Mark done" within 24 hours (follow-up 5); the API says who may and why not. */
export async function reopenTaskAction(taskId: string, f: FormData): Promise<void> {
  if (!UUID.test(taskId)) redirect("/owner/tasks?error=validation_failed");
  const r = await reopenTask({ client: await client(), path: { task_id: taskId } });
  back(viewOf(f), r, "reopened");
}
