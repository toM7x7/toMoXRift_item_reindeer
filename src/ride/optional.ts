import { useRapier } from '@react-three/rapier'
import * as XRiftWorldComponents from '@xrift/world-components'

/**
 * ホスト（XRift 本体）が共有する world-components の版によっては、新しい API が無いことがある。
 * 無い場合でも読み込みで落ちないよう、名前空間から存在確認して取り出す。
 */
export const HostVehicle = (XRiftWorldComponents as Partial<typeof XRiftWorldComponents>).Vehicle
export const HostSeat = (XRiftWorldComponents as Partial<typeof XRiftWorldComponents>).Seat
export const RIDE_SUPPORTED = Boolean(HostVehicle && HostSeat)

/** 物理ワールド（<Physics> の外なら null） */
export function useOptionalRapier() {
  try {
    return useRapier()
  } catch {
    return null
  }
}

export type RapierApi = NonNullable<ReturnType<typeof useOptionalRapier>>

