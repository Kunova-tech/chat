import type { DepartmentRow } from '../api/admin'
import type { AiosDepartment, AiosEntity } from '../api/aios'

/** chat 的部门 id → AIOS 的部门 id；没写的是「只在 chat」 */
export type Matches = Record<string, string>

const plain = (name: string | null) => (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

const sameName = (d: DepartmentRow, a: AiosDepartment) => {
  const name = plain(a.name)
  return name !== '' && (plain(d.nameZh) === name || plain(d.nameEn) === name)
}

/** 没选、但名字一样的：服务器会自动对上（AiosLinks.apply 也是这样找的），免得冒出两个同名的部门 */
function byName(departments: DepartmentRow[], entity: AiosEntity, matches: Matches): Matches {
  const used = new Set(Object.values(matches))
  const found: Matches = {}
  for (const a of entity.departments) {
    if (used.has(a.id)) continue
    const d = departments.find((x) => !matches[x.id] && !found[x.id] && sameName(x, a))
    if (d) found[d.id] = a.id
  }
  return found
}

/** 对照表一打开时选好的：已经对上的，加上名字一样的 */
export function firstMatches(departments: DepartmentRow[], entity: AiosEntity): Matches {
  const ids = new Set(entity.departments.map((a) => a.id))
  const kept: Matches = {}
  for (const d of departments) if (d.aiosId && ids.has(d.aiosId)) kept[d.id] = d.aiosId
  return { ...kept, ...byName(departments, entity, kept) }
}

/** 从 AIOS 自动加进来以后没动过的：没人、没中文名、没图标。它的 AIOS 部门可以直接给别的部门（AiosLinks.untouched） */
export const isUntouched = (d: DepartmentRow) => !!d.aiosId && d.memberCount === 0 && !d.nameZh && !d.icon

/**
 * 按现在选的保存以后会怎样：哪些会因为同名自动对上，AIOS 的哪些会新加进来，
 * 哪些空部门会并进别的部门（空部门 id → 并进的部门 id）
 */
export function outcome(departments: DepartmentRow[], entity: AiosEntity, matches: Matches) {
  const auto = byName(departments, entity, matches)
  const used = new Set([...Object.values(matches), ...Object.values(auto)])
  const merged: Matches = {}
  for (const d of departments) {
    if (matches[d.id] || auto[d.id] || !isUntouched(d)) continue
    const into = Object.keys(matches).find((id) => matches[id] === d.aiosId)
    if (into) merged[d.id] = into
  }
  return { auto, merged, added: entity.departments.filter((a) => !used.has(a.id)) }
}

/** 一开始看哪一家：已经跟着的；没有就第一个有部门的集团，再没有就第一家有部门的公司 */
export function firstEntity(entities: AiosEntity[], linkedId?: string) {
  const filled = entities.filter((e) => e.departments.length > 0)
  return entities.find((e) => e.id === linkedId) ?? filled.find((e) => e.type === 'group') ?? filled[0] ?? null
}
