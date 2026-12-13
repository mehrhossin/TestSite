/**
 * Automatic client-side image resizing before upload.
 * Shrinks huge smartphone photos (e.g., 4000x3000, 8MB) down to clean max 1400px JPEG (~150-300KB)
 * so uploads work fast even on weak rural/mountain connections. The server also resizes & optimizes
 * with sharp as a second safety layer.
 */
window.IMAGE_UTILS = {
  async resizeForUpload(file, maxDimension = 1400, quality = 0.85) {
    if (!file || !file.type.startsWith('image/')) {
      return file;
    }
    // If already very small (< 250KB) and JPEG/WebP, return as-is (server still makes thumbnail)
    if (file.size < 250 * 1024 && /image\/(jpeg|jpg|webp)/i.test(file.type)) {
      return file;
    }
    try {
      const bitmap = await this._loadImage(file);
      let { width, height } = bitmap;
      if (width > maxDimension || height > maxDimension) {
        const ratio = Math.min(maxDimension / width, maxDimension / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, width, height);

      if (typeof bitmap.close === 'function') {
        bitmap.close();
      }

      const blob = await new Promise((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
      );
      if (!blob) return file;

      const baseName = (file.name || 'photo').replace(/\.[^.]+$/, '');
      return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
    } catch (err) {
      // Fallback: let server's sharp pipeline resize it
      console.warn('Client resize fallback to server:', err);
      return file;
    }
  },

  _loadImage(file) {
    if (typeof createImageBitmap === 'function') {
      return createImageBitmap(file);
    }
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = (e) => {
        URL.revokeObjectURL(url);
        reject(e);
      };
      img.src = url;
    });
  },
};
