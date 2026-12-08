/**
 * Thin typed wrapper over the JSBSim WebAssembly build (jsbsim-wasm/). JSBSim's property tree is
 * mounted at /fdm/jsbsim like in FlightGear: relative names ("velocities/vc-kts") are JSBSim
 * properties, absolute names ("/controls/...") live at the tree root.
 */

interface JsbModule {
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, data: Uint8Array | string): void;
  };
  stringToNewUTF8(s: string): number;
  _free(ptr: number): void;
  _jsb_load(root: number, model: number): number;
  _jsb_prop(name: number): number;
  _jsb_get(h: number): number;
  _jsb_set(h: number, v: number): void;
  _jsb_set_dt(dt: number): void;
  _jsb_init(lat: number, lon: number, altFt: number, terrainFt: number, hdg: number, kcas: number, pitchDeg: number): number;
  _jsb_run(n: number): number;
}

type ModuleFactory = (opts: Record<string, unknown>) => Promise<JsbModule>;

export interface InitialConditions {
  latDeg: number;
  lonDeg: number;
  altFtMsl: number;
  terrainFtMsl: number;
  headingDeg: number;
  kcas: number;
  pitchDeg: number;
}

/** Reads a data file (relative to the data root) as bytes. */
export type FileReader = (path: string) => Promise<Uint8Array>;

export const JSB_RATE = 120;

export class JSBSim {
  private handles = new Map<string, number>();
  private constructor(private m: JsbModule) {}

  /**
   * Loads the engine and an aircraft. `moduleUrl` points at jsbsim.mjs; `read` fetches data files
   * listed in the data manifest (see client/public/jsbsim/data/manifest.json).
   */
  static async load(moduleUrl: string, read: FileReader, aircraft: string): Promise<JSBSim> {
    const factory = ((await import(/* @vite-ignore */ moduleUrl)) as { default: ModuleFactory }).default;
    const log: string[] = [];
    const m = await factory({ print: () => {}, printErr: (t: string) => log.push(t) });
    const manifest = JSON.parse(new TextDecoder().decode(await read('manifest.json'))) as { aircraft: Record<string, string[]> };
    const files = manifest.aircraft[aircraft];
    if (!files) throw new Error(`JSBSim: unknown aircraft ${aircraft}`);
    m.FS.mkdirTree('/data/systems');
    await Promise.all(
      files.map(async (f) => {
        const data = await read(f);
        m.FS.mkdirTree('/data/' + f.split('/').slice(0, -1).join('/'));
        m.FS.writeFile('/data/' + f, data);
      }),
    );
    const sim = new JSBSim(m);
    const ok = sim.withStrings(['/data', aircraft], (a, b) => m._jsb_load(a, b));
    if (!ok) throw new Error(`JSBSim: failed to load ${aircraft}: ${log.slice(-5).join(' ')}`);
    m._jsb_set_dt(1 / JSB_RATE);
    return sim;
  }

  private withStrings<T>(strs: string[], f: (...ptrs: number[]) => T): T {
    const ptrs = strs.map((s) => this.m.stringToNewUTF8(s));
    try {
      return f(...ptrs);
    } finally {
      ptrs.forEach((p) => this.m._free(p));
    }
  }

  /** Handle for a property (created if missing). */
  prop(name: string): number {
    let h = this.handles.get(name);
    if (h === undefined) {
      h = this.withStrings([name], (p) => this.m._jsb_prop(p));
      this.handles.set(name, h);
    }
    return h;
  }

  get(name: string): number {
    return this.m._jsb_get(this.prop(name));
  }

  set(name: string, v: number): void {
    this.m._jsb_set(this.prop(name), v);
  }

  init(ic: InitialConditions): boolean {
    return this.m._jsb_init(ic.latDeg, ic.lonDeg, ic.altFtMsl, ic.terrainFtMsl, ic.headingDeg, ic.kcas, ic.pitchDeg) === 1;
  }

  /** Runs n fixed steps of 1/JSB_RATE s. */
  run(n: number): boolean {
    return this.m._jsb_run(n) === 1;
  }
}
