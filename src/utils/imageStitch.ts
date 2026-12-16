/** 把多张同宽切片按顺序竖向拼成一张完整长图，返回 data URL。 */
export async function stitchImagesVertically(urls: string[]): Promise<string> {
  const validUrls = urls.filter(Boolean)
  if (!validUrls.length) throw new Error('没有可拼接的切片')

  const bitmaps = await Promise.all(
    validUrls.map(async (url) => {
      const resp = await fetch(url)
      if (!resp.ok) throw new Error(`切片加载失败：${resp.status}`)
      return await createImageBitmap(await resp.blob())
    })
  )

  try {
    const width = Math.max(...bitmaps.map((item) => item.width))
    const height = bitmaps.reduce((sum, item) => sum + item.height, 0)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器不支持画布拼接')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    let y = 0
    for (const bitmap of bitmaps) {
      ctx.drawImage(bitmap, Math.round((width - bitmap.width) / 2), y)
      y += bitmap.height
    }
    return canvas.toDataURL('image/jpeg', 0.92)
  } finally {
    bitmaps.forEach((item) => item.close())
  }
}
