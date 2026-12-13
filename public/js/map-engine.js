/**
 * Dual-mode Offline + Online Satellite Map Engine built on locally bundled Leaflet.
 * Always serves local bundled satellite tiles (/tiles/{z}/{x}/{y}.jpg) for offline/local use,
 * and enhances with live zoom-18 imagery + road/place labels when internet is available.
 */
class CafeMapEngine {
  constructor(containerId, callbacks = {}) {
    this.containerId = containerId;
    this.callbacks = callbacks;
    this.map = null;

    this.localSatelliteLayer = null;
    this.onlineSatelliteLayer = null;
    this.onlineLabelsLayer = null;
    this.onlineDetailsEnabled = false;
    this.onlineLabelsEnabled = true;

    this.boundaryPolygon = null;
    this.cafeMarker = null;
    this.poiLayerGroup = null;
    this.activeRouteGroup = null;
    this.allRoutesPreviewGroup = null;
    this.draftGroup = null;

    // Live GPS state
    this.gpsWatchId = null;
    this.gpsMarker = null;
    this.gpsAccuracyCircle = null;
    this.lastGps = null;
    this.gpsTracking = false;
    this.followGps = false;

    // Map click mode for admin drawing / POI placement
    this.mapClickHandler = null;
  }

  init() {
    const corners = window.APP_CONFIG.CORNERS;
    this.sceneBounds = L.latLngBounds(corners);
    // Slight padding around the 4 corners so users stay focused on the scenic area
    const paddedBounds = this.sceneBounds.pad(0.28);

    this.map = L.map(this.containerId, {
      center: [window.APP_CONFIG.CAFE_DEFAULT.lat, window.APP_CONFIG.CAFE_DEFAULT.lng],
      zoom: 15,
      minZoom: 14,
      maxZoom: 18,
      maxBounds: paddedBounds,
      maxBoundsViscosity: 0.75,
      zoomControl: false,
      attributionControl: false,
    });

    // 1. Offline / Local bundled satellite tiles (ALWAYS present as guaranteed base)
    this.localSatelliteLayer = L.tileLayer('/tiles/{z}/{x}/{y}.jpg', {
      minZoom: 14,
      maxNativeZoom: 17,
      maxZoom: 18,
      keepBuffer: 4,
      errorTileUrl: '',
    }).addTo(this.map);

    // 2. Online layers (added only when online mode is active)
    this.onlineSatelliteLayer = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        minZoom: 18,
        maxNativeZoom: 18,
        maxZoom: 18,
        opacity: 1,
      }
    );

    this.onlineLabelsLayer = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
      {
        minZoom: 14,
        maxZoom: 18,
        opacity: 0.85,
      }
    );

    this.onlinePlacesLayer = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      {
        minZoom: 14,
        maxZoom: 18,
        opacity: 0.9,
      }
    );

    // Draw the exact 4-corner scene boundary
    this.boundaryPolygon = L.polygon(corners, {
      color: '#fbbf24',
      weight: 2.5,
      opacity: 0.8,
      dashArray: '8 8',
      fillColor: '#10b981',
      fillOpacity: 0.03,
      interactive: false,
    }).addTo(this.map);

    this.poiLayerGroup = L.layerGroup().addTo(this.map);
    this.activeRouteGroup = L.layerGroup().addTo(this.map);
    this.draftGroup = L.layerGroup().addTo(this.map);

    // Fit nicely to the exact 4-corner rectangle
    this.fitSceneBounds(false);

    // Stop auto-following GPS if user manually pans
    this.map.on('dragstart', () => {
      this.followGps = false;
    });

    this.map.on('click', (e) => {
      if (typeof this.mapClickHandler === 'function') {
        this.mapClickHandler(e.latlng);
      }
    });
  }

  setOnlineMode(enabled, showLabels = true) {
    this.onlineDetailsEnabled = Boolean(enabled);
    this.onlineLabelsEnabled = Boolean(showLabels);

    if (this.onlineDetailsEnabled) {
      if (!this.map.hasLayer(this.onlineSatelliteLayer)) {
        this.onlineSatelliteLayer.addTo(this.map);
      }
      if (this.onlineLabelsEnabled) {
        if (!this.map.hasLayer(this.onlineLabelsLayer)) this.onlineLabelsLayer.addTo(this.map);
        if (!this.map.hasLayer(this.onlinePlacesLayer)) this.onlinePlacesLayer.addTo(this.map);
      } else {
        if (this.map.hasLayer(this.onlineLabelsLayer)) this.map.removeLayer(this.onlineLabelsLayer);
        if (this.map.hasLayer(this.onlinePlacesLayer)) this.map.removeLayer(this.onlinePlacesLayer);
      }
    } else {
      if (this.map.hasLayer(this.onlineSatelliteLayer)) this.map.removeLayer(this.onlineSatelliteLayer);
      if (this.map.hasLayer(this.onlineLabelsLayer)) this.map.removeLayer(this.onlineLabelsLayer);
      if (this.map.hasLayer(this.onlinePlacesLayer)) this.map.removeLayer(this.onlinePlacesLayer);
    }
  }

  fitSceneBounds(animate = true) {
    this.map.fitBounds(this.sceneBounds, {
      padding: [28, 28],
      animate,
      maxZoom: 16,
    });
  }

  focusCafe(cafe) {
    const lat = cafe?.lat ?? window.APP_CONFIG.CAFE_DEFAULT.lat;
    const lng = cafe?.lng ?? window.APP_CONFIG.CAFE_DEFAULT.lng;
    this.map.flyTo([lat, lng], 17, { duration: 0.7 });
  }

  renderCafe(cafe) {
    if (this.cafeMarker) {
      this.map.removeLayer(this.cafeMarker);
    }
    const lat = cafe?.lat ?? window.APP_CONFIG.CAFE_DEFAULT.lat;
    const lng = cafe?.lng ?? window.APP_CONFIG.CAFE_DEFAULT.lng;
    const name = window.PERSIAN_UTILS.escapeHtml(cafe?.name || 'کافه');
    const photo =
      cafe?.photos && cafe.photos.length > 0
        ? cafe.photos[0].thumbUrl || cafe.photos[0].url
        : window.APP_CONFIG.DEFAULT_CAFE_IMAGE;

    const icon = L.divIcon({
      className: 'cafe-pin-wrapper',
      html: `
        <div class="cafe-pin" title="${name}">
          <div class="cafe-pin-photo-ring">
            <img src="${photo}" alt="${name}" />
            <span class="cafe-pin-cup">☕</span>
          </div>
          <div class="cafe-pin-label">${name}</div>
          <div class="cafe-pin-arrow"></div>
        </div>
      `,
      iconSize: [130, 86],
      iconAnchor: [65, 82],
    });

    this.cafeMarker = L.marker([lat, lng], { icon, zIndexOffset: 900 }).addTo(this.map);
    this.cafeMarker.on('click', () => {
      if (this.callbacks.onCafeClick) this.callbacks.onCafeClick();
    });
  }

  renderPois(pois) {
    this.poiLayerGroup.clearLayers();
    if (!Array.isArray(pois)) return;

    pois.forEach((poi) => {
      const cat = window.APP_CONFIG.POI_CATEGORIES[poi.category] || window.APP_CONFIG.POI_CATEGORIES.spot;
      const safeName = window.PERSIAN_UTILS.escapeHtml(poi.name);
      const safeDesc = window.PERSIAN_UTILS.escapeHtml(poi.description);

      const icon = L.divIcon({
        className: 'poi-pin-wrapper',
        html: `
          <div class="poi-pin" style="--poi-color:${cat.color}">
            <span class="poi-pin-emoji">${cat.emoji}</span>
            <span class="poi-pin-text">${safeName}</span>
          </div>
        `,
        iconSize: [110, 34],
        iconAnchor: [55, 17],
      });

      const marker = L.marker([poi.lat, poi.lng], { icon, zIndexOffset: 400 }).addTo(this.poiLayerGroup);

      const imgHtml = poi.photoThumbUrl || poi.photoUrl
        ? `<img class="poi-popup-img" src="${poi.photoThumbUrl || poi.photoUrl}" alt="${safeName}" />`
        : '';
      const popupHtml = `
        <div class="poi-popup">
          ${imgHtml}
          <div class="poi-popup-body">
            <div class="poi-popup-cat">${cat.emoji} ${cat.label}</div>
            <h4 class="poi-popup-title">${safeName}</h4>
            ${safeDesc ? `<p class="poi-popup-desc">${safeDesc}</p>` : ''}
          </div>
        </div>
      `;
      marker.bindPopup(popupHtml, { maxWidth: 240, className: 'custom-leaflet-popup' });
    });
  }

  renderActiveRoute(route) {
    this.activeRouteGroup.clearLayers();
    if (!route || !Array.isArray(route.points) || route.points.length < 2) return;

    const latlngs = route.points.map((p) => [p.lat, p.lng]);
    const color = route.color || '#f97316';

    // Dark outer casing so the trail pops vividly over dark green forest satellite imagery
    L.polyline(latlngs, {
      color: '#0f172a',
      weight: 10,
      opacity: 0.65,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(this.activeRouteGroup);

    // Main bright trail line
    const mainLine = L.polyline(latlngs, {
      color,
      weight: 6,
      opacity: 0.98,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(this.activeRouteGroup);

    // Crisp dashed highlight on top
    L.polyline(latlngs, {
      color: '#ffffff',
      weight: 2,
      opacity: 0.75,
      dashArray: '8 12',
      lineCap: 'round',
    }).addTo(this.activeRouteGroup);

    // Start marker
    const startPt = latlngs[0];
    const startIcon = L.divIcon({
      className: 'route-end-wrapper',
      html: `<div class="route-badge route-badge-start">شروع</div>`,
      iconSize: [58, 28],
      iconAnchor: [29, 14],
    });
    L.marker(startPt, { icon: startIcon, zIndexOffset: 600 }).addTo(this.activeRouteGroup);

    // End / Destination marker
    const endPt = latlngs[latlngs.length - 1];
    const endIcon = L.divIcon({
      className: 'route-end-wrapper',
      html: `<div class="route-badge route-badge-end" style="background:${color}">🏁 مقصد</div>`,
      iconSize: [74, 30],
      iconAnchor: [37, 15],
    });
    L.marker(endPt, { icon: endIcon, zIndexOffset: 650 }).addTo(this.activeRouteGroup);

    // Fit map cleanly to the route
    const bounds = mainLine.getBounds();
    this.map.fitBounds(bounds, {
      paddingTopLeft: [40, 84],
      paddingBottomRight: [40, 175],
      maxZoom: 17,
      animate: true,
    });
  }

  clearActiveRoute() {
    this.activeRouteGroup.clearLayers();
  }

  // Admin draft drawing / live GPS recording preview
  renderDraftRoute(points, color = '#f97316') {
    this.draftGroup.clearLayers();
    if (!Array.isArray(points) || points.length === 0) return;

    const latlngs = points.map((p) => [p.lat, p.lng]);

    if (latlngs.length >= 2) {
      L.polyline(latlngs, {
        color: '#000000',
        weight: 8,
        opacity: 0.5,
      }).addTo(this.draftGroup);
      L.polyline(latlngs, {
        color,
        weight: 5,
        opacity: 0.95,
        dashArray: '10 6',
      }).addTo(this.draftGroup);
    }

    points.forEach((p, idx) => {
      const numFa = window.PERSIAN_UTILS.toFaDigits(idx + 1);
      const isLast = idx === points.length - 1;
      const icon = L.divIcon({
        className: 'draft-pt-wrapper',
        html: `<div class="draft-pt ${isLast ? 'draft-pt-last' : ''}">${numFa}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      L.marker([p.lat, p.lng], { icon, zIndexOffset: 800 }).addTo(this.draftGroup);
    });
  }

  renderDraftPoi(lat, lng) {
    this.draftGroup.clearLayers();
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const icon = L.divIcon({
      className: 'draft-pt-wrapper',
      html: `<div class="draft-poi-pin">📍</div>`,
      iconSize: [36, 36],
      iconAnchor: [18, 32],
    });
    L.marker([lat, lng], { icon, zIndexOffset: 850 }).addTo(this.draftGroup);
  }

  clearDraft() {
    this.draftGroup.clearLayers();
  }

  setMapClickHandler(fn) {
    this.mapClickHandler = fn;
    const container = this.map.getContainer();
    if (fn) {
      container.classList.add('map-picking-cursor');
    } else {
      container.classList.remove('map-picking-cursor');
    }
  }

  // --- Live GPS Tracking ---
  startGpsTracking(centerOnFirst = true) {
    if (!('geolocation' in navigator)) {
      if (this.callbacks.onGpsError) {
        this.callbacks.onGpsError('مرورگر شما از موقعیت‌یاب (GPS) پشتیبانی نمی‌کند.');
      }
      return false;
    }

    if (this.gpsWatchId !== null) {
      // Already tracking — just re-center on last known GPS
      this.followGps = true;
      if (this.lastGps) {
        this.map.flyTo([this.lastGps.lat, this.lastGps.lng], Math.max(this.map.getZoom(), 16), {
          duration: 0.6,
        });
      }
      return true;
    }

    this.gpsTracking = true;
    this.followGps = centerOnFirst;
    let firstFix = true;

    this.gpsWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracy = Math.round(pos.coords.accuracy || 0);
        this.lastGps = { lat, lng, accuracy, timestamp: Date.now() };
        this._updateGpsVisual(lat, lng, accuracy);

        if (this.followGps || firstFix) {
          firstFix = false;
          if (window.PERSIAN_UTILS.isInsideScene(lat, lng)) {
            this.map.flyTo([lat, lng], Math.max(this.map.getZoom(), 16), { duration: 0.6 });
          }
        }
        if (this.callbacks.onGpsUpdate) {
          this.callbacks.onGpsUpdate(this.lastGps);
        }
      },
      (err) => {
        let msg = 'دریافت موقعیت ممکن نشد.';
        if (err.code === 1) msg = 'لطفاً اجازه دسترسی به موقعیت‌یاب (Location) را در گوشی فعال کنید.';
        else if (err.code === 2) msg = 'سیگنال GPS در دسترس نیست. لطفاً در فضای باز امتحان کنید.';
        else if (err.code === 3) msg = 'زمان دریافت موقعیت به پایان رسید. دوباره تلاش کنید.';
        if (this.callbacks.onGpsError) this.callbacks.onGpsError(msg);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 15000,
      }
    );
    return true;
  }

  stopGpsTracking() {
    if (this.gpsWatchId !== null) {
      navigator.geolocation.clearWatch(this.gpsWatchId);
      this.gpsWatchId = null;
    }
    this.gpsTracking = false;
    this.followGps = false;
    if (this.gpsMarker) {
      this.map.removeLayer(this.gpsMarker);
      this.gpsMarker = null;
    }
    if (this.gpsAccuracyCircle) {
      this.map.removeLayer(this.gpsAccuracyCircle);
      this.gpsAccuracyCircle = null;
    }
    this.lastGps = null;
  }

  getSingleGpsPoint() {
    return new Promise((resolve, reject) => {
      if (!('geolocation' in navigator)) {
        return reject(new Error('این دستگاه از GPS پشتیبانی نمی‌کند.'));
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const point = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy || 0),
            timestamp: Date.now(),
          };
          this.lastGps = point;
          this._updateGpsVisual(point.lat, point.lng, point.accuracy);
          resolve(point);
        },
        (err) => {
          let msg = 'دریافت موقعیت از GPS ناموفق بود.';
          if (err.code === 1) msg = 'دسترسی به موقعیت‌یاب (GPS) رد شد. لطفاً در تنظیمات مرورگر فعال کنید.';
          else if (err.code === 2) msg = 'موقعیت مکانی در دسترس نیست. لطفاً GPS گوشی را روشن کنید.';
          else if (err.code === 3) msg = 'دریافت سیگنال GPS طولانی شد. دوباره دکمه ثبت پوینت را بزنید.';
          reject(new Error(msg));
        },
        {
          enableHighAccuracy: true,
          maximumAge: 2000,
          timeout: 12000,
        }
      );
    });
  }

  _updateGpsVisual(lat, lng, accuracy) {
    if (!this.gpsAccuracyCircle) {
      this.gpsAccuracyCircle = L.circle([lat, lng], {
        radius: Math.min(Math.max(accuracy, 8), 150),
        color: '#2563eb',
        fillColor: '#3b82f6',
        fillOpacity: 0.16,
        weight: 1.5,
        interactive: false,
      }).addTo(this.map);
    } else {
      this.gpsAccuracyCircle.setLatLng([lat, lng]);
      this.gpsAccuracyCircle.setRadius(Math.min(Math.max(accuracy, 8), 150));
    }

    if (!this.gpsMarker) {
      const icon = L.divIcon({
        className: 'user-gps-wrapper',
        html: `<div class="user-gps-dot"><span class="user-gps-pulse"></span></div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      this.gpsMarker = L.marker([lat, lng], { icon, zIndexOffset: 1000 }).addTo(this.map);
      this.gpsMarker.bindTooltip('موقعیت فعلی شما', { direction: 'top', offset: [0, -10] });
    } else {
      this.gpsMarker.setLatLng([lat, lng]);
    }
  }
}

window.CafeMapEngine = CafeMapEngine;
