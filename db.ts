import { DatabaseSync } from 'node:sqlite';

// DATABASE_URL موجود: PostgreSQL، وإلا SQLite للتطوير
const url = process.env.DATABASE_URL;
export let query: (sql: string, params?: any[]) => Promise<any[]>;
if (url) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  pool.on('error', (e: Error) => console.error('DB', e.message));
  query = async (sql, params = []) => {
    let i = 0;
    return (await pool.query(sql.replace(/\?/g, () => `$${++i}`), params)).rows;
  };
} else {
  const lite = new DatabaseSync(process.env.DB_PATH || 'nurse.db');
  lite.exec('PRAGMA foreign_keys=ON');
  query = async (sql, params = []) => lite.prepare(sql).all(...params) as any[];
}

const id = url ? 'id SERIAL PRIMARY KEY' : 'id INTEGER PRIMARY KEY';
const owner = `${id}, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`;
const tables: Record<string, string> = {
  sessions: 'token TEXT UNIQUE, expires_at BIGINT',
  subjects: 'name TEXT NOT NULL',
  lectures: 'subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE, title TEXT',
  uploaded_files: 'lecture_id INTEGER REFERENCES lectures(id) ON DELETE CASCADE, filename TEXT, mime TEXT, path TEXT',
  conversations: 'title TEXT',
  messages: 'conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE, role TEXT, content TEXT',
  study_sessions: 'subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL, minutes INTEGER',
  exams: 'subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE, title TEXT, difficulty TEXT',
  questions: 'exam_id INTEGER REFERENCES exams(id) ON DELETE CASCADE, type TEXT, body TEXT, answer TEXT, explanation TEXT',
  exam_results: 'exam_id INTEGER REFERENCES exams(id) ON DELETE CASCADE, score REAL, answers TEXT',
  flashcards: 'subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE, front TEXT, back TEXT, due_at TEXT, interval_days INTEGER',
  tasks: 'title TEXT, due_at TEXT, done INTEGER DEFAULT 0',
  progress: 'metric TEXT, value REAL',
  pages: 'lecture_id INTEGER REFERENCES lectures(id) ON DELETE CASCADE, page INTEGER, text TEXT, method TEXT',
  pdf_data: 'lecture_id INTEGER REFERENCES lectures(id) ON DELETE CASCADE, data TEXT',
};
await query(`CREATE TABLE IF NOT EXISTS users(${id}, name TEXT, email TEXT UNIQUE, password TEXT)`);
for (const [name, cols] of Object.entries(tables)) await query(`CREATE TABLE IF NOT EXISTS ${name}(${owner}, ${cols})`);
