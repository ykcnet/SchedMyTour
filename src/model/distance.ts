/** 直線距離（公里）四捨五入到小數點後 2 位 */
export function roundDistanceKm(km: number): number {
  return Math.round(km * 100) / 100;
}
