export enum RmgEnv {
    DEV = 'DEV',
    UAT = 'UAT',
    PRD = 'PRD',
}

export type RmgInstance = 'Org' | 'GitHub' | 'GitLab' | 'Tauri' | 'AppStore' | 'localhost' | 'unknown';

type RMNotificationType = 'info' | 'success' | 'warning' | 'error';

export type RMNotification = {
    id: string;
    title: string;
    message: string;
    type: RMNotificationType;
    duration: number;
    source: string;
};

export interface SaveShareInfo {
    s: string;
    validUntil: string | null;
}

export interface APISaveInfo {
    index: string;
    id: number;
    hash: string;
    lastUpdateAt: string;
    share?: SaveShareInfo;
}

export interface APISaveList {
    saves: APISaveInfo[];
    currentSaveId?: number;
}

export interface CreateSavePayload {
    index: string;
    data: string;
    hash?: string;
}

export interface CreateSaveResponse {
    id?: number;
    hash: string;
}

export interface UpdateSavePayload {
    data: string;
    hash?: string;
    baseHash?: string;
}

export interface UpdateSaveResponse {
    hash: string;
    lastUpdateAt?: string;
}

export type SaveApiErrorCode =
    | 'UNAUTHORIZED'
    | 'CONFLICT'
    | 'NOT_FOUND'
    | 'BAD_REQUEST'
    | 'FORBIDDEN'
    | 'PAYLOAD_TOO_LARGE'
    | 'NETWORK_ERROR'
    | 'NO_TOKEN'
    | 'UNKNOWN';

export interface SaveApiSuccess<T = void> {
    ok: true;
    status: number;
    data: T;
}

export interface SaveApiFailure {
    ok: false;
    status: number;
    code: SaveApiErrorCode;
    message: string;
}

export type SaveApiResult<T = void> = SaveApiSuccess<T> | SaveApiFailure;

export interface SaveRequestOptions {
    token?: string;
    apiUrl?: string;
    signal?: AbortSignal;
}

export interface SaveServiceAppRequestContext {
    appName: string;
    endpoint: string;
    url: string;
    init: RequestInit;
}

export interface SaveServiceConfig {
    apiUrl: string;
    getToken?: () => string | undefined;
    onUnauthorized?: () => void;
    transformRequest?: (ctx: SaveServiceAppRequestContext) => { url: string; init: RequestInit };
}
