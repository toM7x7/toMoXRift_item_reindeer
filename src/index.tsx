export {Item,Item as default} from './Item'
export type {ItemProps} from './Item'

// singlePlace は本体が読まない（公式の docs・skills・world-components・CLI のどこにも無い）。
// 1人1頭までは Item 側で守っている（src/placements.mjs）。ここは意図を残すための値
export const config={defaultScale:1,alignToSurface:false,singlePlace:true}
