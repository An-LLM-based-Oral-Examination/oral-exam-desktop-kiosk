export const MAX_CHECK_IN_PHOTO_BYTES = 1024 * 1024

const MAX_CAPTURE_WIDTH = 640
const MAX_CAPTURE_HEIGHT = 480
const JPEG_QUALITIES = [0.86, 0.76, 0.66, 0.56]

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Không thể tạo ảnh từ camera.'))
    }, 'image/jpeg', quality)
  })
}

export async function captureCheckInPhoto(video: HTMLVideoElement): Promise<Blob> {
  if (video.videoWidth <= 0 || video.videoHeight <= 0) {
    throw new Error('Camera chưa sẵn sàng. Hãy thử lại sau vài giây.')
  }

  const scale = Math.min(1, MAX_CAPTURE_WIDTH / video.videoWidth, MAX_CAPTURE_HEIGHT / video.videoHeight)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Không thể xử lý ảnh camera.')
  context.drawImage(video, 0, 0, canvas.width, canvas.height)

  for (const quality of JPEG_QUALITIES) {
    const blob = await canvasToBlob(canvas, quality)
    if (blob.size <= MAX_CHECK_IN_PHOTO_BYTES) return blob
  }
  throw new Error('Ảnh vượt quá 1 MB. Hãy chụp lại trong điều kiện đủ sáng.')
}
