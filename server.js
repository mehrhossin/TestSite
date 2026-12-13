const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const sharp = require('sharp');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Exact 4-corner scene and cafe location requested by the user
const MAP_CONFIG = {
  corners: [
    [36.276690, 52.748590], // NE
    [36.276759, 52.716661], // NW
    [36.261674, 52.717005], // SW
    [36.263507, 52.750564], // SE
  ],
  cafeDefaultLocation: {
    lat: 36.266454,
    lng: 52.731958,
  },
  offlineMinZoom: 14,
  offlineMaxZoom: 17,
  onlineMaxZoom: 18,
};

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, key] = String(stored || '').split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(key, 'hex'), Buffer.from(derived, 'hex'));
}

function createInitialDb() {
  return {
    admin: {
      username: 'admin',
      passwordHash: hashPassword('Admin@123456'),
    },
    cafe: {
      name: 'کافه طبیعت',
      subtitle: 'نقطه شروع گردشگری و مسیرهای دیدنی اطراف کافه',
      description: 'به کافه ما خوش آمدید! از روی نقشه می‌توانید مسیرهای دیدنی اطراف را انتخاب کنید و با موقعیت‌یاب گوشی به راحتی مسیر را دنبال کنید.',
      hours: 'همه‌روزه ۸ صبح تا ۱۰ شب',
      phone: '',
      lat: MAP_CONFIG.cafeDefaultLocation.lat,
      lng: MAP_CONFIG.cafeDefaultLocation.lng,
      photos: [], // Up to 5 photos: { id, url, thumbUrl, createdAt }
    },
    routes: [], // Starts empty per requirement; admin adds routes via GPS or map clicks
    pois: [],   // Points of interest added on the base map by admin
  };
}

function loadDb() {
  if (!fs.existsSync(DB_PATH)) {
    const initial = createInitialDb();
    saveDb(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed.admin) parsed.admin = createInitialDb().admin;
    if (!parsed.cafe) parsed.cafe = createInitialDb().cafe;
    if (!Array.isArray(parsed.cafe.photos)) parsed.cafe.photos = [];
    if (!Array.isArray(parsed.routes)) parsed.routes = [];
    if (!Array.isArray(parsed.pois)) parsed.pois = [];
    return parsed;
  } catch (err) {
    console.error('Failed to parse db.json, recreating:', err);
    const initial = createInitialDb();
    saveDb(initial);
    return initial;
  }
}

function saveDb(db) {
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

let db = loadDb();

// In-memory session tokens (valid 7 days)
const sessions = new Map();
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function createSession(username) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { username, expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

function getTokenFromReq(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookieHeader = req.headers.cookie || '';
  const match = cookieHeader.match(/(?:^|;\s*)cafe_admin_token=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function getSession(req) {
  const token = getTokenFromReq(req);
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return { token, ...session };
}

function requireAdmin(req, res, next) {
  const session = getSession(req);
  if (!session) {
    return res.status(401).json({ error: 'لطفاً ابتدا به عنوان مدیر وارد شوید.' });
  }
  req.adminSession = session;
  next();
}

// Distance calculation in meters (Haversine)
function haversineMeters(p1, p2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(p2.lat - p1.lat);
  const dLng = toRad(p2.lng - p1.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(p1.lat)) * Math.cos(toRad(p2.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeRouteDistanceMeters(points) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineMeters(points[i - 1], points[i]);
  }
  return Math.round(total);
}

// Multer memory storage (accept large phone photos up to 25MB, then auto-resize with sharp)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/^image\/(jpeg|jpg|png|webp|gif|heic|heif|avif)$/i.test(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('فقط فایل‌های تصویری (JPG, PNG, WebP) مجاز هستند.'));
    }
  },
});

async function saveResizedImage(buffer, prefix = 'img') {
  const id = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const fullFilename = `${id}.jpg`;
  const thumbFilename = `${id}-thumb.jpg`;
  const fullPath = path.join(UPLOADS_DIR, fullFilename);
  const thumbPath = path.join(UPLOADS_DIR, thumbFilename);

  // Auto-rotate based on EXIF orientation, resize large photos neatly, strip metadata
  await sharp(buffer)
    .rotate()
    .resize({ width: 1280, height: 960, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, progressive: true, mozjpeg: true })
    .toFile(fullPath);

  await sharp(buffer)
    .rotate()
    .resize({ width: 480, height: 320, fit: 'cover', position: 'centre' })
    .jpeg({ quality: 80, progressive: true })
    .toFile(thumbPath);

  return {
    id,
    url: `/uploads/${fullFilename}`,
    thumbUrl: `/uploads/${thumbFilename}`,
  };
}

function deleteUploadUrls(url, thumbUrl) {
  for (const u of [url, thumbUrl]) {
    if (u && typeof u === 'string' && u.startsWith('/uploads/')) {
      const filePath = path.join(UPLOADS_DIR, path.basename(u));
      if (fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch (_) {}
      }
    }
  }
}

app.use(express.json({ limit: '5mb' }));

// Static assets with appropriate caching
app.use('/tiles', express.static(path.join(PUBLIC_DIR, 'tiles'), { maxAge: '30d' }));
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d' }));
app.use(express.static(PUBLIC_DIR, { maxAge: 0 }));

// Health / online probe endpoint
app.get('/api/ping', (req, res) => {
  res.json({ ok: true, time: Date.now() });
});

// Public site data
app.get('/api/data', (req, res) => {
  res.json({
    mapConfig: MAP_CONFIG,
    cafe: db.cafe,
    routes: db.routes,
    pois: db.pois,
  });
});

// --- Auth Endpoints ---
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (
    typeof username === 'string' &&
    typeof password === 'string' &&
    username.trim() === db.admin.username &&
    verifyPassword(password, db.admin.passwordHash)
  ) {
    const token = createSession(db.admin.username);
    res.setHeader(
      'Set-Cookie',
      `cafe_admin_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(
        SESSION_TTL_MS / 1000
      )}`
    );
    return res.json({ ok: true, token, username: db.admin.username });
  }
  return res.status(401).json({ error: 'نام کاربری یا رمز عبور اشتباه است.' });
});

