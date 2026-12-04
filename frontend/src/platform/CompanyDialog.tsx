import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  COMPANY_CODE,
  USERNAME,
  createCompany,
  createSuperadmin,
  usePlatformAction,
  type NewSuperadmin,
} from '../api/platform'
import { ApiError } from '../api/client'
import { fieldError } from '../lib/errors'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'

interface Person {
  name: string
  email: string
  username: string
}

const emptyPerson: Person = { name: '', email: '', username: '' }

const looksLikeEmail = (v: string) => /^\S+@\S+$/.test(v.trim())

/** 服务器字段名：建公司时是 adminName / adminEmail / adminUsername，给已有公司加人时是 displayName / email / username */
interface PersonFieldNames {
  name: string
  email: string
  username: string
}

/** 超级管理员的真名、邮箱；服务器建议不出用户名时多一个用户名（只填 @ 前面那段，后面跟着公司 ID） */
function PersonFields({
  person,
  onChange,
  needUsername,
  code,
  error,
  fields,
}: {
  person: Person
  onChange: (next: Person) => void
  needUsername: boolean
  code: string
  /** 上次提交的错误：validation_failed 时按字段标红 */
  error: unknown
  fields: PersonFieldNames
}) {
  const { t } = useTranslation()
  const usernameId = useId()
  const username = person.username.trim().toLowerCase()
  const serverUsername = fieldError(error, fields.username, t)
  const usernameBad = (username !== '' && !USERNAME.test(username)) || serverUsername !== undefined
  return (
    <>
      <TextField
        label={t('platform.person.name')}
        value={person.name}
        maxLength={80}
        autoComplete="off"
        error={fieldError(error, fields.name, t)}
        onChange={(e) => onChange({ ...person, name: e.target.value })}
      />
      <TextField
        label={t('platform.person.email')}
        type="email"
        value={person.email}
        maxLength={254}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        hint={t('platform.person.emailHint')}
        error={fieldError(error, fields.email, t)}
        onChange={(e) => onChange({ ...person, email: e.target.value })}
      />
      {needUsername && (
        <div className="field">
          <label className="field-label" htmlFor={usernameId}>
            {t('platform.person.username')}
          </label>
          <div className="admin-username-row">
            <input
              id={usernameId}
              className="input"
              value={person.username}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={usernameBad ? true : undefined}
              onChange={(e) => onChange({ ...person, username: e.target.value })}
            />
            <span className="admin-suffix">@{code}</span>
          </div>
          <p className={usernameBad ? 'field-error' : 'field-hint'}>
            {serverUsername ?? (usernameBad ? t('admin.applications.invalid') : t('platform.person.usernameNeeded'))}
          </p>
        </div>
      )}
    </>
  )
}

/** 提交失败是「要用户名」时不当错误显示，而是多出用户名一栏 */
const isUsernameRequired = (error: unknown) => error instanceof ApiError && error.code === 'username_required'

function useLocale() {
  const { i18n } = useTranslation()
  return i18n.language.startsWith('zh') ? ('zh-CN' as const) : ('en' as const)
}

