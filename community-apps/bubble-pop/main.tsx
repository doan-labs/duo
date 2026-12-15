import { os } from '@doan-labs/duo-sdk'
import { colors, fonts, radius, space, typeScale, weight } from '@doan-labs/duo-uikit/tokens.stylex.ts'
import * as stylex from '@stylexjs/stylex'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

type Lang = 'en' | 'ru' | 'fi' | 'es'
const LANGS: Lang[] = ['en', 'ru', 'fi', 'es']

const TRANSLATIONS: Record<
  Lang,
  {
    score: string
    best: string
    subtitle: string
    won: string
    lost: string
    finalScore: string
    playAgain: string
    swap: string
    restart: string
  }
> = {
  en: {
    score: 'SCORE',
    best: 'BEST',
    subtitle: 'Pop 4+ in a row',
    won: 'Board Cleared!',
    lost: 'Bubbles Reached Bottom',
    finalScore: 'Score',
    playAgain: 'Play Again',
    swap: 'Swap',
    restart: 'Restart'
  },
  ru: {
    score: 'ОЧКИ',
    best: 'РЕКОРД',
    subtitle: 'Лопай от 4 в ряд',
    won: 'Поле очищено!',
    lost: 'Пузыри дошли до края',
    finalScore: 'Счёт',
    playAgain: 'Сыграть снова',
    swap: 'Поменять',
    restart: 'Заново'
  },
  fi: {
    score: 'PISTEET',
    best: 'ENNÄTYS',
    subtitle: 'Poksauta 4+ samaa',
    won: 'Kenttä tyhjä!',
    lost: 'Kuplat osuivat rajaan',
    finalScore: 'Pisteet',
    playAgain: 'Pelaa uudelleen',
    swap: 'Vaihda',
    restart: 'Alusta'
  },
  es: {
    score: 'PUNTOS',
    best: 'RÉCORD',
    subtitle: 'Explota 4+ iguales',
    won: '¡Tablero limpio!',
    lost: 'Las burbujas llegaron al borde',
    finalScore: 'Puntuación',
    playAgain: 'Jugar de nuevo',
    swap: 'Cambiar',
    restart: 'Reiniciar'
  }
}

const COLS = 9
const ROWS = 13
const INITIAL_ROWS = 5
const BUBBLE_RADIUS = 19
const BOARD_W = COLS * BUBBLE_RADIUS * 2 + BUBBLE_RADIUS
const BOARD_H = 580
const SHOOTER_X = BOARD_W / 2
const SHOOTER_Y = BOARD_H - 36
const SHOT_SPEED = 14

type BubbleColor = 'red' | 'blue' | 'green' | 'yellow' | 'purple'
const PALETTE: BubbleColor[] = ['red', 'blue', 'green', 'yellow', 'purple']

const TOKEN_VARS: Record<BubbleColor | 'white' | 'danger', string> = {
  red: colors.redDark,
  blue: colors.blueDark,
  green: colors.greenDark,
  yellow: colors.yellowDark,
  purple: colors.purpleDark,
  white: colors.white,
  danger: colors.redDark
}

function resolveTokenColor(el: HTMLElement, tokenVar: string): string {
  const match = tokenVar.match(/var\((--[^)]+)\)/)
  const varName = match?.[1]
  if (!varName) return tokenVar
  return getComputedStyle(el).getPropertyValue(varName).trim()
}

type Cell = BubbleColor | null

function randomColor(grid?: Cell[][]): BubbleColor {
  if (grid) {
    const present = new Set<BubbleColor>()
    for (const row of grid) {
      for (const cell of row) {
        if (cell) present.add(cell)
      }
    }
    if (present.size > 0) {
      const list = Array.from(present)
      return list[Math.floor(Math.random() * list.length)] ?? 'red'
    }
  }
  return PALETTE[Math.floor(Math.random() * PALETTE.length)] ?? 'red'
}

function createInitialGrid(): Cell[][] {
  return Array.from({ length: ROWS }, (_, r) =>
    Array.from({ length: COLS }, (_, c) => {
      if (r >= INITIAL_ROWS) return null
      if (r % 2 === 1 && c === COLS - 1) return null
      return randomColor()
    })
  )
}

