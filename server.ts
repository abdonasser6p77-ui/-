import { createServer, type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
import { query } from './db.ts';
import { gemini, type Message } from './ai.ts';
import { lectureApi, retrieve } from './lectures.ts';
import { studyApi } from './study.ts';

const fail = (status: number, message: string): never => { throw Object.assign(new Error(message), { status }); };
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const all = (sql: string, ...p: any[]) => query(sql, p);
const get = async (sql: string, ...p: any[]) => (await query(sql, p))[0];
const run = all;
const insert = async (sql: string, ...p: any[]) => (await get(`${sql} RETURNING id`, ...p)).id as number;
const DUMMY_HASH = '00'.repeat(64);

async function body(req: IncomingMessage) {
  if (!req.headers['content-type']?.startsWith('application/json')) fail(415, 'طلب غير مدعوم');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 40_000) fail(413, 'النص طويل جدًا'); chunks.push(chunk); }
  let data: any = null;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
  return data && typeof data === 'object' ? data : fail(400, 'بيانات غير صالحة');
}
const text = (v: unknown, label: string, max: number) =>
  typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : fail(400, `راجع خانة ${label}`);

const attempts = new Map<string, { n: number; until: number }>();
function throttle(ip: string) {
  const now = Date.now();
  for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
  const a = attempts.get(ip);
  if (!a || a.until < now) attempts.set(ip, { n: 1, until: now + 15 * 60_000 });
  else if (++a.n > 20) fail(429, 'محاولات كتير. استنى ربع ساعة.');
}
async function session(userId: number) {
  const token = randomBytes(32).toString('hex');
  await run('DELETE FROM sessions WHERE expires_at<?', Date.now());
  await run('INSERT INTO sessions(user_id,token,expires_at) VALUES(?,?,?)', userId, sha(token), Date.now() + 7 * 864e5);
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${secure}`;
}
const busy = new Set<number>();

async function api(req: IncomingMessage, path: string): Promise<{ data: unknown; cookie?: string }> {
  const method = req.method;
  if (method === 'POST' && (path === '/api/register' || path === '/api/login')) {
    const forwarded = process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-for'] || '').split(',').pop()!.trim() : '';
    throttle(forwarded || req.socket.remoteAddress || '');
    const b = await body(req);
    const email = text(b.email, 'الإيميل', 120).toLowerCase();
    const pass = text(b.password, 'كلمة السر', 100);
    if (path === '/api/register') {
      if (pass.length < 8) fail(400, 'كلمة السر لازم 8 حروف على الأقل');
      const salt = randomBytes(16).toString('hex');
      const row = await get('INSERT INTO users(name,email,password) VALUES(?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id',
        text(b.name, 'الاسم', 60), email, `${salt}:${scryptSync(pass, salt, 64).toString('hex')}`);
      if (!row) fail(409, 'الإيميل مسجل قبل كده');
      return { data: {}, cookie: await session(row.id) };
    }
    const u = await get('SELECT * FROM users WHERE email=?', email);
    // hash وهمي بنفس الطول عشان الإيميل غير المسجل ما يوقعش المقارنة
    const [salt, hash] = u ? u.password.split(':') : ['x', DUMMY_HASH];
    const match = timingSafeEqual(scryptSync(pass, salt, 64), Buffer.from(hash, 'hex'));
    if (!u || !match) fail(401, 'الإيميل أو كلمة السر غلط');
    return { data: {}, cookie: await session(u.id) };
  }
  const token = req.headers.cookie?.match(/sid=([a-f0-9]{64})/)?.[1] || '';
  const user = await get('SELECT u.id,u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE token=? AND expires_at>?', sha(token), Date.now());
  if (!user) fail(401, 'سجّل الدخول الأول');
  const uid: number = user.id;

  if (method === 'POST' && path === '/api/logout') {
    await run('DELETE FROM sessions WHERE token=?', sha(token));
    return { data: {}, cookie: 'sid=; Path=/; Max-Age=0' };
  }
  if (method === 'GET' && path === '/api/dashboard') {
    const mine = "FROM messages WHERE user_id=? AND role='user'";
    return { data: {
      name: user.name,
      subjects: await all('SELECT id,name FROM subjects WHERE user_id=? ORDER BY id', uid),
      questionsAsked: Number((await get(`SELECT COUNT(*) AS n ${mine}`, uid)).n),
      today: Number((await get(`SELECT COUNT(*) AS n ${mine} AND created_at>=CURRENT_DATE`, uid)).n),
      limit: Number(process.env.DAILY_MESSAGE_LIMIT || 50),
      recent: await all(`SELECT content ${mine} ORDER BY id DESC LIMIT 4`, uid),
    } };
  }
  if (method === 'POST' && path === '/api/subjects') {
    await run('INSERT INTO subjects(user_id,name) VALUES(?,?)', uid, text((await body(req)).name, 'اسم المادة', 80));
    return { data: {} };
  }
  const del = path.match(/^\/api\/subjects\/(\d+)$/);
  if (method === 'DELETE' && del) {
    await run('DELETE FROM subjects WHERE id=? AND user_id=?', Number(del[1]), uid);
    return { data: {} };
  }
  const latest = async () => (await get('SELECT id FROM conversations WHERE user_id=? ORDER BY id DESC', uid))?.id as number | undefined;
  const history = (cid?: number) => all('SELECT role,content FROM messages WHERE conversation_id=? AND user_id=? ORDER BY id', cid ?? 0, uid) as Message[];
  if (method === 'GET' && path === '/api/chat') return { data: await history(await latest()) };
  if (method === 'POST' && path === '/api/chat/new') {
    await run('INSERT INTO conversations(user_id) VALUES(?)', uid);
    return { data: {} };
  }
  if (method === 'POST' && path === '/api/chat') {
    const input = await body(req);
    const question = text(input.message, 'السؤال', 4000);
    const used = Number((await get("SELECT COUNT(*) AS n FROM messages WHERE user_id=? AND role='user' AND created_at>=CURRENT_DATE", uid)).n);
    if (used >= Number(process.env.DAILY_MESSAGE_LIMIT || 50)) fail(429, 'وصلت للحد اليومي للأسئلة');
    if (busy.has(uid)) fail(429, 'استنى الرد الأول');
    busy.add(uid);
    try {
      const chosen = Number(input.conversationId) || 0;
      if (chosen && !(await get('SELECT 1 FROM conversations WHERE id=? AND user_id=?', chosen, uid))) fail(404, 'المحادثة غير موجودة');
      const cid = chosen || (await latest()) || await insert('INSERT INTO conversations(user_id) VALUES(?)', uid);
      let content = question, sources = '', answer = '';
      if (input.useLectures) {
        const found = await retrieve(uid, question);
        if (!found.length) answer = 'ملقيتش حاجة عن السؤال ده في محاضراتك.';
        else {
          content = `جاوب من الصفحات دي فقط واذكر اسم المحاضرة ورقم الصفحة. لو الإجابة مش فيها قول كده.\n${found.map(p => `<page lecture="${p.title}" n="${p.page}">\n${p.text.slice(0, 8000)}\n</page>`).join('\n')}\nالسؤال: ${question}`;
          sources = '\n\nالصفحات المسترجعة: ' + found.map(p => `${p.title}، صفحة ${p.page}`).join(' | ');
        }
      }
      answer ||= await gemini.reply([...(await history(cid)).slice(-20), { role: 'user', content }]) + sources;
      for (const [role, content] of [['user', question], ['assistant', answer]])
        await run('INSERT INTO messages(user_id,conversation_id,role,content) VALUES(?,?,?,?)', uid, cid, role, content);
      return { data: { answer } };
    } finally { busy.delete(uid); }
  }
  const data = await studyApi(method!, path, uid, () => body(req)) ?? await lectureApi(req, path, uid, () => body(req));
  if (data !== undefined) return { data };
  return fail(404, 'غير موجود');
}

const files: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html'], '/styles.css': ['styles.css', 'text/css'], '/app.js': ['app.ts', 'text/javascript'], '/lectures.js': ['lectures.ts', 'text/javascript'], '/study.js': ['study.ts', 'text/javascript'],
};
export const server = createServer(async (req, res) => {
  const path = (req.url || '/').split('?')[0];
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'");
  try {
    if (files[path]) {
      const [file, type] = files[path];
      let src = await readFile(new URL(`../frontend/${file}`, import.meta.url), 'utf8');
      if (file.endsWith('.ts')) src = stripTypeScriptTypes(src);
      res.writeHead(200, { 'content-type': `${type}; charset=utf-8` }).end(src);
      return;
    }
    const { data, cookie } = await api(req, path);
    if (cookie) res.setHeader('Set-Cookie', cookie);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(data));
  } catch (e: any) {
    if (!e.status) console.error(e);
    res.writeHead(e.status || 500, { 'content-type': 'application/json' })
      .end(JSON.stringify({ error: e.status ? e.message : 'حصل خطأ في السيرفر' }));
  }
});
server.listen(Number(process.env.PORT ?? 3000), () => console.log('Nurse Mate AI: http://localhost:' + (server.address() as any).port));
