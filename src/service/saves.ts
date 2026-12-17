import config from './config.ts';
import logger from './logger.ts';
import { DEFAULT_API_URL, RMT_ACCOUNT_STORAGE_KEY, SAVE_API_ENDPOINT } from '../util/constant.ts';
import { createHash } from '../util/util.ts';
import type {
    APISaveList,
    CreateSavePayload,
    CreateSaveResponse,
    SaveApiErrorCode,
    SaveApiResult,
    SaveRequestOptions,
    SaveServiceConfig,
    UpdateSavePayload,
    UpdateSaveResponse,
} from '../util/rmg-types.ts';

const resolveAppName = (appName?: string): string => {
    return appName ? appName : config.getComponent();
};

const normalizeApiUrl = (apiUrl: string): string => {
    let end = apiUrl.length;
    while (end > 0 && apiUrl[end - 1] === '/') {
        end -= 1;
    }
    return apiUrl.slice(0, end);
};

const readTokenFromStorage = (): string | undefined => {
    try {
        const raw = window.localStorage.getItem(RMT_ACCOUNT_STORAGE_KEY);
        if (!raw) return undefined;
        const parsed = JSON.parse(raw) as { token?: unknown };
        return typeof parsed?.token === 'string' && parsed.token ? parsed.token : undefined;
    } catch (e) {
        logger.warn('Failed to parse stored account token from localStorage', e);
        return undefined;
    }
};

const mapStatusToErrorCode = (status: number): SaveApiErrorCode => {
    switch (status) {
        case 400:
            return 'BAD_REQUEST';
        case 401:
            return 'UNAUTHORIZED';
        case 403:
            return 'FORBIDDEN';
        case 404:
            return 'NOT_FOUND';
        case 409:
            return 'CONFLICT';
        case 413:
            return 'PAYLOAD_TOO_LARGE';
        default:
            return 'UNKNOWN';
    }
};

