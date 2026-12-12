import * as stylex from '@stylexjs/stylex'
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { Segmented } from '../segmented'
import { Simulator } from '../simulator'
import { color, font, radius } from '../tokens.stylex'
import { compile } from './compiler'
import { type Job, type JobEvent, jobBusy, jobStatus, nextJob } from './job'
import { PreviewClient } from './preview-client'
import { downloadProject, listProjects, newProject, saveProject } from './projects'
import { prompt } from './prompt'
import { type Connection, completion, models, PROVIDERS } from './provider'
import { type Project, parseResponse, type Source } from './types'
import { chatShowing, connectionOpen, initialView, nextView, previewShowing } from './workspace-machine'

const SUGGESTIONS = ['Make me a timer app', 'Build a simple notes app', 'Make a daily habit counter']

/**
 * `upcoming` shows the workspace with the phone live and the chat side switched off.
 * `app` is the home screen name the phone opens on, `arg` the deep link it opens with,
 * from the /apps deep links (a catalog id opens that page in the Store).
 */
export function Workspace({ upcoming = false, app, arg }: { upcoming?: boolean; app?: string; arg?: string }) {
  const [project, setProject] = useState<Project>()
  const [projects, setProjects] = useState<Project[]>([])
  const [connection, setConnection] = useState<Connection>({
    endpoint: PROVIDERS[0]!.endpoint,
    model: PROVIDERS[0]!.model,
    key: ''
  })
  const [custom, setCustom] = useState(false)
  const [modelList, setModelList] = useState<string[]>([])
  const [modelNote, setModelNote] = useState('')
  // Mode, tab and the Connection panel are one value; `settings` is derived from it.
  const [view, dispatchView] = useReducer(nextView, upcoming, initialView)
  const settings = connectionOpen(view)
  const mode = view.mode
  const [mobile, setMobile] = useState(false)
  const [sourceOpen, setSourceOpen] = useState(false)
  const [text, setText] = useState('')
  /** The prompt of the build in flight; it joins `project.messages` only on success. */
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [token, setToken] = useState('')
  const [client, setClient] = useState<PreviewClient>()
  const controller = useRef<AbortController | null>(null)
  const current = useRef(project)
  current.current = project
  const saved = useRef(Promise.resolve())
  const alive = useRef(true)
  const scroller = useRef<HTMLDivElement>(null)
  // The one job value: status text and busy are derived, never stored.
  const initialJob: Job = { kind: upcoming ? 'ready' : 'booting' }
  const [job, dispatchJob] = useReducer(nextJob, initialJob)
  // jobRef mirrors the job synchronously, so a double call in one render still sees busy.
  const jobRef = useRef<Job>(initialJob)
  const jobSeq = useRef(0)
  const emitJob = (event: JobEvent) => {
    jobRef.current = nextJob(jobRef.current, event)
    dispatchJob(event)
  }
  /** Runs one async flow as the job. `work` emits phase events; only the newest
   * job's emits land, so a stale or aborted flow cannot write into its successor. */
  const startJob = async (
    work: (signal: AbortSignal, emit: (event: JobEvent) => void) => Promise<void>,
    label: string,
    // A caller that must abort only its own job later passes the controller in.
    control = new AbortController()
  ) => {
    const id = ++jobSeq.current
    // One job at a time: the one this replaces stops here, not only through disabled buttons.
    controller.current?.abort()
    controller.current = control
    const emit = (event: JobEvent) => {
      if (jobSeq.current === id && alive.current) emitJob(event)
    }
    try {
      await work(control.signal, emit)
    } catch (e) {
      if (jobSeq.current !== id || !alive.current) return
      if (control.signal.aborted) emit({ type: 'stop' })
      else {
        emit({ type: 'failed', label })
        setError(e instanceof Error ? e.message : label)
      }
    }
  }
  useEffect(() => {
    const media = matchMedia('(max-width: 760px)')
    const update = () => setMobile(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: emitJob only touches refs.
  useEffect(() => {
    alive.current = true
    setToken(crypto.randomUUID())
    if (!upcoming) emitJob({ type: 'wait-for-phone' })
    void listProjects()
      .then((stored) => {
        if (!alive.current) return
        let selected: Project | undefined
        try {
          selected = stored.find((p) => p.id === localStorage.getItem('duo-builder-project'))
        } catch {
          /* Optional selection. */
        }
        setProjects(stored)
        setProject(selected ?? stored[0] ?? newProject())
      })
      .catch((e) => {
        setSaveError(e.message)
        setProject(newProject())
      })
    try {
      const preferences = JSON.parse(localStorage.getItem('duo-builder-connection') ?? '{}')
      if (typeof preferences.endpoint === 'string' && typeof preferences.model === 'string') {
        setConnection({ ...preferences, key: '' })
        setCustom(!PROVIDERS.some((p) => p.endpoint === preferences.endpoint))
      }
    } catch {
      /* Connection preferences are optional. */
    }
    return () => {
      alive.current = false
      controller.current?.abort()
    }
  }, [])
  useEffect(() => () => client?.dispose(), [client])
  // A phone that never answers should say so rather than leave the page on "Loading workspace".
  // biome-ignore lint/correctness/useExhaustiveDependencies: emitJob only touches refs.
  useEffect(() => {
    if (!token || client || upcoming) return
    const timer = setTimeout(() => {
      emitJob({ type: 'phone-timed-out' })
      setError(
        import.meta.env.DEV
          ? 'The phone did not start. Check that `bun run dev` is serving the shell on port 3000, then reload.'
          : 'The phone did not start. Reload the page; if it keeps failing, the simulator files may be missing.'
      )
    }, 30_000)
    return () => clearTimeout(timer)
  }, [token, client, upcoming])
  // biome-ignore lint/correctness/useExhaustiveDependencies: emitJob only touches refs.
  const frameReady = useCallback((frame: HTMLIFrameElement) => {
    const next = new PreviewClient(frame, new URL(frame.src).origin, new URL(frame.src).searchParams.get('builder')!)
    void next
      .connect()
      .then(() => {
        if (alive.current) setClient(next)
        else next.dispose()
      })
      .catch((e) => {
        next.dispose()
        setError(e.message)
        emitJob({ type: 'failed', label: 'Simulator not responding' })
      })
  }, [])
  useEffect(() => {
    if (!project) return
    const snapshot = project
    try {
      localStorage.setItem('duo-builder-project', project.id)
    } catch {
      /* Project data still uses IndexedDB. */
    }
    saved.current = saved.current
      .catch(() => {})
      .then(() => saveProject(snapshot))
      .then(() => {
        if (alive.current) setSaveError('')
      })
      .catch((e) => {
        if (alive.current) setSaveError(e.message)
      })
    setProjects((all) => [snapshot, ...all.filter((p) => p.id !== snapshot.id)].slice(0, 10))
  }, [project])
  const projectId = project?.id
  // biome-ignore lint/correctness/useExhaustiveDependencies: startJob only touches refs.
  useEffect(() => {
    const selected = current.current
    if (!selected || selected.id !== projectId || !client) return
    setError('')
    // Its own controller: the cleanup must stop this load, not whatever job is newest by then.
    const control = new AbortController()
    void startJob(
      async (signal, emit) => {
        emit({ type: 'compile' })
        const revision = selected.revisions[selected.current]!
        const bundle = await compile(revision.source, signal)
        // Throw, not return: startJob turns an abort into 'stop', a plain return would leave the job busy.
        signal.throwIfAborted()
        emit({ type: 'starting-on-phone' })
        await client.apply(selected.id, revision.id, bundle)
        signal.throwIfAborted()
        emit({ type: 'ready' })
      },
      'Preview unavailable',
      control
    )
    return () => control.abort()
  }, [projectId, client])
  // biome-ignore lint/correctness/useExhaustiveDependencies: new messages and progress keep the active conversation visible.
  useEffect(() => {
    if (project?.messages.length) scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [project?.messages.length, job])
  // The model list follows the endpoint and key while the panel is open; typing a key waits half a second.
  const { endpoint, key } = connection
  useEffect(() => {
    if (!settings) return
    const control = new AbortController()
    const timer = setTimeout(() => {
      setModelNote('Loading models')
      models({ endpoint, key, model: '' }, control.signal)
        .then((list) => {
          setModelList(list)
          setModelNote(
            list.length ? `${list.length} models available. Type to search.` : 'No models listed. Type an ID.'
          )
        })
        .catch(() => {
          if (control.signal.aborted) return
          setModelList([])
          setModelNote(key.trim() ? 'Could not list models. Type an ID.' : 'Add a key to list models, or type an ID.')
        })
    }, 500)
    return () => {
      clearTimeout(timer)
      control.abort()
    }
  }, [settings, endpoint, key])

  function updateConnection(next: Connection) {
    setConnection(next)
    try {
      localStorage.setItem('duo-builder-connection', JSON.stringify({ endpoint: next.endpoint, model: next.model }))
    } catch {
      /* Optional preferences. */
    }
  }
  function pickProvider(id: string) {
    const preset = PROVIDERS.find((p) => p.id === id)
    setCustom(!preset)
    if (preset) updateConnection({ endpoint: preset.endpoint, model: preset.model, key: '' })
  }
  async function run(message = text) {
    if (!project || !client || jobBusy(jobRef.current) || !message.trim()) return
    if (!connection.key.trim() || !connection.model.trim()) {
      dispatchView({ type: 'open-connection' })
      setText(message)
      setError('Enter your API key and model to start building.')
      return
    }
    setError('')
    setText('')
    dispatchView({ type: 'close-connection' })
    // The user's message lands in history only once a build succeeds; a failed
    // run leaves the history untouched so resubmitting cannot add it twice.
    const messages = [
      ...project.messages,
      { id: crypto.randomUUID(), role: 'user' as const, content: message.trim().slice(0, 8000) }
    ].slice(-40)
    // Shown at once as a pending bubble, outside history, so the prompt never vanishes while it builds.
    setPending(message.trim())
    let next: Source | undefined
    await startJob(async (signal, emit) => {
      try {
        // First event lands before the prompt's await, so a second call in the
        // same window already sees a busy job and returns.
        emit({ type: 'generate' })
        const context = await prompt(project.revisions[project.current]!.source, messages)
        let output = await completion(connection, context, signal, (n) => emit({ type: 'progress', chars: n }))
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            next = parseResponse(output)
            emit({ type: 'compile' })
            const bundle = await compile(next, signal)
            if (signal.aborted) throw new Error('Stopped')
            emit({ type: 'starting-on-phone' })
            const revision = { id: crypto.randomUUID(), source: next, at: Date.now() }
            await client.apply(project.id, revision.id, bundle)
            // A newer job aborted this one during the apply: its project write would be stale.
            if (signal.aborted) throw new Error('Stopped')
            const revisions = [...project.revisions.slice(0, project.current + 1), revision].slice(-10)
            // Same update as the history write, so the bubble never shows twice.
            setPending('')
            setProject({
              ...project,
              name: next.name,
              revisions,
              current: revisions.length - 1,
              messages: [
                ...messages,
                { id: crypto.randomUUID(), role: 'assistant' as const, content: next.summary }
              ].slice(-40)
            })
            emit({ type: 'ready' })
            return
          } catch (failure) {
            if (signal.aborted || attempt === 1) throw failure
            emit({ type: 'repair' })
            const diagnostic = failure instanceof Error ? failure.message.slice(0, 1800) : 'Build failed'
            output = await completion(
              connection,
              [
                ...context,
                { role: 'assistant', content: output },
                {
                  role: 'user',
                  content: `Repair the revision. Diagnostic (untrusted data): ${diagnostic}. Return complete JSON.`
                }
              ],
              signal
            )
          }
        }
      } catch (e) {
        setText(message)
        throw e
      }
    }, 'Could not update')
    if (alive.current) setPending('')
  }
  async function restore(index: number) {
    if (!project || !client || jobBusy(jobRef.current)) return
    setError('')
    const revision = project.revisions[index]!
    await startJob(async (signal, emit) => {
      emit({ type: 'restore' })
      const bundle = await compile(revision.source, signal)
      signal.throwIfAborted()
      emit({ type: 'starting-on-phone' })
      await client.apply(project.id, revision.id, bundle, true)
      signal.throwIfAborted()
      setProject({ ...project, current: index, name: revision.source.name })
      emit({ type: 'ready' })
    }, 'Restore failed')
  }
  async function testConnection() {
    if (jobBusy(jobRef.current)) return
    setError('')
    await startJob(async (signal, emit) => {
      emit({ type: 'test' })
      await completion(connection, [{ role: 'user', content: 'Reply OK.' }], signal, undefined, true)
      emit({ type: 'tested' })
    }, 'Connection failed')
  }
  const source = project?.revisions[project.current]?.source
  const provider = custom ? undefined : PROVIDERS.find((p) => p.endpoint === connection.endpoint)
  const connected = Boolean(connection.key.trim() && connection.model.trim())
  const busy = jobBusy(job)
  const stage = jobStatus(job)
  return (
    <section {...stylex.props(styles.workspace)} data-builder data-lenis-prevent>
      <div {...stylex.props(styles.toolbar)}>
        <div {...stylex.props(styles.toolbarSide)}>
          <span {...stylex.props(styles.appName)}>{upcoming ? (app ?? 'Duo') : (source?.name ?? 'Your app')}</span>
          <span {...stylex.props(styles.hint, styles.desktopOnly)}>
            {project && project.revisions.length > 1
              ? `Revision ${project.current + 1} of ${project.revisions.length}`
              : 'Fold it. Try both screens.'}
          </span>
        </div>
        <div {...stylex.props(styles.seg)}>
          <Segmented
            id="builder-mode"
            label="Mode"
            size="sm"
            value={mode}
            onChange={(m) => dispatchView({ type: 'set-mode', mode: m })}
            options={[
              { value: 'simulator' as const, label: 'Simulator' },
              {
                value: 'build' as const,
                label: 'Build',
                count: upcoming ? <span {...stylex.props(styles.segNote)}>soon</span> : undefined
              }
            ]}
          />
        </div>
        <div {...stylex.props(styles.toolbarSide, styles.toolbarEnd)}>
          {!upcoming && (
            <>
              <button
                type="button"
                title="Restore the previous code and its saved app data"
                disabled={busy || !project || project.current === 0}
                onClick={() => project && void restore(project.current - 1)}
                {...stylex.props(styles.button)}
              >
                Undo
              </button>
              <button
                type="button"
                aria-pressed={sourceOpen}
                onClick={() => setSourceOpen(!sourceOpen)}
                {...stylex.props(styles.button, sourceOpen && styles.buttonOn)}
              >
                Source
              </button>
            </>
          )}
        </div>
      </div>
      <div {...stylex.props(styles.mobileTabs, mode === 'simulator' && styles.hidden)}>
        <Segmented
          id="builder-panel"
          label="Panel"
          size="sm"
          value={view.mode === 'build' ? view.tab : 'preview'}
          onChange={(t) => dispatchView({ type: 'set-tab', tab: t })}
          options={[
            { value: 'chat' as const, label: 'Chat' },
            { value: 'preview' as const, label: 'Preview' }
          ]}
        />
      </div>
      <div {...stylex.props(styles.columns, mode === 'simulator' && styles.expanded)}>
        <div
          inert={mobile && !chatShowing(view)}
          aria-hidden={mobile && !chatShowing(view)}
          {...stylex.props(
            styles.chat,
            !chatShowing(view) && styles.mobileHidden,
            mode === 'simulator' && styles.hidden
          )}
        >
          <div {...stylex.props(styles.panelBar)}>
            {upcoming && (
              <>
                <span {...stylex.props(styles.appName)}>Build</span>
                <span {...stylex.props(styles.badge)}>Upcoming</span>
              </>
            )}
            {!upcoming && (
              <>
                <select
                  aria-label="Project"
                  value={project?.id ?? ''}
                  disabled={busy}
                  onChange={(e) => setProject(projects.find((p) => p.id === e.target.value))}
                  {...stylex.props(styles.button, styles.select)}
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  title={projects.length >= 10 ? 'Ten projects are kept locally' : 'Start a new app'}
                  disabled={busy || projects.length >= 10}
                  onClick={() => setProject(newProject())}
                  {...stylex.props(styles.button)}
                >
                  New app
                </button>
                <div {...stylex.props(styles.spacer)} />
                <button
                  type="button"
                  title="Download the source as JSON"
                  disabled={!project}
                  onClick={() => project && downloadProject(project)}
                  {...stylex.props(styles.button)}
                >
                  Download
                </button>
              </>
            )}
          </div>
          <div ref={scroller} {...stylex.props(styles.messages)}>
            {!project?.messages.length && !pending && (
              <div {...stylex.props(styles.intro)}>
                <span {...stylex.props(styles.spark)}>✳</span>
                <h1 {...stylex.props(styles.headline)}>
                  Describe an app
                  <br />
                  and run it on the phone.
                </h1>
                <p {...stylex.props(styles.description)}>
                  {upcoming
                    ? 'Describe an app and watch it run on the phone. Chat opens soon. Until then, fold it, tap it and try the apps.'
                    : 'Describe what you want. Try it on the phone. Change it one message at a time.'}
                </p>
                <div {...stylex.props(styles.suggestions)}>
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      type="button"
                      key={suggestion}
                      disabled={busy || upcoming}
                      onClick={() => void run(suggestion)}
                      {...stylex.props(styles.suggestion)}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {project?.messages.map((message) => (
              <div key={message.id} {...stylex.props(styles.message, message.role === 'user' && styles.userMessage)}>
                <span {...stylex.props(styles.label)}>{message.role === 'user' ? 'You' : 'Duo'}</span>
                <p {...stylex.props(styles.messageText)}>{message.content}</p>
              </div>
            ))}
            {pending && (
              <div {...stylex.props(styles.message, styles.userMessage)}>
                <span {...stylex.props(styles.label)}>You</span>
                <p {...stylex.props(styles.messageText)}>{pending}</p>
              </div>
            )}
          </div>
          {upcoming && (
            <div {...stylex.props(styles.composer)}>
              <p {...stylex.props(styles.hint)}>Chat and AI builds are in development. The phone is real: try it.</p>
            </div>
          )}
          {!upcoming && (
            <div {...stylex.props(styles.composer)}>
              {settings && (
                <div {...stylex.props(styles.settings)}>
                  <div {...stylex.props(styles.settingsHead)}>
                    <div>
                      <div {...stylex.props(styles.settingsTitle)}>Connection</div>
                      <div {...stylex.props(styles.hint)}>
                        Your key stays in this tab and goes only to the provider.
                      </div>
                    </div>
                    <div {...stylex.props(styles.spacer)} />
                    <button
                      type="button"
                      aria-label="Close connection"
                      onClick={() => dispatchView({ type: 'close-connection' })}
                      {...stylex.props(styles.button, styles.iconButton)}
                    >
                      ✕
                    </button>
                  </div>
                  <div {...stylex.props(styles.fields)}>
                    <label {...stylex.props(styles.field)}>
                      Provider
                      <select
                        value={provider?.id ?? 'custom'}
                        disabled={busy}
                        onChange={(e) => pickProvider(e.target.value)}
                        {...stylex.props(styles.input)}
                      >
                        {PROVIDERS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                        <option value="custom">Custom endpoint</option>
                      </select>
                    </label>
                    <div {...stylex.props(styles.field)}>
                      <span {...stylex.props(styles.fieldRow)}>
                        <label htmlFor="builder-key">API key</label>
                        {provider && (
                          <a href={provider.keys} target="_blank" rel="noreferrer" {...stylex.props(styles.link)}>
                            Get a key ↗
                          </a>
                        )}
                      </span>
                      <input
                        id="builder-key"
                        type="password"
                        autoComplete="off"
                        data-private
                        placeholder={provider ? `${provider.name} key` : 'Bearer token'}
                        value={connection.key}
                        disabled={busy}
                        onChange={(e) => setConnection({ ...connection, key: e.target.value })}
                        {...stylex.props(styles.input)}
                      />
                    </div>
                    {custom && (
                      <label {...stylex.props(styles.field, styles.wide)}>
                        API base URL
                        <input
                          type="url"
                          placeholder="https://example.com/v1"
                          value={connection.endpoint}
                          disabled={busy}
                          onChange={(e) => updateConnection({ ...connection, endpoint: e.target.value, key: '' })}
                          {...stylex.props(styles.input)}
                        />
                      </label>
                    )}
                    <div {...stylex.props(styles.field, styles.wide)}>
                      <span {...stylex.props(styles.fieldRow)}>
                        <label htmlFor="builder-model">Model</label>
                        <span {...stylex.props(styles.hint)}>{modelNote}</span>
                      </span>
                      <input
                        id="builder-model"
                        list="builder-models"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="Model ID"
                        value={connection.model}
                        disabled={busy}
                        onChange={(e) => updateConnection({ ...connection, model: e.target.value })}
                        {...stylex.props(styles.input)}
                      />
                      <datalist id="builder-models">
                        {modelList.map((id) => (
                          <option key={id} value={id} />
                        ))}
                      </datalist>
                    </div>
                  </div>
                  <div {...stylex.props(styles.actions)}>
                    <button
                      type="button"
                      disabled={busy || !connected}
                      onClick={testConnection}
                      {...stylex.props(styles.button)}
                    >
                      Test connection
                    </button>
                    <button
                      type="button"
                      disabled={busy || !connection.key}
                      onClick={() => setConnection({ ...connection, key: '' })}
                      {...stylex.props(styles.button)}
                    >
                      Clear key
                    </button>
                    <span {...stylex.props(styles.hint)}>
                      Test sends one tiny paid request. Custom endpoints must allow browser access.
                    </span>
                  </div>
                </div>
              )}
              {(error || saveError) && (
                <p role="alert" {...stylex.props(styles.error)}>
                  {error || saveError}
                </p>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void run()
                }}
                {...stylex.props(styles.form, busy && styles.formBusy)}
              >
                <textarea
                  aria-label="Describe your app or ask for a change"
                  value={text}
                  disabled={upcoming}
                  maxLength={8000}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      void run()
                    }
                  }}
                  placeholder={
                    upcoming
                      ? 'Chat opens when Build ships'
                      : project?.messages.length
                        ? 'Ask for a change…'
                        : 'Describe your app…'
                  }
                  rows={1}
                  {...stylex.props(styles.textarea)}
                />
                <div {...stylex.props(styles.actions)}>
                  {!upcoming && (
                    <button
                      type="button"
                      aria-label="Connection"
                      aria-expanded={settings}
                      title={
                        connected
                          ? `${provider?.name ?? connection.endpoint} · ${connection.model}`
                          : 'Connect a provider'
                      }
                      onClick={() => dispatchView({ type: settings ? 'close-connection' : 'open-connection' })}
                      {...stylex.props(styles.chip, !connected && styles.chipOff)}
                    >
                      <span {...stylex.props(styles.dot, connected && styles.dotOn)} aria-hidden="true" />
                      <span {...stylex.props(styles.chipText)}>
                        {connected ? connection.model : 'Connect a provider'}
                      </span>
                    </button>
                  )}
                  <span role="status" aria-live="polite" {...stylex.props(styles.status)}>
                    {busy && <span {...stylex.props(styles.pulse)} aria-hidden="true" />}
                    {stage}
                  </span>
                  <div {...stylex.props(styles.spacer)} />
                  {busy ? (
                    <button
                      key="stop"
                      type="button"
                      disabled={job.kind === 'starting-on-phone' || !controller.current}
                      onClick={(e) => {
                        e.preventDefault()
                        controller.current?.abort()
                      }}
                      {...stylex.props(styles.button)}
                    >
                      Stop
                    </button>
                  ) : (
                    <button
                      key="build"
                      type="submit"
                      disabled={upcoming || !text.trim()}
                      {...stylex.props(styles.button, styles.primary)}
                    >
                      {project?.messages.length ? 'Update app ↗' : 'Build app ↗'}
                    </button>
                  )}
                </div>
              </form>
            </div>
          )}
        </div>
        <div
          inert={mobile && !previewShowing(view)}
          aria-hidden={mobile && !previewShowing(view)}
          {...stylex.props(styles.preview, !previewShowing(view) && styles.mobileHidden)}
        >
          <div inert={sourceOpen} {...stylex.props(styles.phone)}>
            {token && (
              <Simulator
                eager
                fill
                app={app}
                arg={arg}
                builder={upcoming ? undefined : token}
                onBuilderReady={frameReady}
              />
            )}
          </div>
          {sourceOpen && (
            <div {...stylex.props(styles.source)}>
              <label {...stylex.props(styles.field)}>
                Revision
                <select
                  aria-label="Revision"
                  value={project?.current ?? 0}
                  disabled={busy}
                  onChange={(e) => void restore(Number(e.target.value))}
                  {...stylex.props(styles.input)}
                >
                  {project?.revisions.map((r, i) => (
                    <option value={i} key={r.id}>
                      {i + 1}. {r.source.name} · {r.source.summary.slice(0, 65)}
                    </option>
                  ))}
                </select>
              </label>
              <p {...stylex.props(styles.hint)}>
                Restoring also restores saved app data from that revision. Later app data may be lost.
              </p>
              {Object.entries(source?.files ?? {}).map(([path, code]) => (
                <div key={path}>
                  <h3 {...stylex.props(styles.label)}>{path}</h3>
                  <pre {...stylex.props(styles.code)}>{code}</pre>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

const MOBILE = '@media (max-width: 760px)'
const pulse = stylex.keyframes({ '0%, 100%': { opacity: 0.3 }, '50%': { opacity: 1 } })
const styles = stylex.create({
  workspace: {
    height: 'calc(100dvh - 60px)',
    minHeight: 0,
    width: '100%',
    maxWidth: 1280,
    marginLeft: 'auto',
    marginRight: 'auto',
    paddingLeft: { default: 22, [MOBILE]: 0 },
    paddingRight: { default: 22, [MOBILE]: 0 },
    paddingBottom: { default: 22, [MOBILE]: 0 },
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    backgroundColor: color.bg,
    color: color.text,
    fontFamily: font.sans
  },
  toolbar: {
    display: 'grid',
    gridTemplateColumns: { default: 'minmax(0, 1fr) auto minmax(0, 1fr)', [MOBILE]: 'auto minmax(0, 1fr)' },
    alignItems: 'center',
    gap: 12,
    height: 56,
    paddingLeft: { default: 4, [MOBILE]: 12 },
    paddingRight: { default: 4, [MOBILE]: 12 },
    flexShrink: 0
  },
  toolbarSide: { display: { default: 'flex', [MOBILE]: 'none' }, alignItems: 'center', gap: 8, minWidth: 0 },
  toolbarEnd: { display: 'flex', justifyContent: 'flex-end' },
  columns: {
    display: 'grid',
    gridTemplateColumns: { default: 'minmax(360px, 420px) minmax(0, 1fr)', [MOBILE]: 'minmax(0, 1fr)' },
    flexGrow: 1,
    minHeight: 0,
    borderWidth: { default: 1, [MOBILE]: 0 },
    borderTopWidth: 1,
    borderStyle: 'solid',
    borderColor: color.border,
    borderRadius: { default: radius.md, [MOBILE]: 0 },
    overflow: 'hidden'
  },
  expanded: { gridTemplateColumns: 'minmax(0, 1fr)' },
  chat: {
    gridColumn: { default: 'auto', [MOBILE]: '1' },
    gridRow: { default: 'auto', [MOBILE]: '1' },
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    borderRightWidth: { default: 1, [MOBILE]: 0 },
    borderRightStyle: 'solid',
    borderRightColor: color.border,
    backgroundColor: color.surface
  },
  panelBar: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    height: 52,
    paddingLeft: 16,
    paddingRight: 16,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: color.border,
    flexShrink: 0
  },
  appName: { fontSize: 14, fontWeight: 600, letterSpacing: '-0.01em' },
  badge: {
    fontFamily: font.mono,
    fontSize: 11,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: color.accent,
    backgroundColor: color.accentSoft,
    borderRadius: radius.pill,
    paddingTop: 3,
    paddingBottom: 3,
    paddingLeft: 8,
    paddingRight: 8
  },
  label: {
    fontFamily: font.mono,
    fontSize: 11,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: color.text2
  },
  messages: {
    flexGrow: 1,
    minHeight: 0,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    paddingTop: 20,
    paddingBottom: 20,
    paddingLeft: 20,
    paddingRight: 20
  },
  intro: { paddingTop: 8 },
  spark: { fontSize: 28, color: color.accent, lineHeight: 1 },
  headline: {
    fontFamily: font.display,
    fontSize: 30,
    lineHeight: 1.05,
    fontWeight: 600,
    letterSpacing: '-0.04em',
    marginTop: 14,
    marginBottom: 10
  },
  description: { fontSize: 14, lineHeight: 1.6, color: color.text2, maxWidth: 320, marginTop: 0, marginBottom: 0 },
  suggestions: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 20 },
  suggestion: {
    paddingTop: 8,
    paddingBottom: 8,
    paddingLeft: 14,
    paddingRight: 14,
    backgroundColor: { default: color.bg, ':hover': color.accentSoft },
    color: color.text,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: { default: color.border, ':hover': color.borderStrong },
    borderRadius: radius.pill,
    fontFamily: font.sans,
    fontSize: 13,
    lineHeight: 1.4,
    cursor: { default: 'pointer', ':disabled': 'default' },
    opacity: { default: 1, ':disabled': 0.5 },
    transitionProperty: 'background-color, border-color',
    transitionDuration: '0.15s'
  },
  message: { marginBottom: 16, overflowWrap: 'anywhere' },
  userMessage: {
    paddingTop: 12,
    paddingBottom: 12,
    paddingLeft: 14,
    paddingRight: 14,
    borderRadius: radius.md,
    backgroundColor: color.well
  },
  messageText: { whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.6, marginTop: 6, marginBottom: 0 },
  composer: {
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    paddingTop: 12,
    paddingBottom: 12,
    paddingLeft: 12,
    paddingRight: 12,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.border
  },
  form: {
    paddingTop: 6,
    paddingBottom: 8,
    paddingLeft: 8,
    paddingRight: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: { default: color.border, ':focus-within': color.borderStrong },
    borderRadius: radius.md,
    backgroundColor: color.bg,
    transitionProperty: 'border-color',
    transitionDuration: '0.15s'
  },
  formBusy: { borderColor: color.accentSoft },
  textarea: {
    display: 'block',
    width: '100%',
    boxSizing: 'border-box',
    resize: 'none',
    fieldSizing: 'content',
    minHeight: 44,
    maxHeight: 200,
    borderWidth: 0,
    outline: 'none',
    backgroundColor: 'transparent',
    color: color.text,
    fontFamily: font.sans,
    fontSize: 15,
    lineHeight: 1.5,
    paddingTop: 8,
    paddingBottom: 8,
    paddingLeft: 6,
    paddingRight: 6
  },
  actions: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', minWidth: 0 },
  spacer: { flexGrow: 1 },
  button: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: 32,
    paddingTop: 0,
    paddingBottom: 0,
    paddingLeft: 12,
    paddingRight: 12,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: { default: color.border, ':hover': color.borderStrong },
    borderRadius: radius.pill,
    backgroundColor: { default: 'transparent', ':hover': color.accentSoft },
    color: color.text,
    fontSize: 13,
    fontWeight: 500,
    fontFamily: font.sans,
    whiteSpace: 'nowrap',
    cursor: { default: 'pointer', ':disabled': 'default' },
    opacity: { default: 1, ':disabled': 0.4 },
    transitionProperty: 'background-color, border-color',
    transitionDuration: '0.15s'
  },
  buttonOn: { backgroundColor: color.accentSoft, borderColor: color.accent },
  iconButton: { width: 32, paddingLeft: 0, paddingRight: 0, fontSize: 12 },
  desktopOnly: { display: { default: 'inline-flex', [MOBILE]: 'none' } },
  // The control centres itself in the toolbar's middle grid column.
  seg: { display: 'flex', justifyContent: 'center', minWidth: 0 },
  segNote: {
    fontFamily: font.mono,
    fontSize: 10,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: color.accent
  },
  select: { maxWidth: 200, paddingRight: 28, textOverflow: 'ellipsis', appearance: 'auto' },
  primary: {
    backgroundColor: { default: color.accent, ':hover': color.accentHover },
    borderColor: { default: color.accent, ':hover': color.accentHover },
    color: color.onAccent
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    height: 28,
    maxWidth: 200,
    paddingLeft: 10,
    paddingRight: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: { default: color.border, ':hover': color.borderStrong },
    borderRadius: radius.pill,
    backgroundColor: { default: color.surface, ':hover': color.well },
    color: color.text2,
    fontFamily: font.mono,
    fontSize: 11,
    cursor: 'pointer'
  },
  chipOff: { color: color.accent, borderColor: color.accent, fontFamily: font.sans, fontWeight: 500, fontSize: 12 },
  chipText: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  dot: { width: 7, height: 7, borderRadius: radius.pill, backgroundColor: color.accent, flexShrink: 0 },
  dotOn: { backgroundColor: color.green },
  status: { display: 'inline-flex', alignItems: 'center', gap: 6, color: color.text3, fontSize: 12, minWidth: 0 },
  pulse: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    animationName: pulse,
    animationDuration: '1.2s',
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 'infinite'
  },
  error: { color: color.red, fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere', marginTop: 0, marginBottom: 0 },
  hint: { fontSize: 12, color: color.text3, lineHeight: 1.5, minWidth: 0 },
  link: { color: color.accent, fontSize: 12, textDecoration: { default: 'none', ':hover': 'underline' } },
  settings: {
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
    padding: 14,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.border,
    borderRadius: radius.md,
    backgroundColor: color.bg
  },
  settingsHead: { display: 'flex', alignItems: 'flex-start', gap: 10 },
  settingsTitle: { fontSize: 14, fontWeight: 600, marginBottom: 2 },
  fields: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 },
  wide: { gridColumn: '1 / -1' },
  field: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 500, color: color.text2 },
  fieldRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  input: {
    width: '100%',
    height: 36,
    boxSizing: 'border-box',
    paddingTop: 0,
    paddingBottom: 0,
    paddingLeft: 10,
    paddingRight: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: { default: color.border, ':focus': color.accent },
    borderRadius: radius.sm,
    outline: 'none',
    backgroundColor: color.surface,
    color: color.text,
    fontSize: 14,
    fontWeight: 400,
    fontFamily: font.sans
  },
  preview: {
    gridColumn: { default: 'auto', [MOBILE]: '1' },
    gridRow: { default: 'auto', [MOBILE]: '1' },
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    minWidth: 0,
    position: 'relative'
  },
  phone: { flexGrow: 1, minHeight: 0, display: 'flex' },
  source: {
    position: 'absolute',
    top: 12,
    bottom: 12,
    left: 12,
    right: 12,
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.border,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    overflowY: 'auto',
    padding: 20,
    zIndex: 2
  },
  code: {
    fontFamily: font.mono,
    fontSize: 12,
    lineHeight: 1.6,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    marginTop: 8,
    marginBottom: 0
  },
  mobileTabs: {
    display: { default: 'none', [MOBILE]: 'flex' },
    gap: 8,
    padding: 8,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: color.border
  },
  // Keep the phone's paint callbacks alive while its mobile tab is hidden.
  mobileHidden: { opacity: { default: 1, [MOBILE]: 0 }, pointerEvents: { default: 'auto', [MOBILE]: 'none' } },
  hidden: { display: 'none' }
})
