// International Standard Atmosphere (troposphere + lower stratosphere).
const R = 287.053;
const G = 9.80665;
const T0 = 288.15;
const P0 = 101325;
export const RHO0 = 1.225;

export interface AtmoState {
  temperature: number; // K
  pressure: number; // Pa
  density: number; // kg/m^3
  speedOfSound: number; // m/s
}

export function atmosphere(altitude: number, tempOffset = 0): AtmoState {
  const h = Math.max(-500, Math.min(altitude, 30000));
  let T: number;
  let p: number;
  if (h < 11000) {
    T = T0 - 0.0065 * h;
    p = P0 * Math.pow(T / T0, 5.25588);
  } else {
    T = 216.65;
    const p11 = 22632.06;
    p = p11 * Math.exp((-G * (h - 11000)) / (R * T));
  }
  const Tact = T + tempOffset;
  return {
    temperature: Tact,
    pressure: p,
    density: p / (R * Tact),
    speedOfSound: Math.sqrt(1.4 * R * Tact),
  };
}
