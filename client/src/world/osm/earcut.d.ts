// earcut ships without type declarations (it is installed as a dependency of cesium).
declare module 'earcut' {
  export default function earcut(data: ArrayLike<number>, holeIndices?: ArrayLike<number> | null, dim?: number): number[];
}
