import { Euler, Vector3, type Group } from 'three'
import type { SeatControlInput } from '@xrift/world-components'
import type { RapierApi } from './optional'

/**
 * 背中（またはソリ）に乗った人がトナカイを走らせる。items/kisha-poppo の src/train/drive.ts から持ってきて、
 * 数字と曲がり方をトナカイに合わせた（その場で向きを変えられる・Shift で駆ける・車体は傾けない）。
 * 運転している人の画面でだけ動き、公式の Vehicle がその姿勢を全員へ流す。
 */
export const DRIVE = {
  trot: 3.4,
  gallop: 7.6,
  maxReverse: 0.8,
  accel: 4.2,
  brake: 7,
  reverseAccel: 2,
  coastDrag: 3.2,
  airDrag: 0.004,
  /** 向きを変える速さ（rad/s）：止まっているとき・駆けているとき */
  turnStill: 1.7,
  turnFast: 1.15,
  steerResponse: 6,
  stepUp: 0.45,
  probeDown: 0.9,
  snapDown: 0.15,
  gravity: 9.8,
  fallLimit: 14,
  bumperFront: 1.0,
  bumperRear: 0.8,
} as const
const HOP = { stuckTime: 0.45, jump: 4.0, push: 2.0, cooldown: 0.8, airYawRate: 1.2 } as const
export const FLY = {
  takeoffSpeed: 2.0,
  takeoffLook: 0.3,
  takeoffClimb: 2.2,
  trot: 5,
  gallop: 9.5,
  accel: 3.4,
  brake: 5,
  coastDrag: 2,
  climbGain: 1.1,
  maxClimb: 4,
  sink: 1.2,
  brakeSink: 3,
  ceiling: 60,
  landClearance: 0.3,
} as const
const LOCO = { probeFront: -0.5, probeRear: 0.5 } as const


type RapierWorld = RapierApi['world']
type FilterFlags = Parameters<RapierWorld['castRay']>[3]
type RapierRay = InstanceType<RapierApi['rapier']['Ray']>

const QUERY_FILTER = (2 | 4 | 8) as FilterFlags
const WALL_PROBE_HEIGHTS = [0.35, 0.8] as const
/** 肩：まん中からの幅の半分と、鼻先よりどれだけ後ろか（m） */
const SHOULDER = { half: 0.24, back: 0.35 } as const
const WALKABLE_NORMAL_Y = 0.55

/** 坂の角度を測るレイの出発点の高さ（前後 1 m で 30° の坂でも地面より上） */
const PITCH_PROBE_UP = 0.6

export interface DriveState {
  active: boolean
  speed: number
  vy: number
  yaw: number
  pitch: number
  yawRate: number
  grounded: boolean
  everGrounded: boolean
  lastGroundY: number
  safe: Vector3 | null
  safeYaw: number
  safeTimer: number
  throttle: number
  steer: number
  /** 空を飛んでいる（重力なし、見ている上下の向きへ進む） */
  flying: boolean
  /** 進もうとしているのに進めていない時間（はまり） */
  stuck: number
  hopCooldown: number
  roll: number
  /** 回数（音・煙・試験の手がかり） */
  hops: number
  takeoffs: number
  landings: number
}

export function createDriveState(): DriveState {
  return {
    active: false,
    speed: 0,
    vy: 0,
    yaw: 0,
    pitch: 0,
    yawRate: 0,
    grounded: true,
    everGrounded: false,
    lastGroundY: 0,
    safe: null,
    safeYaw: 0,
    safeTimer: 0,
    throttle: 0,
    steer: 0,
    flying: false,
    stuck: 0,
    hopCooldown: 0,
    roll: 0,
    hops: 0,
    takeoffs: 0,
    landings: 0,
  }
}

const _euler = new Euler()
const _position = new Vector3()
const _next = new Vector3()
const _forward = new Vector3()
const _scale = new Vector3()
const _local = new Vector3()

let sharedRay: RapierRay | null = null

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function prepareRay(
  physics: RapierApi,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
): RapierRay {
  if (!sharedRay) {
    sharedRay = new physics.rapier.Ray(
      { x: ox, y: oy, z: oz },
      { x: dx, y: dy, z: dz },
    )
  }

  sharedRay.origin.x = ox
  sharedRay.origin.y = oy
  sharedRay.origin.z = oz
  sharedRay.dir.x = dx
  sharedRay.dir.y = dy
  sharedRay.dir.z = dz
  return sharedRay
}

