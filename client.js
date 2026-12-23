/**
 * Desktop Change Avatar — Client half.
 *
 * A small Settings section for choosing, previewing, and removing a local
 * avatar. The image is decoded and center-cropped in the renderer, then sent
 * only to this Desktop host's authenticated route. The Host half takes care of
 * exposing it in place of the account service's cloud `avatarUrl`.
 */
window.__ModuleLoader__.load({
  id: '@local/desktop-change-avatar',
  factory(require) {
    const React = require('react')
    const { useEffect, useRef, useState } = React
    const h = React.createElement

    const NS = 'desktopChangeAvatar'
    const SECTION_ID = 'desktop-change-avatar'
    const ROUTE = '__desktop_change_avatar__'
    const MAX_SOURCE_BYTES = 12 * 1024 * 1024
    const MAX_SOURCE_DIMENSION = 8192
    const OUTPUT_SIDE = 256
    const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/x-ms-bmp,image/avif,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif'
    const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif', 'image/bmp', 'image/x-ms-bmp', 'image/avif'])
    const ALLOWED_EXTENSION = /\.(png|jpe?g|webp|gif|bmp|avif)$/i
    const REMOVE_TITLE_ID = 'desktop-change-avatar-remove-title'
    const REMOVE_WARNING_ID = 'desktop-change-avatar-remove-warning'

    const en = {
      nav: 'Local avatar',
      title: 'Local avatar',
      intro: 'Use a picture stored on this computer for your account avatar. Cloud profile changes will not replace it.',
      loading: 'Loading your local avatar…',
      loadFailed: 'Could not read the local avatar state.',
      retry: 'Retry',
      emptyTitle: 'No local avatar yet',
      emptyBody: 'Choose a picture from this computer to replace the account avatar shown in DSH Desktop.',
      currentTitle: 'Local avatar in use',
      draftTitle: 'Preview — not saved yet',
      localBadge: 'Local · overrides cloud',
      draftBadge: 'Draft',
      choose: 'Choose image',
      replace: 'Change image',
      save: 'Save and apply',
      saving: 'Saving…',
      preparing: 'Preparing image…',
      discard: 'Discard changes',
      remove: 'Restore cloud avatar',
      removing: 'Restoring…',
      confirmRemoveTitle: 'Stop using the local avatar?',
      confirmRemoveBody: 'The account avatar will follow the cloud profile again. Your stored local picture will be deleted.',
      confirmRemove: 'Restore cloud avatar',
      cancel: 'Cancel',
      saved: 'Saved. Your desktop avatar now uses this local picture.',
      savedRefresh: 'Saved. Close and reopen Settings if the sidebar avatar has not updated yet.',
      removed: 'Local avatar removed. The account avatar follows the cloud profile again.',
      removedRefresh: 'Local avatar removed. Close and reopen Settings if the sidebar avatar has not updated yet.',
      invalidFile: 'Choose an image file.',
      fileTooLarge: 'That image is larger than 12 MB. Choose a smaller file.',
      unsupportedFormat: 'That image format is not supported. Choose PNG, JPEG, WebP, GIF, BMP or AVIF.',
      dimensionsTooLarge: 'That image is too large to process safely. Choose one no larger than 8192 × 8192 px.',
      decodeFailed: 'The browser could not decode that image. Try another file.',
      invalidImage: 'That file could not be prepared as an avatar. Try another image.',
      saveFailed: 'Could not save the local avatar. Check that the plugin is enabled, then try again.',
      removeFailed: 'Could not restore the cloud avatar. Try again.',
      invalidRequest: 'The local avatar request was rejected. Try again.',
      hint: 'PNG, JPEG, WebP, GIF, BMP or AVIF · up to 12 MB · center-cropped to a square 256 × 256 PNG',
      privacy: 'The picture stays in this computer’s DSH data folder. It is never uploaded to the cloud.',
      scopeNote: 'Used only in this Desktop app; it does not change cloud data or avatars set on other devices. GIFs use the first frame; the picture appears in the signed-in account avatar.',
      previewAlt: 'Preview of the local avatar',
    }

    const zh = {
      nav: '本地头像',
      title: '本地头像',
      intro: '用保存在这台电脑上的图片作为账号头像，云端资料变化不会覆盖它。',
      loading: '正在读取本地头像…',
      loadFailed: '无法读取本地头像状态。',
      retry: '重试',
      emptyTitle: '尚未设置本地头像',
      emptyBody: '从本机选择一张图片，替换 DSH 桌面端显示的账号头像。',
      currentTitle: '正在使用本地头像',
      draftTitle: '预览 · 尚未保存',
      localBadge: '本地 · 优先于云端',
      draftBadge: '草稿',
      choose: '选择图片',
      replace: '更换图片',
      save: '保存并应用',
      saving: '正在保存…',
      preparing: '正在处理图片…',
      discard: '放弃更改',
      remove: '恢复云端头像',
      removing: '正在恢复…',
      confirmRemoveTitle: '停用本地头像？',
      confirmRemoveBody: '账号头像将重新跟随云端资料，已保存在本机的图片会被删除。',
      confirmRemove: '确认恢复',
      cancel: '取消',
      saved: '已保存，桌面头像现在使用这张本地图片。',
      savedRefresh: '已保存。如果侧栏头像尚未更新，请关闭并重新打开设置。',
      removed: '已移除本地头像，账号头像已恢复跟随云端资料。',
      removedRefresh: '已移除本地头像。如果侧栏头像尚未更新，请关闭并重新打开设置。',
      invalidFile: '请选择图片文件。',
      fileTooLarge: '图片超过 12 MB，请选择更小的文件。',
      unsupportedFormat: '不支持该图片格式，请选择 PNG、JPEG、WebP、GIF、BMP 或 AVIF。',
      dimensionsTooLarge: '图片尺寸过大，请选择不超过 8192 × 8192 像素的图片。',
      decodeFailed: '浏览器无法解码这张图片，请换一个文件。',
      invalidImage: '无法将该文件处理为头像，请换一张图片。',
      saveFailed: '保存本地头像失败，请确认插件已启用后重试。',
      removeFailed: '恢复云端头像失败，请重试。',
      invalidRequest: '本地头像请求被拒绝，请重试。',
      hint: '支持 PNG、JPEG、WebP、GIF、BMP 或 AVIF · 最大 12 MB · 居中裁切为 256 × 256 的正方形 PNG',
      privacy: '图片仅保存在本机 DSH 数据目录中，不会上传到云端。',
      scopeNote: '仅用于此桌面端；不会修改云端资料或其他设备上的头像。GIF 仅使用首帧，图片显示在已登录账号的头像位置。',
      previewAlt: '本地头像预览',
    }

    const CSS = `
.dca-panel { display: flex; flex-direction: column; gap: 16px; width: 100%; max-width: 720px; min-width: 0; padding: 8px 0; box-sizing: border-box; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; }
.dca-heading { display: flex; flex-direction: column; gap: 4px; }
.dca-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; }
.dca-intro { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; }
.dca-card { display: flex; gap: 20px; align-items: flex-start; flex-wrap: wrap; padding: 20px; min-width: 0; border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2)); border-radius: var(--dsw-radius-xl, 12px); background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2)); }
.dca-preview { flex: none; width: 104px; height: 104px; border-radius: 50%; corner-shape: round; overflow: hidden; display: flex; align-items: center; justify-content: center; box-sizing: border-box; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-tertiary); box-shadow: inset 0 0 0 1px var(--dsw-alias-border-l1); }
.dca-preview[data-draft='true'] { box-shadow: 0 0 0 2px var(--dsw-alias-brand-primary); }
.dca-preview img { display: block; width: 100%; height: 100%; object-fit: cover; }
.dca-main { flex: 1 1 240px; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.dca-status-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.dca-state-title { margin: 0; font-size: 14px; line-height: 22px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dca-badge { display: inline-flex; align-items: center; min-height: 20px; padding: 0 8px; border-radius: 999px; font-size: 12px; line-height: 18px; white-space: nowrap; color: var(--dsw-alias-label-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 16%, var(--dsw-alias-bg-base)); }
.dca-badge::before { content: ''; flex: none; width: 6px; height: 6px; margin-right: 5px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); }
.dca-badge[data-draft='true'] { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, var(--dsw-alias-bg-base)); }
.dca-badge[data-draft='true']::before { background: var(--dsw-alias-brand-primary); }
.dca-meta, .dca-hint, .dca-note, .dca-empty-body { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.dca-empty-body { font-size: 13px; line-height: 20px; }
.dca-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 4px; }
.dca-btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; min-height: 36px; padding: 0 14px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 8px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; line-height: 22px; white-space: nowrap; cursor: pointer; box-sizing: border-box; }
.dca-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-1); }
.dca-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dca-btn:disabled { opacity: 0.55; cursor: default; }
.dca-btn-primary { border-color: transparent; background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary)); color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-layer-1)); font-weight: 500; }
.dca-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary)); }
.dca-btn-danger { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 55%, transparent); color: var(--dsw-alias-state-error-primary); }
.dca-btn-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.dca-feedback { margin: 0; padding: 9px 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.dca-feedback[data-kind='success'] { border-left: 3px solid var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, var(--dsw-alias-bg-base)); }
.dca-feedback[data-kind='error'] { border-left: 3px solid var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, var(--dsw-alias-bg-base)); }
.dca-confirm { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-xl, 12px); background: var(--dsw-alias-bg-layer-2); }
.dca-confirm-title { margin: 0; font-size: 13px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dca-file { display: none; }
.dca-processing { display: flex; align-items: center; gap: 8px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dca-spinner { flex: none; width: 14px; height: 14px; border: 2px solid var(--dsw-alias-border-l2); border-top-color: var(--dsw-alias-brand-primary); border-radius: 50%; animation: dca-spin 0.8s linear infinite; }
.dca-notice-stack { display: flex; flex-direction: column; gap: 8px; }
.dca-privacy { display: flex; align-items: flex-start; gap: 7px; margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dca-privacy svg { flex: none; margin-top: 2px; }
@keyframes dca-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .dca-spinner { animation: none; } }
`

    const ERROR_KEYS = {
      'invalid-file': 'invalidFile',
      'file-too-large': 'fileTooLarge',
      'unsupported-format': 'unsupportedFormat',
      'dimensions-too-large': 'dimensionsTooLarge',
      'decode-failed': 'decodeFailed',
      'invalid-image': 'invalidImage',
      'invalid-request': 'invalidRequest',
      'unsupported-media-type': 'invalidImage',
      'method-not-allowed': 'invalidRequest',
      'forbidden-origin': 'invalidRequest',
    }

    function clientError(code, message) {
      const error = new Error(message || code)
      error.code = code
      return error
    }

    function errorKey(error, fallback) {
      return error && typeof error.code === 'string' && Object.prototype.hasOwnProperty.call(ERROR_KEYS, error.code)
        ? ERROR_KEYS[error.code]
        : fallback
    }

    function apiUrl(path) {
      return new URL(`${ROUTE}/${path}`, document.baseURI).href
    }

    async function api(path, options = {}) {
      let response
      try {
        response = await fetch(apiUrl(path), {
          credentials: 'same-origin',
          cache: 'no-store',
          redirect: 'error',
          ...options,
          headers: { accept: 'application/json', ...(options.headers || {}) },
        })
      } catch {
        throw clientError('network-failed', 'The local avatar service is unreachable')
      }
      let payload = null
      try {
        payload = await response.json()
      } catch {
        // A non-JSON reply is handled by the status branch below.
      }
      if (!response.ok) {
        const code = payload && payload.error && typeof payload.error.code === 'string'
          ? payload.error.code
          : 'request-failed'
        const error = clientError(code, payload && payload.error && payload.error.message)
        error.status = response.status
        throw error
      }
      if (!payload || typeof payload !== 'object') throw clientError('invalid-response', 'The local avatar service returned no JSON')
      return payload
    }

    async function decodeImage(file) {
      if (typeof createImageBitmap === 'function') {
        try {
          const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
          return {
            source: bitmap,
            width: bitmap.width,
            height: bitmap.height,
            close() { bitmap.close?.() },
          }
        } catch {
          // Some Chromium versions reject decoding options or a format here;
          // the HTML image fallback below makes the final decode attempt.
        }
      }
      const url = URL.createObjectURL(file)
      try {
        const image = await new Promise((resolve, reject) => {
          const candidate = new Image()
          candidate.onload = () => resolve(candidate)
          candidate.onerror = () => reject(clientError('decode-failed', 'The browser could not decode the image'))
          candidate.src = url
        })
        return {
          source: image,
          width: image.naturalWidth,
          height: image.naturalHeight,
          close() { URL.revokeObjectURL(url) },
        }
      } catch (error) {
        URL.revokeObjectURL(url)
        throw error
      }
    }

    async function prepareAvatarFile(file) {
      if (!(file instanceof Blob)) throw clientError('invalid-file', 'Choose an image file')
      if (file.size === 0) throw clientError('decode-failed', 'The selected file is empty')
      if (file.size > MAX_SOURCE_BYTES) throw clientError('file-too-large', 'The source image is larger than 12 MB')
      const name = typeof file.name === 'string' ? file.name : 'avatar'
      if (!((file.type && ALLOWED_TYPES.has(file.type)) || (!file.type && ALLOWED_EXTENSION.test(name)))) {
        throw clientError('unsupported-format', 'The source image format is not supported')
      }
      let decoded
      try {
        decoded = await decodeImage(file)
      } catch (error) {
        if (error && error.code === 'decode-failed') throw error
        throw clientError('decode-failed', 'The source image could not be decoded')
      }
      try {
        if (decoded.width < 1 || decoded.height < 1 || decoded.width > MAX_SOURCE_DIMENSION || decoded.height > MAX_SOURCE_DIMENSION) {
          throw clientError('dimensions-too-large', 'The source image dimensions exceed 8192 px')
        }
        const side = Math.min(decoded.width, decoded.height)
        const sourceX = Math.floor((decoded.width - side) / 2)
        const sourceY = Math.floor((decoded.height - side) / 2)
        const canvas = document.createElement('canvas')
        canvas.width = OUTPUT_SIDE
        canvas.height = OUTPUT_SIDE
        const context = canvas.getContext('2d')
        if (!context) throw clientError('decode-failed', 'A 2D canvas is unavailable')
        context.imageSmoothingEnabled = true
        context.imageSmoothingQuality = 'high'
        context.drawImage(decoded.source, sourceX, sourceY, side, side, 0, 0, OUTPUT_SIDE, OUTPUT_SIDE)
        const dataUrl = canvas.toDataURL('image/png')
        return { dataUrl, fileName: name, width: OUTPUT_SIDE, height: OUTPUT_SIDE }
      } catch (error) {
        if (error && error.code === 'dimensions-too-large') throw error
        throw clientError('invalid-image', 'The browser could not prepare this image')
      } finally {
        decoded.close?.()
      }
    }

    function formatBytes(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return ''
      if (bytes < 1024) return `${bytes} B`
      if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    }

    async function waitForDiagnosticChange(baseline, field) {
      if (!baseline || !Number.isFinite(baseline[field])) return false
      for (let attempt = 0; attempt < 8; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 200))
        try {
          const current = await api('state')
          const diagnostics = current.diagnostics
          if (diagnostics && Number.isFinite(diagnostics[field]) && diagnostics[field] > baseline[field]) return true
        } catch {
          // Keep the saved file and let the next attempt report whether Desktop refreshed.
        }
      }
      return false
    }

    function PortraitIcon({ size = 44 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 48 48', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
        h('circle', { cx: 24, cy: 18, r: 7.2, fill: 'currentColor', opacity: 0.72 }),
        h('path', { d: 'M9.5 42c1.4-8.2 6.6-12.1 14.5-12.1S37.1 33.8 38.5 42', fill: 'currentColor', opacity: 0.72 }))
    }

    function LocalAvatarGlyph({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' },
        h('rect', { x: 3.2, y: 3.2, width: 17.6, height: 17.6, rx: 5 }),
        h('circle', { cx: 12, cy: 9.7, r: 2.8 }),
        h('path', { d: 'M6.9 18.2c.6-3.1 2.3-4.7 5.1-4.7s4.5 1.6 5.1 4.7' }))
    }

    function SmallShield() {
      return h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: 'M8 1.8 13 3.7v3.8c0 3.1-2 5.3-5 6.7-3-1.4-5-3.6-5-6.7V3.7L8 1.8Z' }),
        h('path', { d: 'm5.8 7.9 1.5 1.5 3-3.1' }))
    }

    function LocalAvatarPanel({ t }) {
      const translate = t
      const [status, setStatus] = useState('loading')
      const [avatar, setAvatar] = useState(null)
      const [draft, setDraft] = useState(null)
      const [busy, setBusy] = useState(null)
      const [feedback, setFeedback] = useState(null)
      const [confirmRemove, setConfirmRemove] = useState(false)
      const [reloadKey, setReloadKey] = useState(0)
      const inputRef = useRef(null)
      const chooseButtonRef = useRef(null)
      const restoreButtonRef = useRef(null)
      const feedbackRef = useRef(null)

      const cancelRemove = () => {
        setConfirmRemove(false)
        restoreButtonRef.current?.focus()
      }

      useEffect(() => {
        let cancelled = false
        setStatus('loading')
        api('state').then((payload) => {
          if (cancelled) return
          setAvatar(payload.avatar ?? null)
          setStatus('ready')
        }).catch(() => {
          if (!cancelled) setStatus('error')
        })
        return () => { cancelled = true }
      }, [reloadKey])

      useEffect(() => {
        if (!confirmRemove) return undefined
        const onKeyDown = (event) => {
          if (event.key !== 'Escape' || event.isComposing) return
          // The Settings modal also listens for Escape on the document. Handling
          // it in the capture phase keeps this Escape local to the confirmation.
          event.preventDefault()
          event.stopPropagation()
          event.stopImmediatePropagation?.()
          cancelRemove()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [confirmRemove])

      useEffect(() => {
        if (feedback !== null) feedbackRef.current?.focus()
      }, [feedback])

      const chooseFile = () => {
        if (busy !== null) return
        setFeedback(null)
        inputRef.current?.click()
      }

      const onFileChange = async (event) => {
        const file = event.target.files && event.target.files[0]
        event.target.value = ''
        if (!file) return
        setFeedback(null)
        setConfirmRemove(false)
        setBusy('prepare')
        try {
          const prepared = await prepareAvatarFile(file)
          setDraft(prepared)
        } catch (error) {
          setFeedback({ kind: 'error', key: errorKey(error, 'invalidImage') })
        } finally {
          setBusy(null)
        }
      }

      const save = async () => {
        if (!draft || busy !== null) return
        setBusy('save')
        setFeedback(null)
        try {
          const payload = await api('avatar', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ dataUrl: draft.dataUrl, fileName: draft.fileName }),
          })
          if (!payload.avatar) throw clientError('invalid-response', 'The service returned no saved avatar')
          const observed = payload.liveUpdate
            ? await waitForDiagnosticChange(payload.baseline, 'applied')
            : false
          setAvatar(payload.avatar)
          setDraft(null)
          setConfirmRemove(false)
          setFeedback({ kind: 'success', key: observed ? 'saved' : 'savedRefresh' })
        } catch (error) {
          setFeedback({ kind: 'error', key: errorKey(error, 'saveFailed') })
        } finally {
          setBusy(null)
        }
      }

      const discard = () => {
        if (busy !== null) return
        setDraft(null)
        setFeedback(null)
        setConfirmRemove(false)
        setTimeout(() => chooseButtonRef.current?.focus(), 0)
      }

      const remove = async () => {
        if (busy !== null) return
        setBusy('remove')
        setFeedback(null)
        try {
          const payload = await api('avatar', { method: 'DELETE' })
          const observed = payload.liveUpdate
            ? await waitForDiagnosticChange(payload.baseline, 'calls')
            : false
          setAvatar(null)
          setDraft(null)
          setConfirmRemove(false)
          setFeedback({ kind: 'success', key: observed ? 'removed' : 'removedRefresh' })
        } catch (error) {
          setFeedback({ kind: 'error', key: errorKey(error, 'removeFailed') })
          setConfirmRemove(false)
        } finally {
          setBusy(null)
        }
      }

      const shown = draft || avatar
      const isDraft = draft !== null
      const disabled = busy !== null
      const meta = isDraft
        ? `${draft.fileName} · ${OUTPUT_SIDE} × ${OUTPUT_SIDE} PNG`
        : avatar
          ? `${avatar.fileName} · ${avatar.width} × ${avatar.height} PNG · ${formatBytes(avatar.bytes)}`
          : ''

      return h('section', { className: 'dca-panel', 'aria-label': translate('title'), 'aria-busy': disabled || status === 'loading' ? 'true' : undefined },
        h('style', null, CSS),
        h('header', { className: 'dca-heading' },
          h('h2', { className: 'dca-title' }, translate('title')),
          h('p', { className: 'dca-intro' }, translate('intro'))),

        h('div', { className: 'dca-card' },
          h('div', { className: 'dca-preview', 'data-draft': isDraft ? 'true' : 'false' },
            shown
              ? h('img', { src: shown.dataUrl, alt: translate('previewAlt'), draggable: false })
              : h(PortraitIcon, { size: 52 })),
          h('div', { className: 'dca-main' },
            status === 'loading'
              ? h('div', { className: 'dca-processing', role: 'status' },
                  h('span', { className: 'dca-spinner', 'aria-hidden': 'true' }),
                  h('span', null, translate('loading')))
              : status === 'error'
                ? h(React.Fragment, null,
                    h('p', { className: 'dca-feedback', 'data-kind': 'error', role: 'alert' }, translate('loadFailed')),
                    h('div', { className: 'dca-actions' },
                      h('button', { type: 'button', className: 'dca-btn', onClick: () => setReloadKey((value) => value + 1) }, translate('retry'))))
                : h(React.Fragment, null,
                    h('div', { className: 'dca-status-row' },
                      h('p', { className: 'dca-state-title' }, translate(isDraft ? 'draftTitle' : avatar ? 'currentTitle' : 'emptyTitle')),
                      shown
                        ? h('span', { className: 'dca-badge', 'data-draft': isDraft ? 'true' : 'false' }, translate(isDraft ? 'draftBadge' : 'localBadge'))
                        : null),
                    shown
                      ? h('p', { className: 'dca-meta' }, meta)
                      : h('p', { className: 'dca-empty-body' }, translate('emptyBody')),

                    h('div', { className: 'dca-actions' },
                      h('button', {
                        ref: chooseButtonRef,
                        type: 'button',
                        className: shown ? 'dca-btn' : 'dca-btn dca-btn-primary',
                        disabled,
                        onClick: chooseFile,
                      }, translate(shown ? 'replace' : 'choose')),
                      isDraft
                        ? h('button', { type: 'button', className: 'dca-btn dca-btn-primary', disabled, onClick: save },
                            translate(busy === 'save' ? 'saving' : 'save'))
                        : null,
                      isDraft
                        ? h('button', { type: 'button', className: 'dca-btn', disabled, onClick: discard }, translate('discard'))
                        : null,
                      !isDraft && avatar
                        ? h('button', {
                            ref: restoreButtonRef,
                            type: 'button',
                            className: 'dca-btn dca-btn-danger',
                            disabled,
                            onClick: () => { setFeedback(null); setConfirmRemove(true) },
                          }, translate('remove'))
                        : null),

                    busy === 'prepare'
                      ? h('div', { className: 'dca-processing', role: 'status' },
                          h('span', { className: 'dca-spinner', 'aria-hidden': 'true' }),
                          h('span', null, translate('preparing')))
                      : null,
                    busy === 'remove'
                      ? h('div', { className: 'dca-processing', role: 'status' },
                          h('span', { className: 'dca-spinner', 'aria-hidden': 'true' }),
                          h('span', null, translate('removing')))
                      : null,

                    h('p', { className: 'dca-hint' }, translate('hint')),
                    h('input', {
                      ref: inputRef,
                      className: 'dca-file',
                      type: 'file',
                      accept: ACCEPT,
                      tabIndex: -1,
                      'aria-hidden': 'true',
                      onChange: onFileChange,
                    })))),

        confirmRemove
          ? h('div', { className: 'dca-confirm', role: 'group', 'aria-labelledby': REMOVE_TITLE_ID, 'aria-describedby': REMOVE_WARNING_ID },
              h('p', { className: 'dca-confirm-title', id: REMOVE_TITLE_ID }, translate('confirmRemoveTitle')),
              h('p', { className: 'dca-meta', id: REMOVE_WARNING_ID }, translate('confirmRemoveBody')),
              h('div', { className: 'dca-actions' },
                h('button', { type: 'button', className: 'dca-btn dca-btn-danger', disabled, 'aria-describedby': REMOVE_WARNING_ID, onClick: remove }, translate('confirmRemove')),
                h('button', { type: 'button', className: 'dca-btn', autoFocus: true, disabled, 'aria-describedby': REMOVE_WARNING_ID, onClick: cancelRemove }, translate('cancel'))))
          : null,

        feedback && status === 'ready'
          ? h('p', { ref: feedbackRef, className: 'dca-feedback', 'data-kind': feedback.kind, role: feedback.kind === 'error' ? 'alert' : 'status', tabIndex: -1 }, translate(feedback.key))
          : null,

        h('div', { className: 'dca-notice-stack' },
          h('p', { className: 'dca-privacy' }, h(SmallShield), h('span', null, translate('privacy'))),
          h('p', { className: 'dca-note' }, translate('scopeNote'))))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        // Desktop only: the plain Web client does not expose the desktop bridge.
        if (!('dshDesktop' in globalThis)) return
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'desktop-change-avatar: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SECTION_ID,
          order: 30,
          label: () => t('nav'),
          locale: NS,
        }, function DesktopChangeAvatarPanel(props) {
          return h(LocalAvatarPanel, { t: props.t || t })
        }))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: SECTION_ID,
        }, LocalAvatarGlyph))
      },
    }
  },
})
