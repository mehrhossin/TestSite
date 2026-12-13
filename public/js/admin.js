/**
 * Admin Mode Controller
 * Handles authentication, GPS live route recording (شروع مسیر -> ثبت پوینت -> پایان مسیر),
 * direct map route drawing, base-map POI placement, route/photo editing, and cafe settings (up to 5 photos).
 */
class CafeAdminController {
  constructor(app) {
    this.app = app;
    this.token = localStorage.getItem('cafe_admin_token') || '';
    this.authenticated = false;
    this.activeTab = 'record'; // 'record' | 'routes' | 'pois' | 'cafe'

    // Active recording/drawing state
    this.recordingMode = null; // null | 'gps' | 'map' | 'poi'
    this.draftPoints = [];
    this.draftPoiCoords = null;
    this.editingRouteId = null;
    this.editingPoiId = null;
  }

  async init() {
    this._bindEvents();
    await this.checkAuth();
  }

  async api(url, options = {}) {
    const headers = new Headers(options.headers || {});
    if (this.token) {
      headers.set('Authorization', `Bearer ${this.token}`);
    }
    if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) {
        this.authenticated = false;
        this.token = '';
        localStorage.removeItem('cafe_admin_token');
        this._updateAdminButton();
      }
      throw new Error(data.error || 'خطا در ارتباط با سرور');
    }
    return data;
  }

  async checkAuth() {
    try {
      const res = await this.api('/api/auth/me');
      this.authenticated = Boolean(res.authenticated);
    } catch (_) {
      this.authenticated = false;
    }
    this._updateAdminButton();
  }

  _updateAdminButton() {
    const btn = document.getElementById('btnAdminToggle');
    if (!btn) return;
    if (this.authenticated) {
      btn.classList.add('is-admin-logged');
      btn.innerHTML = `<span class="btn-icon">⚙️</span><span>پنل مدیر</span>`;
    } else {
      btn.classList.remove('is-admin-logged');
      btn.innerHTML = `<span class="btn-icon">🔐</span><span>ورود مدیر</span>`;
    }
  }

  _bindEvents() {
    // Top bar admin button
    document.getElementById('btnAdminToggle').addEventListener('click', () => {
      if (this.authenticated) {
        this.openPanel();
      } else {
        this.openLoginModal();
      }
    });

    // Login modal
    document.getElementById('btnCloseLogin').addEventListener('click', () => this.closeLoginModal());
    document.getElementById('loginModal').addEventListener('click', (e) => {
      if (e.target.id === 'loginModal') this.closeLoginModal();
    });
    document.getElementById('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('loginUsername').value.trim();
      const password = document.getElementById('loginPassword').value;
      const errEl = document.getElementById('loginError');
      errEl.textContent = '';
      try {
        const res = await this.api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password }),
        });
        this.token = res.token;
        localStorage.setItem('cafe_admin_token', this.token);
        this.authenticated = true;
        this._updateAdminButton();
        this.closeLoginModal();
        this.app.showToast('خوش آمدید! حالت مدیریت فعال شد.', 'success');
        this.openPanel();
      } catch (err) {
        errEl.textContent = err.message;
      }
    });

    // Admin panel controls
    document.getElementById('btnCloseAdminPanel').addEventListener('click', () => this.closePanel());
    document.getElementById('btnAdminLogout').addEventListener('click', async () => {
      try {
        await this.api('/api/auth/logout', { method: 'POST' });
      } catch (_) {}
      this.authenticated = false;
      this.token = '';
      localStorage.removeItem('cafe_admin_token');
      this.cancelRecording();
      this.closePanel();
      this._updateAdminButton();
      this.app.showToast('از حالت مدیریت خارج شدید.');
    });

    // Tabs
    document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.dataset.tab;
        this.renderPanel();
      });
    });

    // Floating recording toolbar actions
    document.getElementById('btnRecordGpsPoint').addEventListener('click', () => this.captureGpsPoint());
    document.getElementById('btnRecordUndo').addEventListener('click', () => this.undoDraftPoint());
    document.getElementById('btnRecordFinish').addEventListener('click', () => this.finishRecording());
    document.getElementById('btnRecordCancel').addEventListener('click', () => this.cancelRecording());

    // Save/Edit Route Modal
    document.getElementById('btnCloseRouteModal').addEventListener('click', () => this.closeRouteModal());
    document.getElementById('routeFormModal').addEventListener('click', (e) => {
      if (e.target.id === 'routeFormModal') this.closeRouteModal();
    });
    document.getElementById('routeForm').addEventListener('submit', (e) => this.handleRouteFormSubmit(e));
    document.getElementById('routePhotoInput').addEventListener('change', (e) => this._previewFileInput(e.target, 'routePhotoPreview'));
    document.getElementById('btnResetRoutePhoto').addEventListener('click', () => this.resetEditingRoutePhoto());

    // POI Modal
    document.getElementById('btnClosePoiModal').addEventListener('click', () => this.closePoiModal());
    document.getElementById('poiFormModal').addEventListener('click', (e) => {
      if (e.target.id === 'poiFormModal') this.closePoiModal();
    });
    document.getElementById('poiForm').addEventListener('submit', (e) => this.handlePoiFormSubmit(e));
    document.getElementById('poiPhotoInput').addEventListener('change', (e) => this._previewFileInput(e.target, 'poiPhotoPreview'));
  }

  openLoginModal() {
    document.getElementById('loginError').textContent = '';
    document.getElementById('loginModal').classList.add('open');
    setTimeout(() => document.getElementById('loginUsername').focus(), 100);
  }

  closeLoginModal() {
    document.getElementById('loginModal').classList.remove('open');
  }

  openPanel(tab) {
    if (tab) this.activeTab = tab;
    this.app.closeRoutesSheet();
    document.getElementById('adminPanel').classList.add('open');
    this.renderPanel();
  }

  closePanel() {
    document.getElementById('adminPanel').classList.remove('open');
  }

  renderPanel() {
    document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === this.activeTab);
    });
    const body = document.getElementById('adminPanelBody');
    if (this.activeTab === 'record') {
      body.innerHTML = this._renderRecordTab();
      this._bindRecordTabEvents();
    } else if (this.activeTab === 'routes') {
      body.innerHTML = this._renderRoutesTab();
      this._bindRoutesTabEvents();
    } else if (this.activeTab === 'pois') {
      body.innerHTML = this._renderPoisTab();
      this._bindPoisTabEvents();
    } else if (this.activeTab === 'cafe') {
      body.innerHTML = this._renderCafeTab();
      this._bindCafeTabEvents();
    }
  }

  // ==================== TAB 1: RECORD / DRAW NEW ROUTE ====================
  _renderRecordTab() {
    return `
      <div class="admin-section">
        <div class="admin-card highlight-card">
          <div class="admin-card-head">
            <span class="admin-card-icon">📡</span>
            <div>
              <h4>ثبت مسیر زنده با GPS گوشی</h4>
              <p>در حین قدم‌زدن در مسیر، در هر نقطه دکمه «ثبت پوینت» را بزنید و در انتها نام و عکس مسیر را ذخیره کنید.</p>
            </div>
          </div>
          <ol class="admin-steps">
            <li>دکمه <strong>«شروع مسیر (با GPS)»</strong> را بزنید.</li>
            <li>در هر نقطه‌ای که رسیدید دکمه <strong>«ثبت پوینت»</strong> را لمس کنید.</li>
            <li>در انتهای مسیر <strong>«پایان مسیر»</strong> را بزنید و نام و عکس دلخواه انتخاب کنید.</li>
          </ol>
          <button type="button" id="btnStartGpsRoute" class="btn btn-primary btn-block btn-lg">
            🚀 شروع مسیر جدید (با GPS گوشی)
          </button>
        </div>

        <div class="admin-card">
          <div class="admin-card-head">
            <span class="admin-card-icon">✏️</span>
            <div>
              <h4>رسم مسیر روی نقشه اولیه</h4>
              <p>بدون نیاز به حضور در مسیر، نقاط مسیر را مستقیماً با لمس روی نقشه ماهواره‌ای انتخاب و ثبت کنید.</p>
            </div>
          </div>
          <button type="button" id="btnStartMapRoute" class="btn btn-secondary btn-block">
            🗺️ رسم مسیر با کلیک روی نقشه
          </button>
        </div>

        <div class="admin-card">
          <div class="admin-card-head">
            <span class="admin-card-icon">📍</span>
            <div>
              <h4>افزودن مکان دیدنی به نقشه اولیه</h4>
              <p>آبشار، چشمه، آلاچیق، منظره یا پارکینگ اطراف کافه را روی نقشه علامت‌گذاری کنید.</p>
            </div>
          </div>
          <div class="btn-row">
            <button type="button" id="btnStartMapPoi" class="btn btn-outline flex-1">📍 انتخاب روی نقشه</button>
            <button type="button" id="btnStartGpsPoi" class="btn btn-outline flex-1">📡 ثبت با GPS فعلی</button>
          </div>
        </div>
      </div>
    `;
  }

  _bindRecordTabEvents() {
    document.getElementById('btnStartGpsRoute').addEventListener('click', () => this.startGpsRecording());
    document.getElementById('btnStartMapRoute').addEventListener('click', () => this.startMapDrawing());
    document.getElementById('btnStartMapPoi').addEventListener('click', () => this.startPoiPlacementOnMap());
    document.getElementById('btnStartGpsPoi').addEventListener('click', () => this.startPoiAtCurrentGps());
  }

  startGpsRecording() {
    this.cancelRecording();
    this.recordingMode = 'gps';
    this.draftPoints = [];
    this.closePanel();
    this.app.mapEngine.clearActiveRoute();
    this.app.mapEngine.startGpsTracking(true);

    // Allow optional tap on map as well? No, keep GPS mode pure, or show clear GPS bar
    this._showRecordingBar('gps');
    this.app.showToast('ثبت مسیر با GPS شروع شد! در هر نقطه «ثبت پوینت» را بزنید.', 'success');
  }

  startMapDrawing() {
    this.cancelRecording();
    this.recordingMode = 'map';
    this.draftPoints = [];
    this.closePanel();
    this.app.mapEngine.clearActiveRoute();
    this.app.mapEngine.setMapClickHandler((latlng) => {
      this.draftPoints.push({ lat: latlng.lat, lng: latlng.lng, timestamp: Date.now() });
      this.app.mapEngine.renderDraftRoute(this.draftPoints);
      this._updateRecordingBarStats();
    });
    this._showRecordingBar('map');
    this.app.showToast('حالا نقاط مسیر را به ترتیب روی نقشه لمس کنید.', 'success');
  }

  startPoiPlacementOnMap() {
    this.cancelRecording();
    this.recordingMode = 'poi';
    this.closePanel();
    this.app.mapEngine.setMapClickHandler((latlng) => {
      this.draftPoiCoords = { lat: latlng.lat, lng: latlng.lng };
      this.app.mapEngine.renderDraftPoi(latlng.lat, latlng.lng);
      this.app.mapEngine.setMapClickHandler(null);
      this._hideRecordingBar();
      this.openPoiModal(null, this.draftPoiCoords);
    });
    this._showRecordingBar('poi');
    this.app.showToast('نقطه مورد نظر را روی نقشه ماهواره‌ای لمس کنید.', 'success');
  }

  async startPoiAtCurrentGps() {
    this.app.showToast('در حال دریافت موقعیت GPS...', 'info');
    try {
      const pt = await this.app.mapEngine.getSingleGpsPoint();
      this.closePanel();
      this.app.mapEngine.renderDraftPoi(pt.lat, pt.lng);
      this.app.mapEngine.map.flyTo([pt.lat, pt.lng], 17, { duration: 0.6 });
      this.openPoiModal(null, { lat: pt.lat, lng: pt.lng });
    } catch (err) {
      this.app.showToast(err.message, 'error');
    }
  }

  _showRecordingBar(mode) {
    const bar = document.getElementById('recordingBar');
    const titleEl = document.getElementById('recordingBarTitle');
    const gpsBtn = document.getElementById('btnRecordGpsPoint');
    const undoBtn = document.getElementById('btnRecordUndo');
    const finishBtn = document.getElementById('btnRecordFinish');

    bar.classList.add('open');
    document.getElementById('visitorBottomControls').classList.add('hidden');

    if (mode === 'gps') {
      titleEl.textContent = '📡 ثبت زنده مسیر با GPS';
      gpsBtn.classList.remove('hidden');
      undoBtn.classList.remove('hidden');
      finishBtn.classList.remove('hidden');
    } else if (mode === 'map') {
      titleEl.textContent = '✏️ رسم مسیر روی نقشه (روی نقشه ضربه بزنید)';
      gpsBtn.classList.add('hidden');
      undoBtn.classList.remove('hidden');
      finishBtn.classList.remove('hidden');
    } else if (mode === 'poi') {
      titleEl.textContent = '📍 محل مکان دیدنی را روی نقشه لمس کنید';
      gpsBtn.classList.add('hidden');
      undoBtn.classList.add('hidden');
      finishBtn.classList.add('hidden');
    }
    this._updateRecordingBarStats();
  }

  _hideRecordingBar() {
    document.getElementById('recordingBar').classList.remove('open');
    document.getElementById('visitorBottomControls').classList.remove('hidden');
  }

  _updateRecordingBarStats() {
    const statsEl = document.getElementById('recordingBarStats');
    if (this.recordingMode === 'poi') {
      statsEl.textContent = 'یک بار روی نقشه ضربه بزنید تا مکان ثبت شود';
      return;
    }
    const count = window.PERSIAN_UTILS.toFaDigits(this.draftPoints.length);
    const dist = window.PERSIAN_UTILS.formatDistance(
      window.PERSIAN_UTILS.computePathDistance(this.draftPoints)
    );
    statsEl.textContent = `نقاط ثبت‌شده: ${count}  •  طول مسیر: ${dist}`;
  }

  async captureGpsPoint() {
    const btn = document.getElementById('btnRecordGpsPoint');
    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = '⏳ در حال دریافت GPS...';
    try {
      const pt = await this.app.mapEngine.getSingleGpsPoint();
      this.draftPoints.push(pt);
      this.app.mapEngine.renderDraftRoute(this.draftPoints);
      this.app.mapEngine.map.panTo([pt.lat, pt.lng]);
      this._updateRecordingBarStats();
      const accText = pt.accuracy ? ` (دقت ${window.PERSIAN_UTILS.toFaDigits(pt.accuracy)} متر)` : '';
      this.app.showToast(
        `پوینت شماره ${window.PERSIAN_UTILS.toFaDigits(this.draftPoints.length)} ثبت شد${accText}`,
        'success'
      );
    } catch (err) {
      this.app.showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  undoDraftPoint() {
    if (!this.draftPoints.length) return;
    this.draftPoints.pop();
    this.app.mapEngine.renderDraftRoute(this.draftPoints);
    this._updateRecordingBarStats();
  }

  finishRecording() {
    if (this.draftPoints.length < 2) {
      this.app.showToast('حداقل ۲ پوینت برای ذخیره مسیر لازم است.', 'error');
      return;
    }
    this.app.mapEngine.setMapClickHandler(null);
    this.openRouteModal(null);
  }

  cancelRecording() {
    this.recordingMode = null;
    this.draftPoints = [];
    this.draftPoiCoords = null;
    this.app.mapEngine.setMapClickHandler(null);
    this.app.mapEngine.clearDraft();
    this._hideRecordingBar();
  }

  // ==================== ROUTE CREATE / EDIT MODAL ====================
  openRouteModal(routeToEdit) {
    this.editingRouteId = routeToEdit ? routeToEdit.id : null;
    const modal = document.getElementById('routeFormModal');
    const title = document.getElementById('routeModalTitle');
    const nameInput = document.getElementById('routeNameInput');
    const descInput = document.getElementById('routeDescInput');
    const diffInput = document.getElementById('routeDifficultyInput');
    const colorInput = document.getElementById('routeColorInput');
    const photoInput = document.getElementById('routePhotoInput');
    const preview = document.getElementById('routePhotoPreview');
    const resetBtn = document.getElementById('btnResetRoutePhoto');
    const summaryEl = document.getElementById('routePointsSummary');

    photoInput.value = '';

    if (routeToEdit) {
      title.textContent = 'ویرایش مسیر و عکس';
      nameInput.value = routeToEdit.name || '';
      descInput.value = routeToEdit.description || '';
      diffInput.value = routeToEdit.difficulty || 'easy';
      colorInput.value = routeToEdit.color || '#f97316';
      preview.src = routeToEdit.photoThumbUrl || routeToEdit.photoUrl || window.APP_CONFIG.DEFAULT_ROUTE_IMAGE;
      resetBtn.classList.toggle('hidden', !routeToEdit.photoUrl);
      summaryEl.textContent = `تعداد نقاط: ${window.PERSIAN_UTILS.toFaDigits(
        routeToEdit.points.length
      )} • طول: ${window.PERSIAN_UTILS.formatDistance(routeToEdit.distanceMeters)}`;
    } else {
      title.textContent = 'ذخیره مسیر جدید';
      nameInput.value = '';
      descInput.value = '';
      diffInput.value = 'easy';
      const nextColor =
        window.APP_CONFIG.ROUTE_COLORS[this.app.data.routes.length % window.APP_CONFIG.ROUTE_COLORS.length].hex;
      colorInput.value = nextColor;
      preview.src = window.APP_CONFIG.DEFAULT_ROUTE_IMAGE;
      resetBtn.classList.add('hidden');
      const dist = window.PERSIAN_UTILS.computePathDistance(this.draftPoints);
      summaryEl.textContent = `تعداد نقاط ثبت‌شده: ${window.PERSIAN_UTILS.toFaDigits(
        this.draftPoints.length
      )} • طول تقریبی: ${window.PERSIAN_UTILS.formatDistance(dist)}`;
    }

    this._renderColorSwatches('routeColorSwatches', colorInput);
    modal.classList.add('open');
    setTimeout(() => nameInput.focus(), 80);
  }

  closeRouteModal() {
    document.getElementById('routeFormModal').classList.remove('open');
  }

  _renderColorSwatches(containerId, hiddenInput) {
    const el = document.getElementById(containerId);
    el.innerHTML = window.APP_CONFIG.ROUTE_COLORS.map(
      (c) => `
        <button type="button" class="color-swatch ${hiddenInput.value === c.hex ? 'active' : ''}"
          style="background:${c.hex}" data-color="${c.hex}" title="${c.name}"></button>
      `
    ).join('');
    el.querySelectorAll('.color-swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        hiddenInput.value = btn.dataset.color;
        el.querySelectorAll('.color-swatch').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
  }

  async handleRouteFormSubmit(e) {
    e.preventDefault();
    const submitBtn = document.getElementById('btnSubmitRouteForm');
    submitBtn.disabled = true;
    const origText = submitBtn.textContent;
    submitBtn.textContent = 'در حال ذخیره...';

    try {
      const name = document.getElementById('routeNameInput').value.trim();
      const description = document.getElementById('routeDescInput').value.trim();
      const difficulty = document.getElementById('routeDifficultyInput').value;
      const color = document.getElementById('routeColorInput').value;
      const photoFile = document.getElementById('routePhotoInput').files[0];

      let savedRoute;
      if (this.editingRouteId) {
        const res = await this.api(`/api/admin/routes/${this.editingRouteId}`, {
          method: 'PUT',
          body: JSON.stringify({ name, description, difficulty, color }),
        });
        savedRoute = res.route;
      } else {
        const res = await this.api('/api/admin/routes', {
          method: 'POST',
          body: JSON.stringify({
            name,
            description,
            difficulty,
            color,
            mode: this.recordingMode || 'map',
            points: this.draftPoints,
          }),
        });
        savedRoute = res.route;
      }

      if (photoFile) {
        submitBtn.textContent = 'در حال تنظیم سایز و آپلود عکس...';
        const resized = await window.IMAGE_UTILS.resizeForUpload(photoFile, 1400, 0.85);
        const fd = new FormData();
        fd.append('photo', resized);
        await this.api(`/api/admin/routes/${savedRoute.id}/photo`, {
          method: 'POST',
          body: fd,
        });
      }

      this.closeRouteModal();
      this.cancelRecording();
      await this.app.refreshData();
      this.app.selectRoute(savedRoute.id);
      this.app.showToast('مسیر با موفقیت ذخیره شد!', 'success');
      if (document.getElementById('adminPanel').classList.contains('open')) {
        this.renderPanel();
      }
    } catch (err) {
      this.app.showToast(err.message, 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = origText;
    }
  }

  async resetEditingRoutePhoto() {
    if (!this.editingRouteId) return;
    try {
      await this.api(`/api/admin/routes/${this.editingRouteId}/photo`, { method: 'DELETE' });
      document.getElementById('routePhotoPreview').src = window.APP_CONFIG.DEFAULT_ROUTE_IMAGE;
      document.getElementById('btnResetRoutePhoto').classList.add('hidden');
      await this.app.refreshData();
      this.renderPanel();
      this.app.showToast('عکس مسیر به حالت پیش‌فرض برگشت.');
    } catch (err) {
      this.app.showToast(err.message, 'error');
    }
  }

  // ==================== TAB 2: MANAGE ROUTES ====================
  _renderRoutesTab() {
    const routes = this.app.data.routes || [];
    if (!routes.length) {
      return `
        <div class="admin-empty">
          <div class="empty-emoji">🧭</div>
          <h4>هنوز هیچ مسیری ثبت نشده است</h4>
          <p>از تب «ثبت مسیر» می‌توانید با GPS گوشی یا با لمس روی نقشه مسیر جدید اضافه کنید.</p>
          <button type="button" id="btnGoToRecordTab" class="btn btn-primary">شروع ثبت اولین مسیر</button>
        </div>
      `;
    }
    return `
      <div class="admin-list">
        ${routes
          .map((r) => {
            const img = r.photoThumbUrl || r.photoUrl || window.APP_CONFIG.DEFAULT_ROUTE_IMAGE;
            const name = window.PERSIAN_UTILS.escapeHtml(r.name);
            const dist = window.PERSIAN_UTILS.formatDistance(r.distanceMeters);
            const pts = window.PERSIAN_UTILS.toFaDigits(r.points.length);
            return `
              <div class="admin-item-card">
                <img class="admin-item-thumb" src="${img}" alt="${name}" />
                <div class="admin-item-info">
                  <div class="admin-item-title">
                    <span class="color-dot" style="background:${r.color}"></span>
                    ${name}
                  </div>
                  <div class="admin-item-meta">${dist} • ${pts} نقطه</div>
                  <div class="admin-item-actions">
                    <button type="button" class="btn btn-xs btn-outline" data-action="view-route" data-id="${r.id}">نمایش</button>
                    <button type="button" class="btn btn-xs btn-secondary" data-action="edit-route" data-id="${r.id}">ویرایش نام و عکس</button>
                    <button type="button" class="btn btn-xs btn-danger" data-action="delete-route" data-id="${r.id}">حذف</button>
                  </div>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  _bindRoutesTabEvents() {
    const goBtn = document.getElementById('btnGoToRecordTab');
    if (goBtn) {
      goBtn.addEventListener('click', () => {
        this.activeTab = 'record';
        this.renderPanel();
      });
    }
    document.querySelectorAll('[data-action="view-route"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.closePanel();
        this.app.selectRoute(btn.dataset.id);
      });
    });
    document.querySelectorAll('[data-action="edit-route"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const route = this.app.data.routes.find((r) => r.id === btn.dataset.id);
        if (route) this.openRouteModal(route);
      });
    });
    document.querySelectorAll('[data-action="delete-route"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const route = this.app.data.routes.find((r) => r.id === btn.dataset.id);
        if (!route) return;
        if (!confirm(`آیا از حذف مسیر «${route.name}» مطمئن هستید؟`)) return;
        try {
          await this.api(`/api/admin/routes/${route.id}`, { method: 'DELETE' });
          if (this.app.activeRouteId === route.id) this.app.clearSelectedRoute();
          await this.app.refreshData();
          this.renderPanel();
          this.app.showToast('مسیر حذف شد.');
        } catch (err) {
          this.app.showToast(err.message, 'error');
        }
      });
    });
  }

  // ==================== TAB 3: BASE MAP POIs ====================
  _renderPoisTab() {
    const pois = this.app.data.pois || [];
    return `
      <div class="admin-section">
        <div class="btn-row" style="margin-bottom:12px;">
          <button type="button" id="btnAddPoiMap" class="btn btn-primary flex-1">📍 افزودن روی نقشه</button>
          <button type="button" id="btnAddPoiGps" class="btn btn-secondary flex-1">📡 ثبت با GPS فعلی</button>
        </div>
        ${
          !pois.length
            ? `<div class="admin-empty">
                <div class="empty-emoji">🌿</div>
                <h4>مکان دیدنی ثبت نشده است</h4>
                <p>نقاط شاخص مانند آبشار، چشمه، آلاچیق یا پارکینگ را روی نقشه اضافه کنید تا برای همه بازدیدکنندگان نمایش داده شود.</p>
              </div>`
            : `<div class="admin-list">
                ${pois
                  .map((p) => {
                    const cat = window.APP_CONFIG.POI_CATEGORIES[p.category] || window.APP_CONFIG.POI_CATEGORIES.spot;
                    const name = window.PERSIAN_UTILS.escapeHtml(p.name);
                    const img = p.photoThumbUrl || p.photoUrl;
                    return `
                      <div class="admin-item-card">
                        ${
                          img
                            ? `<img class="admin-item-thumb" src="${img}" alt="${name}" />`
                            : `<div class="admin-item-emoji-thumb">${cat.emoji}</div>`
                        }
                        <div class="admin-item-info">
                          <div class="admin-item-title">${name}</div>
                          <div class="admin-item-meta">${cat.label}</div>
                          <div class="admin-item-actions">
                            <button type="button" class="btn btn-xs btn-outline" data-action="focus-poi" data-id="${p.id}">نمایش</button>
                            <button type="button" class="btn btn-xs btn-secondary" data-action="edit-poi" data-id="${p.id}">ویرایش</button>
                            <button type="button" class="btn btn-xs btn-danger" data-action="delete-poi" data-id="${p.id}">حذف</button>
                          </div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </div>
    `;
  }

  _bindPoisTabEvents() {
    document.getElementById('btnAddPoiMap').addEventListener('click', () => this.startPoiPlacementOnMap());
    document.getElementById('btnAddPoiGps').addEventListener('click', () => this.startPoiAtCurrentGps());

    document.querySelectorAll('[data-action="focus-poi"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const poi = this.app.data.pois.find((p) => p.id === btn.dataset.id);
        if (poi) {
          this.closePanel();
          this.app.mapEngine.map.flyTo([poi.lat, poi.lng], 17, { duration: 0.6 });
        }
      });
    });
    document.querySelectorAll('[data-action="edit-poi"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const poi = this.app.data.pois.find((p) => p.id === btn.dataset.id);
        if (poi) this.openPoiModal(poi, { lat: poi.lat, lng: poi.lng });
      });
    });
    document.querySelectorAll('[data-action="delete-poi"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const poi = this.app.data.pois.find((p) => p.id === btn.dataset.id);
        if (!poi) return;
        if (!confirm(`آیا از حذف «${poi.name}» مطمئن هستید؟`)) return;
        try {
          await this.api(`/api/admin/pois/${poi.id}`, { method: 'DELETE' });
          await this.app.refreshData();
          this.renderPanel();
          this.app.showToast('مکان دیدنی حذف شد.');
        } catch (err) {
          this.app.showToast(err.message, 'error');
        }
      });
    });
  }

  openPoiModal(poiToEdit, coords) {
    this.editingPoiId = poiToEdit ? poiToEdit.id : null;
    this.draftPoiCoords = coords;
    const modal = document.getElementById('poiFormModal');
    document.getElementById('poiModalTitle').textContent = poiToEdit ? 'ویرایش مکان دیدنی' : 'ثبت مکان دیدنی جدید';
    document.getElementById('poiNameInput').value = poiToEdit?.name || '';
    document.getElementById('poiCategoryInput').value = poiToEdit?.category || 'spot';
    document.getElementById('poiDescInput').value = poiToEdit?.description || '';
    document.getElementById('poiPhotoInput').value = '';
    const prev = document.getElementById('poiPhotoPreview');
    if (poiToEdit?.photoThumbUrl || poiToEdit?.photoUrl) {
      prev.src = poiToEdit.photoThumbUrl || poiToEdit.photoUrl;
      prev.classList.remove('hidden');
    } else {
      prev.classList.add('hidden');
    }
    modal.classList.add('open');
  }

  closePoiModal() {
    document.getElementById('poiFormModal').classList.remove('open');
    this.app.mapEngine.clearDraft();
  }

  async handlePoiFormSubmit(e) {
    e.preventDefault();
    const btn = document.getElementById('btnSubmitPoiForm');
    btn.disabled = true;
    try {
      const name = document.getElementById('poiNameInput').value.trim();
      const category = document.getElementById('poiCategoryInput').value;
      const description = document.getElementById('poiDescInput').value.trim();
      const photoFile = document.getElementById('poiPhotoInput').files[0];

      let saved;
      if (this.editingPoiId) {
        const res = await this.api(`/api/admin/pois/${this.editingPoiId}`, {
          method: 'PUT',
          body: JSON.stringify({ name, category, description }),
        });
        saved = res.poi;
      } else {
        const res = await this.api('/api/admin/pois', {
          method: 'POST',
          body: JSON.stringify({
            name,
            category,
            description,
            lat: this.draftPoiCoords.lat,
            lng: this.draftPoiCoords.lng,
          }),
        });
        saved = res.poi;
      }

      if (photoFile) {
        const resized = await window.IMAGE_UTILS.resizeForUpload(photoFile, 1200, 0.84);
        const fd = new FormData();
        fd.append('photo', resized);
        await this.api(`/api/admin/pois/${saved.id}/photo`, { method: 'POST', body: fd });
      }

      this.closePoiModal();
      await this.app.refreshData();
      this.app.showToast('مکان دیدنی با موفقیت ثبت شد!', 'success');
      if (document.getElementById('adminPanel').classList.contains('open')) {
        this.renderPanel();
      }
    } catch (err) {
      this.app.showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  // ==================== TAB 4: CAFE INFO & UP TO 5 PHOTOS ====================
  _renderCafeTab() {
    const cafe = this.app.data.cafe;
    const photos = cafe.photos || [];
    const remaining = 5 - photos.length;
    return `
      <div class="admin-section">
        <form id="cafeInfoForm" class="admin-card">
          <h4>☕ مشخصات کافه</h4>
          <div class="form-group">
            <label for="cafeNameInput">نام کافه</label>
            <input id="cafeNameInput" type="text" required maxlength="80" value="${window.PERSIAN_UTILS.escapeHtml(cafe.name)}" />
          </div>
          <div class="form-group">
            <label for="cafeSubtitleInput">شعار یا زیرعنوان کوتاه</label>
            <input id="cafeSubtitleInput" type="text" maxlength="140" value="${window.PERSIAN_UTILS.escapeHtml(cafe.subtitle)}" />
          </div>
          <div class="form-group">
            <label for="cafeHoursInput">ساعت کاری</label>
            <input id="cafeHoursInput" type="text" maxlength="80" value="${window.PERSIAN_UTILS.escapeHtml(cafe.hours)}" />
          </div>
          <div class="form-group">
            <label for="cafePhoneInput">شماره تماس (اختیاری)</label>
            <input id="cafePhoneInput" type="tel" dir="ltr" maxlength="40" value="${window.PERSIAN_UTILS.escapeHtml(cafe.phone)}" />
          </div>
          <div class="form-group">
            <label for="cafeDescInput">توضیحات کافه</label>
            <textarea id="cafeDescInput" rows="3" maxlength="600">${window.PERSIAN_UTILS.escapeHtml(cafe.description)}</textarea>
          </div>
          <button type="submit" class="btn btn-primary btn-block">ذخیره مشخصات کافه</button>
        </form>

        <div class="admin-card">
          <div class="card-title-row">
            <h4>🖼️ عکس‌های کافه (${window.PERSIAN_UTILS.toFaDigits(photos.length)} از ۵)</h4>
            <span class="badge-soft">تغییر سایز خودکار</span>
          </div>
          <p class="hint-text">عکس‌های بزرگ گوشی به صورت خودکار بهینه و هم‌سایز می‌شوند. اولین عکس روی نقشه نمایش داده می‌شود.</p>

          <div class="cafe-photos-grid">
            ${photos
              .map(
                (p, idx) => `
              <div class="cafe-photo-tile ${idx === 0 ? 'is-primary' : ''}">
                <img src="${p.thumbUrl || p.url}" alt="عکس کافه" />
                ${idx === 0 ? `<span class="primary-badge">اصلی</span>` : ''}
                <div class="photo-tile-actions">
                  ${
                    idx > 0
                      ? `<button type="button" class="photo-act-btn" data-action="primary-cafe-photo" data-id="${p.id}" title="انتخاب به عنوان عکس اصلی">⭐</button>`
                      : ''
                  }
                  <button type="button" class="photo-act-btn danger" data-action="delete-cafe-photo" data-id="${p.id}" title="حذف">🗑️</button>
                </div>
              </div>
            `
              )
              .join('')}
          </div>

          ${
            remaining > 0
              ? `
                <label class="upload-dropzone" for="cafePhotosInput">
                  <span>➕ افزودن عکس کافه (ظرفیت باقی‌مانده: ${window.PERSIAN_UTILS.toFaDigits(remaining)} عکس)</span>
                  <input id="cafePhotosInput" type="file" accept="image/*" multiple hidden />
                </label>
              `
              : `<div class="hint-text" style="text-align:center;color:#d97706;">ظرفیت ۵ عکس تکمیل است. برای افزودن عکس جدید ابتدا یکی را حذف کنید.</div>`
          }
        </div>

        <div class="admin-card">
          <h4>🔒 امنیت و پشتیبان‌گیری</h4>
          <form id="changePasswordForm" class="compact-form">
            <div class="form-group">
              <label for="curPassInput">رمز فعلی</label>
              <input id="curPassInput" type="password" required />
            </div>
            <div class="form-group">
              <label for="newPassInput">رمز جدید (حداقل ۶ کاراکتر)</label>
              <input id="newPassInput" type="password" required minlength="6" />
            </div>
            <button type="submit" class="btn btn-outline btn-block">تغییر رمز مدیر</button>
          </form>
          <hr class="soft-divider" />
          <button type="button" id="btnExportBackup" class="btn btn-secondary btn-block">
            💾 دانلود فایل پشتیبان (JSON)
          </button>
        </div>
      </div>
    `;
  }

  _bindCafeTabEvents() {
    document.getElementById('cafeInfoForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await this.api('/api/admin/cafe', {
          method: 'PUT',
          body: JSON.stringify({
            name: document.getElementById('cafeNameInput').value.trim(),
            subtitle: document.getElementById('cafeSubtitleInput').value.trim(),
            hours: document.getElementById('cafeHoursInput').value.trim(),
            phone: document.getElementById('cafePhoneInput').value.trim(),
            description: document.getElementById('cafeDescInput').value.trim(),
          }),
        });
        await this.app.refreshData();
        this.app.showToast('مشخصات کافه ذخیره شد!', 'success');
      } catch (err) {
        this.app.showToast(err.message, 'error');
      }
    });

    const photoInput = document.getElementById('cafePhotosInput');
    if (photoInput) {
      photoInput.addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []);
        if (!files.length) return;
        this.app.showToast('در حال تنظیم خودکار سایز و آپلود عکس‌ها...', 'info');
        try {
          const fd = new FormData();
          for (const f of files.slice(0, 5)) {
            const resized = await window.IMAGE_UTILS.resizeForUpload(f, 1400, 0.85);
            fd.append('photos', resized);
          }
          await this.api('/api/admin/cafe/photos', { method: 'POST', body: fd });
          await this.app.refreshData();
          this.renderPanel();
          this.app.showToast('عکس‌های کافه با موفقیت اضافه شدند!', 'success');
        } catch (err) {
          this.app.showToast(err.message, 'error');
        }
      });
    }

    document.querySelectorAll('[data-action="primary-cafe-photo"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await this.api(`/api/admin/cafe/photos/${btn.dataset.id}/primary`, { method: 'PUT' });
          await this.app.refreshData();
          this.renderPanel();
          this.app.showToast('عکس اصلی کافه تغییر کرد.');
        } catch (err) {
          this.app.showToast(err.message, 'error');
        }
      });
    });

    document.querySelectorAll('[data-action="delete-cafe-photo"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('این عکس حذف شود؟')) return;
        try {
          await this.api(`/api/admin/cafe/photos/${btn.dataset.id}`, { method: 'DELETE' });
          await this.app.refreshData();
          this.renderPanel();
          this.app.showToast('عکس حذف شد.');
        } catch (err) {
          this.app.showToast(err.message, 'error');
        }
      });
    });

    document.getElementById('changePasswordForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await this.api('/api/auth/change-password', {
          method: 'POST',
          body: JSON.stringify({
            currentPassword: document.getElementById('curPassInput').value,
            newPassword: document.getElementById('newPassInput').value,
          }),
        });
        e.target.reset();
        this.app.showToast('رمز عبور مدیر تغییر کرد.', 'success');
      } catch (err) {
        this.app.showToast(err.message, 'error');
      }
    });

    document.getElementById('btnExportBackup').addEventListener('click', async () => {
      try {
        const data = await this.api('/api/admin/export');
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `cafe-map-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
      } catch (err) {
        this.app.showToast(err.message, 'error');
      }
    });
  }

  _previewFileInput(input, imgId) {
    const file = input.files && input.files[0];
    if (!file) return;
    const img = document.getElementById(imgId);
    img.src = URL.createObjectURL(file);
    img.classList.remove('hidden');
  }
}

window.CafeAdminController = CafeAdminController;
