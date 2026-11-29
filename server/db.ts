import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { cairoDateOffset, cairoToday } from '../src/shared/cairoTime.ts';
import {
  TEAM_MEMBERS,
  type Member,
  type NoteItem,
  type NoteType,
  type NotificationPreferences,
  type NotificationRecord,
  type NotificationType,
  type TaskListType,
  type TaskLogItem,
  type TaskStatus,
} from '../src/shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'agenda.sqlite');
export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Initialize relational schema mirroring supabase/migrations/0001_init.sql
db.exec(`
  CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    list TEXT NOT NULL CHECK (list IN ('dean', 'daily')),
    title TEXT NOT NULL,
    owner_id INTEGER NOT NULL REFERENCES members(id),
    position INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS task_logs (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
    log_date TEXT NOT NULL,
    list TEXT NOT NULL CHECK (list IN ('dean', 'daily')),
    title_snapshot TEXT NOT NULL,
    owner_id INTEGER NOT NULL REFERENCES members(id),
    status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
    done_by INTEGER NULL REFERENCES members(id),
    done_at TEXT NULL,
    PRIMARY KEY (task_id, log_date)
  );

  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    type TEXT NULL CHECK (type IN ('general', 'important')),
    note_date TEXT NULL,
    is_done INTEGER NOT NULL DEFAULT 0,
    done_at TEXT NULL,
    created_by INTEGER NULL REFERENCES members(id),
    created_at TEXT NOT NULL,
    archived_at TEXT NULL
  );

  CREATE TABLE IF NOT EXISTS team_auth (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    email TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('reminder', 'mention', 'assignment', 'general')),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '/',
    entity_type TEXT NULL,
    entity_id TEXT NULL,
    created_by TEXT NULL,
    read_at TEXT NULL,
    push_sent_at TEXT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notification_preferences (
    user_id TEXT PRIMARY KEY,
    reminders_enabled INTEGER NOT NULL DEFAULT 1,
    mentions_enabled INTEGER NOT NULL DEFAULT 1,
    assignments_enabled INTEGER NOT NULL DEFAULT 1,
    quiet_hours_start TEXT NULL,
    quiet_hours_end TEXT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_task_logs_log_date ON task_logs(log_date);
  CREATE INDEX IF NOT EXISTS idx_notes_archived_type ON notes(archived_at, type);
  CREATE INDEX IF NOT EXISTS idx_tasks_list_active_pos ON tasks(list, is_active, position);
  CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);
`);

// Safely add new columns to existing local SQLite databases without data loss
function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('tasks', 'remind_at', 'TEXT NULL');
ensureColumn('tasks', 'reminder_sent_at', 'TEXT NULL');
ensureColumn('notes', 'remind_at', 'TEXT NULL');
ensureColumn('notes', 'reminder_sent_at', 'TEXT NULL');

// Rebuild local push_subscriptions table if it came from an older schema without user_id
const pushCols = db.prepare(`PRAGMA table_info(push_subscriptions)`).all() as Array<{ name: string }>;
if (!pushCols.some((c) => c.name === 'user_id')) {
  db.exec(`
    DROP TABLE push_subscriptions;
    CREATE TABLE push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT NOT NULL
    );
  `);
}
db.exec(`CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);`);

// Seed fixed 4 team members
const upsertMemberStmt = db.prepare(`
  INSERT INTO members (id, name) VALUES (?, ?)
  ON CONFLICT(id) DO UPDATE SET name = excluded.name
`);

for (const member of TEAM_MEMBERS) {
  upsertMemberStmt.run(member.id, member.name);
}

/**
 * Idempotent RPC equivalent: inserts a task_logs row for every active task
 * on `logDate` with status 'todo' if it does not already exist.
 */
