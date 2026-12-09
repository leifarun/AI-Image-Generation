export type StaffPosition = 'super_admin' | 'manager' | 'team_leader' | 'operator'
export type DepartmentName = '运营一部' | '运营二部' | '运营三部'
export type WorkGroupName = '1.1组' | '1.2组' | '2.1组' | '2.2组' | '3.1组' | '3.2组'

export const POSITION_OPTIONS: Array<{ value: StaffPosition; label: string }> = [
  { value: 'super_admin', label: '超级管理员' },
  { value: 'manager', label: '主管' },
  { value: 'team_leader', label: '小组长' },
  { value: 'operator', label: '运营' }
]

export const DEPARTMENT_OPTIONS: DepartmentName[] = ['运营一部', '运营二部', '运营三部']

export const WORK_GROUP_OPTIONS: WorkGroupName[] = [
  '1.1组',
  '1.2组',
  '2.1组',
  '2.2组',
  '3.1组',
  '3.2组'
]

const DEPARTMENT_GROUPS: Record<DepartmentName, WorkGroupName[]> = {
  运营一部: ['1.1组', '1.2组'],
  运营二部: ['2.1组', '2.2组'],
  运营三部: ['3.1组', '3.2组']
}

export function positionLabel(position: StaffPosition | string | null | undefined): string {
  return POSITION_OPTIONS.find((item) => item.value === position)?.label ?? '未设置'
}

export function groupsForDepartment(department: string | null | undefined): WorkGroupName[] {
  if (!department || !(department in DEPARTMENT_GROUPS)) return WORK_GROUP_OPTIONS
  return DEPARTMENT_GROUPS[department as DepartmentName]
}

export function positionNeedsDepartment(position: StaffPosition): boolean {
  return position !== 'super_admin'
}

export function positionNeedsWorkGroup(position: StaffPosition): boolean {
  return position === 'team_leader' || position === 'operator'
}

export function formatMoney(value: number | string | null | undefined): string {
  const amount = Number(value ?? 0)
  return `¥${Number.isFinite(amount) ? amount.toFixed(2) : '0.00'}`
}
