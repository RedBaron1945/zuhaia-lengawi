import { getStorage, ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { app, auth } from '../lib/firebase';

export const MAX_REWARD_IMAGE_URL_LENGTH = 60000;
const MAX_SOURCE_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
const STORAGE_UPLOAD_TIMEOUT_MS = 6000;

interface LoadedImage {
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}

async function loadImageSource(file: File): Promise<LoadedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  return new Promise<LoadedImage>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width || 256,
        height: img.naturalHeight || img.height || 256,
        draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('تعذر قراءة ملف الصورة. تأكد من أن الملف صورة صالحة.'));
    };
    img.src = objectUrl;
  });
}

function computeTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension: number
): { width: number; height: number } {
  if (srcWidth <= 0 || srcHeight <= 0) {
    return { width: maxDimension, height: maxDimension };
  }
  const scale = Math.min(1, maxDimension / Math.max(srcWidth, srcHeight));
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

async function encodeCanvas(
  source: LoadedImage,
  maxDimension: number,
  quality: number
): Promise<{ blob: Blob; dataUrl: string; mimeType: string; ext: string }> {
  const { width, height } = computeTargetDimensions(source.width, source.height, maxDimension);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('المتصفح لا يدعم معالجة الصور حالياً');
  }

  // Try WebP first (supports transparency & compact file sizes)
  ctx.clearRect(0, 0, width, height);
  source.draw(ctx, width, height);

  const webpBlob = await canvasToBlob(canvas, 'image/webp', quality);
  if (webpBlob && webpBlob.type === 'image/webp') {
    const dataUrl = canvas.toDataURL('image/webp', quality);
    if (dataUrl.startsWith('data:image/webp')) {
      return { blob: webpBlob, dataUrl, mimeType: 'image/webp', ext: 'webp' };
    }
  }

  // Fallback to JPEG on a clean white background (for transparent PNGs)
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  source.draw(ctx, width, height);

  const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', quality);
  const jpegDataUrl = canvas.toDataURL('image/jpeg', quality);
  if (!jpegBlob) {
    throw new Error('تعذر ضغط الصورة المختارة');
  }

  return { blob: jpegBlob, dataUrl: jpegDataUrl, mimeType: 'image/jpeg', ext: 'jpg' };
}

async function tryUploadToFirebaseStorage(
  blob: Blob,
  rewardId: string,
  ext: string,
  mimeType: string
): Promise<string | null> {
  if (!auth.currentUser || auth.currentUser.isAnonymous) return null;

  try {
    const storage = getStorage(app);
    const safeId = String(rewardId || 'reward')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 80);
    const storageRef = ref(storage, `rewards/${safeId}/${Date.now()}.${ext}`);

    const uploadTask = (async () => {
      await uploadBytes(storageRef, blob, {
        contentType: mimeType,
        cacheControl: 'public, max-age=31536000',
      });
      return getDownloadURL(storageRef);
    })();

    const timeoutTask = new Promise<null>((resolve) => {
      setTimeout(() => resolve(null), STORAGE_UPLOAD_TIMEOUT_MS);
    });

    const url = await Promise.race([uploadTask, timeoutTask]);
    if (typeof url === 'string' && url.length > 0 && url.length <= MAX_REWARD_IMAGE_URL_LENGTH) {
      return url;
    }
    return null;
  } catch {
    return null;
  }
}

export async function prepareRewardImage(
  file: File,
  rewardId: string
): Promise<{ imageUrl: string; storedIn: 'storage' | 'inline' }> {
  const looksLikeImage =
    file.type.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(file.name || '');

  if (!looksLikeImage) {
    throw new Error('الرجاء اختيار ملف صورة صالح (PNG أو JPG أو WebP)');
  }

  if (file.size > MAX_SOURCE_FILE_BYTES) {
    throw new Error('حجم الصورة كبير جداً (الحد الأقصى 15 ميجابايت)');
  }

  const source = await loadImageSource(file);

  try {
    // 1) Crisp 360px encoding for Firebase Storage
    const storageCandidate = await encodeCanvas(source, 360, 0.84);
    const uploadedUrl = await tryUploadToFirebaseStorage(
      storageCandidate.blob,
      rewardId,
      storageCandidate.ext,
      storageCandidate.mimeType
    );

    if (uploadedUrl) {
      return { imageUrl: uploadedUrl, storedIn: 'storage' };
    }

    // 2) Compact inline Data URL fallback within Firestore rules limit
    const inlineAttempts: Array<{ maxDim: number; quality: number }> = [
      { maxDim: 256, quality: 0.78 },
      { maxDim: 224, quality: 0.7 },
      { maxDim: 192, quality: 0.62 },
      { maxDim: 160, quality: 0.55 },
    ];

    for (const attempt of inlineAttempts) {
      const encoded = await encodeCanvas(source, attempt.maxDim, attempt.quality);
      if (encoded.dataUrl.length <= 50000) {
        return { imageUrl: encoded.dataUrl, storedIn: 'inline' };
      }
    }

    throw new Error('حجم الصورة بعد الضغط ما زال كبيراً. يرجى اختيار صورة أصغر.');
  } finally {
    source.cleanup();
  }
}