function hitDistance(hit: unknown): number | null {
  const value = hit as { timeOfImpact?: number; toi?: number }
  const distance = value.timeOfImpact ?? value.toi
  return typeof distance === 'number' && Number.isFinite(distance)
    ? distance
    : null
}

function castDistance(
  physics: RapierApi,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDistance: number,
): number | null {
  const hit = physics.world.castRay(
    prepareRay(physics, ox, oy, oz, dx, dy, dz),
    maxDistance,
    true,
    QUERY_FILTER,
  )
  return hit ? hitDistance(hit) : null
}

function castWall(
  physics: RapierApi,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dz: number,
  maxDistance: number,
): number | null {
  const hit = physics.world.castRayAndGetNormal(
    prepareRay(physics, ox, oy, oz, dx, 0, dz),
    maxDistance,
    true,
    QUERY_FILTER,
  )
  if (!hit) return null

  const distance = hitDistance(hit)
  if (distance === null) return null

  const normal = (hit as { normal?: { y: number } }).normal
  if (normal && normal.y > WALKABLE_NORMAL_Y) return null

  return distance
}

/**
 * 前（sign=1）か後ろ（-1）へ、壁までどれだけ進めるか。体のまん中と両肩の 3 か所 × 2 つの高さで見る
 * （まん中だけだと、柱や壁の角に肩がめり込む）。肩は鼻先より後ろにあるので、近くまで寄れる
 */
function freeTravel(physics: RapierApi, sign: number, bumper: number, travel: number, scale: number): number {
  let free = travel
  for (const side of [0, 1, -1] as const) {
    const reach = side === 0 ? bumper : Math.max(0, bumper - SHOULDER.back * scale)
    const ox = _position.x + _forward.z * side * SHOULDER.half * scale
    const oz = _position.z - _forward.x * side * SHOULDER.half * scale
    for (const height of WALL_PROBE_HEIGHTS) {
      const distance = castWall(physics, ox, _position.y + height * scale, oz, _forward.x * sign, _forward.z * sign, reach + travel)
      if (distance === null || distance < 0.002) continue
      free = Math.min(free, Math.max(0, distance - reach))
    }
  }
  return free
}

export function beginDrive(state: DriveState, vehicle: Group): void {
  _euler.setFromQuaternion(vehicle.quaternion, 'YXZ')

  state.active = true
  state.speed = 0
  state.vy = 0
  state.yaw = _euler.y
  state.pitch = _euler.x
  state.yawRate = 0
  state.grounded = true
  state.everGrounded = false
  state.lastGroundY = 0
  state.safe = null
  state.safeYaw = state.yaw
  state.safeTimer = 0
  state.throttle = 0
  state.steer = 0
  state.flying = false
  state.stuck = 0
  state.hopCooldown = 0
  state.roll = _euler.z
}

export function endDrive(state: DriveState): void {
  state.active = false
  state.speed = 0
  state.vy = 0
  state.yawRate = 0
  state.throttle = 0
  state.steer = 0
  state.stuck = 0
}

/**
 * 1 コマ進める。look は乗っている人の見ている上下の角度（rad、上が +）。
 * 地上で「速く走りながら見上げて W」なら飛び立つ。はまって進めないと、ぴょんと跳ねて抜け出す
 */