export function ensureDayLogs(logDate: string): number {
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO task_logs (
      task_id, log_date, list, title_snapshot, owner_id, status
    )
    SELECT
      t.id, ?, t.list, t.title, t.owner_id, 'todo'
    FROM tasks t
    WHERE t.is_active = 1
  `);
  const result = stmt.run(logDate);
  return result.changes;
}

/**
 * Seeds realistic Arabic Dean-reception tasks, daily routines, notes,
 * and 3 recent historical days on first run so History & Excel work right away.
 */
function seedInitialDataIfEmpty(): void {
  const existingCount = db
    .prepare(`SELECT COUNT(*) AS cnt FROM tasks`)
    .get() as { cnt: number };

  if (existingCount.cnt > 0) return;

  const nowIso = new Date().toISOString();
  const today = cairoToday();

  const initialDeanTasks: Array<{ title: string; owner_id: number }> = [
    { title: 'تجهيز قاعة الاجتماعات وتجربة الصوت والشاشة قبل وصول العميد', owner_id: 1 },
    { title: 'مراجعة ملف جدول أعمال الاجتماع وطباعة النسخ الورقية', owner_id: 2 },
    { title: 'تجهيز الضيافة (مياه، قهوة، شاي) والتنسيق مع البوفيه', owner_id: 3 },
    { title: 'التنسيق مع الأمن لتأمين مكان ركن سيارة العميد والوفد المرافق', owner_id: 4 },
    { title: 'استقبال العميد عند المدخل الرئيسي ومرافقته حتى المكتب', owner_id: 1 },
  ];

  const initialDailyTasks: Array<{ title: string; owner_id: number }> = [
    { title: 'فتح المكتب وتشغيل التكييفات والإضاءة ومراجعة النظافة الصباحية', owner_id: 4 },
    { title: 'متابعة البريد الوارد والخطابات الرسمية وتوزيعها على الأقسام', owner_id: 2 },
    { title: 'مراجعة جدول المواعيد اليومي وتأكيد حضور الضيوف والاجتماعات', owner_id: 1 },
    { title: 'جرد مستلزمات الطباعة والورق والأحبار قبل نهاية اليوم', owner_id: 3 },
    { title: 'إغلاق الأجهزة والملفات السرية وتأمين المكتب نهاية الدوام', owner_id: 4 },
  ];

  const insertTask = db.prepare(`
    INSERT INTO tasks (id, list, title, owner_id, position, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
  `);

  const createdTasks: Array<{ id: string; list: TaskListType; title: string; owner_id: number }> = [];

  const seedTx = db.transaction(() => {
    initialDeanTasks.forEach((item, index) => {
      const id = crypto.randomUUID();
      insertTask.run(id, 'dean', item.title, item.owner_id, index, nowIso);
      createdTasks.push({ id, list: 'dean', title: item.title, owner_id: item.owner_id });
    });

    initialDailyTasks.forEach((item, index) => {
      const id = crypto.randomUUID();
      insertTask.run(id, 'daily', item.title, item.owner_id, index, nowIso);
      createdTasks.push({ id, list: 'daily', title: item.title, owner_id: item.owner_id });
    });

    // Seed 3 past days of realistic historical logs
    const insertHistoricalLog = db.prepare(`
      INSERT OR IGNORE INTO task_logs (
        task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const pastOffsets = [-3, -2, -1];
    for (const offset of pastOffsets) {
      const histDate = cairoDateOffset(offset);
      createdTasks.forEach((task, idx) => {
        const allDone = offset === -2;
        const status: TaskStatus =
          allDone || idx % 4 !== 3 ? 'done' : idx % 2 === 0 ? 'doing' : 'todo';
        const doneBy = status === 'done' ? task.owner_id : null;
        // Generate realistic Cairo morning/midday completion timestamp
        const hourUtc = 7 + (idx % 6);
        const min = (idx * 13 + 7) % 60;
        const doneAt =
          status === 'done'
            ? `${histDate}T${String(hourUtc).padStart(2, '0')}:${String(min).padStart(2, '0')}:00.000Z`
            : null;
        insertHistoricalLog.run(
          task.id,
          histDate,
          task.list,
          task.title,
          task.owner_id,
          status,
          doneBy,
          doneAt
        );
      });
    }

    // Ensure today's logs and mark a couple of realistic tasks as doing/done
    ensureDayLogs(today);
    const updateTodayLog = db.prepare(`
      UPDATE task_logs
      SET status = ?, done_by = ?, done_at = ?
      WHERE task_id = ? AND log_date = ?
    `);

    if (createdTasks[0]) {
      updateTodayLog.run('done', createdTasks[0].owner_id, new Date(Date.now() - 45 * 60000).toISOString(), createdTasks[0].id, today);
    }
    if (createdTasks[1]) {
      updateTodayLog.run('doing', null, null, createdTasks[1].id, today);
    }
    if (createdTasks[5]) {
      updateTodayLog.run('done', createdTasks[5].owner_id, new Date(Date.now() - 90 * 60000).toISOString(), createdTasks[5].id, today);
    }
    if (createdTasks[6]) {
      updateTodayLog.run('doing', null, null, createdTasks[6].owner_id, today);
    }

    // Seed persistent notes covering important, general, and untyped/dateless cases
    const insertNote = db.prepare(`
      INSERT INTO notes (id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
    `);

    const sampleNotes: Array<{
      body: string;
      type: NoteType | null;
      note_date: string | null;
      is_done: number;
      created_by: number;
    }> = [
      {
        body: 'ورق الطباعة A4 وحبر الطابعة الليزر قربوا يخلصوا — محتاجين نطلب كرتونتين قبل الأحد @عمرو',
        type: 'important',
        note_date: cairoDateOffset(1),
        is_done: 0,
        created_by: 1,
      },
      {
        body: 'مراجعة جهاز العرض في القاعة الكبرى عشان كابل الـ HDMI كان بيفصل @مازن',
        type: 'important',
        note_date: today,
        is_done: 0,
        created_by: 2,
      },
      {
        body: 'شراء بن تركي وعبوات مياه صغيرة لضيافة مكتب العميد',
        type: 'general',
        note_date: cairoDateOffset(2),
        is_done: 0,
        created_by: 3,
      },
      {
        body: 'ترتيب أرشيف الفواتير الشهرية وتسليمه للشؤون المالية',
        type: null,
        note_date: null,
        is_done: 0,
        created_by: 4,
      },
      {
        body: 'تجديد اشتراك الإنترنت الاحتياطي للمكتب',
        type: 'general',
        note_date: cairoDateOffset(-1),
        is_done: 1,
        created_by: 1,
      },
    ];

    sampleNotes.forEach((n, idx) => {
      const createdAt = new Date(Date.now() - (sampleNotes.length - idx) * 3600000).toISOString();
      const doneAt = n.is_done ? new Date(Date.now() - 1800000).toISOString() : null;
      insertNote.run(
        crypto.randomUUID(),
        n.body,
        n.type,
        n.note_date,
        n.is_done,
        doneAt,
        n.created_by,
        createdAt
      );
    });
  });

  seedTx();
}

