import { SharedFile, SharedFolder } from './navigation';

export const CRACHAS_SYSTEM_KEY = 'crachas' as const;
export const CRACHAS_FOLDER_NAME = 'Crachás' as const;

export const BADGE_CANVAS_WIDTH = 1000 as const;
export const BADGE_CANVAS_HEIGHT = 1414 as const;

export type BadgeRolePreset =
  | 'operador_digital'
  | 'operador_comercial'
  | 'supervisor_digital'
  | 'supervisor_comercial'
  | 'gerente'
  | 'customizado';

export type BadgeGender = 'feminino' | 'masculino';

export interface BadgePhotoTransform {
  /** Zoom multiplier: 1.0 to 3.0 (default 1.0) */
  zoom: number;
  /** Horizontal pan in 1000x1414 canvas pixels: -400 to 400 (default 0) */
  offsetX: number;
  /** Vertical pan in 1000x1414 canvas pixels: -400 to 400 (default 0) */
  offsetY: number;
}

export interface BadgeConfig {
  name: string;
  rolePreset: BadgeRolePreset;
  customRole?: string;
  gender: BadgeGender;
  transform: BadgePhotoTransform;
}

export interface BadgeRoleOption {
  id: BadgeRolePreset;
  label: string;
}

export const BADGE_ROLE_OPTIONS: ReadonlyArray<BadgeRoleOption> = [
  { id: 'operador_digital', label: 'Operador Digital' },
  { id: 'operador_comercial', label: 'Operador Comercial' },
  { id: 'supervisor_digital', label: 'Supervisor Digital' },
  { id: 'supervisor_comercial', label: 'Supervisor Comercial' },
  { id: 'gerente', label: 'Gerente' },
  { id: 'customizado', label: 'Customizado' },
] as const;

export const DEFAULT_BADGE_TRANSFORM: BadgePhotoTransform = {
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
};

export interface SaveBadgeRequest {
  /** Collaborator name (used to derive UPPERCASE.png filename on server) */
  name: string;
  /** Resolved uppercase role label displayed on the badge */
  roleLabel: string;
  /** Selected gender */
  gender: BadgeGender;
  /** Data URL (`data:image/png;base64,...`) or raw base64 PNG payload */
  imageBase64: string;
  /** Optional note stored on the file in Arquivos */
  note?: string | null;
}

export interface SaveBadgeResponse {
  file: SharedFile;
  folder: SharedFolder;
}