export const createSaveService = () => {
    let serviceConfig: SaveServiceConfig = {
        apiUrl: DEFAULT_API_URL,
    };

    const configure = (partialConfig: Partial<SaveServiceConfig>) => {
        serviceConfig = { ...serviceConfig, ...partialConfig };
    };

    const resolveToken = (options?: SaveRequestOptions): string | undefined => {
        return options?.token ?? serviceConfig.getToken?.() ?? readTokenFromStorage();
    };

    const request = async <T>({
        appName,
        endpoint,
        init,
        options,
        authRequired = true,
        parseResponse,
    }: {
        appName: string;
        endpoint: string;
        init?: RequestInit;
        options?: SaveRequestOptions;
        authRequired?: boolean;
        parseResponse: (res: Response) => Promise<T>;
    }): Promise<SaveApiResult<T>> => {
        const token = authRequired ? resolveToken(options) : options?.token;
        if (authRequired && !token) {
            return {
                ok: false,
                status: 0,
                code: 'NO_TOKEN',
                message: 'No auth token available.',
            };
        }

        const headers: Record<string, string> = {
            accept: 'application/json',
            'Content-Type': 'application/json',
            'Cache-Control': 'no-cache',
        };
        if (token) {
            headers.Authorization = `Bearer ${token}`;
        }

        const baseUrl = normalizeApiUrl(options?.apiUrl ?? serviceConfig.apiUrl);
        const url = `${baseUrl}${endpoint}`;
        const requestInit: RequestInit = {
            headers,
            ...init,
            ...(options?.signal ? { signal: options.signal } : {}),
        };

        const transformed = serviceConfig.transformRequest
            ? serviceConfig.transformRequest({ appName, endpoint, url, init: requestInit })
            : { url, init: requestInit };

        let res: Response;
        try {
            res = await fetch(transformed.url, transformed.init);
        } catch (e) {
            return {
                ok: false,
                status: 0,
                code: 'NETWORK_ERROR',
                message: e instanceof Error ? e.message : String(e),
            };
        }

        if (!res.ok) {
            let message = res.statusText || 'Request failed';
            try {
                const text = await res.text();
                if (text) message = text;
            } catch {
                // fallback to statusText
            }
            if (res.status === 401) {
                serviceConfig.onUnauthorized?.();
            }
            return {
                ok: false,
                status: res.status,
                code: mapStatusToErrorCode(res.status),
                message,
            };
        }

        try {
            const data = await parseResponse(res);
            return {
                ok: true,
                status: res.status,
                data,
            };
        } catch (e) {
            return {
                ok: false,
                status: res.status,
                code: 'UNKNOWN',
                message: e instanceof Error ? e.message : String(e),
            };
        }
    };

    function getSaveList(options?: SaveRequestOptions): Promise<SaveApiResult<APISaveList>>;
    function getSaveList(appName: string, options?: SaveRequestOptions): Promise<SaveApiResult<APISaveList>>;
    async function getSaveList(
        appNameOrOptions?: string | SaveRequestOptions,
        maybeOptions?: SaveRequestOptions
    ): Promise<SaveApiResult<APISaveList>> {
        const hasAppName = typeof appNameOrOptions === 'string';
        const appName = resolveAppName(hasAppName ? appNameOrOptions : undefined);
        const options = hasAppName ? maybeOptions : appNameOrOptions;
        return request({
            appName,
            endpoint: SAVE_API_ENDPOINT.SAVES,
            options,
            parseResponse: async res => (await res.json()) as APISaveList,
        });
    }

    function getSave(saveId: number, options?: SaveRequestOptions): Promise<SaveApiResult<string>>;
    function getSave(appName: string, saveId: number, options?: SaveRequestOptions): Promise<SaveApiResult<string>>;
    async function getSave(
        appNameOrSaveId: string | number,
        saveIdOrOptions?: number | SaveRequestOptions,
        maybeOptions?: SaveRequestOptions
    ): Promise<SaveApiResult<string>> {
        const hasAppName = typeof appNameOrSaveId === 'string';
        const appName = resolveAppName(hasAppName ? appNameOrSaveId : undefined);
        const saveId = hasAppName ? (saveIdOrOptions as number) : appNameOrSaveId;
        const options = hasAppName ? maybeOptions : (saveIdOrOptions as SaveRequestOptions | undefined);
        return request({
            appName,
            endpoint: `${SAVE_API_ENDPOINT.SAVES}/${saveId}`,
            options,
            parseResponse: res => res.text(),
        });
    }

    function createSave(
        payload: CreateSavePayload,
        options?: SaveRequestOptions
    ): Promise<SaveApiResult<CreateSaveResponse>>;
    function createSave(
        appName: string,
        payload: CreateSavePayload,
        options?: SaveRequestOptions
    ): Promise<SaveApiResult<CreateSaveResponse>>;
    async function createSave(
        appNameOrPayload: string | CreateSavePayload,
        payloadOrOptions?: CreateSavePayload | SaveRequestOptions,
        maybeOptions?: SaveRequestOptions
    ): Promise<SaveApiResult<CreateSaveResponse>> {
        const hasAppName = typeof appNameOrPayload === 'string';
        const appName = resolveAppName(hasAppName ? appNameOrPayload : undefined);
        const payload = hasAppName ? (payloadOrOptions as CreateSavePayload) : appNameOrPayload;
        const options = hasAppName ? maybeOptions : (payloadOrOptions as SaveRequestOptions | undefined);
        const hash = payload.hash ?? (await createHash(payload.data));
        return request({
            appName,
            endpoint: SAVE_API_ENDPOINT.SAVES,
            init: {
                method: 'POST',
                body: JSON.stringify({ index: payload.index, data: payload.data, hash }),
            },
            options,
            parseResponse: async res => (await res.json()) as CreateSaveResponse,
        });
    }

    function updateSave(
        saveId: number,
        payload: UpdateSavePayload,
        options?: SaveRequestOptions
    ): Promise<SaveApiResult<UpdateSaveResponse>>;
    function updateSave(
        appName: string,
        saveId: number,
        payload: UpdateSavePayload,
        options?: SaveRequestOptions
    ): Promise<SaveApiResult<UpdateSaveResponse>>;
    async function updateSave(
        appNameOrSaveId: string | number,
        saveIdOrPayload: number | UpdateSavePayload,
        payloadOrOptions?: UpdateSavePayload | SaveRequestOptions,
        maybeOptions?: SaveRequestOptions
    ): Promise<SaveApiResult<UpdateSaveResponse>> {
        const hasAppName = typeof appNameOrSaveId === 'string';
        const appName = resolveAppName(hasAppName ? appNameOrSaveId : undefined);
        const saveId = hasAppName ? (saveIdOrPayload as number) : appNameOrSaveId;
        const payload = hasAppName ? (payloadOrOptions as UpdateSavePayload) : (saveIdOrPayload as UpdateSavePayload);
        const options = hasAppName ? maybeOptions : (payloadOrOptions as SaveRequestOptions | undefined);
        const hash = payload.hash ?? (await createHash(payload.data));
        const body: { data: string; hash: string; baseHash?: string } = {
            data: payload.data,
            hash,
        };
        if (payload.baseHash !== undefined) {
            body.baseHash = payload.baseHash;
        }
        return request({
            appName,
            endpoint: `${SAVE_API_ENDPOINT.SAVES}/${saveId}`,
            init: {
                method: 'PATCH',
                body: JSON.stringify(body),
            },
            options,
            parseResponse: async res => (await res.json()) as UpdateSaveResponse,
        });
    }

    function renameSave(saveId: number, newName: string, options?: SaveRequestOptions): Promise<SaveApiResult<void>>;
    function renameSave(
        appName: string,
        saveId: number,
        newName: string,
        options?: SaveRequestOptions
    ): Promise<SaveApiResult<void>>;
    async function renameSave(
        appNameOrSaveId: string | number,
        saveIdOrNewName: number | string,
        newNameOrOptions?: string | SaveRequestOptions,
        maybeOptions?: SaveRequestOptions
    ): Promise<SaveApiResult<void>> {
        const hasAppName = typeof appNameOrSaveId === 'string';
        const appName = resolveAppName(hasAppName ? appNameOrSaveId : undefined);
        const saveId = hasAppName ? (saveIdOrNewName as number) : appNameOrSaveId;
        const newName = hasAppName ? (newNameOrOptions as string) : (saveIdOrNewName as string);
        const options = hasAppName ? maybeOptions : (newNameOrOptions as SaveRequestOptions | undefined);
        return request({
            appName,
            endpoint: `${SAVE_API_ENDPOINT.SAVES}/${saveId}/metadata`,
            init: {
                method: 'PATCH',
                body: JSON.stringify({ index: newName }),
            },
            options,
            parseResponse: async () => undefined,
        });
    }

    function deleteSave(saveId: number, options?: SaveRequestOptions): Promise<SaveApiResult<void>>;
    function deleteSave(appName: string, saveId: number, options?: SaveRequestOptions): Promise<SaveApiResult<void>>;
    async function deleteSave(
        appNameOrSaveId: string | number,
        saveIdOrOptions?: number | SaveRequestOptions,
        maybeOptions?: SaveRequestOptions
    ): Promise<SaveApiResult<void>> {
        const hasAppName = typeof appNameOrSaveId === 'string';
        const appName = resolveAppName(hasAppName ? appNameOrSaveId : undefined);
        const saveId = hasAppName ? (saveIdOrOptions as number) : appNameOrSaveId;
        const options = hasAppName ? maybeOptions : (saveIdOrOptions as SaveRequestOptions | undefined);
        return request({
            appName,
            endpoint: `${SAVE_API_ENDPOINT.SAVES}/${saveId}`,
            init: {
                method: 'DELETE',
            },
            options,
            parseResponse: async () => undefined,
        });
    }

    function createShare(saveId: number, options?: SaveRequestOptions): Promise<SaveApiResult<void>>;
    function createShare(appName: string, saveId: number, options?: SaveRequestOptions): Promise<SaveApiResult<void>>;
    async function createShare(
        appNameOrSaveId: string | number,
        saveIdOrOptions?: number | SaveRequestOptions,
        maybeOptions?: SaveRequestOptions
    ): Promise<SaveApiResult<void>> {
        const hasAppName = typeof appNameOrSaveId === 'string';
        const appName = resolveAppName(hasAppName ? appNameOrSaveId : undefined);
        const saveId = hasAppName ? (saveIdOrOptions as number) : appNameOrSaveId;
        const options = hasAppName ? maybeOptions : (saveIdOrOptions as SaveRequestOptions | undefined);
        return request({
            appName,
            endpoint: `${SAVE_API_ENDPOINT.SHARE}/${saveId}`,
            init: {
                method: 'POST',
            },
            options,
            parseResponse: async () => undefined,
        });
    }

    function deleteShare(saveId: number, options?: SaveRequestOptions): Promise<SaveApiResult<void>>;
    function deleteShare(appName: string, saveId: number, options?: SaveRequestOptions): Promise<SaveApiResult<void>>;
    async function deleteShare(
        appNameOrSaveId: string | number,
        saveIdOrOptions?: number | SaveRequestOptions,
        maybeOptions?: SaveRequestOptions
    ): Promise<SaveApiResult<void>> {
        const hasAppName = typeof appNameOrSaveId === 'string';
        const appName = resolveAppName(hasAppName ? appNameOrSaveId : undefined);
        const saveId = hasAppName ? (saveIdOrOptions as number) : appNameOrSaveId;
        const options = hasAppName ? maybeOptions : (saveIdOrOptions as SaveRequestOptions | undefined);
        return request({
            appName,
            endpoint: `${SAVE_API_ENDPOINT.SHARE}/${saveId}`,
            init: {
                method: 'DELETE',
            },
            options,
            parseResponse: async () => undefined,
        });
    }

    function getShare(shareId: string, options?: SaveRequestOptions): Promise<SaveApiResult<string>>;
    function getShare(appName: string, shareId: string, options?: SaveRequestOptions): Promise<SaveApiResult<string>>;
    async function getShare(
        appNameOrShareId: string,
        shareIdOrOptions?: string | SaveRequestOptions,
        maybeOptions?: SaveRequestOptions
    ): Promise<SaveApiResult<string>> {
        const hasAppName = typeof shareIdOrOptions === 'string';
        const appName = resolveAppName(hasAppName ? appNameOrShareId : undefined);
        const shareId = hasAppName ? shareIdOrOptions : appNameOrShareId;
        const options = hasAppName ? maybeOptions : shareIdOrOptions;
        return request({
            appName,
            endpoint: `${SAVE_API_ENDPOINT.SHARE}/${encodeURIComponent(shareId)}`,
            options,
            authRequired: false,
            parseResponse: res => res.text(),
        });
    }

    return {
        configure,
        getSaveList,
        getSave,
        createSave,
        updateSave,
        renameSave,
        deleteSave,
        createShare,
        deleteShare,
        getShare,
    };
};

export default createSaveService();