seedInitialDataIfEmpty();

// -----------------------------------------------------------------------------
// Typed Repository Queries (All Parameterized)
// -----------------------------------------------------------------------------

export function getMembers(): Member[] {
  return db.prepare(`SELECT id, name FROM members ORDER BY id ASC`).all() as Member[];
}

interface RawTaskLogRow {
  task_id: string;
  log_date: string;
  list: TaskListType;
  title_snapshot: string;
  owner_id: number;
  status: TaskStatus;
  done_by: number | null;
  done_at: string | null;
  position: number;
  is_active: number;
  remind_at?: string | null;
  reminder_sent_at?: string | null;
}

function mapTaskLogRow(row: RawTaskLogRow): TaskLogItem {
  return {
    task_id: row.task_id,
    log_date: row.log_date,
    list: row.list,
    title_snapshot: row.title_snapshot,
    owner_id: row.owner_id,
    status: row.status,
    done_by: row.done_by,
    done_at: row.done_at,
    position: row.position,
    is_active: row.is_active === 1,
    remind_at: row.remind_at ?? null,
    reminder_sent_at: row.reminder_sent_at ?? null,
  };
}

export function getDayLogs(date: string, activeOnly: boolean): TaskLogItem[] {
  const sql = activeOnly
    ? `
      SELECT
        l.task_id, l.log_date, l.list, l.title_snapshot, l.owner_id,
        l.status, l.done_by, l.done_at,
        COALESCE(t.position, 0) AS position,
        COALESCE(t.is_active, 0) AS is_active,
        t.remind_at AS remind_at,
        t.reminder_sent_at AS reminder_sent_at
      FROM task_logs l
      INNER JOIN tasks t ON t.id = l.task_id
      WHERE l.log_date = ? AND t.is_active = 1
      ORDER BY t.position ASC, t.created_at ASC
    `
    : `
      SELECT
        l.task_id, l.log_date, l.list, l.title_snapshot, l.owner_id,
        l.status, l.done_by, l.done_at,
        COALESCE(t.position, 0) AS position,
        COALESCE(t.is_active, 0) AS is_active,
        t.remind_at AS remind_at,
        t.reminder_sent_at AS reminder_sent_at
      FROM task_logs l
      LEFT JOIN tasks t ON t.id = l.task_id
      WHERE l.log_date = ?
      ORDER BY COALESCE(t.position, 9999) ASC, l.title_snapshot ASC
    `;

  const rows = db.prepare(sql).all(date) as RawTaskLogRow[];
  return rows.map(mapTaskLogRow);
}

