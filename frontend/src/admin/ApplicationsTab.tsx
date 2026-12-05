import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  approve,
  editApplication,
  reject,
  sendPasswordLink,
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

type Notice = { text: string; tone: 'ok' | 'error'; resend?: { userId: string; email: string } }

export function ApplicationsTab() {
  const { t } = useTranslation()
  const apps = useApplications()
  // 批准以后这一行就没了，提示和批准的操作都放在列表外面
  const [notice, setNotice] = useState<Notice | null>(null)
  const approveAction = useAdminAction((app: Application) => approve(app.id))
  const resendAction = useAdminAction((r: { userId: string; email: string }) => sendPasswordLink(r.userId))

  function onApprove(app: Application) {
    setNotice(null)
    approveAction.mutate(app, {
      onSuccess: (result) =>
        setNotice(
          result.mailSent
            ? { text: t('admin.applications.approved', { email: app.email }), tone: 'ok' }
            : {
                text: t('admin.applications.mailFailed'),
                tone: 'error',
                resend: { userId: result.userId, email: app.email },
              },
        ),
    })
  }

  function onResend(r: { userId: string; email: string }) {
    resendAction.mutate(r, {
      onSuccess: (result) =>
        setNotice(
          result.mailSent
            ? { text: t('admin.applications.resent', { email: r.email }), tone: 'ok' }
            : { text: t('admin.applications.mailFailed'), tone: 'error', resend: r },
        ),
    })
  }

  return (
    <div>
      <div role="status">
        {notice && (
          <div className={`notice notice-${notice.tone}`}>
            {notice.text}
            {notice.resend && (
              <Button
                variant="text"
                size="small"
                busy={resendAction.isPending}
                onClick={() => onResend(notice.resend!)}
              >
                {t('admin.applications.resend')}
              </Button>
            )}
          </div>
        )}
      </div>
      <ErrorNotice error={apps.error} />
      <ErrorNotice error={approveAction.error} />
      <ErrorNotice error={resendAction.error} />
      {apps.isPending && <p className="empty">{t('common.loading')}</p>}
      {apps.data?.length === 0 && <p className="empty">{t('admin.applications.empty')}</p>}
      <ul className="admin-cards">
        {apps.data?.map((app) => (
          <ApplicationRow
            key={app.id}
            app={app}
            approving={approveAction.isPending && approveAction.variables?.id === app.id}
            onApprove={() => onApprove(app)}
          />
        ))}
      </ul>
    </div>
  )
}

function ApplicationRow({ app, approving, onApprove }: { app: Application; approving: boolean; onApprove: () => void }) {
  const { t, i18n } = useTranslation()
  const [rejecting, setRejecting] = useState(false)
  const [editing, setEditing] = useState(false)
  const rejectAction = useAdminAction(() => reject(app.id))

  return (
    <li className="admin-card">
      <div className="admin-card-info">
        <p className="admin-name name-wrap">{app.displayName}</p>
        <p className="admin-meta">{app.email}</p>
        <p className="admin-meta">{t('admin.applications.applied', { time: formatDateTime(app.appliedAt, i18n.language) })}</p>
      </div>
      <div className="admin-actions">
        <Button size="small" busy={approving} onClick={onApprove}>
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
