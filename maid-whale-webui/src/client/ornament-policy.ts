import type { OrnamentId } from './ornament-art.generated.ts'

export interface OrnamentState {
  wide: boolean
  selectedNav: boolean
  dialog: boolean
  composerEngaged: boolean
  heading: boolean
}

export function chooseOrnaments(state: OrnamentState): OrnamentId[] {
  const selected: OrnamentId[] = ['whaleTail']

  if (state.selectedNav) selected.push('bow')

  selected.push(state.composerEngaged ? 'ribbonTab' : 'bubbles')
  if (state.heading) selected.push('hairWave')
  if (state.dialog) selected.push(state.wide ? 'apronCrest' : 'headbandCorner')

  return selected
}
