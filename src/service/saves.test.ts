import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import 'global-jsdom/register';
import config from './config.ts';
import logger from './logger.ts';
import { createSaveService } from './saves.ts';
import { DEFAULT_API_URL, RMT_ACCOUNT_STORAGE_KEY } from '../util/constant.ts';
import { createHash } from '../util/util.ts';
import type { SaveServiceAppRequestContext } from '../util/rmg-types.ts';

const createMockResponse = ({
    status = 200,
    statusText = 'OK',
    body = '',
    json,
}: {
    status?: number;
    statusText?: string;
    body?: string;
    json?: unknown;
} = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    statusText,
    text: async () => (json !== undefined ? JSON.stringify(json) : body),
    json: async () => (json !== undefined ? json : JSON.parse(body)),
});

describe('Saves', () => {
    let saves: ReturnType<typeof createSaveService>;

    beforeEach(() => {
        saves = createSaveService();
        window.localStorage.setItem(RMT_ACCOUNT_STORAGE_KEY, JSON.stringify({ id: 1, token: 'stored-token' }));
        mock.method(config, 'getComponent', () => 'rmp');
    });

    afterEach(() => {
        window.localStorage.clear();
        mock.restoreAll();
    });

    it('Reads token from rmg-home__account and picks up updates across requests', async t => {
        const mockFetch = t.mock.method(global, 'fetch', async () =>
            createMockResponse({ json: { saves: [], currentSaveId: undefined } })
        );

        const first = await saves.getSaveList();
        assert.equal(first.ok, true);
        assert.equal(mockFetch.mock.callCount(), 1);
        assert.equal(mockFetch.mock.calls[0].arguments[0], `${DEFAULT_API_URL}/saves`);
        assert.equal(
            (mockFetch.mock.calls[0].arguments[1]?.headers as Record<string, string>).Authorization,
            'Bearer stored-token'
        );

        // Simulate RMT refreshing token in localStorage
        window.localStorage.setItem(RMT_ACCOUNT_STORAGE_KEY, JSON.stringify({ id: 1, token: 'refreshed-token' }));

        await saves.getSaveList();
        assert.equal(
            (mockFetch.mock.calls[1].arguments[1]?.headers as Record<string, string>).Authorization,
            'Bearer refreshed-token'
        );
    });

    it('Returns NO_TOKEN when unauthenticated or stored account JSON is malformed', async t => {
        const mockFetch = t.mock.method(global, 'fetch', async () => createMockResponse({ json: { saves: [] } }));
        const warn = t.mock.method(logger, 'warn', () => {});

        window.localStorage.removeItem(RMT_ACCOUNT_STORAGE_KEY);
        const missingRes = await saves.getSaveList();
        assert.deepEqual(missingRes, {
            ok: false,
            status: 0,
            code: 'NO_TOKEN',
            message: 'No auth token available.',
        });

        window.localStorage.setItem(RMT_ACCOUNT_STORAGE_KEY, '{invalid-json');
        const brokenRes = await saves.getSaveList();
        assert.equal(brokenRes.ok, false);
        assert.equal(brokenRes.code, 'NO_TOKEN');
        assert.equal(warn.mock.callCount(), 1);
        assert.equal(mockFetch.mock.callCount(), 0);
    });

    it('Applies token and apiUrl override priority: options > configure > defaults', async t => {
        const mockFetch = t.mock.method(global, 'fetch', async () =>
            createMockResponse({ json: { saves: [], currentSaveId: 10 } })
        );

        saves.configure({
            apiUrl: 'http://localhost:3000/v1/',
            getToken: () => 'configured-token',
        });

        await saves.getSaveList();
        assert.equal(mockFetch.mock.calls[0].arguments[0], 'http://localhost:3000/v1/saves');
        assert.equal(
            (mockFetch.mock.calls[0].arguments[1]?.headers as Record<string, string>).Authorization,
            'Bearer configured-token'
        );

        await saves.getSaveList('rmg', {
            apiUrl: 'http://127.0.0.1:4000/v1',
            token: 'call-token',
        });
        assert.equal(mockFetch.mock.calls[1].arguments[0], 'http://127.0.0.1:4000/v1/saves');
        assert.equal(
            (mockFetch.mock.calls[1].arguments[1]?.headers as Record<string, string>).Authorization,
            'Bearer call-token'
        );
    });

    it('Resolves default appName from config and forwards explicit appName to transformRequest across all methods', async t => {
        const observed: { appName: string; endpoint: string }[] = [];
        saves.configure({
            transformRequest: (ctx: SaveServiceAppRequestContext) => {
                observed.push({ appName: ctx.appName, endpoint: ctx.endpoint });
                const nextUrl = new URL(ctx.url);
                nextUrl.searchParams.set('app', ctx.appName);
                return { url: nextUrl.toString(), init: ctx.init };
            },
        });

        const mockFetch = t.mock.method(global, 'fetch', async (url: string | URL | Request, init?: RequestInit) => {
            const urlStr = String(url);
            if (urlStr.includes('/saves/12/metadata')) {
                return createMockResponse({ status: 200 });
            }
            if (urlStr.includes('/share/12')) {
                return createMockResponse({ status: init?.method === 'POST' ? 201 : 204 });
            }
            if (urlStr.includes('/share/abcde1')) {
                return createMockResponse({ status: 200, body: '{"shared":true}' });
            }
            if (urlStr.includes('/saves/12')) {
                if (init?.method === 'PATCH') return createMockResponse({ json: { hash: 'h2' } });
                if (init?.method === 'DELETE') return createMockResponse({ status: 200 });
                return createMockResponse({ body: '{"graph":1}' });
            }
            if (init?.method === 'POST') {
                return createMockResponse({ json: { hash: 'h1' } });
            }
            return createMockResponse({ json: { saves: [], currentSaveId: 12 } });
        });

        // Omit appName -> defaults to current component ('rmp')
        await saves.getSaveList();
        await saves.getSave(12);
        await saves.createSave({ index: 'Tokyo', data: '{"a":1}' });
        await saves.updateSave(12, { data: '{"a":2}' });
        await saves.renameSave(12, 'Osaka');
        await saves.deleteSave(12);
        await saves.createShare(12);
        await saves.deleteShare(12);
        await saves.getShare('abcde1');

        // Explicit appName ('rmg')
        await saves.getSaveList('rmg');
        await saves.getSave('rmg', 12);
        await saves.createSave('rmg', { index: 'Tokyo', data: '{"a":1}' });
        await saves.updateSave('rmg', 12, { data: '{"a":2}' });
        await saves.renameSave('rmg', 12, 'Osaka');
        await saves.deleteSave('rmg', 12);
        await saves.createShare('rmg', 12);
        await saves.deleteShare('rmg', 12);
        await saves.getShare('rmg', 'abcde1');

        assert.equal(observed.length, 18);
        assert.deepEqual(
            observed.slice(0, 9).map(item => item.appName),
            Array(9).fill('rmp')
        );
        assert.deepEqual(
            observed.slice(9).map(item => item.appName),
            Array(9).fill('rmg')
        );
        assert.ok(String(mockFetch.mock.calls[0].arguments[0]).endsWith('/saves?app=rmp'));
        assert.ok(String(mockFetch.mock.calls[9].arguments[0]).endsWith('/saves?app=rmg'));
        assert.ok(String(mockFetch.mock.calls[17].arguments[0]).endsWith('/share/abcde1?app=rmg'));
    });

    it('Supports createSave and updateSave with auto SHA-256 hash, explicit hash, and baseHash', async t => {
        const mockFetch = t.mock.method(global, 'fetch', async () =>
            createMockResponse({ json: { hash: 'server-hash' } })
        );

        const data = '{"nodes":[1,2,3]}';
        const expectedHash = await createHash(data);

        const createRes = await saves.createSave({ index: 'Beijing', data });
        assert.deepEqual(createRes, { ok: true, status: 200, data: { hash: 'server-hash' } });
        assert.equal(mockFetch.mock.calls[0].arguments[0], `${DEFAULT_API_URL}/saves`);
        assert.equal(mockFetch.mock.calls[0].arguments[1]?.method, 'POST');
        assert.deepEqual(JSON.parse(String(mockFetch.mock.calls[0].arguments[1]?.body)), {
            index: 'Beijing',
            data,
            hash: expectedHash,
        });

        const updateRes = await saves.updateSave('rmp', 42, { data, baseHash: 'prev-hash' });
        assert.deepEqual(updateRes, { ok: true, status: 200, data: { hash: 'server-hash' } });
        assert.equal(mockFetch.mock.calls[1].arguments[0], `${DEFAULT_API_URL}/saves/42`);
        assert.equal(mockFetch.mock.calls[1].arguments[1]?.method, 'PATCH');
        assert.deepEqual(JSON.parse(String(mockFetch.mock.calls[1].arguments[1]?.body)), {
            data,
            hash: expectedHash,
            baseHash: 'prev-hash',
        });

        // Explicit hash bypasses recomputation and omits undefined baseHash
        await saves.updateSave(42, { data, hash: 'custom-hash' });
        assert.deepEqual(JSON.parse(String(mockFetch.mock.calls[2].arguments[1]?.body)), {
            data,
            hash: 'custom-hash',
        });
    });

    it('Supports getSave, renameSave, deleteSave, createShare, deleteShare, and public getShare', async t => {
        const mockFetch = t.mock.method(global, 'fetch', async (url: string | URL | Request, init?: RequestInit) => {
            const urlStr = String(url);
            if (urlStr.endsWith('/saves/7') && !init?.method) {
                return createMockResponse({ status: 200, body: '{"raw":"save"}' });
            }
            if (urlStr.endsWith('/saves/7/metadata') && init?.method === 'PATCH') {
                return createMockResponse({ status: 200 });
            }
            if (urlStr.endsWith('/saves/7') && init?.method === 'DELETE') {
                return createMockResponse({ status: 200 });
            }
            if (urlStr.endsWith('/share/7') && init?.method === 'POST') {
                return createMockResponse({ status: 201 });
            }
            if (urlStr.endsWith('/share/7') && init?.method === 'DELETE') {
                return createMockResponse({ status: 204 });
            }
            if (urlStr.endsWith('/share/7abc12')) {
                return createMockResponse({ status: 200, body: '{"shared":"data"}' });
            }
            throw new Error(`Unexpected request: ${urlStr}`);
        });

        const downloadRes = await saves.getSave(7);
        assert.deepEqual(downloadRes, { ok: true, status: 200, data: '{"raw":"save"}' });

        const renameRes = await saves.renameSave('rmp', 7, 'Shanghai');
        assert.deepEqual(renameRes, { ok: true, status: 200, data: undefined });
        assert.deepEqual(JSON.parse(String(mockFetch.mock.calls[1].arguments[1]?.body)), { index: 'Shanghai' });

        const deleteRes = await saves.deleteSave(7);
        assert.deepEqual(deleteRes, { ok: true, status: 200, data: undefined });

        const createShareRes = await saves.createShare(7);
        assert.deepEqual(createShareRes, { ok: true, status: 201, data: undefined });

        const deleteShareRes = await saves.deleteShare(7);
        assert.deepEqual(deleteShareRes, { ok: true, status: 204, data: undefined });

        // getShare works without any stored token
        window.localStorage.removeItem(RMT_ACCOUNT_STORAGE_KEY);
        const getShareRes = await saves.getShare('7abc12');
        assert.deepEqual(getShareRes, { ok: true, status: 200, data: '{"shared":"data"}' });
        assert.equal(
            (mockFetch.mock.calls[5].arguments[1]?.headers as Record<string, string>).Authorization,
            undefined
        );
    });

    it('Maps HTTP error statuses, invokes onUnauthorized on 401, and catches network errors', async t => {
        const onUnauthorized = t.mock.fn();
        saves.configure({ onUnauthorized });

        const statuses: [number, string, string][] = [
            [400, 'BAD_REQUEST', 'Save name already exists.'],
            [401, 'UNAUTHORIZED', 'Please authenticate'],
            [403, 'FORBIDDEN', 'Save user not match.'],
            [404, 'NOT_FOUND', 'Save not found.'],
            [409, 'CONFLICT', 'Save in the cloud is newer.'],
            [413, 'PAYLOAD_TOO_LARGE', 'Save is too big.'],
            [500, 'UNKNOWN', 'Internal Server Error'],
        ];

        for (const [status, expectedCode, message] of statuses) {
            t.mock.method(global, 'fetch', async () => createMockResponse({ status, body: message }));
            const res = await saves.renameSave(1, 'Name');
            assert.deepEqual(res, {
                ok: false,
                status,
                code: expectedCode,
                message,
            });
        }

        assert.equal(onUnauthorized.mock.callCount(), 1);

        t.mock.method(global, 'fetch', async () => {
            throw new Error('Failed to fetch');
        });
        const netRes = await saves.getSaveList();
        assert.deepEqual(netRes, {
            ok: false,
            status: 0,
            code: 'NETWORK_ERROR',
            message: 'Failed to fetch',
        });
    });

    it('Forwards AbortSignal from options to fetch', async t => {
        const controller = new AbortController();
        const mockFetch = t.mock.method(global, 'fetch', async () =>
            createMockResponse({ json: { saves: [], currentSaveId: undefined } })
        );

        await saves.getSaveList({ signal: controller.signal });
        assert.strictEqual(mockFetch.mock.calls[0].arguments[1]?.signal, controller.signal);
    });
});
