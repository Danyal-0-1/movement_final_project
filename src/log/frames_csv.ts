/**
 * S2/S4: frames.csv, one decoded row per record, with its arrival time and all its fields (brief §3.2).
 * Pod rows also carry what S4 found: held, gap, restart, status.
 */
import type { PhoneRec, PodSample, StatusRec } from '../core/types.js';

export const FRAMES_HEADER =
  't_arrival_ns,t_wall_ms,kind,id,name,batt,qx,qy,qz,qw,count,ms,legacy,held,gap,restart,status,px,py,pz,text';

function csvText(s: string): string {
  return `"${s.replace(/"/g, '""').replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`;
}

export function podRow(s: PodSample, tWallMs: number): string {
  const r = s.rec;
  return (
    `${r.tArrivalNs},${tWallMs},pod,${r.id},${r.name},${r.batt},${r.q.x},${r.q.y},${r.q.z},${r.q.w},` +
    `${r.count},${r.ms},${r.legacy ? 1 : 0},${s.held ? 1 : 0},${s.gap},${s.restart ? 1 : 0},${s.status},,,,\n`
  );
}

export function statusRow(r: StatusRec, tWallMs: number): string {
  return `${r.tArrivalNs},${tWallMs},status,,,,,,,,,,,,,,,,,,${csvText(r.text)}\n`;
}

export function phoneRow(r: PhoneRec, tWallMs: number): string {
  const p = r.pos ? `${r.pos[0]},${r.pos[1]},${r.pos[2]}` : ',,';
  return `${r.tArrivalNs},${tWallMs},phone,,Hips,,${r.q.x},${r.q.y},${r.q.z},${r.q.w},,,,,,,,${p},\n`;
}