function getCellCenter(r: number, c: number) {
  const offset = r % 2 === 1 ? BUBBLE_RADIUS : 0
  const x = BUBBLE_RADIUS + c * BUBBLE_RADIUS * 2 + offset
  const y = BUBBLE_RADIUS + r * (BUBBLE_RADIUS * 1.73)
  return { x, y }
}

function getNeighbors(r: number, c: number): [number, number][] {
  const isOdd = r % 2 === 1
  const dirs: [number, number][] = isOdd
    ? [
        [-1, 0],
        [-1, 1],
        [0, -1],
        [0, 1],
        [1, 0],
        [1, 1]
      ]
    : [
        [-1, -1],
        [-1, 0],
        [0, -1],
        [0, 1],
        [1, -1],
        [1, 0]
      ]

  return dirs
    .map(([dr, dc]): [number, number] => [r + dr, c + dc])
    .filter(([nr, nc]) => {
      if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) return false
      if (nr % 2 === 1 && nc === COLS - 1) return false
      return true
    })
}

function findCluster(grid: Cell[][], startR: number, startC: number): [number, number][] {
  const target = grid[startR]?.[startC] ?? null
  if (!target) return []

  const visited = new Set<string>()
  const queue: [number, number][] = [[startR, startC]]
  const cluster: [number, number][] = []

  while (queue.length > 0) {
    const [r, c] = queue.shift()!
    const key = `${r},${c}`
    if (visited.has(key)) continue
    visited.add(key)

    if (grid[r]?.[c] === target) {
      cluster.push([r, c])
      for (const [nr, nc] of getNeighbors(r, c)) {
        if (!visited.has(`${nr},${nc}`)) queue.push([nr, nc])
      }
    }
  }
  return cluster
}

