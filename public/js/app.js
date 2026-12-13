/**
 * Main Visitor Mode Controller & Application Bootstrap
 */
class CafeScenicApp {
  constructor() {
    this.data = {
      cafe: {
        name: 'کافه طبیعت',
        subtitle: '',
        description: '',
        hours: '',
        phone: '',
        lat: window.APP_CONFIG.CAFE_DEFAULT.lat,
        lng: window.APP_CONFIG.CAFE_DEFAULT.lng,
        photos: [],
      },
      routes: [],
      pois: [],
    };
    this.activeRouteId = null;
    this.isOnline = navigator.onLine;
    this.preferOnlineDetails = true;
    this.cafeGalleryIndex = 0;
    this.toastTimer = null;

    this.mapEngine = new window.CafeMapEngine('map', {
      onCafeClick: () => this.openCafeModal(),
      onGpsUpdate: (gps) => this.handleGpsUpdate(gps),
      onGpsError: (msg) => this.handleGpsError(msg),
    });
    this.admin = new window.CafeAdminController(this);
  }

  async init() {
    this.mapEngine.init();
    this._bindEvents();
    this._initConnectivityMonitor();
    this._registerServiceWorker();

    await this.refreshData();
    await this.admin.init();
  }

  _registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }

  _initConnectivityMonitor() {
    const updateStatus = () => {
      this.isOnline = navigator.onLine;
      const enableOnline = this.isOnline && this.preferOnlineDetails;
      this.mapEngine.setOnlineMode(enableOnline, enableOnline);
      this._renderNetworkBadge();
    };
    window.addEventListener('online', updateStatus);
    window.addEventListener('offline', updateStatus);
    updateStatus();
  }

  _renderNetworkBadge() {
    const badge = document.getElementById('btnNetworkMode');
    if (!badge) return;
    if (!this.isOnline) {
      badge.className = 'net-pill is-offline';
      badge.innerHTML = `<span class="net-dot"></span><span>حالت لوکال</span>`;
      badge.title = 'اینترنت قطع است — نقشه ماهواره‌ای آفلاین فعال است';
    } else if (this.preferOnlineDetails) {
      badge.className = 'net-pill is-online';
      badge.innerHTML = `<span class="net-dot"></span><span>آنلاین + جزئیات</span>`;
      badge.title = 'برای تغییر به حالت نقشه لوکال ضربه بزنید';
    } else {
      badge.className = 'net-pill is-local';
      badge.innerHTML = `<span class="net-dot"></span><span>نقشه لوکال</span>`;
      badge.title = 'برای فعال کردن جزئیات آنلاین ضربه بزنید';
    }
  }

  async refreshData() {
    try {
      const res = await fetch('/api/data', { cache: 'no-store' });
      if (!res.ok) throw new Error('failed');
      const payload = await res.json();
      this.data = payload;
      try {
        localStorage.setItem('cafe_map_cached_data', JSON.stringify(payload));
      } catch (_) {}
    } catch (_) {
      // Offline fallback from localStorage
      const cached = localStorage.getItem('cafe_map_cached_data');
      if (cached) {
        try {
          this.data = JSON.parse(cached);
        } catch (_) {}
      }
    }

    this._renderCafeHeader();
    this.mapEngine.renderCafe(this.data.cafe);
    this.mapEngine.renderPois(this.data.pois);
    this._renderRoutesSheet();

    if (this.activeRouteId) {
      const stillExists = this.data.routes.find((r) => r.id === this.activeRouteId);
      if (stillExists) {
        this.mapEngine.renderActiveRoute(stillExists);
        this._renderActiveRouteBanner(stillExists);
      } else {
        this.clearSelectedRoute();
      }
    }
  }

  _bindEvents() {
    // Cafe pill & Cafe modal
    document.getElementById('btnCafeHeader').addEventListener('click', () => this.openCafeModal());
    document.getElementById('btnCloseCafeModal').addEventListener('click', () => this.closeCafeModal());
    document.getElementById('cafeModal').addEventListener('click', (e) => {
      if (e.target.id === 'cafeModal') this.closeCafeModal();
    });
    document.getElementById('btnCafePrevPhoto').addEventListener('click', () => this.stepCafeGallery(-1));
    document.getElementById('btnCafeNextPhoto').addEventListener('click', () => this.stepCafeGallery(1));
    document.getElementById('btnFocusCafeFromModal').addEventListener('click', () => {
      this.closeCafeModal();
      this.mapEngine.focusCafe(this.data.cafe);
    });

    // Online / Local mode toggle
    document.getElementById('btnNetworkMode').addEventListener('click', () => {
      if (!this.isOnline) {
        this.showToast('اینترنت در دسترس نیست؛ نقشه ماهواره‌ای به صورت لوکال و کامل فعال است.', 'info');
        return;
      }
      this.preferOnlineDetails = !this.preferOnlineDetails;
      this.mapEngine.setOnlineMode(this.preferOnlineDetails, this.preferOnlineDetails);
      this._renderNetworkBadge();
      this.showToast(
        this.preferOnlineDetails
          ? 'جزئیات آنلاین (بزرگ‌نمایی بیشتر و نام راه‌ها) فعال شد.'
          : 'حالت نقشه لوکال (ذخیره‌شده داخلی) فعال شد.'
      );
    });

    // Map quick action buttons
    document.getElementById('btnMyLocation').addEventListener('click', () => this.toggleMyLocation());
    document.getElementById('btnCenterCafe').addEventListener('click', () => this.mapEngine.focusCafe(this.data.cafe));
    document.getElementById('btnFitBounds').addEventListener('click', () => this.mapEngine.fitSceneBounds(true));

    // Routes Navigation Sheet
    document.getElementById('btnOpenRoutes').addEventListener('click', () => this.openRoutesSheet());
    document.getElementById('btnCloseRoutesSheet').addEventListener('click', () => this.closeRoutesSheet());
    document.getElementById('routesSheetBackdrop').addEventListener('click', () => this.closeRoutesSheet());

    // Active route banner buttons
    document.getElementById('btnClearActiveRoute').addEventListener('click', () => this.clearSelectedRoute());
    document.getElementById('btnSwitchRoute').addEventListener('click', () => this.openRoutesSheet());
  }

  _renderCafeHeader() {
    const cafe = this.data.cafe;
    const cover =
      cafe.photos && cafe.photos.length > 0
        ? cafe.photos[0].thumbUrl || cafe.photos[0].url
        : window.APP_CONFIG.DEFAULT_CAFE_IMAGE;
    document.getElementById('headerCafeImg').src = cover;
    document.getElementById('headerCafeName').textContent = cafe.name || 'کافه';

    const countEl = document.getElementById('routesCountBadge');
    const count = (this.data.routes || []).length;
    if (count > 0) {
      countEl.textContent = window.PERSIAN_UTILS.toFaDigits(count);
      countEl.classList.remove('hidden');
    } else {
      countEl.classList.add('hidden');
    }
  }

  // ==================== CAFE GALLERY MODAL ====================
  openCafeModal() {
    this.cafeGalleryIndex = 0;
    const cafe = this.data.cafe;
    document.getElementById('cafeModalName').textContent = cafe.name || 'کافه';
    document.getElementById('cafeModalSubtitle').textContent = cafe.subtitle || '';
    document.getElementById('cafeModalDesc').textContent = cafe.description || '';

    const metaItems = [];
    if (cafe.hours) metaItems.push(`<span>🕒 ${window.PERSIAN_UTILS.escapeHtml(cafe.hours)}</span>`);
    if (cafe.phone) {
      const safePhone = window.PERSIAN_UTILS.escapeHtml(cafe.phone);
      metaItems.push(`<a href="tel:${safePhone}" class="cafe-phone-link">📞 ${safePhone}</a>`);
    }
    if (this.mapEngine.lastGps) {
      const d = window.PERSIAN_UTILS.haversineMeters(
        this.mapEngine.lastGps.lat,
        this.mapEngine.lastGps.lng,
        cafe.lat,
        cafe.lng
      );
      metaItems.push(`<span>📍 فاصله شما تا کافه: ${window.PERSIAN_UTILS.formatDistance(d)}</span>`);
    }
    document.getElementById('cafeModalMeta').innerHTML = metaItems.join('');

    this._renderCafeGallery();
    document.getElementById('cafeModal').classList.add('open');
  }

  closeCafeModal() {
    document.getElementById('cafeModal').classList.remove('open');
  }

  stepCafeGallery(delta) {
    const photos = this.data.cafe.photos || [];
    if (photos.length <= 1) return;
    this.cafeGalleryIndex = (this.cafeGalleryIndex + delta + photos.length) % photos.length;
    this._renderCafeGallery();
  }

  _renderCafeGallery() {
    const photos = this.data.cafe.photos || [];
    const mainImg = document.getElementById('cafeGalleryMain');
    const thumbsEl = document.getElementById('cafeGalleryThumbs');
    const prevBtn = document.getElementById('btnCafePrevPhoto');
    const nextBtn = document.getElementById('btnCafeNextPhoto');
    const counter = document.getElementById('cafeGalleryCounter');

    if (!photos.length) {
      mainImg.src = window.APP_CONFIG.DEFAULT_CAFE_IMAGE;
      thumbsEl.innerHTML = '';
      prevBtn.classList.add('hidden');
      nextBtn.classList.add('hidden');
      counter.classList.add('hidden');
      return;
    }

    const current = photos[this.cafeGalleryIndex] || photos[0];
    mainImg.src = current.url || current.thumbUrl;
    const hasMulti = photos.length > 1;
    prevBtn.classList.toggle('hidden', !hasMulti);
    nextBtn.classList.toggle('hidden', !hasMulti);
    counter.classList.toggle('hidden', !hasMulti);
    counter.textContent = `${window.PERSIAN_UTILS.toFaDigits(this.cafeGalleryIndex + 1)} / ${window.PERSIAN_UTILS.toFaDigits(photos.length)}`;

    thumbsEl.innerHTML = hasMulti
      ? photos
          .map(
            (p, idx) => `
          <button type="button" class="gallery-thumb ${idx === this.cafeGalleryIndex ? 'active' : ''}" data-idx="${idx}">
            <img src="${p.thumbUrl || p.url}" alt="تصویر ${idx + 1}" />
          </button>
        `
          )
          .join('')
      : '';

    thumbsEl.querySelectorAll('.gallery-thumb').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cafeGalleryIndex = Number(btn.dataset.idx);
        this._renderCafeGallery();
      });
    });
  }

  // ==================== ROUTES DRAWER & ONE-CLICK SELECTION ====================
  openRoutesSheet() {
    this._renderRoutesSheet();
    document.getElementById('routesSheetBackdrop').classList.add('open');
    document.getElementById('routesSheet').classList.add('open');
  }

  closeRoutesSheet() {
    document.getElementById('routesSheetBackdrop').classList.remove('open');
    document.getElementById('routesSheet').classList.remove('open');
  }

  _renderRoutesSheet() {
    const listEl = document.getElementById('routesListContainer');
    const routes = this.data.routes || [];

    if (!routes.length) {
      listEl.innerHTML = `
        <div class="routes-empty-state">
          <div class="empty-emoji">🗺️</div>
          <h4>فعلاً مسیری اضافه نشده است</h4>
          <p>پس از ثبت مسیرها توسط مدیر کافه، تمام مسیرهای گردشگری اینجا نمایش داده می‌شوند و با یک کلیک می‌توانید مسیریابی کنید.</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = routes
      .map((r) => {
        const img = r.photoThumbUrl || r.photoUrl || window.APP_CONFIG.DEFAULT_ROUTE_IMAGE;
        const name = window.PERSIAN_UTILS.escapeHtml(r.name);
        const desc = window.PERSIAN_UTILS.escapeHtml(r.description);
        const dist = window.PERSIAN_UTILS.formatDistance(r.distanceMeters);
        const dur = window.PERSIAN_UTILS.formatDuration(r.walkingMinutes);
        const diff = window.APP_CONFIG.DIFFICULTY_LABELS[r.difficulty] || window.APP_CONFIG.DIFFICULTY_LABELS.easy;
        const isActive = r.id === this.activeRouteId;

        return `
          <button type="button" class="route-card ${isActive ? 'is-selected' : ''}" data-route-id="${r.id}">
            <div class="route-card-img-wrap">
              <img src="${img}" alt="${name}" loading="lazy" />
              <span class="route-color-pill" style="background:${r.color}"></span>
            </div>
            <div class="route-card-body">
              <div class="route-card-top">
                <h4 class="route-card-name">${name}</h4>
                ${isActive ? `<span class="route-active-tag">در حال نمایش</span>` : ''}
              </div>
              ${desc ? `<p class="route-card-desc">${desc}</p>` : ''}
              <div class="route-card-stats">
                <span>📏 ${dist}</span>
                <span>🚶 ${dur}</span>
                <span class="diff-tag" style="color:${diff.color}">${diff.label}</span>
              </div>
            </div>
          </button>
        `;
      })
      .join('');

    listEl.querySelectorAll('.route-card').forEach((card) => {
      card.addEventListener('click', () => {
        this.selectRoute(card.dataset.routeId);
        this.closeRoutesSheet();
      });
    });
  }

  selectRoute(routeId) {
    const route = (this.data.routes || []).find((r) => r.id === routeId);
    if (!route) return;
    this.activeRouteId = route.id;
    this.mapEngine.renderActiveRoute(route);
    this._renderActiveRouteBanner(route);
    this._renderRoutesSheet();
  }

  clearSelectedRoute() {
    this.activeRouteId = null;
    this.mapEngine.clearActiveRoute();
    document.getElementById('activeRouteBanner').classList.add('hidden');
    document.getElementById('btnOpenRoutes').classList.remove('hidden');
    this._renderRoutesSheet();
  }

  _renderActiveRouteBanner(route) {
    const banner = document.getElementById('activeRouteBanner');
    const img = route.photoThumbUrl || route.photoUrl || window.APP_CONFIG.DEFAULT_ROUTE_IMAGE;
    document.getElementById('activeRouteImg').src = img;
    document.getElementById('activeRouteName').textContent = route.name;
    document.getElementById('activeRouteDot').style.background = route.color;

    const parts = [
      `📏 ${window.PERSIAN_UTILS.formatDistance(route.distanceMeters)}`,
      `🚶 حدود ${window.PERSIAN_UTILS.formatDuration(route.walkingMinutes)}`,
    ];

    if (this.mapEngine.lastGps && route.points.length >= 2) {
      const dest = route.points[route.points.length - 1];
      const toDest = window.PERSIAN_UTILS.haversineMeters(
        this.mapEngine.lastGps.lat,
        this.mapEngine.lastGps.lng,
        dest.lat,
        dest.lng
      );
      parts.push(`🏁 تا مقصد: ${window.PERSIAN_UTILS.formatDistance(toDest)}`);
    }

    document.getElementById('activeRouteMeta').textContent = parts.join('  •  ');
    banner.classList.remove('hidden');
    document.getElementById('btnOpenRoutes').classList.add('hidden');
  }

  // ==================== LIVE GPS ====================
  toggleMyLocation() {
    const btn = document.getElementById('btnMyLocation');
    if (this.mapEngine.gpsTracking) {
      // If already tracking, re-center on user's position (or long-press / click again)
      if (this.mapEngine.lastGps) {
        this.mapEngine.startGpsTracking(true);
        if (!window.PERSIAN_UTILS.isInsideScene(this.mapEngine.lastGps.lat, this.mapEngine.lastGps.lng)) {
          const d = window.PERSIAN_UTILS.haversineMeters(
            this.mapEngine.lastGps.lat,
            this.mapEngine.lastGps.lng,
            this.data.cafe.lat,
            this.data.cafe.lng
          );
          this.showToast(
            `موقعیت شما فعال است (فاصله فعلی شما تا کافه: ${window.PERSIAN_UTILS.formatDistance(d)})`,
            'info'
          );
        } else {
          this.showToast('نقشه روی موقعیت فعلی شما تنظیم شد.', 'success');
        }
      } else {
        this.showToast('در حال یافتن سیگنال GPS...', 'info');
      }
      return;
    }

    btn.classList.add('is-locating');
    this.showToast('در حال فعال‌سازی موقعیت‌یاب گوشی (GPS)...', 'info');
    this.mapEngine.startGpsTracking(true);
  }

  handleGpsUpdate(gps) {
    const btn = document.getElementById('btnMyLocation');
    btn.classList.remove('is-locating');
    btn.classList.add('is-active');

    const pill = document.getElementById('gpsStatusPill');
    const distToCafe = window.PERSIAN_UTILS.haversineMeters(
      gps.lat,
      gps.lng,
      this.data.cafe.lat,
      this.data.cafe.lng
    );
    const accStr = gps.accuracy ? `دقت ${window.PERSIAN_UTILS.toFaDigits(gps.accuracy)} متر` : '';
    pill.textContent = `📍 موقعیت شما فعال است • فاصله تا کافه: ${window.PERSIAN_UTILS.formatDistance(distToCafe)}${
      accStr ? ` (${accStr})` : ''
    }`;
    pill.classList.remove('hidden');

    if (this.activeRouteId) {
      const route = this.data.routes.find((r) => r.id === this.activeRouteId);
      if (route) this._renderActiveRouteBanner(route);
    }
  }

  handleGpsError(message) {
    const btn = document.getElementById('btnMyLocation');
    btn.classList.remove('is-locating');
    this.showToast(message, 'error');
  }

  // ==================== TOAST NOTIFICATIONS ====================
  showToast(message, type = 'info') {
    const el = document.getElementById('toastBox');
    el.textContent = message;
    el.className = `toast-box show toast-${type}`;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      el.classList.remove('show');
    }, 3600);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.cafeApp = new CafeScenicApp();
  window.cafeApp.init();
});
