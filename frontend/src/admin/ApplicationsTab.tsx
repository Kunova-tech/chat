import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import {
  approve,
  checkUsername,
  editApplication,
  reject,
  useAdminAction,
  useApplications,
  type Application,
} from '../api/admin'
import { fieldError } from '../lib/errors'
import { formatDateTime } from '../lib/format'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ErrorNotice } from '../ui/ErrorNotice'
import { TextField } from '../ui/Field'

type CheckState = 'idle' | 'checking' | 'ok' | 'taken' | 'invalid' | 'failed'

/** 输入停下这么久才去问服务器 */
const CHECK_DELAY_MS = 300

export function ApplicationsTab() {
  const { t } = useTranslation()
  const apps = useApplications()
  // 批准以后这一行就没了，提示放在列表外面
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null)
  return (
    <div>
      <div role="status">
        {notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}
      </div>
      <ErrorNotice error={apps.error} />
      {apps.isPending && <p className="empty">{t('common.loading')}</p>}
      {apps.data?.length === 0 && <p className="empty">{t('admin.applications.empty')}</p>}
      <ul className="admin-cards">
        {apps.data?.map((app) => (
          // 改了真名以后建议的用户名会变，换 key 让这一行按新的建议重新开始
          <ApplicationRow key={`${app.id}:${app.suggestedUsername ?? ''}`} app={app} onNotice={setNotice} />
        ))}
      </ul>
    </div>
  )
}