function dropFloating(grid: Cell[][]): number {
  const connected = new Set<string>()
  const queue: [number, number][] = []

  for (let c = 0; c < COLS; c++) {
    if (grid[0]?.[c]) {
      queue.push([0, c])
      connected.add(`0,${c}`)
    }
  }

  while (queue.length > 0) {
    const [r, c] = queue.shift()!
    for (const [nr, nc] of getNeighbors(r, c)) {
      const key = `${nr},${nc}`
      if (grid[nr]?.[nc] && !connected.has(key)) {
        connected.add(key)
        queue.push([nr, nc])
      }
    }
  }

  let dropped = 0
  for (let r = 0; r < ROWS; r++) {
    const row = grid[r]
    if (!row) continue
    for (let c = 0; c < COLS; c++) {
      if (row[c] && !connected.has(`${r},${c}`)) {
        row[c] = null
        dropped++
      }
    }
  }
  return dropped
}
function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [lang, setLang] = useState<Lang>('en')
  const [score, setScore] = useState(0)
  const [bestScore, setBestScore] = useState(0)
  const [status, setStatus] = useState<'playing' | 'won' | 'lost'>('playing')

  const t = TRANSLATIONS[lang]

  const cycleLang = useCallback(() => {
    setLang((prev) => LANGS[(LANGS.indexOf(prev) + 1) % LANGS.length] ?? 'en')
  }, [])

  const stateRef = useRef({
    grid: createInitialGrid(),
    currentColor: randomColor(),
    nextColor: randomColor(),
    aimAngle: -Math.PI / 2,
    projectile: null as null | { x: number; y: number; vx: number; vy: number; color: BubbleColor },
    shotsUntilDrop: 6,
    status: 'playing' as 'playing' | 'won' | 'lost'
  })

  useEffect(() => {
    requestAnimationFrame(() => os.ready())
  }, [])

  const resetGame = useCallback(() => {
    const grid = createInitialGrid()
    stateRef.current = {
      grid,
      currentColor: randomColor(grid),
      nextColor: randomColor(grid),
      aimAngle: -Math.PI / 2,
      projectile: null,
      shotsUntilDrop: 6,
      status: 'playing'
    }
    setScore(0)
    setStatus('playing')
  }, [])

  const swapBubbles = useCallback(() => {
    const s = stateRef.current
    if (s.projectile || s.status !== 'playing') return
    const temp = s.currentColor
    s.currentColor = s.nextColor
    s.nextColor = temp
  }, [])

  const updateAim = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const scaleX = BOARD_W / rect.width
    const scaleY = BOARD_H / rect.height
    const x = (clientX - rect.left) * scaleX
    const y = (clientY - rect.top) * scaleY

    const dx = x - SHOOTER_X
    const dy = Math.min(-24, y - SHOOTER_Y)
    const angle = Math.atan2(dy, dx)
    stateRef.current.aimAngle = Math.max(-Math.PI + 0.22, Math.min(-0.22, angle))
  }, [])

  const shoot = useCallback(() => {
    const s = stateRef.current
    if (s.projectile || s.status !== 'playing') return
    s.projectile = {
      x: SHOOTER_X,
      y: SHOOTER_Y,
      vx: Math.cos(s.aimAngle) * SHOT_SPEED,
      vy: Math.sin(s.aimAngle) * SHOT_SPEED,
      color: s.currentColor
    }
    s.currentColor = s.nextColor
    s.nextColor = randomColor(s.grid)
  }, [])

  useEffect(() => {
    let rafId = 0

    const snapBubble = (px: number, py: number, color: BubbleColor) => {
      const s = stateRef.current
      let bestR = 0
      let bestC = 0
      let bestDist = Infinity

      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          if (r % 2 === 1 && c === COLS - 1) continue
          if (s.grid[r]?.[c] !== null) continue
          const { x, y } = getCellCenter(r, c)
          const d = Math.hypot(px - x, py - y)
          if (d < bestDist) {
            bestDist = d
            bestR = r
            bestC = c
          }
        }
      }

      const targetRow = s.grid[bestR]
      if (targetRow) targetRow[bestC] = color
      const cluster = findCluster(s.grid, bestR, bestC)
      let gained = 0

      if (cluster.length >= 4) {
        for (const [r, c] of cluster) {
          const row = s.grid[r]
          if (row) row[c] = null
        }
        const dropped = dropFloating(s.grid)
        gained = cluster.length * 10 + dropped * 20
        setScore((prev) => {
          const next = prev + gained
          setBestScore((b) => Math.max(b, next))
          return next
        })
      } else {
        s.shotsUntilDrop -= 1
        if (s.shotsUntilDrop <= 0) {
          s.shotsUntilDrop = 6
          s.grid.pop()
          const newRow: Cell[] = Array.from({ length: COLS }, () => randomColor(s.grid))
          s.grid.unshift(newRow)
          for (let r = 0; r < ROWS; r++) {
            const row = s.grid[r]
            if (r % 2 === 1 && row) row[COLS - 1] = null
          }
        }
      }

      let hasAny = false
      let reachedBottom = false
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          if (s.grid[r]?.[c]) {
            hasAny = true
            if (r >= ROWS - 2) reachedBottom = true
          }
        }
      }

      if (!hasAny) {
        s.status = 'won'
        setStatus('won')
      } else if (reachedBottom) {
        s.status = 'lost'
        setStatus('lost')
      } else {
        s.currentColor = randomColor(s.grid)
      }
    }

    const loop = () => {
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      const s = stateRef.current

      if (canvas && ctx) {
        const palette = {
          red: resolveTokenColor(canvas, TOKEN_VARS.red),
          blue: resolveTokenColor(canvas, TOKEN_VARS.blue),
          green: resolveTokenColor(canvas, TOKEN_VARS.green),
          yellow: resolveTokenColor(canvas, TOKEN_VARS.yellow),
          purple: resolveTokenColor(canvas, TOKEN_VARS.purple),
          white: resolveTokenColor(canvas, TOKEN_VARS.white),
          danger: resolveTokenColor(canvas, TOKEN_VARS.danger)
        }

        const drawBubble = (x: number, y: number, color: BubbleColor, r = BUBBLE_RADIUS - 1.5) => {
          ctx.beginPath()
          ctx.arc(x, y, r, 0, Math.PI * 2)
          ctx.fillStyle = palette[color]
          ctx.fill()

          ctx.save()
          ctx.globalAlpha = 0.45
          ctx.beginPath()
          ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.28, 0, Math.PI * 2)
          ctx.fillStyle = palette.white
          ctx.fill()
          ctx.restore()
        }

        if (s.projectile) {
          const p = s.projectile
          p.x += p.vx
          p.y += p.vy

          if (p.x <= BUBBLE_RADIUS) {
            p.x = BUBBLE_RADIUS
            p.vx = Math.abs(p.vx)
          } else if (p.x >= BOARD_W - BUBBLE_RADIUS) {
            p.x = BOARD_W - BUBBLE_RADIUS
            p.vx = -Math.abs(p.vx)
          }

          let collided = p.y <= BUBBLE_RADIUS
          if (!collided) {
            for (let r = 0; r < ROWS && !collided; r++) {
              for (let c = 0; c < COLS; c++) {
                if (!s.grid[r]?.[c]) continue
                const { x, y } = getCellCenter(r, c)
                if (Math.hypot(p.x - x, p.y - y) <= BUBBLE_RADIUS * 1.82) {
                  collided = true
                  break
                }
              }
            }
          }

          if (collided) {
            const { x, y, color } = p
            s.projectile = null
            snapBubble(x, y, color)
          }
        }

        ctx.clearRect(0, 0, BOARD_W, BOARD_H)

        const dangerY = getCellCenter(ROWS - 2, 0).y - BUBBLE_RADIUS
        ctx.save()
        ctx.globalAlpha = 0.35
        ctx.strokeStyle = palette.danger
        ctx.setLineDash([6, 6])
        ctx.beginPath()
        ctx.moveTo(0, dangerY)
        ctx.lineTo(BOARD_W, dangerY)
        ctx.stroke()
        ctx.restore()

        for (let r = 0; r < ROWS; r++) {
          for (let c = 0; c < COLS; c++) {
            const cell = s.grid[r]?.[c] ?? null
            if (!cell) continue
            const { x, y } = getCellCenter(r, c)
            drawBubble(x, y, cell)
          }
        }

        if (!s.projectile && s.status === 'playing') {
          ctx.save()
          ctx.globalAlpha = 0.3
          ctx.strokeStyle = palette.white
          ctx.lineWidth = 2
          ctx.setLineDash([5, 7])
          ctx.beginPath()
          ctx.moveTo(SHOOTER_X, SHOOTER_Y)
          ctx.lineTo(SHOOTER_X + Math.cos(s.aimAngle) * 140, SHOOTER_Y + Math.sin(s.aimAngle) * 140)
          ctx.stroke()
          ctx.restore()
        }

        if (s.projectile) {
          drawBubble(s.projectile.x, s.projectile.y, s.projectile.color)
        }

        if (s.status === 'playing') {
          drawBubble(SHOOTER_X, SHOOTER_Y, s.currentColor)
          drawBubble(SHOOTER_X + 46, SHOOTER_Y + 6, s.nextColor, 12)
        }
      }

      rafId = requestAnimationFrame(loop)
    }

    rafId = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(rafId)
  }, [])
  return (
    <main {...stylex.props(styles.root)}>
      <header {...stylex.props(styles.header)}>
        <div {...stylex.props(styles.statBox)}>
          <span {...stylex.props(styles.statLabel)}>{t.score}</span>
          <span {...stylex.props(styles.statValue)}>{score}</span>
        </div>
        <div {...stylex.props(styles.titleBox)}>
          <span {...stylex.props(styles.title)}>Bubble Pop</span>
          <span {...stylex.props(styles.subtitle)}>{t.subtitle}</span>
        </div>
        <div {...stylex.props(styles.statBox)}>
          <span {...stylex.props(styles.statLabel)}>{t.best}</span>
          <span {...stylex.props(styles.statValue)}>{bestScore}</span>
        </div>
      </header>

      <div {...stylex.props(styles.arenaWrap)}>
        <canvas
          ref={canvasRef}
          width={BOARD_W}
          height={BOARD_H}
          onPointerMove={(e) => updateAim(e.clientX, e.clientY)}
          onPointerDown={(e) => updateAim(e.clientX, e.clientY)}
          onPointerUp={() => shoot()}
          {...stylex.props(styles.canvas)}
        />

        {status !== 'playing' && (
          <div {...stylex.props(styles.overlay)}>
            <div {...stylex.props(styles.modal)}>
              <h2 {...stylex.props(styles.modalTitle)}>{status === 'won' ? t.won : t.lost}</h2>
              <p {...stylex.props(styles.modalScore)}>
                {t.finalScore}: {score}
              </p>
              <button type="button" onClick={resetGame} {...stylex.props(styles.primaryBtn)}>
                {t.playAgain}
              </button>
            </div>
          </div>
        )}
      </div>

      <footer {...stylex.props(styles.footer)}>
        <button type="button" onClick={swapBubbles} {...stylex.props(styles.secondaryBtn)}>
          {t.swap}
        </button>
        <button type="button" onClick={cycleLang} {...stylex.props(styles.langBtn)}>
          {lang.toUpperCase()}
        </button>
        <button type="button" onClick={resetGame} {...stylex.props(styles.secondaryBtn)}>
          {t.restart}
        </button>
      </footer>
    </main>
  )
}

