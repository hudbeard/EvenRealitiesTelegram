import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../server/store.js";
import { DemoPersonal } from "../server/personal/demo.js";
import { PersonalService } from "../server/personal/service.js";

test("new personal databases do not install the archived crew task table", () => {
  const store = new Store(":memory:");
  try {
    assert.equal(store.db.prepare("SELECT name FROM sqlite_master WHERE name='tasks'").get(), undefined);
  } finally { store.close(); }
});

test("startup preserves old crew data without interpreting it as a personal write", (t) => {
  const cwd = mkdtempSync(join(process.env.TMPDIR ?? ".", "fieldline-retention-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dbFile = join(cwd, "existing.sqlite");
  const legacy = new DatabaseSync(dbFile);
  legacy.exec("CREATE TABLE tasks(id TEXT, status TEXT); INSERT INTO tasks VALUES('legacy','sending');");
  legacy.close();
  const store = new Store(dbFile);
  try {
    assert.equal(store.db.prepare("SELECT status FROM tasks WHERE id='legacy'").get()?.status, "sending");
  } finally { store.close(); }
});

test("a restarted personal service does not redispatch an unresolved action", async (t) => {
  const cwd = mkdtempSync(join(process.env.TMPDIR ?? ".", "fieldline-retention-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dbFile = join(cwd, "personal.sqlite");
  const initial = new Store(dbFile), first = new DemoPersonal();
  const operationId = randomUUID(), action = { kind: "send" as const, chatId: "demo:maya", messageId: 0, text: "Fixture draft" };
  await new PersonalService(initial, first).act(operationId, action, "", true);
  assert.equal(first.writes.length, 1);
  // Crash-window fixture: dispatch happened, but the receipt was not persisted.
  initial.db.prepare("UPDATE personal_actions SET status='sending',result=NULL WHERE id=?").run(operationId);
  initial.close();
  const reopened = new Store(dbFile), second = new DemoPersonal();
  const service = new PersonalService(reopened, second);
  assert.deepEqual(await service.act(operationId, action, "", true), { status: "uncertain", result: null });
  assert.equal(second.writes.length, 0);
  reopened.close();
});
