import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import 'global-jsdom/register';
import { downloadAs, downloadBlobAs, MAX_EXPORT_CHUNK_SIZE } from './download.ts';

type MockInvokeCall = {
    cmd: string;
    args?: unknown;
    options?: { headers?: Record<string, string> };
};

type WindowWithTauri = Window & {
    __TAURI__?: {
        core?: {
            invoke?: (cmd: string, args?: unknown, options?: { headers?: Record<string, string> }) => Promise<unknown>;
        };
    };
};

describe('Download', () => {
    const originalCreateObjectURL = window.URL.createObjectURL;
    const originalRevokeObjectURL = window.URL.revokeObjectURL;
    const originalAnchorClick = HTMLAnchorElement.prototype.click;
    const originalParentDescriptor = Object.getOwnPropertyDescriptor(window, 'parent');

    afterEach(() => {
        delete (window as WindowWithTauri).__TAURI__;
        if (originalParentDescriptor) {
            Object.defineProperty(window, 'parent', originalParentDescriptor);
        }
        window.URL.createObjectURL = originalCreateObjectURL;
        window.URL.revokeObjectURL = originalRevokeObjectURL;
        HTMLAnchorElement.prototype.click = originalAnchorClick;
        document.body.innerHTML = '';
    });

    it('Falls back to browser anchor download outside Tauri', async () => {
        let createdBlob: Blob | undefined;
        let revokedUrl: string | undefined;
        let clickedFilename: string | undefined;
        let clickedHref: string | undefined;

        window.URL.createObjectURL = (blob: Blob | MediaSource) => {
            createdBlob = blob as Blob;
            return 'blob:test-browser';
        };
        window.URL.revokeObjectURL = (url: string) => {
            revokedUrl = url;
        };
        HTMLAnchorElement.prototype.click = function () {
            clickedFilename = this.download;
            clickedHref = this.href;
        };

        await downloadBlobAs('map.json', new Blob(['{"ok":true}'], { type: 'application/json' }));

        assert.equal(clickedFilename, 'map.json');
        assert.equal(clickedHref, 'blob:test-browser');
        assert.equal(revokedUrl, 'blob:test-browser');
        assert.equal(await createdBlob?.text(), '{"ok":true}');
        assert.equal(document.body.querySelectorAll('a').length, 0);
    });

    it('Streams multi-chunk binary data via Tauri file export commands', async () => {
        const calls: MockInvokeCall[] = [];
        (window as WindowWithTauri).__TAURI__ = {
            core: {
                invoke: async (cmd, args, options) => {
                    calls.push({ cmd, args, options });
                    if (cmd === 'begin_file_export') {
                        return 'session-1';
                    }
                    return undefined;
                },
            },
        };

        const totalSize = MAX_EXPORT_CHUNK_SIZE * 2 + 123;
        const payload = new Uint8Array(totalSize);
        for (let i = 0; i < totalSize; i++) {
            payload[i] = i % 251;
        }

        await downloadBlobAs('large.bin', new Blob([payload], { type: 'application/octet-stream' }));

        assert.equal(calls.length, 5);
        assert.deepEqual(calls[0], { cmd: 'begin_file_export', args: { filename: 'large.bin' }, options: undefined });

        const appended = calls.slice(1, 4);
        assert.deepEqual(
            appended.map(c => c.cmd),
            ['append_file_export', 'append_file_export', 'append_file_export']
        );
        assert.deepEqual(
            appended.map(c => (c.args as Uint8Array).byteLength),
            [MAX_EXPORT_CHUNK_SIZE, MAX_EXPORT_CHUNK_SIZE, 123]
        );
        for (const call of appended) {
            assert.deepEqual(call.options, { headers: { 'x-rmt-export-id': 'session-1' } });
        }

        const reconstructed = new Uint8Array(totalSize);
        let offset = 0;
        for (const call of appended) {
            const chunk = call.args as Uint8Array;
            reconstructed.set(chunk, offset);
            offset += chunk.byteLength;
        }
        assert.deepEqual(reconstructed, payload);

        assert.deepEqual(calls[4], {
            cmd: 'finish_file_export',
            args: { exportId: 'session-1' },
            options: undefined,
        });
    });

    it('Exports empty 0-byte Blob in Tauri without append calls', async () => {
        const calls: MockInvokeCall[] = [];
        (window as WindowWithTauri).__TAURI__ = {
            core: {
                invoke: async (cmd, args, options) => {
                    calls.push({ cmd, args, options });
                    if (cmd === 'begin_file_export') {
                        return 'session-empty';
                    }
                    return undefined;
                },
            },
        };

        await downloadBlobAs('empty.txt', new Blob([], { type: 'text/plain' }));

        assert.deepEqual(
            calls.map(c => c.cmd),
            ['begin_file_export', 'finish_file_export']
        );
    });

    it('Uses window.parent.__TAURI__ when running inside an iframe', async () => {
        const calls: MockInvokeCall[] = [];
        const fakeParent = {
            __TAURI__: {
                core: {
                    invoke: async (cmd: string, args?: unknown, options?: { headers?: Record<string, string> }) => {
                        calls.push({ cmd, args, options });
                        if (cmd === 'begin_file_export') {
                            return 'iframe-session';
                        }
                        return undefined;
                    },
                },
            },
        };
        Object.defineProperty(window, 'parent', { configurable: true, value: fakeParent });

        await downloadBlobAs('iframe.json', new Blob(['{}'], { type: 'application/json' }));

        assert.deepEqual(
            calls.map(c => c.cmd),
            ['begin_file_export', 'append_file_export', 'finish_file_export']
        );
    });

    it('Falls back to browser download when Tauri host lacks begin_file_export', async () => {
        const calls: string[] = [];
        let clickedFilename: string | undefined;

        (window as WindowWithTauri).__TAURI__ = {
            core: {
                invoke: async cmd => {
                    calls.push(cmd);
                    throw 'Command begin_file_export not found';
                },
            },
        };
        window.URL.createObjectURL = () => 'blob:fallback';
        window.URL.revokeObjectURL = () => {};
        HTMLAnchorElement.prototype.click = function () {
            clickedFilename = this.download;
        };

        await downloadBlobAs('legacy.json', new Blob(['{}'], { type: 'application/json' }));

        assert.deepEqual(calls, ['begin_file_export']);
        assert.equal(clickedFilename, 'legacy.json');
    });

    it('Aborts export session when append_file_export fails', async () => {
        const calls: MockInvokeCall[] = [];
        (window as WindowWithTauri).__TAURI__ = {
            core: {
                invoke: async (cmd, args, options) => {
                    calls.push({ cmd, args, options });
                    if (cmd === 'begin_file_export') {
                        return 'session-abort';
                    }
                    if (cmd === 'append_file_export') {
                        throw new Error('disk full');
                    }
                    return undefined;
                },
            },
        };

        await assert.rejects(
            downloadBlobAs('fail.json', new Blob(['data'], { type: 'application/json' })),
            /disk full/
        );

        assert.deepEqual(
            calls.map(c => c.cmd),
            ['begin_file_export', 'append_file_export', 'abort_file_export']
        );
        assert.deepEqual(calls[2].args, { exportId: 'session-abort' });
    });

    it('Does not call abort_file_export when finish_file_export fails', async () => {
        const calls: string[] = [];
        (window as WindowWithTauri).__TAURI__ = {
            core: {
                invoke: async cmd => {
                    calls.push(cmd);
                    if (cmd === 'begin_file_export') {
                        return 'session-finish-err';
                    }
                    if (cmd === 'finish_file_export') {
                        throw new Error('permission denied');
                    }
                    return undefined;
                },
            },
        };

        await assert.rejects(
            downloadBlobAs('denied.json', new Blob(['data'], { type: 'application/json' })),
            /permission denied/
        );

        assert.deepEqual(calls, ['begin_file_export', 'append_file_export', 'finish_file_export']);
    });

    it('downloadAs wraps BlobPart with MIME type and delegates to downloadBlobAs', async () => {
        let createdBlob: Blob | undefined;
        window.URL.createObjectURL = (blob: Blob | MediaSource) => {
            createdBlob = blob as Blob;
            return 'blob:download-as';
        };
        window.URL.revokeObjectURL = () => {};
        HTMLAnchorElement.prototype.click = () => {};

        await downloadAs('route.svg', 'image/svg+xml', '<svg/>');

        assert.equal(createdBlob?.type, 'image/svg+xml');
        assert.equal(await createdBlob?.text(), '<svg/>');
    });
});
