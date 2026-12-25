// Sun position and German wall-clock time. Pure; independent of the device's time zone.
const RAD = Math.PI / 180
const HOUR = 3_600_000

export interface Sun {
  /** Degrees above the horizon, without refraction. */
  alt: number
  /** Degrees clockwise from north. */
  az: number
}

/** NOAA solar calculator (Meeus, low precision). */
export function sunPosition(utcMs: number, lat: number, lng: number): Sun {
  const T = (utcMs / 86_400_000 + 2440587.5 - 2451545) / 36525
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360
  const M = (357.52911 + T * (35999.05029 - 0.0001537 * T)) * RAD
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T)
  const centre = Math.sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T))
    + Math.sin(2 * M) * (0.019993 - 0.000101 * T) + Math.sin(3 * M) * 0.000289
  const omega = (125.04 - 1934.136 * T) * RAD
  const lambda = (L0 + centre - 0.00569 - 0.00478 * Math.sin(omega)) * RAD
  const eps = (23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(omega)) * RAD
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda))
  const y = Math.tan(eps / 2) ** 2
  const l = L0 * RAD
  const eqMin = 4 / RAD * (y * Math.sin(2 * l) - 2 * e * Math.sin(M) + 4 * e * y * Math.sin(M) * Math.cos(2 * l)
    - 0.5 * y * y * Math.sin(4 * l) - 1.25 * e * e * Math.sin(2 * M))
  const utcMin = ((utcMs % 86_400_000) + 86_400_000) % 86_400_000 / 60_000
  const ha = ((utcMin + eqMin + 4 * lng) / 4 - 180) * RAD
  const la = lat * RAD
  const alt = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha))
  const az = Math.atan2(-Math.sin(ha) * Math.cos(dec), Math.sin(dec) * Math.cos(la) - Math.cos(dec) * Math.sin(la) * Math.cos(ha))
  return { alt: alt / RAD, az: (az / RAD + 360) % 360 }
}

/** 01:00 UTC on the last Sunday of the month (EU summer time switch). */
function switchAt(year: number, month: number): number {
  const end = new Date(Date.UTC(year, month + 1, 0, 1))
  return end.getTime() - end.getUTCDay() * 24 * HOUR
}

export function berlinOffsetHours(utcMs: number): 1 | 2 {
  const year = new Date(utcMs).getUTCFullYear()
  return utcMs >= switchAt(year, 2) && utcMs < switchAt(year, 9) ? 2 : 1
}

/** `date` is YYYY-MM-DD, `minutes` since midnight, both German wall time. */
export function berlinToUtc(date: string, minutes: number): number {
  const [y, m, d] = date.split('-').map(Number)
  const wall = Date.UTC(y!, m! - 1, d!, 0, minutes)
  const summer = wall - 2 * HOUR
  return berlinOffsetHours(summer) === 2 ? summer : wall - HOUR
}

export function utcToBerlin(utcMs: number): { date: string; minutes: number } {
  const wall = new Date(utcMs + berlinOffsetHours(utcMs) * HOUR)
  return { date: wall.toISOString().slice(0, 10), minutes: wall.getUTCHours() * 60 + wall.getUTCMinutes() }
}

export interface SunDay { min: number; noon: number; max: number }

/** Slider range (sunrise to sunset, rounded outwards to 5 minutes) and solar noon. */
export function sunDay(date: string, lat: number, lng: number): SunDay {
  let rise = -1, set = -1, noon = 720, best = -90
  for (let m = 0; m < 1440; m++) {
    const { alt } = sunPosition(berlinToUtc(date, m), lat, lng)
    // -0.833°: upper limb with refraction, the usual sunrise definition.
    if (alt > -0.833) {
      if (rise < 0) rise = m
      set = m
    }
    if (alt > best) { best = alt; noon = m }
  }
  return { min: Math.floor(rise / 5) * 5, noon: Math.round(noon / 5) * 5, max: Math.ceil(set / 5) * 5 }
}

export const clampToDay = (minutes: number, day: SunDay) => Math.max(day.min, Math.min(day.max, minutes))

/** Now if the sun is up, otherwise solar noon of today. */
export function defaultTime(nowMs: number, lat: number, lng: number): { date: string; minutes: number } {
  const { date, minutes } = utcToBerlin(nowMs)
  const day = sunDay(date, lat, lng)
  const up = sunPosition(nowMs, lat, lng).alt > 0
  return { date, minutes: up ? clampToDay(Math.round(minutes / 5) * 5, day) : day.noon }
}

export const clockText = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
