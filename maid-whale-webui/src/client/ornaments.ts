import css from './deepseek-workshop.module.css'
import { ORNAMENT_ART, type OrnamentId, type OrnamentMode } from './ornament-art.generated.ts'
import { chooseOrnaments } from './ornament-policy.ts'
import {
  composerSelector,
  createForeignUiGate,
  createStyleReader,
  createVisibility,
  mutationNeedsScan,
  workspaceTree,
  type ForeignUiGate,
  type VisibilityCheck,
} from './scan.ts'

export interface OrnamentController {
  sync(): void
  setMode(mode: OrnamentMode): void
  setWide(wide: boolean): void
  dispose(): void
}

interface Targets {
  selectedNav: HTMLElement | null
  tree: HTMLElement | null
  workspaceLabel: HTMLElement | null
  composer: HTMLElement | null
  dialog: HTMLElement | null
  heading: HTMLElement | null
}

function visibleTarget<T extends HTMLElement>(
  body: HTMLElement,
  selector: string,
  isForeignUi: ForeignUiGate,
  isVisible: VisibilityCheck,
): T | null {
  for (const target of Array.from(body.querySelectorAll<T>(selector))) {
    if (!isForeignUi(target) && isVisible(target)) return target
  }
  return null
}

function workspaceLabelForTree(
  tree: HTMLElement | null,
  body: HTMLElement,
  isVisible: VisibilityCheck,
): HTMLElement | null {
  if (!tree) return null
  const workspace = tree.closest('[data-slot="sidebar.workspaces"]')
  if (workspace) {
    const label = workspace.querySelector<HTMLElement>('[class*="_sectionLabel"]')
    return label && isVisible(label) ? label : null
  }
  for (let current: HTMLElement | null = tree; current && current !== body; current = current.parentElement) {
    const header = current.previousElementSibling
    if (!(header instanceof HTMLElement) || !isVisible(header)) continue
    const label = Array.from(header.querySelectorAll<HTMLElement>('span')).find((candidate) => isVisible(candidate))
    return label ?? header
  }
  return null
}

const ornamentClasses: Record<OrnamentId, string> = {
  bow: css.ornamentBow,
  whaleTail: css.ornamentWhaleTail,
  apronCrest: css.ornamentApronCrest,
  hairWave: css.ornamentHairWave,
  bubbles: css.ornamentBubbles,
  headbandCorner: css.ornamentHeadbandCorner,
  ribbonTab: css.ornamentRibbonTab,
}

function resolveTargets(body: HTMLElement): Targets {
  const isForeignUi = createForeignUiGate(body)
  const styleOf = createStyleReader(body)
  const isVisible = createVisibility(body, styleOf)
  const workspace = workspaceTree(body, isForeignUi)
  const tree = workspace && isVisible(workspace) && !isForeignUi(workspace) ? workspace : null
  const selected = tree?.querySelector<HTMLElement>('[role="treeitem"][aria-selected="true"]')
  return {
    selectedNav: selected && !isForeignUi(selected) && isVisible(selected) ? selected : null,
    tree,
    workspaceLabel: workspaceLabelForTree(tree, body, isVisible),
    composer: visibleTarget(body, composerSelector(body), isForeignUi, isVisible),
    dialog: visibleTarget(body, '[role="dialog"]', isForeignUi, isVisible),
    heading: visibleTarget(body, 'main h1, main h2, [role="main"] h1, [role="main"] h2', isForeignUi, isVisible),
  }
}

function hasComposerContent(composer: HTMLElement | null): boolean {
  if (!composer) return false
  if (composer instanceof HTMLInputElement || composer instanceof HTMLTextAreaElement) {
    return composer.value.trim().length > 0
  }
  return (composer.textContent ?? '').trim().length > 0
}

function targetFor(id: OrnamentId, targets: Targets): HTMLElement | null {
  switch (id) {
    case 'bow':
      return targets.selectedNav
    case 'whaleTail':
      return targets.workspaceLabel ?? (targets.tree?.closest('[data-slot="sidebar.workspaces"]') ? null : targets.tree)
    case 'bubbles':
    case 'ribbonTab':
      return targets.composer?.closest<HTMLElement>('[data-dsh-frame="composer-shell"]') ?? targets.composer
    case 'apronCrest':
    case 'headbandCorner':
      return targets.dialog
    case 'hairWave':
      return targets.heading
  }
}

// Decorations live above the app. Only paint them in free space belonging
// to their target, including when the sidebar is scrolled or resized.
function hasRoom(id: OrnamentId, target: HTMLElement, rect: DOMRect): boolean {
  if (!rect.width || !rect.height || target.matches('[role="tree"]')) return false
  const doc = target.ownerDocument
  if (rect.bottom < 0 || rect.top >= doc.documentElement.clientHeight) return false
  if (id === 'apronCrest' || id === 'headbandCorner') {
    const nav = target.querySelector(':scope > nav')
    if (!nav || nav.getBoundingClientRect().width < 110) return false
    const last = Array.from(nav.querySelectorAll('button')).at(-1)
    return !!last && last.getBoundingClientRect().bottom + 104 <= rect.bottom
  }
  if (id === 'whaleTail' || id === 'bow') {
    const x = rect.right - 4
    const y = rect.top + rect.height / 2
    const offset = Math.min(12, rect.height / 2 - 1)
    if (!target.contains(doc.elementFromPoint(x, y - offset)) || !target.contains(doc.elementFromPoint(x, y + offset)))
      return false
    if (id === 'bow') return rect.height >= 26
    const actions = target.parentElement?.querySelector('button')
    return rect.right + 44 <= (actions?.getBoundingClientRect().left ?? doc.documentElement.clientWidth)
  }
  const column = target.closest('[data-slot="conversation.composer"]')?.parentElement
  const bounds = column?.getBoundingClientRect()
  if (id === 'hairWave' && rect.top < 24) return false
  if (id === 'ribbonTab') return rect.left - (bounds?.left ?? 0) >= 86
  return (bounds?.right ?? doc.documentElement.clientWidth) - rect.right >= (id === 'hairWave' ? 120 : 54)
}

