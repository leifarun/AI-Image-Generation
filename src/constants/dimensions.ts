// 统一维护任务/产品表格与筛选栏的关键宽度，避免散落在组件里。
export const FILTER_WIDTHS = {
  searchField: 88,
  matchMode: 72,
  searchBox: 205,
  status: 100,
  site: 100,
  asset: 100,
  creator: 100,
  department: 110,
  workGroup: 90,
  dateType: 124,
  dateRange: 153,
  dateGroup: 277
} as const

export const TABLE_WIDTHS = {
  checkbox: 28,
  seq: 40,
  image: 80,
  msku: 140,
  submitter: 90,
  department: 96,
  workGroup: 82,
  status: 96,
  progress: 78,
  asin: 118,
  site: 96,
  model: 150,
  template: 140,
  cost: 90,
  imageCount: 84,
  date: 140,
  aplus: 80,
  video: 80,
  imageResult: 112,
  aplusResult: 100,
  videoResult: 100,
  action: 110,
  firstTime: 136,
  duration: 110,
  result: 77,
  product: 240
} as const