app.get('/api/auth/me', (req, res) => {
  const session = getSession(req);
  if (!session) {
    return res.json({ authenticated: false });
  }
  return res.json({ authenticated: true, username: session.username });
});

app.post('/api/auth/logout', (req, res) => {
  const token = getTokenFromReq(req);
  if (token) sessions.delete(token);
  res.setHeader('Set-Cookie', 'cafe_admin_token=; Path=/; HttpOnly; Max-Age=0');
  res.json({ ok: true });
});

app.post('/api/auth/change-password', requireAdmin, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!verifyPassword(currentPassword, db.admin.passwordHash)) {
    return res.status(400).json({ error: 'رمز عبور فعلی نادرست است.' });
  }
  if (typeof newPassword !== 'string' || newPassword.length < 6) {
    return res.status(400).json({ error: 'رمز عبور جدید باید حداقل ۶ کاراکتر باشد.' });
  }
  db.admin.passwordHash = hashPassword(newPassword);
  saveDb(db);
  res.json({ ok: true });
});

// --- Cafe Admin Endpoints ---
app.put('/api/admin/cafe', requireAdmin, (req, res) => {
  const { name, subtitle, description, hours, phone } = req.body || {};
  if (typeof name === 'string' && name.trim()) {
    db.cafe.name = name.trim().slice(0, 80);
  }
  if (typeof subtitle === 'string') {
    db.cafe.subtitle = subtitle.trim().slice(0, 140);
  }
  if (typeof description === 'string') {
    db.cafe.description = description.trim().slice(0, 600);
  }
  if (typeof hours === 'string') {
    db.cafe.hours = hours.trim().slice(0, 80);
  }
  if (typeof phone === 'string') {
    db.cafe.phone = phone.trim().slice(0, 40);
  }
  saveDb(db);
  res.json({ ok: true, cafe: db.cafe });
});

app.post('/api/admin/cafe/photos', requireAdmin, upload.array('photos', 5), async (req, res) => {
  try {
    const files = req.files || [];
    if (!files.length) {
      return res.status(400).json({ error: 'لطفاً حداقل یک عکس انتخاب کنید.' });
    }
    const remaining = 5 - db.cafe.photos.length;
    if (remaining <= 0) {
      return res.status(400).json({ error: 'حداکثر ۵ عکس برای کافه مجاز است. ابتدا یکی را حذف کنید.' });
    }
    const toProcess = files.slice(0, remaining);
    const added = [];
    for (const file of toProcess) {
      const saved = await saveResizedImage(file.buffer, 'cafe');
      const photoObj = {
        id: saved.id,
        url: saved.url,
        thumbUrl: saved.thumbUrl,
        createdAt: Date.now(),
      };
      db.cafe.photos.push(photoObj);
      added.push(photoObj);
    }
    saveDb(db);
    res.json({ ok: true, added, cafe: db.cafe });
  } catch (err) {
    console.error('Cafe photo upload error:', err);
    res.status(400).json({ error: err.message || 'خطا در پردازش تصویر.' });
  }
});

