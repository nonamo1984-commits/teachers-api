require('dotenv').config();
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const XLSX = require('xlsx');
const { z } = require('zod');
const fs = require('fs');
const path = require('path');
const { db, insertStmt, selectAll, selectById, deleteById, deleteByEmployeeId, selectByEmployeeId } = require('./db');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const swaggerUi = require('swagger-ui-express');
const swaggerJsdoc = require('swagger-jsdoc');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { mapTeacherRecord, normalizeKey } = require('./importMap');

const app = express();
const BACKUPS_DIR = path.join(process.cwd(), 'backups');
if (!fs.existsSync(BACKUPS_DIR)) fs.mkdirSync(BACKUPS_DIR, { recursive: true });
app.use(cors());
app.use(helmet());
app.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 100 }));
app.use(express.json());

const upload = multer({ storage: multer.memoryStorage() });

// Optional API key guard
const API_KEY = process.env.API_KEY || '';
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change';
function requireKey(req, res, next) {
  if (!API_KEY) return next();
  const key = req.header('x-api-key') || '';
  if (key && key === API_KEY) return next();
  return res.status(401).json({ error: 'Unauthorized' });
}
// Swagger setup
const openapiSpec = swaggerJsdoc({
  definition: { openapi: '3.0.0', info: { title: 'Teachers API', version: '1.0.0' } },
  apis: [],
});
app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapiSpec));

// Health/version endpoints
app.get('/healthz', (req, res) => res.json({ ok: true }));
app.get('/version', (req, res) => res.json({ version: '1.0.0' }));
app.get('/', (req, res) => res.send('Teachers API is running. Try GET /healthz')); 
app.get('/me', requireAuth, (req, res) => {
  res.json({ id: req.user?.sub || null, username: req.user?.username || null, role: req.user?.role || null });
});

// Seed default admin if missing
app.post('/admin/seed-admin', async (req, res) => {
  try {
    const { selectUserByUsername, insertUser } = require('./db');
    const exists = selectUserByUsername.get('admin');
    if (exists) return res.json({ ok: true, already: true });
    const hash = await bcrypt.hash('admin123', 10);
    insertUser.run({ username: 'admin', passwordHash: hash, role: 'admin' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Seed failed' }); }
});

// Auth endpoints
app.post('/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'Missing credentials' });
    const { selectUserByUsername } = require('./db');
    const u = selectUserByUsername.get(username);
    if (!u) return res.status(401).json({ error: 'Invalid credentials' });
    const ok = await bcrypt.compare(password, u.passwordHash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });
    const token = jwt.sign({ sub: u.id, username: u.username, role: u.role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token });
  } catch (e) { res.status(500).json({ error: 'Login failed' }); }
});

function requireAuth(req, res, next) {
  if (API_KEY) {
    const key = req.header('x-api-key') || '';
    if (key && key === API_KEY) return next();
  }
  const auth = req.header('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.substring(7);
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      req.user = payload;
      return next();
    } catch {}
  }
  return res.status(401).json({ error: 'Unauthorized' });
}

function requireRole(role) {
  return (req, res, next) => {
    if (req.user && req.user.role === role) return next();
    // If API key used, treat as admin
    const key = req.header('x-api-key') || '';
    if (API_KEY && key === API_KEY) return next();
    return res.status(403).json({ error: 'Forbidden' });
  };
}

app.get('/teachers', requireAuth, (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10));
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '25'), 10)));
    const offset = (page - 1) * limit;
    const sortParam = String(req.query.sort || 'updatedAt');
    const allowedSorts = ['createdAt','updatedAt','name','employeeId'];
    const sort = allowedSorts.includes(sortParam) ? sortParam : 'updatedAt';
    const dir = String(req.query.dir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    // Build SQL dynamically but safely
    const base = `FROM teachers WHERE 1=1`;
    const params = {};
    let where = '';
    if (q) { where += ` AND (name LIKE @qt OR employeeId LIKE @qt OR specialty LIKE @qt OR whatsapp LIKE @qt)`; params.qt = `%${q}%`; }
    const totalStmt = db.prepare(`SELECT COUNT(*) as c ${base}${where}`);
    const total = totalStmt.get(params).c;
    const pageStmt = db.prepare(`SELECT * ${base}${where} ORDER BY ${sort} ${dir} LIMIT @limit OFFSET @offset`);
    const rows = pageStmt.all({ ...params, limit, offset });
    res.json({ page, limit, total, rows });
  } catch (e) { next(e); }
});

app.post('/teachers', requireAuth, (req, res) => {
  const schema = z.object({
    name: z.string().min(1),
    employeeId: z.string().min(1),
    specialty: z.string().optional().default(''),
    whatsapp: z.string().optional().default('')
  });
  const data = schema.parse(req.body);
  const info = insertStmt.run(data);
  res.json({ ok: true, id: info.lastInsertRowid });
});

app.put('/teachers/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const exists = selectById.get(id);
  if (!exists) return res.status(404).json({ error: 'Not found' });
  const schema = z.object({
    name: z.string().min(1),
    employeeId: z.string().min(1),
    specialty: z.string().optional().default(''),
    whatsapp: z.string().optional().default('')
  });
  const data = schema.parse(req.body);
  insertStmt.run(data);
  res.json({ ok: true });
});

app.delete('/teachers/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  deleteById.run(id);
  res.json({ ok: true });
});