export function createOrnamentController(body: HTMLElement, options: { wide: boolean }): OrnamentController {
  let wide = options.wide
  let mode: OrnamentMode = 'light'
  let disposed = false
  let frame: number | undefined
  let targets: Targets = resolveTargets(body)

  const layer = body.ownerDocument.createElement('div')
  layer.dataset.skinChrome = 'ornaments'
  layer.className = css.ornamentLayer
  layer.setAttribute('aria-hidden', 'true')
  body.append(layer)

  const resizeObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => schedule())
  let observed = new Set<HTMLElement>()

  const clearTargetMarkers = () => {
    body.querySelectorAll<HTMLElement>('[data-dsh-ornament-target]').forEach((target) => {
      target.removeAttribute('data-dsh-ornament-target')
    })
  }

  const sync = () => {
    if (disposed) return
    targets = resolveTargets(body)
    const composerEngaged =
      targets.composer != null &&
      (targets.composer === body.ownerDocument.activeElement || hasComposerContent(targets.composer))
    const selected = chooseOrnaments({
      wide,
      selectedNav: targets.selectedNav != null,
      dialog: targets.dialog != null,
      composerEngaged,
      heading: targets.heading != null,
    }).filter((id) => targetFor(id, targets) != null)
    const selectedSet = new Set<OrnamentId>(selected)

    layer.querySelectorAll<HTMLImageElement>('img[data-dsh-ornament]').forEach((image) => {
      if (!selectedSet.has(image.dataset.dshOrnament as OrnamentId)) image.remove()
    })
    clearTargetMarkers()
    const nextTargets = new Set<HTMLElement>()

    for (const id of selected) {
      const target = targetFor(id, targets)
      if (!target) continue
      target.dataset.dshOrnamentTarget = id
      nextTargets.add(target)
      if (!observed.has(target)) resizeObserver?.observe(target)

      let image = layer.querySelector<HTMLImageElement>(`img[data-dsh-ornament="${id}"]`)
      if (!image) {
        image = body.ownerDocument.createElement('img')
        image.dataset.dshOrnament = id
        image.className = `${css.ornament} ${ornamentClasses[id]}`
        image.alt = ''
        image.draggable = false
        image.setAttribute('aria-hidden', 'true')
        layer.append(image)
      }
      if (image.dataset.mode !== mode) {
        image.src = ORNAMENT_ART[mode][id]
        image.dataset.mode = mode
      }
      const rect = target.getBoundingClientRect()
      image.hidden = !hasRoom(id, target, rect)
      image.style.setProperty('--dsw-x', `${rect.left}px`)
      image.style.setProperty('--dsw-y', `${rect.top}px`)
      image.style.setProperty('--dsw-w', `${rect.width}px`)
      image.style.setProperty('--dsw-h', `${rect.height}px`)
    }
    for (const target of observed) {
      if (!nextTargets.has(target)) resizeObserver?.unobserve(target)
    }
    observed = nextTargets
  }

  const requestFrame = (callback: FrameRequestCallback): number => {
    if (typeof window.requestAnimationFrame === 'function') return window.requestAnimationFrame(callback)
    return window.setTimeout(() => callback(performance.now()), 0)
  }
  const cancelFrame = (handle: number) => {
    if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(handle)
    else window.clearTimeout(handle)
  }
  function schedule(): void {
    if (disposed || frame != null) return
    frame = requestFrame(() => {
      frame = undefined
      sync()
    })
  }

  const mutationObserver = new MutationObserver((mutations) => {
    const externalMutations = mutations.filter((mutation) => !layer.contains(mutation.target))
    if (mutationNeedsScan(externalMutations)) schedule()
  })
  mutationObserver.observe(body.ownerDocument.head, { childList: true, subtree: true })
  mutationObserver.observe(body, {
    attributes: true,
    attributeFilter: ['aria-hidden', 'aria-selected', 'class', 'hidden', 'open', 'role', 'style'],
    childList: true,
    subtree: true,
  })

  const eventTypes = ['focusin', 'focusout', 'input', 'transitionend'] as const
  eventTypes.forEach((type) => {
    body.addEventListener(type, schedule)
  })
  window.addEventListener('scroll', schedule, true)
  window.addEventListener('resize', schedule)

  return {
    sync,
    setMode(nextMode) {
      mode = nextMode
      sync()
    },
    setWide(nextWide) {
      wide = nextWide
      sync()
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (frame != null) cancelFrame(frame)
      mutationObserver.disconnect()
      resizeObserver?.disconnect()
      eventTypes.forEach((type) => {
        body.removeEventListener(type, schedule)
      })
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      clearTargetMarkers()
      layer.remove()
    },
  }
}
