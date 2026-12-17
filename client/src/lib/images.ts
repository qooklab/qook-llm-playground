// 사진을 보내기 전에 이 브라우저에서 줄입니다.
// 휴대폰 사진은 한 장에 몇 MB라 그대로 보내면 느리고 서비스 한도도 빨리 씁니다.

/** 질문 하나에 붙일 수 있는 사진 수 */
export const MAX_IMAGES_PER_QUESTION = 4;
/** 대화 전체에서 서버로 다시 보내는 사진 수 (서버의 MAX_IMAGES와 같아야 합니다) */
export const MAX_IMAGES_PER_REQUEST = 8;

const MAX_SIDE = 1280;
const QUALITY = 0.82;

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if ('createImageBitmap' in window) {
    try {
      // 휴대폰으로 세워 찍은 사진이 눕지 않도록 사진에 적힌 방향을 따릅니다.
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      /* 아래 방식으로 다시 시도 */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 긴 쪽이 1280px을 넘지 않게 줄여 JPEG data: 주소로 돌려줍니다. 사진이 아니면 오류를 던집니다. */
export async function shrinkImage(file: Blob): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('사진 파일만 붙일 수 있습니다.');
  let decoded: Awaited<ReturnType<typeof decode>>;
  try {
    decoded = await decode(file);
  } catch {
    throw new Error('이 사진은 열 수 없습니다. JPG나 PNG로 다시 시도해 주세요.');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(decoded.width, decoded.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(decoded.width * scale));
  canvas.height = Math.max(1, Math.round(decoded.height * scale));
  const ctx = canvas.getContext('2d')!;
  // JPEG에는 투명이 없어서, 투명한 부분이 검게 나오지 않도록 흰 바탕을 먼저 칠합니다.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
  decoded.close();
  return canvas.toDataURL('image/jpeg', QUALITY);
}