export function getAvailableHistoryDates(): string[] {
  const rows = db
    .prepare(`SELECT DISTINCT log_date FROM task_logs ORDER BY log_date DESC`)
    .all() as Array<{ log_date: string }>;
  return rows.map((r) => r.log_date);
}

export function createTask(input: {
  list: TaskListType;
  title: string;
  owner_id: number;
  remind_at?: string | null;
}): TaskLogItem {
  const id = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const today = cairoToday();
  const remindAt = input.remind_at && input.remind_at.trim() ? input.remind_at.trim() : null;

  const maxPosRow = db
    .prepare(`SELECT COALESCE(MAX(position), -1) AS max_pos FROM tasks WHERE list = ? AND is_active = 1`)
    .get(input.list) as { max_pos: number };
  const nextPos = maxPosRow.max_pos + 1;

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO tasks (id, list, title, owner_id, position, is_active, created_at, remind_at, reminder_sent_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, NULL)
    `).run(id, input.list, input.title.trim(), input.owner_id, nextPos, nowIso, remindAt);

    db.prepare(`
      INSERT OR IGNORE INTO task_logs (
        task_id, log_date, list, title_snapshot, owner_id, status
      ) VALUES (?, ?, ?, ?, ?, 'todo')
    `).run(id, today, input.list, input.title.trim(), input.owner_id);
  });

  tx();

  return {
    task_id: id,
    log_date: today,
    list: input.list,
    title_snapshot: input.title.trim(),
    owner_id: input.owner_id,
    status: 'todo',
    done_by: null,
    done_at: null,
    position: nextPos,
    is_active: true,
    remind_at: remindAt,
    reminder_sent_at: null,
  };
}

export function updateTask(
  taskId: string,
  input: { title?: string; owner_id?: number; remind_at?: string | null }
): { updated: boolean; list?: TaskListType; title?: string; ownerId?: number; previousOwnerId?: number } {
  const existing = db
    .prepare(`SELECT id, list, title, owner_id, remind_at, reminder_sent_at FROM tasks WHERE id = ?`)
    .get(taskId) as
    | {
        id: string;
        list: TaskListType;
        title: string;
        owner_id: number;
        remind_at: string | null;
        reminder_sent_at: string | null;
      }
    | undefined;

  if (!existing) return { updated: false };

  const newTitle = input.title !== undefined ? input.title.trim() : existing.title;
  const newOwner = input.owner_id !== undefined ? input.owner_id : existing.owner_id;
  const newRemindAt =
    input.remind_at !== undefined
      ? input.remind_at && input.remind_at.trim()
        ? input.remind_at.trim()
        : null
      : existing.remind_at;
  const newReminderSentAt =
    input.remind_at !== undefined && newRemindAt !== existing.remind_at
      ? null
      : existing.reminder_sent_at;
  const today = cairoToday();

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE tasks SET title = ?, owner_id = ?, remind_at = ?, reminder_sent_at = ? WHERE id = ?`
    ).run(newTitle, newOwner, newRemindAt, newReminderSentAt, taskId);
    // Sync ONLY today's log snapshot; past days remain immutable snapshots
    db.prepare(`
      UPDATE task_logs
      SET title_snapshot = ?, owner_id = ?
      WHERE task_id = ? AND log_date = ?
    `).run(newTitle, newOwner, taskId, today);
  });

  tx();
  return {
    updated: true,
    list: existing.list,
    title: newTitle,
    ownerId: newOwner,
    previousOwnerId: existing.owner_id,
  };
}

export function softDeleteTask(taskId: string): { deleted: boolean; list?: TaskListType } {
  const existing = db
    .prepare(`SELECT id, list FROM tasks WHERE id = ?`)
    .get(taskId) as { id: string; list: TaskListType } | undefined;
  if (!existing) return { deleted: false };

  db.prepare(`UPDATE tasks SET is_active = 0 WHERE id = ?`).run(taskId);
  return { deleted: true, list: existing.list };
}