app.put('/api/admin/cafe/photos/:photoId/primary', requireAdmin, (req, res) => {
  const idx = db.cafe.photos.findIndex((p) => p.id === req.params.photoId);
  if (idx === -1) return res.status(404).json({ error: 'عکس پیدا نشد.' });
  const [photo] = db.cafe.photos.splice(idx, 1);
  db.cafe.photos.unshift(photo);
  saveDb(db);
  res.json({ ok: true, cafe: db.cafe });
});

app.delete('/api/admin/cafe/photos/:photoId', requireAdmin, (req, res) => {
  const idx = db.cafe.photos.findIndex((p) => p.id === req.params.photoId);
  if (idx === -1) return res.status(404).json({ error: 'عکس پیدا نشد.' });
  const [removed] = db.cafe.photos.splice(idx, 1);
  deleteUploadUrls(removed.url, removed.thumbUrl);
  saveDb(db);
  res.json({ ok: true, cafe: db.cafe });
});

// --- Routes Admin Endpoints ---
const ROUTE_COLORS = ['#f97316', '#10b981', '#3b82f6', '#ec4899', '#eab308', '#8b5cf6', '#ef4444'];

app.post('/api/admin/routes', requireAdmin, async (req, res) => {
  try {
    const { name, description, difficulty, color, points, mode } = req.body || {};
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'لطفاً نام مسیر را وارد کنید.' });
    }
    if (!Array.isArray(points) || points.length < 2) {
      return res.status(400).json({ error: 'هر مسیر باید حداقل ۲ نقطه داشته باشد.' });
    }
    const cleanPoints = points
      .map((p) => ({
        lat: Number(p.lat),
        lng: Number(p.lng),
        accuracy: p.accuracy ? Math.round(Number(p.accuracy)) : undefined,
        timestamp: p.timestamp || Date.now(),
      }))
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

    if (cleanPoints.length < 2) {
      return res.status(400).json({ error: 'مختصات نقاط مسیر نامعتبر است.' });
    }

    const distanceMeters = computeRouteDistanceMeters(cleanPoints);
    const walkingMinutes = Math.max(1, Math.round(distanceMeters / 65)); // ~3.9 km/h trail walking pace

    const route = {
      id: `route-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      name: name.trim().slice(0, 80),
      description: typeof description === 'string' ? description.trim().slice(0, 400) : '',
      difficulty: ['easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'easy',
      color: typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)
        ? color
        : ROUTE_COLORS[db.routes.length % ROUTE_COLORS.length],
      mode: mode === 'gps' ? 'gps' : 'map',
      points: cleanPoints,
      distanceMeters,
      walkingMinutes,
      photoUrl: null,
      photoThumbUrl: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    db.routes.push(route);
    saveDb(db);
    res.status(201).json({ ok: true, route });
  } catch (err) {
    console.error('Create route error:', err);
    res.status(500).json({ error: 'خطا در ذخیره مسیر.' });
  }
});

app.put('/api/admin/routes/:id', requireAdmin, (req, res) => {
  const route = db.routes.find((r) => r.id === req.params.id);
  if (!route) return res.status(404).json({ error: 'مسیر پیدا نشد.' });

  const { name, description, difficulty, color, points } = req.body || {};
  if (typeof name === 'string' && name.trim()) {
    route.name = name.trim().slice(0, 80);
  }
  if (typeof description === 'string') {
    route.description = description.trim().slice(0, 400);
  }
  if (['easy', 'medium', 'hard'].includes(difficulty)) {
    route.difficulty = difficulty;
  }
  if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) {
    route.color = color;
  }
  if (Array.isArray(points) && points.length >= 2) {
    const cleanPoints = points
      .map((p) => ({
        lat: Number(p.lat),
        lng: Number(p.lng),
        accuracy: p.accuracy ? Math.round(Number(p.accuracy)) : undefined,
        timestamp: p.timestamp || Date.now(),
      }))
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
    if (cleanPoints.length >= 2) {
      route.points = cleanPoints;
      route.distanceMeters = computeRouteDistanceMeters(cleanPoints);
      route.walkingMinutes = Math.max(1, Math.round(route.distanceMeters / 65));
    }
  }
  route.updatedAt = Date.now();
  saveDb(db);
  res.json({ ok: true, route });
});

app.post('/api/admin/routes/:id/photo', requireAdmin, upload.single('photo'), async (req, res) => {
  try {
    const route = db.routes.find((r) => r.id === req.params.id);
    if (!route) return res.status(404).json({ error: 'مسیر پیدا نشد.' });
    if (!req.file) return res.status(400).json({ error: 'لطفاً یک تصویر انتخاب کنید.' });

    const saved = await saveResizedImage(req.file.buffer, 'route');
    // Remove previous custom photo if any
    deleteUploadUrls(route.photoUrl, route.photoThumbUrl);
    route.photoUrl = saved.url;
    route.photoThumbUrl = saved.thumbUrl;
    route.updatedAt = Date.now();
    saveDb(db);
    res.json({ ok: true, route });
  } catch (err) {
    console.error('Route photo upload error:', err);
    res.status(400).json({ error: err.message || 'خطا در پردازش تصویر مسیر.' });
  }
});

app.delete('/api/admin/routes/:id/photo', requireAdmin, (req, res) => {
  const route = db.routes.find((r) => r.id === req.params.id);
  if (!route) return res.status(404).json({ error: 'مسیر پیدا نشد.' });
  deleteUploadUrls(route.photoUrl, route.photoThumbUrl);
  route.photoUrl = null;
  route.photoThumbUrl = null;
  route.updatedAt = Date.now();
  saveDb(db);
  res.json({ ok: true, route });
});

app.delete('/api/admin/routes/:id', requireAdmin, (req, res) => {
  const idx = db.routes.findIndex((r) => r.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'مسیر پیدا نشد.' });
  const [removed] = db.routes.splice(idx, 1);
  deleteUploadUrls(removed.photoUrl, removed.photoThumbUrl);
  saveDb(db);
  res.json({ ok: true });
});

// --- POIs (Scenic locations on base map) Admin Endpoints ---
app.post('/api/admin/pois', requireAdmin, (req, res) => {
  const { name, category, description, lat, lng } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'نام موقعیت الزامی است.' });
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) {
    return res.status(400).json({ error: 'مختصات موقعیت نامعتبر است.' });
  }
  const poi = {
    id: `poi-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    name: name.trim().slice(0, 80),
    category: ['viewpoint', 'waterfall', 'spring', 'gazebo', 'parking', 'spot'].includes(category)
      ? category
      : 'spot',
    description: typeof description === 'string' ? description.trim().slice(0, 300) : '',
    lat: nLat,
    lng: nLng,
    photoUrl: null,
    photoThumbUrl: null,
    createdAt: Date.now(),
  };
  db.pois.push(poi);
  saveDb(db);
  res.status(201).json({ ok: true, poi });
});