export function stepDrive(
  state: DriveState,
  input: SeatControlInput,
  delta: number,
  vehicle: Group,
  physics: RapierApi | null,
  look = 0,
): void {
  const dt = Number.isFinite(delta) ? clamp(delta, 0, 0.05) : 0
  const parent = vehicle.parent
  if (dt <= 0 || !parent) return
  if (!state.active) beginDrive(state, vehicle)

  _euler.setFromQuaternion(vehicle.quaternion, 'YXZ')
  state.yaw = _euler.y

  parent.updateWorldMatrix(true, false)
  const scale = Math.abs(_scale.setFromMatrixScale(parent.matrixWorld).x) || 1

  const throttle = clamp(
    Number.isFinite(input.forward) ? input.forward : 0,
    -1,
    1,
  )
  const steer = clamp(
    Number.isFinite(input.right) ? input.right : 0,
    -1,
    1,
  )

  state.throttle = throttle
  state.steer +=
    (steer - state.steer) * Math.min(1, DRIVE.steerResponse * dt)
  state.hopCooldown = Math.max(0, state.hopCooldown - dt)

  // 飛び立つ：速く走りながら（または跳ねている最中に）見上げて W
  if (
    !state.flying &&
    throttle > 0.5 &&
    look > FLY.takeoffLook &&
    (!state.grounded || state.speed >= FLY.takeoffSpeed)
  ) {
    state.flying = true
    state.vy = Math.max(state.vy, FLY.takeoffClimb)
    state.grounded = false
    state.stuck = 0
    state.takeoffs += 1
  }

  if (state.flying) {
    stepFlight(state, throttle, look, dt, vehicle, physics, scale, Boolean(input.buttons?.secondary))
    return
  }

  let v = state.speed

  if (state.grounded) {
    if (throttle > 0.05) {
      if (v < 0) {
        v = Math.min(0, v + DRIVE.brake * throttle * dt)
      } else {
        v += DRIVE.accel * throttle * dt
      }
    } else if (throttle < -0.05) {
      if (v > 0) {
        v = Math.max(0, v + DRIVE.brake * throttle * dt)
      } else {
        v += DRIVE.reverseAccel * throttle * dt
      }
    } else {
      const drag = (DRIVE.coastDrag + DRIVE.airDrag * v * v) * dt
      v = v > 0 ? Math.max(0, v - drag) : Math.min(0, v + drag)
    }
  } else {
    const drag = DRIVE.airDrag * v * v * dt
    v = v > 0 ? Math.max(0, v - drag) : Math.min(0, v + drag)
  }

  // Shift を離したら、駆け足から速足へゆるめる
  const top = input.buttons?.secondary ? DRIVE.gallop : DRIVE.trot
  if (v > top) v = Math.max(top, v - DRIVE.brake * 0.6 * dt)
  v = clamp(v, -DRIVE.maxReverse, DRIVE.gallop)

  const turnRate = turnAt(v)
  const yawDelta = -state.steer * turnRate * dt

  state.yaw += yawDelta
  state.yawRate = yawDelta / dt

  _position.copy(vehicle.position).applyMatrix4(parent.matrixWorld)
  _forward
    .set(-Math.sin(state.yaw), 0, -Math.cos(state.yaw))
    .transformDirection(parent.matrixWorld)
  _forward.y = 0
  if (_forward.lengthSq() < 1e-8) _forward.set(0, 0, -1)
  _forward.normalize()

  let travel = v * dt
  let blocked = false

  if (physics && Math.abs(travel) > 1e-6) {
    const sign = Math.sign(travel)
    const bumper =
      (sign > 0
        ? DRIVE.bumperFront
        : DRIVE.bumperRear) * scale

    const allowed = freeTravel(physics, sign, bumper, Math.abs(travel), scale)
    if (allowed < Math.abs(travel)) {
      travel = sign * allowed
      blocked = true
    }
  }

  // 跳ねている間は止めない（縁より上へ出たら、そのまま前へ進めるように）
  if (blocked && state.grounded) v = 0
  let inside = false

  _next.copy(_position).addScaledVector(_forward, travel)

  const stepUp = DRIVE.stepUp * scale
  const probeLength =
    stepUp + DRIVE.probeDown * scale + Math.max(0, -state.vy * dt)

  let y = _position.y
  let groundY: number | null = null

  if (physics) {
    const distance = castDistance(
      physics,
      _next.x,
      _next.y + stepUp,
      _next.z,
      0,
      -1,
      0,
      probeLength,
    )

    if (distance !== null) {
      if (distance < 0.002) {
        _next.copy(_position)
        if (state.grounded) v = 0
        inside = true

        const again = castDistance(
          physics,
          _position.x,
          _position.y + stepUp,
          _position.z,
          0,
          -1,
          0,
          probeLength,
        )
        if (again !== null && again >= 0.002) {
          groundY = _position.y + stepUp - again
        }
      } else {
        groundY = _next.y + stepUp - distance
      }
    }
  }

  if (groundY !== null) {
    if (
      state.vy <= 0.01 &&
      groundY >= y - DRIVE.snapDown * scale
    ) {
      y =
        groundY > y
          ? y + (groundY - y) * Math.min(1, dt * 20)
          : groundY
      state.vy = 0
      state.grounded = true
      state.everGrounded = true
      state.lastGroundY = groundY
    } else {
      state.vy -= DRIVE.gravity * scale * dt
      y += state.vy * dt

      if (y <= groundY) {
        y = groundY
        state.vy = 0
        state.grounded = true
        state.everGrounded = true
        state.lastGroundY = groundY
      } else {
        state.grounded = false
      }
    }
  } else if (!physics) {
    state.vy = 0
    state.grounded = true
  } else if (!state.everGrounded) {
    // 空中で乗りこんだ（前の人が飛んでいる途中で降りた）：そのまま空を飛ぶ
    state.vy = 0
    state.flying = true
    state.grounded = false
  } else {
    state.vy -= DRIVE.gravity * scale * dt
    y += state.vy * dt
    state.grounded = false
  }

  _next.y = y

  if (
    state.everGrounded &&
    y < state.lastGroundY - DRIVE.fallLimit * scale
  ) {
    if (state.safe) {
      _next.copy(state.safe)
      state.yaw = state.safeYaw
      state.lastGroundY = state.safe.y
    }

    state.vy = 0
    v = 0
    state.grounded = true
    groundY = null
  }

  if (state.grounded && groundY !== null) {
    state.safeTimer += dt

    // 初回の接地も保存し、直後の落下に備える。
    if (!state.safe || state.safeTimer >= 0.5) {
      state.safeTimer = 0
      if (!state.safe) state.safe = new Vector3()
      state.safe.copy(_next)
      state.safeYaw = state.yaw
    }
  } else {
    state.safeTimer = 0
  }

  // はまり：W / S を押しているのに進めない時間が続いたら、ぴょんと跳ねる
  const moved = Math.hypot(_next.x - _position.x, _next.z - _position.z) / scale
  const wanted = Math.abs(throttle) > 0.3
  if (wanted && state.grounded && (blocked || inside || moved < 0.15 * dt)) {
    state.stuck += dt
  } else if (state.grounded) {
    state.stuck = 0
  }
  if (state.stuck > HOP.stuckTime && state.hopCooldown <= 0 && physics) {
    state.vy = HOP.jump * scale
    v = Math.sign(throttle) * Math.max(Math.abs(v), HOP.push)
    state.grounded = false
    state.hopCooldown = HOP.cooldown
    state.stuck = 0
    state.hops += 1
  }

  // 坂の角度は、前後の点の少し上（坂の中から撃たないよう 0.6 m 上）から下へのレイで測る
  let targetPitch = 0

  if (physics && state.grounded && groundY !== null) {
    const frontOffset = -LOCO.probeFront * scale
    const rearOffset = LOCO.probeRear * scale

    const front = castDistance(
      physics,
      _next.x + _forward.x * frontOffset,
      _next.y + PITCH_PROBE_UP * scale,
      _next.z + _forward.z * frontOffset,
      0,
      -1,
      0,
      (PITCH_PROBE_UP + 0.7) * scale,
    )
    const rear = castDistance(
      physics,
      _next.x - _forward.x * rearOffset,
      _next.y + PITCH_PROBE_UP * scale,
      _next.z - _forward.z * rearOffset,
      0,
      -1,
      0,
      (PITCH_PROBE_UP + 0.7) * scale,
    )

    if (
      front !== null &&
      rear !== null &&
      front > 0.002 &&
      rear > 0.002
    ) {
      targetPitch = clamp(
        Math.atan2(
          rear - front,
          (LOCO.probeRear - LOCO.probeFront) * scale,
        ),
        -0.45,
        0.45,
      )
    }
  }

  state.pitch +=
    (targetPitch - state.pitch) *
    Math.min(1, dt * (state.grounded ? 9 : 2))
  state.roll += (0 - state.roll) * Math.min(1, dt * 4)

  _local.copy(_next)
  parent.worldToLocal(_local)

  vehicle.position.copy(_local)
  vehicle.quaternion.setFromEuler(
    _euler.set(state.pitch, state.yaw, state.roll, 'YXZ'),
  )
  state.speed = v
}

