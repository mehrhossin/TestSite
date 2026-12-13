// Core map geometry and formatting helpers (Persian RTL)
window.APP_CONFIG = {
  // Exact 4 corners of the satellite frame
  CORNERS: [
    [36.276690, 52.748590], // North-East
    [36.276759, 52.716661], // North-West
    [36.261674, 52.717005], // South-West
    [36.263507, 52.750564], // South-East
  ],
  CAFE_DEFAULT: {
    lat: 36.266454,
    lng: 52.731958,
  },
  DEFAULT_CAFE_IMAGE: '/assets/default-cafe.svg',
  DEFAULT_ROUTE_IMAGE: '/assets/default-route.svg',
  DIFFICULTY_LABELS: {
    easy: { label: 'آسان (مناسب همه سنین)', color: '#16a34a' },
    medium: { label: 'متوسط', color: '#d97706' },
    hard: { label: 'کوهستانی / چالشی', color: '#dc2626' },
  },
  POI_CATEGORIES: {
    viewpoint: { label: 'منظره و چشم‌انداز', emoji: '🏔️', color: '#0284c7' },
    waterfall: { label: 'آبشار', emoji: '💧', color: '#0ea5e9' },
    spring: { label: 'چشمه آب', emoji: '⛲', color: '#06b6d4' },
    gazebo: { label: 'آلاچیق و استراحتگاه', emoji: '⛺', color: '#d97706' },
    parking: { label: 'پارکینگ', emoji: '🅿️', color: '#475569' },
    spot: { label: 'مکان دیدنی', emoji: '🌿', color: '#16a34a' },
  },
  ROUTE_COLORS: [
    { hex: '#f97316', name: 'نارنجی' },
    { hex: '#22c55e', name: 'سبز روشن' },
    { hex: '#38bdf8', name: 'آبی آسمانی' },
    { hex: '#facc15', name: 'زرد طلایی' },
    { hex: '#ec4899', name: 'صورتی' },
    { hex: '#a855f7', name: 'بنفش' },
  ],
};

window.PERSIAN_UTILS = {
  toFaDigits(val) {
    return String(val).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
  },
  formatDistance(meters) {
    if (!Number.isFinite(meters) || meters <= 0) return '۰ متر';
    if (meters < 1000) {
      return `${this.toFaDigits(Math.round(meters))} متر`;
    }
    const km = (meters / 1000).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
    return `${this.toFaDigits(km)} کیلومتر`;
  },
  formatDuration(minutes) {
    if (!Number.isFinite(minutes) || minutes < 1) return 'کمتر از ۱ دقیقه';
    if (minutes < 60) return `${this.toFaDigits(Math.round(minutes))} دقیقه`;
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes % 60);
    if (m === 0) return `${this.toFaDigits(h)} ساعت`;
    return `${this.toFaDigits(h)} ساعت و ${this.toFaDigits(m)} دقیقه`;
  },
  haversineMeters(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  },
  computePathDistance(points) {
    if (!Array.isArray(points) || points.length < 2) return 0;
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      total += this.haversineMeters(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
    }
    return Math.round(total);
  },
  isInsideScene(lat, lng) {
    const lats = window.APP_CONFIG.CORNERS.map((c) => c[0]);
    const lngs = window.APP_CONFIG.CORNERS.map((c) => c[1]);
    return (
      lat >= Math.min(...lats) - 0.005 &&
      lat <= Math.max(...lats) + 0.005 &&
      lng >= Math.min(...lngs) - 0.005 &&
      lng <= Math.max(...lngs) + 0.005
    );
  },
  escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },
};