/** 建公司：公司 ID、名字，加第一个超级管理员 */
export function CompanyDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated: (admin: NewSuperadmin, email: string) => void
}) {
  const { t } = useTranslation()
  const locale = useLocale()
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [person, setPerson] = useState<Person>(emptyPerson)
  const [needUsername, setNeedUsername] = useState(false)
  const create = usePlatformAction(createCompany)

  // 每次打开都从空白开始（在渲染时比较上一次的 open，不用 effect）
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setCode('')
      setName('')
      setPerson(emptyPerson)
      setNeedUsername(false)
    }
  }
  const close = () => {
    create.reset()
    onClose()
  }

  const trimmedCode = code.trim()
  const codeBad = trimmedCode !== '' && !COMPANY_CODE.test(trimmedCode)
  const username = person.username.trim().toLowerCase()
  const blocked =
    !COMPANY_CODE.test(trimmedCode) ||
    !name.trim() ||
    !person.name.trim() ||
    !looksLikeEmail(person.email) ||
    (needUsername && !USERNAME.test(username))

  function submit() {
    create.mutate(
      {
        code: trimmedCode,
        name: name.trim(),
        adminName: person.name.trim(),
        adminEmail: person.email.trim().toLowerCase(),
        ...(needUsername ? { adminUsername: username } : {}),
        locale,
      },
      {
        onSuccess: (result) => {
          onClose()
          onCreated(result.admin, person.email.trim().toLowerCase())
        },
        onError: (error) => {
          if (isUsernameRequired(error)) setNeedUsername(true)
        },
      },
    )
  }

  return (
    <Dialog
      open={open}
      title={t('platform.create.title')}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button busy={create.isPending} disabled={blocked} onClick={submit}>
            {t('platform.create.confirm')}
          </Button>
        </>
      }
    >
      <div className="admin-form">
        <TextField
          label={t('platform.create.code')}
          value={code}
          maxLength={40}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          hint={t('platform.create.codeHint')}
          error={codeBad ? t('platform.create.codeInvalid') : fieldError(create.error, 'code', t)}
          onChange={(e) => setCode(e.target.value)}
        />
        <TextField
          label={t('platform.create.name')}
          value={name}
          maxLength={80}
          autoComplete="off"
          error={fieldError(create.error, 'name', t)}
          onChange={(e) => setName(e.target.value)}
        />
        <p className="dialog-text">{t('platform.create.adminLead')}</p>
        <PersonFields
          person={person}
          onChange={setPerson}
          needUsername={needUsername}
          code={trimmedCode}
          error={create.error}
          fields={{ name: 'adminName', email: 'adminEmail', username: 'adminUsername' }}
        />
        {!isUsernameRequired(create.error) && <ErrorNotice error={create.error} />}
      </div>
    </Dialog>
  )
}

/** 给已有的公司再建一个超级管理员 */
export function NewSuperadminDialog({
  open,
  companyId,
  companyCode,
  onClose,
  onCreated,
}: {
  open: boolean
  companyId: string
  companyCode: string
  onClose: () => void
  onCreated: (admin: NewSuperadmin, email: string) => void
}) {
  const { t } = useTranslation()
  const locale = useLocale()
  const [person, setPerson] = useState<Person>(emptyPerson)
  const [needUsername, setNeedUsername] = useState(false)
  const create = usePlatformAction((body: Parameters<typeof createSuperadmin>[1]) => createSuperadmin(companyId, body))

  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setPerson(emptyPerson)
      setNeedUsername(false)
    }
  }
  const close = () => {
    create.reset()
    onClose()
  }

  const username = person.username.trim().toLowerCase()
  const blocked =
    !person.name.trim() || !looksLikeEmail(person.email) || (needUsername && !USERNAME.test(username))

  function submit() {
    const email = person.email.trim().toLowerCase()
    create.mutate(
      { displayName: person.name.trim(), email, ...(needUsername ? { username } : {}), locale },
      {
        onSuccess: (result) => {
          onClose()
          onCreated(result, email)
        },
        onError: (error) => {
          if (isUsernameRequired(error)) setNeedUsername(true)
        },
      },
    )
  }

  return (
    <Dialog
      open={open}
      title={t('platform.superadmins.newTitle')}
      onClose={close}
      actions={
        <>
          <Button variant="quiet" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button busy={create.isPending} disabled={blocked} onClick={submit}>
            {t('platform.create.confirm')}
          </Button>
        </>
      }
    >
      <div className="admin-form">
        <PersonFields
          person={person}
          onChange={setPerson}
          needUsername={needUsername}
          code={companyCode}
          error={create.error}
          fields={{ name: 'displayName', email: 'email', username: 'username' }}
        />
        {!isUsernameRequired(create.error) && <ErrorNotice error={create.error} />}
      </div>
    </Dialog>
  )
}