function turnAt(v: number): number {
  const k = Math.min(1, Math.abs(v) / DRIVE.gallop)
  return DRIVE.turnStill + (DRIVE.turnFast - DRIVE.turnStill) * k
}

/** 空：W で見ている上下の向きへ進む。A/D で曲がる。W を離すとゆっくり降りる。地面に近づくと着地 */
function stepFlight(
  state: DriveState,
  throttle: number,
  look: number,
  dt: number,
  vehicle: Group,
  physics: RapierApi | null,
  scale: number,
  fast: boolean,
): void {
  const parent = vehicle.parent
  if (!parent) return

  let v = Math.max(0, state.speed)
  if (throttle > 0.05) {
    v += FLY.accel * throttle * dt
  } else if (throttle < -0.05) {
    v = Math.max(0, v + FLY.brake * throttle * dt)
  } else {
    v = Math.max(0, v - FLY.coastDrag * dt)
  }
  const top = fast ? FLY.gallop : FLY.trot
  if (v > top) v = Math.max(top, v - FLY.brake * dt)

  // 上り下り：W を押している間は見ている上下の向きへ。離すとゆっくり降りる（S でもっと速く）。
  // 子どもが「手を離せば降りてくる」で遊べるように、空で止まったままにはしない
  const lookClamped = clamp(look, -0.7, 0.7)
  const targetVy =
    throttle > 0.05
      ? clamp(Math.max(v, 1.2) * Math.sin(lookClamped) * FLY.climbGain, -FLY.maxClimb, FLY.maxClimb)
      : throttle < -0.05
        ? -FLY.brakeSink
        : -FLY.sink
  state.vy += (targetVy * scale - state.vy) * Math.min(1, dt * 3)

  const turnRate = turnAt(v)
  state.yaw += -state.steer * turnRate * dt
  state.yawRate = (-state.steer * turnRate)

  _position.copy(vehicle.position).applyMatrix4(parent.matrixWorld)
  _forward
    .set(-Math.sin(state.yaw), 0, -Math.cos(state.yaw))
    .transformDirection(parent.matrixWorld)
  _forward.y = 0
  if (_forward.lengthSq() < 1e-8) _forward.set(0, 0, -1)
  _forward.normalize()

  let travel = v * dt * scale
  if (physics && travel > 1e-6) {
    const bumper = DRIVE.bumperFront * scale
    travel = freeTravel(physics, 1, bumper, travel, scale)
  }

  _next.copy(_position).addScaledVector(_forward, travel)
  let y = _position.y + state.vy * dt

  // 天井：最後に走った地面から FLY.ceiling まで
  const ceiling = state.lastGroundY + FLY.ceiling * scale
  if (y > ceiling) {
    y = ceiling
    state.vy = Math.min(0, state.vy)
  }

  // 地面：下が近ければ着地（上っているときは、地面にめり込まないよう持ち上げるだけ）
  if (physics) {
    const up = 0.6 * scale
    const distance = castDistance(physics, _next.x, y + up, _next.z, 0, -1, 0, up + (FLY.landClearance + 0.4) * scale)
    if (distance !== null && distance >= 0.002) {
      const groundY = y + up - distance
      if (state.vy <= 0.3 * scale && y - groundY <= FLY.landClearance * scale) {
        y = groundY
        state.flying = false
        state.grounded = true
        state.everGrounded = true
        state.lastGroundY = groundY
        state.vy = 0
        state.landings += 1
        v = Math.min(v, DRIVE.gallop)
      } else if (y < groundY) {
        y = groundY
      }
    }
  }
  _next.y = y

  if (state.flying) {
    // 上り下りの傾きはトナカイの体がつける（actor の skyrun）。乗っている人の視点は水平のまま
    state.pitch += (0 - state.pitch) * Math.min(1, dt * 3)
  }
  state.roll = 0

  _local.copy(_next)
  parent.worldToLocal(_local)
  vehicle.position.copy(_local)
  vehicle.quaternion.setFromEuler(_euler.set(state.pitch, state.yaw, state.roll, 'YXZ'))
  state.speed = v
}

/** 真下への光線（世界の座標）。当たった距離か null（空にいるか・ソリの下の地面を測る） */
export function castDown(physics: RapierApi, x: number, y: number, z: number, length: number): number | null {
  return castDistance(physics, x, y, z, 0, -1, 0, length)
}
