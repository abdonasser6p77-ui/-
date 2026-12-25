import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { query } from './db.ts';

const fail = (status: number, message: string): never => { throw Object.assign(new Error(message), { status }); };
const text = (v: unknown, max: number) => typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : fail(400, 'راجع البيانات المدخلة');
const day = (plus = 0) => new Date(Date.now() + plus * 864e5).toISOString().slice(0, 10);
const owns = async (table: 'subjects' | 'flashcards' | 'tasks', id: number, uid: number) =>
  (await query(`SELECT * FROM ${table} WHERE id=? AND user_id=?`, [id, uid]))[0] || fail(404, 'غير موجود');

export async function studyApi(method: string, path: string, uid: number, body: () => Promise<any>): Promise<unknown> {
  if (path === '/api/conversations' && method === 'GET') return query(
    "SELECT c.id,(SELECT content FROM messages m WHERE m.conversation_id=c.id AND m.role='user' ORDER BY m.id LIMIT 1) AS title FROM conversations c WHERE c.user_id=? ORDER BY c.id DESC", [uid]);
  const chat = path.match(/^\/api\/chat\/(\d+)$/);
  if (chat) {
    const id = Number(chat[1]);
    if (!(await query('SELECT 1 FROM conversations WHERE id=? AND user_id=?', [id, uid])).length) fail(404, 'المحادثة غير موجودة');
    if (method === 'GET') return query('SELECT role,content FROM messages WHERE conversation_id=? ORDER BY id', [id]);
    if (method === 'DELETE') { await query('DELETE FROM conversations WHERE id=?', [id]); return {}; }
  }
  if (path === '/api/cards' && method === 'GET') return {
    due: await query('SELECT id,front,back FROM flashcards WHERE user_id=? AND due_at<=? ORDER BY due_at,id', [uid, day()]),
    total: Number((await query('SELECT COUNT(*) AS n FROM flashcards WHERE user_id=?', [uid]))[0].n),
  };
  if (path === '/api/cards' && method === 'POST') {
    const b = await body();
    await owns('subjects', Number(b.subjectId), uid);
    await query('INSERT INTO flashcards(user_id,subject_id,front,back,due_at,interval_days) VALUES(?,?,?,?,?,0)', [uid, Number(b.subjectId), text(b.front, 500), text(b.back, 2000), day()]);
    return {};
  }
  let m = path.match(/^\/api\/cards\/(\d+)$/);
  if (m) {
    const card = await owns('flashcards', Number(m[1]), uid);
    if (method === 'DELETE') { await query('DELETE FROM flashcards WHERE id=?', [card.id]); return {}; }
    if (method === 'POST') {
      const { rating } = await body();
      if (!['again', 'hard', 'good'].includes(rating)) fail(400, 'تقييم غير صالح');
      const i = Number(card.interval_days);
      const next = rating === 'again' ? 0 : Math.min(180, rating === 'hard' ? Math.max(1, Math.round(i * 1.2)) : i ? Math.round(i * 2.5) : 1);
      await query('UPDATE flashcards SET interval_days=?,due_at=? WHERE id=?', [next, day(next), card.id]);
      return { days: next };
    }
  }
  if (path === '/api/planner' && method === 'GET') return {
    tasks: await query('SELECT id,title,due_at,done FROM tasks WHERE user_id=? ORDER BY done,due_at,id', [uid]),
    minutes: Number((await query('SELECT COALESCE(SUM(minutes),0) AS n FROM study_sessions WHERE user_id=?', [uid]))[0].n),
  };
  if (path === '/api/tasks' && method === 'POST') {
    const b = await body();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.due)) fail(400, 'اختار تاريخ');
    await query('INSERT INTO tasks(user_id,title,due_at) VALUES(?,?,?)', [uid, text(b.title, 200), b.due]);
    return {};
  }
  m = path.match(/^\/api\/tasks\/(\d+)$/);
  if (m) {
    const task = await owns('tasks', Number(m[1]), uid);
    if (method === 'DELETE') { await query('DELETE FROM tasks WHERE id=?', [task.id]); return {}; }
    if (method === 'POST') { await query('UPDATE tasks SET done=? WHERE id=?', [task.done ? 0 : 1, task.id]); return {}; }
  }
  if (path === '/api/sessions' && method === 'POST') {
    const { minutes } = await body();
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) fail(400, 'مدة غير صالحة');
    await query('INSERT INTO study_sessions(user_id,minutes) VALUES(?,?)', [uid, minutes]);
    return {};
  }
  if ((path === '/api/account/password' || path === '/api/account/delete') && method === 'POST') {
    const b = await body();
    const [u] = await query('SELECT password FROM users WHERE id=?', [uid]);
    const [salt, hash] = u.password.split(':');
    if (!timingSafeEqual(scryptSync(text(b.password, 100), salt, 64), Buffer.from(hash, 'hex'))) fail(403, 'كلمة السر الحالية غلط');
    if (path.endsWith('delete')) { await query('DELETE FROM users WHERE id=?', [uid]); return {}; }
    const next = text(b.next, 100);
    if (next.length < 8) fail(400, 'كلمة السر لازم 8 حروف على الأقل');
    const s = randomBytes(16).toString('hex');
    await query('UPDATE users SET password=? WHERE id=?', [`${s}:${scryptSync(next, s, 64).toString('hex')}`, uid]);
    await query('DELETE FROM sessions WHERE user_id=?', [uid]);
    return {};
  }
}