export function restoreTask(taskId: string): { restored: boolean; list?: TaskListType } {
  const existing = db
    .prepare(`SELECT id, list, title, owner_id FROM tasks WHERE id = ?`)
    .get(taskId) as { id: string; list: TaskListType; title: string; owner_id: number } | undefined;
  if (!existing) return { restored: false };

  const today = cairoToday();
  const tx = db.transaction(() => {
    db.prepare(`UPDATE tasks SET is_active = 1 WHERE id = ?`).run(taskId);
    db.prepare(`
      INSERT OR IGNORE INTO task_logs (
        task_id, log_date, list, title_snapshot, owner_id, status
      ) VALUES (?, ?, ?, ?, ?, 'todo')
    `).run(existing.id, today, existing.list, existing.title, existing.owner_id);
  });
  tx();

  return { restored: true, list: existing.list };
}

export function reorderTasks(list: TaskListType, orderedIds: string[]): void {
  const stmt = db.prepare(`UPDATE tasks SET position = ? WHERE id = ? AND list = ?`);
  const tx = db.transaction(() => {
    orderedIds.forEach((id, idx) => {
      stmt.run(idx, id, list);
    });
  });
  tx();
}

export function updateTaskLog(
  taskId: string,
  logDate: string,
  input: { status?: TaskStatus; done_by?: number | null }
): TaskLogItem | null {
  // Ensure today's logs exist first if targeting today
  if (logDate === cairoToday()) {
    ensureDayLogs(logDate);
  }

  const existing = db
    .prepare(`
      SELECT
        l.task_id, l.log_date, l.list, l.title_snapshot, l.owner_id,
        l.status, l.done_by, l.done_at,
        COALESCE(t.position, 0) AS position,
        COALESCE(t.is_active, 0) AS is_active
      FROM task_logs l
      LEFT JOIN tasks t ON t.id = l.task_id
      WHERE l.task_id = ? AND l.log_date = ?
    `)
    .get(taskId, logDate) as RawTaskLogRow | undefined;

  if (!existing) return null;

  const nextStatus: TaskStatus = input.status ?? existing.status;
  let nextDoneBy: number | null = existing.done_by;
  let nextDoneAt: string | null = existing.done_at;

  if (nextStatus === 'done') {
    if (input.done_by !== undefined && input.done_by !== null) {
      nextDoneBy = input.done_by;
    } else if (existing.status !== 'done' || nextDoneBy === null) {
      // Defaults to the responsible person
      nextDoneBy = existing.owner_id;
    }
    if (existing.status !== 'done' || !nextDoneAt) {
      nextDoneAt = new Date().toISOString();
    }
  } else {
    nextDoneBy = null;
    nextDoneAt = null;
  }

  db.prepare(`
    UPDATE task_logs
    SET status = ?, done_by = ?, done_at = ?
    WHERE task_id = ? AND log_date = ?
  `).run(nextStatus, nextDoneBy, nextDoneAt, taskId, logDate);

  return {
    ...mapTaskLogRow(existing),
    status: nextStatus,
    done_by: nextDoneBy,
    done_at: nextDoneAt,
  };
}

// -----------------------------------------------------------------------------
// Notes Repository
// -----------------------------------------------------------------------------

interface RawNoteRow {
  id: string;
  body: string;
  type: NoteType | null;
  note_date: string | null;
  is_done: number;
  done_at: string | null;
  created_by: number | null;
  created_at: string;
  archived_at: string | null;
  remind_at?: string | null;
  reminder_sent_at?: string | null;
}

function mapNoteRow(row: RawNoteRow): NoteItem {
  return {
    id: row.id,
    body: row.body,
    type: row.type,
    note_date: row.note_date,
    is_done: row.is_done === 1,
    done_at: row.done_at,
    created_by: row.created_by,
    created_at: row.created_at,
    archived_at: row.archived_at,
    remind_at: row.remind_at ?? null,
    reminder_sent_at: row.reminder_sent_at ?? null,
  };
}

export function getActiveNotes(): NoteItem[] {
  // Sort: هام first, then by date (earliest non-null first), then newest
  const rows = db
    .prepare(`
      SELECT id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at, remind_at, reminder_sent_at
      FROM notes
      WHERE archived_at IS NULL
      ORDER BY
        is_done ASC,
        CASE WHEN type = 'important' THEN 0 ELSE 1 END ASC,
        CASE WHEN note_date IS NOT NULL THEN 0 ELSE 1 END ASC,
        note_date ASC,
        created_at DESC
    `)
    .all() as RawNoteRow[];

  return rows.map(mapNoteRow);
}

