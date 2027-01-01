import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Department } from '../api/types'
import { departmentLabel } from '../profile/details'
import { CloseIcon, PlusIcon } from '../ui/icons'
import { SelectMenu } from '../ui/SelectMenu'

/**
 * 员工资料里的「部门」：一个人可以在几个部门（ADR-0026），一行一个，第一个是主部门（名字旁边显示的那个）。
 * 有两个以上才写「主部门」，别的能点「设为主部门」；每行右边去掉，最下面「加部门」从还没选的里挑。
 * 只改表单，和名字、电话一起按「保存」才交
 */
export function DepartmentsField({
  label,
  hint,
  error,
  value,
  departments,
  options,
  onChange,
}: {
  label: string
  hint?: string
  error?: string
  /** 选的部门 id，第一个是主部门 */
  value: string[]
  /** 认得的部门（含他已经在、但不再给选的），用来显示名字 */
  departments: Department[]
  /** 能选的部门 */
  options: Department[]
  onChange: (ids: string[]) => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const id = useId()
  const names = new Map(departments.map((d) => [d.id, departmentLabel(d, lang)]))
  const more = options
    .filter((d) => !value.includes(d.id))
    .map((d) => ({ value: d.id, label: departmentLabel(d, lang) }))
    .sort((a, b) => a.label.localeCompare(b.label, lang))
  const note = error ?? (value.length > 1 ? t('admin.departments.mainHint') : hint)
  return (
    <div className="field" role="group" aria-labelledby={id} aria-describedby={note ? `${id}-note` : undefined}>
      <span className="field-label" id={id}>
        {label}
      </span>
      <div className={error ? 'dept-picks is-invalid' : 'dept-picks'}>
        {value.length > 0 && (
          <ul>
            {value.map((one, i) => {
              const name = names.get(one) ?? ''
              return (
                <li key={one}>
                  <span className="dept-picks-name name-clip" title={name}>
                    {name}
                  </span>
                  {value.length > 1 &&
                    (i === 0 ? (
                      <span className="badge">{t('admin.departments.main')}</span>
                    ) : (
                      <button
                        type="button"
                        className="dept-picks-main"
                        aria-label={t('admin.departments.makeMainLabel', { name })}
                        onClick={() => onChange([one, ...value.filter((x) => x !== one)])}
                      >
                        {t('admin.departments.makeMain')}
                      </button>
                    ))}
                  <button
                    type="button"
                    className="dept-picks-remove"
                    aria-label={t('admin.departments.dropLabel', { name })}
                    title={t('admin.departments.drop')}
                    onClick={() => onChange(value.filter((x) => x !== one))}
                  >
                    <CloseIcon width={14} height={14} aria-hidden="true" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {more.length > 0 && (
          <SelectMenu
            className="dept-picks-add"
            value=""
            label={t(value.length > 0 ? 'admin.departments.addAnother' : 'admin.departments.pick')}
            options={more}
            onChange={(next: string) => next && onChange([...value, next])}
            trigger={
              <>
                <PlusIcon width={15} height={15} aria-hidden="true" />
                {t(value.length > 0 ? 'admin.departments.addAnother' : 'admin.departments.pick')}
              </>
            }
          />
        )}
        {value.length === 0 && more.length === 0 && <span className="dept-picks-none">{t('admin.departments.none')}</span>}
      </div>
      {note && (
        <p className={error ? 'field-error' : 'field-hint'} id={`${id}-note`}>
          {note}
        </p>
      )}
    </div>
  )
}
