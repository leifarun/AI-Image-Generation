export interface TaskImagePaths {
  image_path?: string | null
  thumbnail_path?: string | null
}

/**
 * 页面缩略格只允许返回 320px 缩略图。
 * 缺少缩略图时返回 null，绝不自动回退下载原图；原图只在预览或下载时加载。
 */
export function getResultThumbnailPath(result: TaskImagePaths | null | undefined): string | null {
  const path = result?.thumbnail_path?.trim()
  return path || null
}

/** 原图路径仅供点击预览、单张下载和批量下载按需加载。 */
export function getResultOriginalPath(result: TaskImagePaths | null | undefined): string | null {
  const path = result?.image_path?.trim()
  return path || null
}
