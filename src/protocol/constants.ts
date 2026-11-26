/** S3: the constants of the Mesquite byte stream (brief §2.1–2.3). */

export const SYNC0 = 0xaa;
export const SYNC1 = 0x55;

/** In the id position: a hub status record follows. */
export const ID_STATUS = 0xfe;
/** In the id position: a command frame, computer → hub only. Never appears hub → computer. */
export const ID_COMMAND = 0xfc;
/** In the id position: reserved for control traffic. Never appears hub → computer. */
export const ID_RESERVED = 0xff;

export const POD_FRAME_BYTES = 16;
export const MAX_POD_ID = 16;

/** int16 = trunc(x × 32767). Decode by dividing by 32767. */
export const Q_SCALE = 32767;

/** Pod names by id (brief §2.1). A full suit usually uses 0–14. */
export const POD_NAMES = [
  'Head',
  'Spine',
  'HipsAlt',
  'LeftArm',
  'LeftForeArm',
  'LeftHand',
  'RightArm',
  'RightForeArm',
  'RightHand',
  'LeftUpLeg',
  'LeftLeg',
  'LeftFoot',
  'RightUpLeg',
  'RightLeg',
  'RightFoot',
  'LeftShoulder',
  'RightShoulder',
] as const;

export type PodName = (typeof POD_NAMES)[number];

export function podIdByName(name: string): number {
  return (POD_NAMES as readonly string[]).indexOf(name);
}

/** The optional phone, worn on the hips, sends its pose under this name. */
export const PHONE_BONE = 'Hips';

/** Commands, computer → hub (brief §2.3). These two are the only ones the bridge may ever send. */
export const CMD_REBOOT_ALL = 0x01;
export const CMD_PING = 0x02;
export const MAX_CMD_PAYLOAD = 16;

export const BYTE_LBRACE = 0x7b;
export const BYTE_NEWLINE = 0x0a;