app.put('/api/admin/pois/:id', requireAdmin, (req, res) => {
  const poi = db.pois.find((p) => p.id === req.params.id);
  if (!poi) return res.status(404).json({ error: 'موقعیت پیدا نشد.' });
  const { name, category, description, lat, lng } = req.body || {};
  if (typeof name === 'string' && name.trim()) poi.name = name.trim().slice(0, 80);
  if (['viewpoint', 'waterfall', 'spring', 'gazebo', 'parking', 'spot'].includes(category)) {
    poi.category = category;
  }
  if (typeof description === 'string') poi.description = description.trim().slice(0, 300);
  if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
    poi.lat = Number(lat);
    poi.lng = Number(lng);
  }
  saveDb(db);
  res.json({ ok: true, poi });
});

app.post('/api/admin/pois/:id/photo', requireAdmin, upload.single('photo'), async (req, res) => {
  try {
    const poi = db.pois.find((p) => p.id === req.params.id);
    if (!poi) return res.status(404).json({ error: 'موقعیت پیدا نشد.' });
    if (!req.file) return res.status(400).json({ error: 'لطفاً یک تصویر انتخاب کنید.' });
    const saved = await saveResizedImage(req.file.buffer, 'poi');
    deleteUploadUrls(poi.photoUrl, poi.photoThumbUrl);
    poi.photoUrl = saved.url;
    poi.photoThumbUrl = saved.thumbUrl;
    saveDb(db);
    res.json({ ok: true, poi });
  } catch (err) {
    res.status(400).json({ error: err.message || 'خطا در پردازش تصویر.' });
  }
});

app.delete('/api/admin/pois/:id', requireAdmin, (req, res) => {
  const idx = db.pois.findIndex((p) => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'موقعیت پیدا نشد.' });
  const [removed] = db.pois.splice(idx, 1);
  deleteUploadUrls(removed.photoUrl, removed.photoThumbUrl);
  saveDb(db);
  res.json({ ok: true });
});

// Backup export
app.get('/api/admin/export', requireAdmin, (req, res) => {
  const safeCopy = { cafe: db.cafe, routes: db.routes, pois: db.pois, exportedAt: new Date().toISOString() };
  res.setHeader('Content-Disposition', 'attachment; filename="cafe-map-backup.json"');
  res.json(safeCopy);
});

// Multer & global error handler
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: 'حجم فایل بیش از حد مجاز است (حداکثر ۲۵ مگابایت).' });
  }
  if (err) {
    return res.status(400).json({ error: err.message || 'خطایی رخ داد.' });
  }
  next();
});

// SPA fallback
app.use((req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Cafe Scenic Map server running at http://${HOST}:${PORT}`);
});
