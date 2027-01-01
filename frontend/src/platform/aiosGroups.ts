import type { AiosDirectory, AiosMerchant, AiosPlace, PlatformCompany } from '../api/platform'

export type CompanyRow = { company: PlatformCompany } | { merchant: AiosMerchant; place: AiosPlace }

/** 名单上的一段：一个商户和它的公司。merchant 是空的是还没连 AIOS 的公司 */
export interface CompanyGroup {
  key: string
  merchant: string | null
  rows: CompanyRow[]
}

/**
 * 「所有公司」的名单：按 AIOS 的商户分段，开好了的和还能开通的排在一起（顺序照 AIOS）。自己那一段在最前，还没连 AIOS 的公司在最后。
 * AIOS 拿不到名单、集团在那边没有了：开好的公司照样在自己商户那一段。停用了的商户没开过的不列，开不了。
 * words 是搜索框里的字：对得上商户名就整段都留着
 */
export function companyGroups(companies: PlatformCompany[], directory: AiosDirectory | undefined, words = ''): CompanyGroup[] {
  const q = words.trim().toLowerCase()
  const has = (...names: (string | null | undefined)[]) => names.some((n) => n?.toLowerCase().includes(q))
  const left = new Map(companies.map((c) => [c.id, c]))
  const groups = new Map<string, CompanyGroup>()
  const group = (key: string, merchant: string | null) => {
    const found = groups.get(key) ?? { key, merchant, rows: [] }
    groups.set(key, found)
    return found
  }
  for (const m of directory?.merchants ?? []) {
    for (const place of m.entities) {
      const company = place.companyId ? left.get(place.companyId) : undefined
      if (company) left.delete(company.id)
      else if (m.status === 'disabled') continue
      if (has(m.name, place.name, company?.name, ...place.companies)) group(m.id, m.name).rows.push(company ? { company } : { merchant: m, place })
    }
  }
  for (const company of left.values()) {
    const merchant = company.aios ? (company.aios.merchantName ?? company.aios.entityName) : null
    if (has(company.name, merchant, company.aios?.entityName)) group(company.aios?.merchantId ?? merchant ?? '', merchant).rows.push({ company })
  }
  const rank = (g: CompanyGroup) => (g.rows.some((r) => 'company' in r && r.company.own) ? 0 : g.merchant === null ? 2 : 1)
  return [...groups.values()].sort((a, b) => rank(a) - rank(b))
}

/**
 * 能不能给它开 chat：商户在用。还是 pending 但部门已经建了的也算（AIOS 最早的那个商户没走过激活）。
 * 后端 AiosClient.Entity.inUse 同一条规则，两边一起改。
 */
export const canOpen = (merchant: AiosMerchant, place: AiosPlace) =>
  merchant.status === 'active' || (merchant.status === 'pending' && place.departmentCount > 0)

/** 商户停用了、AIOS 里找不到了，超级管理员还没看过：要他决定（「管理」的「所有公司」旁边也有一个点） */
export const needsDecision = (c: PlatformCompany) =>
  !c.disabled && !!c.aios && !c.aios.problemSeen && (c.aios.problem === 'merchant_disabled' || c.aios.problem === 'entity_missing')