app.delete('/teachers/by-employee/:employeeId', requireAuth, (req, res) => {
  const employeeId = String(req.params.employeeId || '');
  const info = deleteByEmployeeId.run(employeeId);
  res.json({ ok: true, changes: info.changes });
});

app.put('/teachers/by-employee/:employeeId', requireAuth, (req, res) => {
  const employeeId = String(req.params.employeeId || '');
  const exists = selectByEmployeeId.get(employeeId);
  if (!exists) return res.status(404).json({ error: 'Not found' });
  const schema = z.object({
    name: z.string().min(1),
    specialty: z.string().optional().default(''),
    whatsapp: z.string().optional().default('')
  });
  const body = schema.parse(req.body);
  insertStmt.run({ employeeId, ...body });
  res.json({ ok: true });
});

app.post('/import', requireAuth, upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file' });
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    let totalAdded = 0;

    const headerKeywords = [
      'اسم','الاسم','name','اسم المستخدم','username',
      'رقم الهوية','رقمالهوية','السجل','السجل المدني','employeeid','nationalid','الرقم الوظيفي',
      'التخصص','subject','specialty','مجال التدريس','المسمى الوظيفي',
      'الجوال','mobile','phone','whatsapp'
    ].map(normalizeKey);

    for (const sheetName of wb.SheetNames) {
      const sheet = wb.Sheets[sheetName];
      const json = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
      if (!json.length) continue;

      let headerRowIndex = -1;
      let bestScore = -1;
      json.forEach((row, idx) => {
        const values = Array.isArray(row) ? row : [];
        const nonEmpty = values.filter(v => String(v).trim() !== '');
        const score = nonEmpty.reduce((s, v) => {
          const nk = normalizeKey(v);
          return s + (headerKeywords.some(k => nk.includes(k)) ? 2 : 0) + 1;
        }, 0);
        if (score > bestScore) { bestScore = score; headerRowIndex = idx; }
      });
      if (headerRowIndex < 0) continue;

      const headerRow = json[headerRowIndex] || [];
      const nextRow = json[headerRowIndex + 1] || [];
      const tooManyEmpty = (headerRow.filter(v => String(v).trim() === '').length) > (headerRow.length / 2);
      const merged = headerRow.map((h, i) => {
        const a = String(h || '').trim();
        const b = String(nextRow[i] || '').trim();
        return a && b ? `${a} ${b}` : (a || b);
      });
      const header = (tooManyEmpty ? merged : headerRow).map(h => String(h || '').trim());

      const keepIdx = header.map((h, i) => ({ h, i }))
        .filter(({ h }) => h && !/^unnamed/i.test(h))
        .map(x => x.i);

      const dataStart = (tooManyEmpty && Array.isArray(nextRow)) ? headerRowIndex + 2 : headerRowIndex + 1;
      const dataRows = json.slice(dataStart);

      const objects = dataRows.map(row => {
        const obj = {};
        if (Array.isArray(row)) {
          keepIdx.forEach((colIdx, j) => {
            const h = header[j];
            if (h) obj[h] = row[colIdx];
          });
        }
        return obj;
      }).filter(o => Object.values(o).some(v => String(v).trim()));

      let added = 0;
      for (const raw of objects) {
        const rec = mapTeacherRecord(raw);
        if (rec) {
          try { insertStmt.run(rec); added += 1; } catch {}
        }
      }
      totalAdded += added;
    }

    res.json({ ok: true, added: totalAdded });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Import failed' });
  }
});

// Export endpoints
app.get('/export/json', requireAuth, (req, res) => {
  const rows = selectAll.all();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="teachers.json"');
  res.send(JSON.stringify(rows, null, 2));
});

app.get('/export/csv', requireAuth, (req, res) => {
  const rows = selectAll.all();
  const header = ['name','employeeId','specialty','whatsapp'];
  const csv = [header.join(',')].concat(rows.map(r => header.map(k => String(r[k] ?? '').replace(/"/g,'""')).map(v => /[",\n]/.test(v)?`"${v}"`:v).join(','))).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="teachers.csv"');
  res.send(csv);
});

// Manual backup endpoint
app.post('/admin/backup', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const ts = new Date().toISOString().replace(/[:T]/g,'-').split('.')[0];
    const dest = path.join(BACKUPS_DIR, `teachers-${ts}.db`);
    fs.copyFileSync(path.join(process.cwd(), 'teachers.db'), dest);
    res.json({ ok: true, file: dest });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Backup failed' });
  }
});

// Scheduled backups daily at 02:00 (simple setInterval ~24h)
setTimeout(() => {
  const doBackup = () => {
    try {
      const ts = new Date().toISOString().replace(/[:T]/g,'-').split('.')[0];
      const dest = path.join(BACKUPS_DIR, `teachers-${ts}.db`);
      fs.copyFileSync(path.join(process.cwd(), 'teachers.db'), dest);
      console.log('Backup created:', dest);
    } catch (e) { console.error('Backup error', e); }
  };
  doBackup();
  setInterval(doBackup, 24*60*60*1000);
}, 5000);

const PORT = process.env.PORT || 3000;
// Central error handler
app.use((err, req, res, next) => {
  console.error('API error:', err);
  res.status(500).json({ error: 'Internal Server Error' });
});

app.listen(PORT, () => console.log(`API on http://localhost:${PORT}`));


