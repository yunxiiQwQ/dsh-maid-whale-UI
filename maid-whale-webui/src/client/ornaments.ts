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

function workspaceLabel(
  tree: HTMLElement | null,
  body: HTMLElement,
  isForeignUi: ForeignUiGate,
  isVisible: VisibilityCheck,
): HTMLElement | null {
  // Search and empty workspaces keep the toolbar but replace the tree.
  if (!tree || tree.closest('[data-slot="sidebar.workspaces"]')) {
    return visibleTarget(
      body,
      '[data-slot="sidebar.workspaces"] :is([data-sidebar-workspace-header], [class*="_sectionHeader"])',
      isForeignUi,
      isVisible,
    )
  }
  for (let current: HTMLElement | null = tree; current && current !== body; current = current.parentElement) {
    const header = current.previousElementSibling
    if (
      !(header instanceof HTMLElement) ||
      !header.matches('header, [role="heading"]') ||
      isForeignUi(header) ||
      !isVisible(header)
    )
      continue
    const label = Array.from(header.querySelectorAll<HTMLElement>('span')).find(
      (candidate) => !isForeignUi(candidate) && isVisible(candidate),
    )
    return label ?? header
  }
  return tree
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

function resolveTargets(body: HTMLElement, wide: boolean): Targets {
  const isForeignUi = createForeignUiGate(body)
  const styleOf = createStyleReader(body)
  const isVisible = createVisibility(body, styleOf)
  const workspace = workspaceTree(body, isForeignUi)
  const tree = workspace && isVisible(workspace) && !isForeignUi(workspace) ? workspace : null
  const dialog = visibleTarget(
    body,
    body.querySelector('[data-slot="root"]') ? '[data-dsh-frame="dialog"]' : '[role="dialog"]',
    isForeignUi,
    isVisible,
  )
  const settingsAnchor = dialog?.matches('[data-shortcut-modal="settings"]')
    ? visibleTarget(dialog, wide ? ':scope > nav' : ':scope > [class$="_header"]', isForeignUi, isVisible)
    : null
  return {
    selectedNav: tree ? visibleTarget(tree, '[role="treeitem"][aria-selected="true"]', isForeignUi, isVisible) : null,
    workspaceLabel: workspaceLabel(tree, body, isForeignUi, isVisible),
    composer:
      visibleTarget(body, composerSelector(body), isForeignUi, isVisible) ??
      visibleTarget(body, '[data-dsh-frame="composer-shell"]', isForeignUi, isVisible),
    dialog: settingsAnchor ?? dialog,
    heading: visibleTarget(
      body,
      ':is(main, [role="main"]) > :is(h1, h2):not([data-slot="conversation.hero.frame"] *)',
      isForeignUi,
      isVisible,
    ),
  }
}

function hasComposerContent(composer: HTMLElement | null): boolean {
  if (!composer || composer.dataset.dshFrame === 'composer-shell') return false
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
      return targets.workspaceLabel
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

export function createOrnamentController(body: HTMLElement, options: { wide: boolean }): OrnamentController {
  let wide = options.wide
  let mode: OrnamentMode = 'light'
  let disposed = false
  let frame: number | undefined
  // Keep each image in its own scrolling/stacking context, below menus and
  // overlays. Do not insert children into a text editor or its document.
  const mounted = new Map<OrnamentId, { target: HTMLElement; image: HTMLImageElement }>()

  const remove = (id: OrnamentId) => {
    const item = mounted.get(id)
    if (!item) return
    item.image.remove()
    item.target.removeAttribute('data-dsh-ornament-target')
    mounted.delete(id)
  }

  const sync = () => {
    if (disposed) return
    const targets = resolveTargets(body, wide)
    const selected = chooseOrnaments({
      wide,
      selectedNav: targets.selectedNav != null,
      dialog: targets.dialog != null,
      composerEngaged: hasComposerContent(targets.composer),
      heading: targets.heading != null,
    })
    for (const [id, { target }] of mounted) {
      if (!selected.includes(id) || targetFor(id, targets) !== target) remove(id)
    }
    for (const id of selected) {
      const target = targetFor(id, targets)
      if (!target) continue
      let image = mounted.get(id)?.image
      if (!image) {
        image = body.ownerDocument.createElement('img')
        image.dataset.skinChrome = 'ornament'
        image.dataset.dshOrnament = id
        image.className = `${css.ornament} ${ornamentClasses[id]}`
        image.alt = ''
        image.draggable = false
        image.setAttribute('aria-hidden', 'true')
        target.dataset.dshOrnamentTarget = id
        mounted.set(id, { target, image })
      }
      if (image.dataset.mode !== mode) {
        image.src = ORNAMENT_ART[mode][id]
        image.dataset.mode = mode
      }
      if (!image.isConnected) {
        if (target.matches('input, textarea, [contenteditable="true"]')) target.after(image)
        else target.append(image)
      }
    }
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
    if (mutationNeedsScan(mutations)) schedule()
  })
  mutationObserver.observe(body.ownerDocument.head, { childList: true, subtree: true })
  mutationObserver.observe(body, {
    attributes: true,
    attributeFilter: [
      'data-dsh-frame',
      'data-plugin',
      'aria-hidden',
      'aria-selected',
      'class',
      'hidden',
      'open',
      'role',
      'style',
    ],
    childList: true,
    subtree: true,
  })

  const eventTypes = ['focusin', 'focusout', 'input', 'transitionend'] as const
  eventTypes.forEach((type) => {
    body.addEventListener(type, schedule)
  })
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
      eventTypes.forEach((type) => {
        body.removeEventListener(type, schedule)
      })
      window.removeEventListener('resize', schedule)
      for (const id of mounted.keys()) remove(id)
    },
  }
}