const styles = stylex.create({
  root: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.black,
    color: colors.white,
    fontFamily: fonts.system,
    paddingTop: space.xl,
    paddingBottom: space.xl,
    paddingLeft: space.md,
    paddingRight: space.md,
    userSelect: 'none'
  },
  header: {
    width: '100%',
    maxWidth: '420px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: space.sm,
    paddingRight: space.sm
  },
  statBox: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    backgroundColor: colors.grey6Dark,
    borderRadius: radius.md,
    paddingTop: space.xs,
    paddingBottom: space.xs,
    paddingLeft: space.md,
    paddingRight: space.md,
    minWidth: '76px'
  },
  statLabel: {
    fontSize: typeScale.caption2,
    fontWeight: weight.semibold,
    color: colors.grey
  },
  statValue: {
    fontSize: typeScale.headline,
    fontWeight: weight.bold,
    fontFamily: fonts.rounded,
    color: colors.white
  },
  titleBox: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center'
  },
  title: {
    fontSize: typeScale.headline,
    fontWeight: weight.bold,
    color: colors.white
  },
  subtitle: {
    fontSize: typeScale.caption1,
    color: colors.grey2
  },
  arenaWrap: {
    position: 'relative',
    flex: 1,
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginTop: space.sm,
    marginBottom: space.sm
  },
  canvas: {
    height: '100%',
    maxHeight: '100%',
    width: 'auto',
    maxWidth: '100%',
    aspectRatio: '361 / 580',
    backgroundColor: colors.grey6Dark,
    borderRadius: radius.xl,
    touchAction: 'none',
    cursor: 'crosshair'
  },
  overlay: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  },
  modal: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.grey5Dark,
    padding: space.xxl,
    borderRadius: radius.xl
  },
  modalTitle: {
    margin: 0,
    fontSize: typeScale.title3,
    fontWeight: weight.bold,
    color: colors.white
  },
  modalScore: {
    margin: 0,
    fontSize: typeScale.body,
    color: colors.grey2
  },
  footer: {
    width: '100%',
    maxWidth: '420px',
    display: 'flex',
    justifyContent: 'center',
    gap: space.sm
  },
  primaryBtn: {
    backgroundColor: colors.blueDark,
    color: colors.white,
    borderWidth: 0,
    borderRadius: radius.pill,
    paddingTop: space.sm,
    paddingBottom: space.sm,
    paddingLeft: space.xl,
    paddingRight: space.xl,
    fontSize: typeScale.callout,
    fontWeight: weight.semibold,
    cursor: 'pointer'
  },
  secondaryBtn: {
    backgroundColor: colors.grey5Dark,
    color: colors.white,
    borderWidth: 0,
    borderRadius: radius.pill,
    paddingTop: space.sm,
    paddingBottom: space.sm,
    paddingLeft: space.lg,
    paddingRight: space.lg,
    fontSize: typeScale.subheadline,
    fontWeight: weight.medium,
    cursor: 'pointer'
  },
  langBtn: {
    backgroundColor: colors.grey4Dark,
    color: colors.white,
    borderWidth: 0,
    borderRadius: radius.pill,
    paddingTop: space.sm,
    paddingBottom: space.sm,
    paddingLeft: space.md,
    paddingRight: space.md,
    fontSize: typeScale.subheadline,
    fontWeight: weight.bold,
    cursor: 'pointer'
  }
})

await os.connect()
createRoot(document.body).render(<App />)
