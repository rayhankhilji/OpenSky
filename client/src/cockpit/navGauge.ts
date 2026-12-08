import { Dyn, face, Gauge, label, needle, rimShadow, ticks, type GaugeData } from './gauges';

const rad = (d: number) => (d * Math.PI) / 180;

/** VOR/ILS course deviation indicator, or (adf=true) an ADF bearing indicator. */
export class NavGauge extends Gauge {
  private dev = new Dyn(3, 0.9);
  private brg = new Dyn(3, 0.6);
  private hdg = 0;
  constructor(private title: string, private active: boolean, private adf = false, size = 224) {
    super(size);
    this.interval = 1 / 15;
  }
  protected step(d: GaugeData, dt: number): void {
    this.hdg = d.heading;
    // Cosmetic but live: VOR 1 tracks the heading bug as the selected course; ADF points at a fixed beacon bearing.
    const off = ((d.heading - d.hdgBug + 540) % 360) - 180;
    this.dev.update(this.active ? Math.max(-1, Math.min(1, off / 10)) : 0, dt);
    this.brg.updateAngle(40 - d.heading, dt);
  }
  protected drawBg(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    face(ctx, cx, cy, r);
    const R = r * 0.92;
    if (!this.adf) {
      ticks(ctx, cx, cy, R * 0.86, R, 0, 360, 72, R * 0.012);
      ticks(ctx, cx, cy, R * 0.8, R, 0, 360, 36, R * 0.022);
      // Course dots.
      ctx.fillStyle = '#f2f0e6';
      for (let i = -5; i <= 5; i++) {
        if (i === 0) continue;
        ctx.beginPath();
        ctx.arc(cx + i * R * 0.11, cy + R * 0.12, R * 0.022, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = '#f2f0e6';
      ctx.lineWidth = R * 0.02;
      ctx.beginPath();
      ctx.arc(cx, cy + R * 0.12, R * 0.08, 0, Math.PI * 2);
      ctx.stroke();
    }
    label(ctx, this.title, cx, cy - R * 0.3, R * 0.11, '#d8d6cf', 700);
    rimShadow(ctx, cx, cy, r);
  }
  protected drawDyn(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, d: GaugeData): void {
    const R = r * 0.92;
    if (this.adf) {
      // Rotating compass card (heading at top) with bearing pointer.
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rad(-this.hdg));
      ticks(ctx, 0, 0, R * 0.84, R * 0.98, 0, 360, 36, R * 0.02);
      for (let a = 0; a < 360; a += 30) {
        const t = a === 0 ? 'N' : a === 90 ? 'E' : a === 180 ? 'S' : a === 270 ? 'W' : String(a / 10);
        ctx.save();
        ctx.rotate(rad(a));
        label(ctx, t, 0, -R * 0.68, R * 0.15, '#f2f0e6', 600);
        ctx.restore();
      }
      ctx.restore();
      needle(ctx, cx, cy, R * 0.78, this.brg.v, R * 0.05, { tip: 'arrow', color: '#ffd23a', tail: R * 0.6 });
      return;
    }
    // Course card: selected course (bug) at top.
    const crs = Math.round(d.hdgBug);
    ctx.save();
    ctx.translate(cx, cy);
    for (let a = 0; a < 360; a += 30) {
      const v = (crs + a) % 360;
      ctx.save();
      ctx.rotate(rad(a));
      label(ctx, String(Math.round(v / 10)).padStart(2, '0'), 0, -R * 0.68, R * 0.13, '#f2f0e6', 600);
      ctx.restore();
    }
    ctx.restore();
    ctx.fillStyle = '#ffd23a';
    ctx.beginPath();
    ctx.moveTo(cx, cy - R * 0.8);
    ctx.lineTo(cx - R * 0.06, cy - R * 0.92);
    ctx.lineTo(cx + R * 0.06, cy - R * 0.92);
    ctx.fill();
    // TO/FROM or NAV flag.
    if (this.active) label(ctx, 'TO', cx + R * 0.34, cy - R * 0.12, R * 0.12, '#f2f0e6', 700);
    else {
      ctx.fillStyle = '#d52222';
      ctx.fillRect(cx + R * 0.22, cy - R * 0.22, R * 0.3, R * 0.16);
      label(ctx, 'NAV', cx + R * 0.37, cy - R * 0.14, R * 0.11, '#fff', 800);
    }
    // Deviation needle.
    const x = cx + this.dev.v * R * 0.55;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = R * 0.03;
    ctx.shadowOffsetY = R * 0.02;
    ctx.fillStyle = '#f4f3ee';
    ctx.fillRect(x - R * 0.018, cy - R * 0.62, R * 0.036, R * 1.12);
    ctx.restore();
  }
}