function ApplicationRow({
  app,
  onNotice,
}: {
  app: Application
  onNotice: (n: { text: string; tone: 'ok' | 'error' } | null) => void
}) {
  const { t, i18n } = useTranslation()
  const code = useMe().data!.companyCode
  const hintId = useId()
  const [username, setUsername] = useState(app.suggestedUsername ?? '')
  const [check, setCheck] = useState<CheckState>('idle')
  const [rejecting, setRejecting] = useState(false)
  const [editing, setEditing] = useState(false)
  // 只认最新一次输入的检查结果：每次输入加 1，回来的结果对不上就丢掉
  const requestId = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const abort = useRef<AbortController>(undefined)
  const approveAction = useAdminAction((name: string) => approve(app.id, name))
  const rejectAction = useAdminAction(() => reject(app.id))

  useEffect(
    () => () => {
      clearTimeout(timer.current)
      abort.current?.abort()
    },
    [],
  )

  function change(raw: string) {
    const value = raw.trim().toLowerCase()
    setUsername(value)
    approveAction.reset()
    requestId.current += 1
    const id = requestId.current
    clearTimeout(timer.current)
    abort.current?.abort()
    // 空的不查；回到建议的名字也不用查（服务器给建议时已经挑了没人用的）
    if (!value || value === app.suggestedUsername) {
      setCheck('idle')
      return
    }
    setCheck('checking')
    timer.current = setTimeout(() => {
      const controller = new AbortController()
      abort.current = controller
      checkUsername(value, controller.signal).then(
        (result) => {
          if (id === requestId.current) setCheck(!result.valid ? 'invalid' : result.available ? 'ok' : 'taken')
        },
        () => {
          if (id === requestId.current) setCheck('failed')
        },
      )
    }, CHECK_DELAY_MS)
  }

  const blocked = !username || check === 'checking' || check === 'taken' || check === 'invalid'
  // 空着：真名里没有英文字母（本来就没有建议）是提示；把建议的名字删空了是错误，说清楚为什么不能批准
  const noSuggestion = app.suggestedUsername === null
  const empty = !username && check === 'idle'
  const hint = empty ? t(noSuggestion ? 'admin.applications.noLetters' : 'admin.applications.required') : ''
  const state: Record<CheckState, string> = {
    idle: hint,
    checking: t('admin.applications.checking'),
    ok: t('admin.applications.available'),
    taken: t('admin.applications.taken'),
    invalid: t('admin.applications.invalid'),
    failed: t('admin.applications.checkFailed'),
  }
  const bad = check === 'taken' || check === 'invalid' || (empty && !noSuggestion)

  function onApprove() {
    approveAction.mutate(username, {
      onSuccess: (result) =>
        onNotice(
          result.mailSent
            ? { text: t('admin.applications.approved', { email: app.email }), tone: 'ok' }
            : { text: t('admin.applications.mailFailed'), tone: 'error' },
        ),
    })
  }

  return (
    <li className="admin-card">
      <div className="admin-card-info">
        <p className="admin-name name-wrap">{app.displayName}</p>
        <p className="admin-meta">{app.email}</p>
        <p className="admin-meta">{t('admin.applications.applied', { time: formatDateTime(app.appliedAt, i18n.language) })}</p>
      </div>
      <div className="admin-card-username">
        <div className="admin-username-row">
          <input
            className="input"
            aria-label={t('admin.applications.username', { name: app.displayName })}
            aria-invalid={bad || undefined}
            aria-describedby={state[check] ? hintId : undefined}
            value={username}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => change(e.target.value)}
          />
          <span className="admin-suffix">@{code}</span>
        </div>
        <p id={hintId} className={bad ? 'field-error' : 'field-hint'} aria-live="polite">
          {state[check]}
        </p>
        <ErrorNotice error={approveAction.error} />
      </div>
      <div className="admin-actions">
        <Button size="small" busy={approveAction.isPending} disabled={blocked} onClick={onApprove}>
          {t('admin.applications.approve')}
        </Button>
        <Button variant="quiet" size="small" onClick={() => setEditing(true)}>
          {t('admin.applications.edit')}
        </Button>
        <Button
          variant="quiet"
          size="small"
          onClick={() => {
            rejectAction.reset()
            setRejecting(true)
          }}
        >
          {t('admin.applications.reject')}
        </Button>
      </div>

      <Dialog
        open={rejecting}
        title={t('admin.applications.rejectTitle', { name: app.displayName })}
        onClose={() => setRejecting(false)}
        actions={
          <>
            <Button variant="quiet" onClick={() => setRejecting(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              busy={rejectAction.isPending}
              onClick={() => rejectAction.mutate(undefined, { onSuccess: () => setRejecting(false) })}
            >
              {t('admin.applications.rejectConfirm')}
            </Button>
          </>
        }
      >
        <p className="dialog-text">{t('admin.applications.rejectBody')}</p>
        <ErrorNotice error={rejectAction.error} />
      </Dialog>
      <EditDialog app={app} open={editing} onClose={() => setEditing(false)} />
    </li>
  )
}

function EditDialog({ app, open, onClose }: { app: Application; open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState(app.displayName)
  const [email, setEmail] = useState(app.email)
  const save = useAdminAction(() => editApplication(app.id, { displayName: name.trim(), email: email.trim() }))
  // 每次打开都从申请现在的内容开始，上次没保存就取消的不留着（在渲染时比较上一次的 open，不用 effect）
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setName(app.displayName)
      setEmail(app.email)
      save.reset()
    }
  }
  return (
    <Dialog
      open={open}
      title={t('admin.applications.editTitle')}
      onClose={onClose}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            busy={save.isPending}
            disabled={!name.trim() || !email.trim()}
            onClick={() => save.mutate(undefined, { onSuccess: onClose })}
          >
            {t('admin.applications.editSave')}
          </Button>
        </>
      }
    >
      <div className="admin-form">
        <TextField
          label={t('admin.applications.editName')}
          value={name}
          maxLength={80}
          error={fieldError(save.error, 'displayName', t)}
          onChange={(e) => setName(e.target.value)}
        />
        <TextField
          label={t('admin.applications.editEmail')}
          type="email"
          value={email}
          error={fieldError(save.error, 'email', t)}
          onChange={(e) => setEmail(e.target.value)}
        />
        <ErrorNotice error={save.error} />
      </div>
    </Dialog>
  )
}