export function createNote(input: {
  body: string;
  type?: NoteType | null;
  note_date?: string | null;
  created_by?: number | null;
  remind_at?: string | null;
}): NoteItem {
  const id = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const typeVal = input.type ?? null;
  const dateVal = input.note_date && input.note_date.trim() ? input.note_date.trim() : null;
  const createdByVal = input.created_by ?? null;
  const remindAt = input.remind_at && input.remind_at.trim() ? input.remind_at.trim() : null;

  db.prepare(`
    INSERT INTO notes (id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at, remind_at, reminder_sent_at)
    VALUES (?, ?, ?, ?, 0, NULL, ?, ?, NULL, ?, NULL)
  `).run(id, input.body.trim(), typeVal, dateVal, createdByVal, nowIso, remindAt);

  return {
    id,
    body: input.body.trim(),
    type: typeVal,
    note_date: dateVal,
    is_done: false,
    done_at: null,
    created_by: createdByVal,
    created_at: nowIso,
    archived_at: null,
    remind_at: remindAt,
    reminder_sent_at: null,
  };
}

export function updateNote(
  noteId: string,
  input: {
    body?: string;
    type?: NoteType | null;
    note_date?: string | null;
    is_done?: boolean;
    remind_at?: string | null;
  }
): NoteItem | null {
  const existing = db
    .prepare(`
      SELECT id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at, remind_at, reminder_sent_at
      FROM notes WHERE id = ?
    `)
    .get(noteId) as RawNoteRow | undefined;

  if (!existing) return null;

  const nextBody = input.body !== undefined ? input.body.trim() : existing.body;
  const nextType = input.type !== undefined ? input.type : existing.type;
  const nextDate =
    input.note_date !== undefined
      ? input.note_date && input.note_date.trim()
        ? input.note_date.trim()
        : null
      : existing.note_date;
  const nextIsDone = input.is_done !== undefined ? (input.is_done ? 1 : 0) : existing.is_done;
  const nextDoneAt =
    input.is_done !== undefined
      ? input.is_done
        ? new Date().toISOString()
        : null
      : existing.done_at;
  const nextRemindAt =
    input.remind_at !== undefined
      ? input.remind_at && input.remind_at.trim()
        ? input.remind_at.trim()
        : null
      : existing.remind_at ?? null;
  const nextReminderSentAt =
    input.remind_at !== undefined && nextRemindAt !== (existing.remind_at ?? null)
      ? null
      : existing.reminder_sent_at ?? null;

  db.prepare(`
    UPDATE notes
    SET body = ?, type = ?, note_date = ?, is_done = ?, done_at = ?, remind_at = ?, reminder_sent_at = ?
    WHERE id = ?
  `).run(nextBody, nextType, nextDate, nextIsDone, nextDoneAt, nextRemindAt, nextReminderSentAt, noteId);

  return {
    id: existing.id,
    body: nextBody,
    type: nextType,
    note_date: nextDate,
    is_done: nextIsDone === 1,
    done_at: nextDoneAt,
    created_by: existing.created_by,
    created_at: existing.created_at,
    archived_at: existing.archived_at,
    remind_at: nextRemindAt,
    reminder_sent_at: nextReminderSentAt,
  };
}

export function archiveNote(noteId: string): boolean {
  const result = db
    .prepare(`UPDATE notes SET archived_at = ? WHERE id = ? AND archived_at IS NULL`)
    .run(new Date().toISOString(), noteId);
  return result.changes > 0;
}

export function restoreNote(noteId: string): boolean {
  const result = db
    .prepare(`UPDATE notes SET archived_at = NULL WHERE id = ?`)
    .run(noteId);
  return result.changes > 0;
}

export function getExportData(from: string, to: string): {
  logs: TaskLogItem[];
  notes: NoteItem[];
} {
  const logs = (
    db
      .prepare(`
        SELECT
          l.task_id, l.log_date, l.list, l.title_snapshot, l.owner_id,
          l.status, l.done_by, l.done_at,
          COALESCE(t.position, 0) AS position,
          COALESCE(t.is_active, 0) AS is_active
        FROM task_logs l
        LEFT JOIN tasks t ON t.id = l.task_id
        WHERE l.log_date >= ? AND l.log_date <= ?
        ORDER BY l.log_date DESC, l.list ASC, COALESCE(t.position, 9999) ASC
      `)
      .all(from, to) as RawTaskLogRow[]
  ).map(mapTaskLogRow);

  const notes = (
    db
      .prepare(`
        SELECT id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at
        FROM notes
        WHERE archived_at IS NULL
        ORDER BY
          CASE WHEN type = 'important' THEN 0 ELSE 1 END ASC,
          CASE WHEN note_date IS NOT NULL THEN 0 ELSE 1 END ASC,
          note_date ASC,
          created_at DESC
      `)
      .all() as RawNoteRow[]
  ).map(mapNoteRow);

  return { logs, notes };
}

export interface StoredPushSubscription {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string | null;
  last_used_at: string;
}

export function upsertPushSubscription(input: {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
}): void {
  const nowIso = new Date().toISOString();
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at, last_used_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      user_id = excluded.user_id,
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      user_agent = excluded.user_agent,
      last_used_at = excluded.last_used_at
  `).run(id, input.userId, input.endpoint, input.p256dh, input.auth, input.userAgent, nowIso, nowIso);
}

export function deletePushSubscriptionByEndpoint(userId: string, endpoint: string): void {
  db.prepare(`DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?`).run(
    userId,
    endpoint
  );
}

export function deletePushSubscriptionById(id: string): void {
  db.prepare(`DELETE FROM push_subscriptions WHERE id = ?`).run(id);
}

export function touchPushSubscription(id: string): void {
  db.prepare(`UPDATE push_subscriptions SET last_used_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    id
  );
}

export function getPushSubscriptionsForUser(userId: string): StoredPushSubscription[] {
  return db
    .prepare(
      `SELECT id, user_id, endpoint, p256dh, auth, user_agent, last_used_at FROM push_subscriptions WHERE user_id = ?`
    )
    .all(userId) as StoredPushSubscription[];
}

export function getNotificationPreferences(userId: string): NotificationPreferences {
  const row = db
    .prepare(
      `SELECT user_id, reminders_enabled, mentions_enabled, assignments_enabled, quiet_hours_start, quiet_hours_end FROM notification_preferences WHERE user_id = ?`
    )
    .get(userId) as
    | {
        user_id: string;
        reminders_enabled: number;
        mentions_enabled: number;
        assignments_enabled: number;
        quiet_hours_start: string | null;
        quiet_hours_end: string | null;
      }
    | undefined;

  if (!row) {
    return {
      user_id: userId,
      reminders_enabled: true,
      mentions_enabled: true,
      assignments_enabled: true,
      quiet_hours_start: null,
      quiet_hours_end: null,
    };
  }

  return {
    user_id: row.user_id,
    reminders_enabled: row.reminders_enabled === 1,
    mentions_enabled: row.mentions_enabled === 1,
    assignments_enabled: row.assignments_enabled === 1,
    quiet_hours_start: row.quiet_hours_start,
    quiet_hours_end: row.quiet_hours_end,
  };
}

export function upsertNotificationPreferences(
  userId: string,
  patch: Partial<NotificationPreferences>
): NotificationPreferences {
  const current = getNotificationPreferences(userId);
  const next: NotificationPreferences = {
    user_id: userId,
    reminders_enabled: patch.reminders_enabled ?? current.reminders_enabled,
    mentions_enabled: patch.mentions_enabled ?? current.mentions_enabled,
    assignments_enabled: patch.assignments_enabled ?? current.assignments_enabled,
    quiet_hours_start:
      patch.quiet_hours_start !== undefined ? patch.quiet_hours_start : current.quiet_hours_start,
    quiet_hours_end:
      patch.quiet_hours_end !== undefined ? patch.quiet_hours_end : current.quiet_hours_end,
  };

  db.prepare(`
    INSERT INTO notification_preferences (
      user_id, reminders_enabled, mentions_enabled, assignments_enabled, quiet_hours_start, quiet_hours_end, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      reminders_enabled = excluded.reminders_enabled,
      mentions_enabled = excluded.mentions_enabled,
      assignments_enabled = excluded.assignments_enabled,
      quiet_hours_start = excluded.quiet_hours_start,
      quiet_hours_end = excluded.quiet_hours_end,
      updated_at = excluded.updated_at
  `).run(
    userId,
    next.reminders_enabled ? 1 : 0,
    next.mentions_enabled ? 1 : 0,
    next.assignments_enabled ? 1 : 0,
    next.quiet_hours_start,
    next.quiet_hours_end,
    new Date().toISOString()
  );

  return next;
}

export function createNotificationRecord(input: {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  url: string;
  entityType?: string | null;
  entityId?: string | null;
  createdBy?: string | null;
}): NotificationRecord {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO notifications (
      id, user_id, type, title, body, url, entity_type, entity_id, created_by, read_at, push_sent_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)
  `).run(
    id,
    input.userId,
    input.type,
    input.title,
    input.body,
    input.url,
    input.entityType ?? null,
    input.entityId ?? null,
    input.createdBy ?? null,
    createdAt
  );

  return {
    id,
    user_id: input.userId,
    type: input.type,
    title: input.title,
    body: input.body,
    url: input.url,
    entity_type: input.entityType ?? null,
    entity_id: input.entityId ?? null,
    created_by: input.createdBy ?? null,
    read_at: null,
    push_sent_at: null,
    created_at: createdAt,
  };
}

export function getNotificationsForUser(userId: string, limit = 50): NotificationRecord[] {
  return db
    .prepare(
      `SELECT id, user_id, type, title, body, url, entity_type, entity_id, created_by, read_at, push_sent_at, created_at
       FROM notifications
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(userId, limit) as NotificationRecord[];
}

export function getNotificationById(id: string): NotificationRecord | null {
  const row = db
    .prepare(
      `SELECT id, user_id, type, title, body, url, entity_type, entity_id, created_by, read_at, push_sent_at, created_at
       FROM notifications WHERE id = ?`
    )
    .get(id) as NotificationRecord | undefined;
  return row ?? null;
}

export function markNotificationRead(userId: string, id: string): boolean {
  const res = db
    .prepare(`UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND user_id = ?`)
    .run(new Date().toISOString(), id, userId);
  return res.changes > 0;
}

export function markAllNotificationsRead(userId: string): number {
  const res = db
    .prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL`)
    .run(new Date().toISOString(), userId);
  return res.changes;
}

export function markNotificationPushSent(id: string): void {
  db.prepare(`UPDATE notifications SET push_sent_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    id
  );
}

export interface ClaimedLocalReminder {
  entity_type: 'task' | 'note';
  entity_id: string;
  title: string;
  list: string;
  owner_id: number | null;
}

export function claimDueLocalReminders(): ClaimedLocalReminder[] {
  const nowIso = new Date().toISOString();
  const claimed: ClaimedLocalReminder[] = [];

  const tx = db.transaction(() => {
    const dueTasks = db
      .prepare(`
        SELECT id, title, list, owner_id
        FROM tasks
        WHERE is_active = 1 AND remind_at IS NOT NULL AND reminder_sent_at IS NULL AND remind_at <= ?
      `)
      .all(nowIso) as Array<{ id: string; title: string; list: string; owner_id: number }>;

    for (const t of dueTasks) {
      db.prepare(`UPDATE tasks SET reminder_sent_at = ? WHERE id = ?`).run(nowIso, t.id);
      claimed.push({
        entity_type: 'task',
        entity_id: t.id,
        title: t.title,
        list: t.list,
        owner_id: t.owner_id,
      });
    }

    const dueNotes = db
      .prepare(`
        SELECT id, body, created_by
        FROM notes
        WHERE archived_at IS NULL AND is_done = 0 AND remind_at IS NOT NULL AND reminder_sent_at IS NULL AND remind_at <= ?
      `)
      .all(nowIso) as Array<{ id: string; body: string; created_by: number | null }>;

    for (const n of dueNotes) {
      db.prepare(`UPDATE notes SET reminder_sent_at = ? WHERE id = ?`).run(nowIso, n.id);
      claimed.push({
        entity_type: 'note',
        entity_id: n.id,
        title: n.body,
        list: 'notes',
        owner_id: n.created_by,
      });
    }
  });

  tx();
  return claimed;
}

export function pingDatabase(): boolean {
  const row = db.prepare(`SELECT 1 AS ok`).get() as { ok: number } | undefined;
  return row?.ok === 1;
}
