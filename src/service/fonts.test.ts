import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import 'global-jsdom/register';
import { createFontService } from './fonts.ts';
import { RMG_RUNTIME_CHANNEL_NAME } from './channel.ts';
import logger from './logger.ts';
import { MockFontFace } from '../setupTests.ts';

globalThis.FontFace = MockFontFace as unknown as typeof FontFace;
if (!document.fonts) {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    document.fonts = {
        add: () => {},
        delete: () => {},
    };
}

describe('Fonts', () => {
    let fonts: ReturnType<typeof createFontService>;
    let testChannel: BroadcastChannel;
    let testChannelReceives: unknown[] = [];

    beforeEach(() => {
        fonts = createFontService();
        testChannel = new BroadcastChannel(RMG_RUNTIME_CHANNEL_NAME);
        testChannel.onmessage = ev => testChannelReceives.push(ev.data);
    });

    afterEach(() => {
        testChannel.close();
        testChannelReceives = [];
    });

    it('Can load font list if config is not specified', async t => {
        const mockFetch = t.mock.method(global, 'fetch', async () => ({
            json: async () => ({ Arial: { configs: [{ source: 'local(Arial)' }] } }),
        }));
        const result = await fonts.loadFont('Arial');

        assert.equal(mockFetch.mock.callCount(), 1);
        assert.equal(result?.configs.length, 1);
    });

    it('Can throw error if requested font is not found in config', async t => {
        t.mock.method(global, 'fetch', async () => ({
            json: async () => ({}),
        }));
        await assert.rejects(fonts.loadFont('Arial'));
    });

    it('Can load local font immediately', async () => {
        const result = await fonts.loadFont('Arial', {
            configs: [{ source: 'local(Arial)' }],
        });
        assert.equal(result?.configs.length, 1);
        assert.equal(result?.configs[0].font.status, 'loaded');
    });

    it('Remote font is not loaded immediately', async () => {
        const result = await fonts.loadFont('Arial', {
            configs: [{ source: "url('/path/to/font')" }],
        });
        assert.equal(result?.configs.length, 1);
        assert.equal(result?.configs[0].font.status, 'unloaded');
    });

    it('Can load remote font as fallback if local font is not available', async () => {
        const result = await fonts.loadFont('Remote', {
            configs: [{ source: 'local(Remote)' }, { source: "url('/path/to/font')" }],
        });
        assert.equal(result?.configs.length, 1);
        assert.ok(result?.configs[0].source.includes('url'));
    });

    it('Cannot load multiple font faces for same family', async () => {
        const result = await fonts.loadFont('Arial', {
            configs: [[{ source: "url('/path/to/font1')" }, { source: "url('/path/to/font2')" }]],
        });
        assert.equal(result?.configs.length, 2);
    });

    it('Cannot load a mix of local and remote font faces', async () => {
        const result = await fonts.loadFont('Arial', {
            configs: [[{ source: 'local(Arial)' }, { source: "url('/path/to/font')" }]],
        });
        assert.equal(result?.configs, undefined);
    });

    it('Can get CSS stylesheet for loaded fonts', async t => {
        t.mock.method(global, 'fetch', async () => ({
            blob: async () => new window.Blob(['MOCKED'], { type: 'font/woff2' }),
        }));
        const result = await fonts.loadFont('GenYoMin', {
            configs: [
                [
                    {
                        source: "url('/path/to/font1')",
                        descriptors: {
                            unicodeRange: 'U+4E00-4FFF',
                            weight: '400 700',
                            style: 'normal',
                            display: 'swap',
                            featureSettings: '"kern" 1',
                            variationSettings: '"wght" 600',
                            ascentOverride: '90%',
                        },
                    },
                    { source: "url('/path/to/font2')", descriptors: { unicodeRange: 'U+5000-57FF' } },
                ],
            ],
        });

        // wait for fonts loaded
        await result?.configs[0].font.load();

        const css = await fonts.getFontCSS('GenYoMin');
        assert.equal(
            css,
            `@font-face {
    font-family: 'GenYoMin';
    src: url('data:font/woff2;base64,TU9DS0VE');
    unicode-range: U+4E00-4FFF;
    font-weight: 400 700;
    font-style: normal;
    font-display: swap;
    font-feature-settings: "kern" 1;
    font-variation-settings: "wght" 600;
    ascent-override: 90%;
}`
        );

        await fonts.loadFont('Arial', { configs: [{ source: 'local(Arial)' }] });
        const localCss = await fonts.getFontCSS('Arial');
        assert.equal(
            localCss,
            `@font-face {
    font-family: 'Arial';
    src: local(Arial);
}`
        );
    });

    it('Logs a warning instead of rejecting unhandled when remote font loading fails', async t => {
        const warn = t.mock.method(logger, 'warn');
        const result = await fonts.loadFont('Broken', {
            configs: [{ source: "url('/broken.woff2')" }],
        });
        assert.ok(result);

        const failed = result.configs[0].font as unknown as MockFontFace;
        failed.status = 'error';
        failed.loadingRejecter!('NetworkError');
        await t.waitFor(() => assert.equal(warn.mock.callCount(), 1));
    });

    it('Deduplicates concurrent first-time loadFont calls for the same family', async t => {
        t.mock.method(global, 'fetch', async () => ({
            json: async () => ({
                Shared: {
                    configs: [[{ source: "url('/a.woff2')" }, { source: "url('/b.woff2')" }]],
                },
            }),
        }));
        const add = t.mock.method(document.fonts, 'add');

        const [first, second] = await Promise.all([fonts.loadFont('Shared'), fonts.loadFont('Shared')]);
        assert.strictEqual(first, second);
        assert.equal(add.mock.callCount(), 2);
    });

    it('Warns once in getFontCSS only when a subset is loading or failed', async t => {
        t.mock.method(global, 'fetch', async () => ({
            blob: async () => new window.Blob(['MOCKED'], { type: 'font/woff2' }),
        }));
        const warn = t.mock.method(logger, 'warn');
        const result = await fonts.loadFont('OnDemand', {
            configs: [
                [
                    { source: "url('/a.woff2')", descriptors: { unicodeRange: 'U+0020-007E' } },
                    { source: "url('/b.woff2')", descriptors: { unicodeRange: 'U+4E00-4FFF' } },
                    { source: "url('/c.woff2')", descriptors: { unicodeRange: 'U+5000-57FF' } },
                ],
            ],
        });
        await result?.configs[0].font.load();

        await fonts.getFontCSS('OnDemand');
        assert.equal(warn.mock.callCount(), 0);

        (result!.configs[1].font as unknown as MockFontFace).status = 'loading';
        (result!.configs[2].font as unknown as MockFontFace).status = 'error';
        await fonts.getFontCSS('OnDemand');
        assert.equal(warn.mock.callCount(), 1);
    });

    it('Can broadcast remote font loaded event', async t => {
        const arial = await fonts.loadFont('Arial', { configs: [{ source: 'local(Arial)' }] });
        await Promise.all(arial?.configs.map(config => config.font.load()) ?? []);
        const genyomin = await fonts.loadFont('GenYoMin', { configs: [{ source: "url('/path/to/font')" }] });
        await Promise.all(genyomin?.configs.map(config => config.font.load()) ?? []);

        await t.waitFor(() => assert.equal(testChannelReceives.length, 1));
        assert.partialDeepStrictEqual(testChannelReceives[0], {
            event: 'LOAD_REMOTE_FONT',
            data: { family: 'GenYoMin' },
        });
    });

    it('Skips empty font face arrays and falls back to subsequent options', async t => {
        const add = t.mock.method(document.fonts, 'add');

        const emptyResult = await fonts.loadFont('Empty', {
            configs: [[]],
        });
        assert.equal(emptyResult, undefined);
        assert.equal(add.mock.callCount(), 0);

        const fallbackResult = await fonts.loadFont('Arial', {
            configs: [[], { source: 'local(Arial)' }],
        });
        assert.equal(fallbackResult?.configs.length, 1);
        assert.equal(fallbackResult?.configs[0].source, 'local(Arial)');
        assert.equal(add.mock.callCount(), 1);
    });

    it('Does not partially register fonts when constructing a multi-face config throws', async t => {
        const warn = t.mock.method(logger, 'warn');
        const add = t.mock.method(document.fonts, 'add');
        let constructorCalls = 0;

        class PartiallyFailingFontFace extends MockFontFace {
            constructor(family: string) {
                constructorCalls += 1;
                if (constructorCalls === 2) {
                    throw new Error('Invalid FontFace');
                }
                super(family);
            }
        }

        globalThis.FontFace = PartiallyFailingFontFace as unknown as typeof FontFace;
        try {
            const result = await fonts.loadFont('Fallback', {
                configs: [
                    [{ source: "url('/a.woff2')" }, { source: "url('/b.woff2')" }],
                    { source: "url('/fallback.woff2')" },
                ],
            });

            assert.equal(warn.mock.callCount(), 1);
            assert.equal(add.mock.callCount(), 1);
            assert.equal(result?.configs.length, 1);
            assert.equal(result?.configs[0].source, "url('/fallback.woff2')");
        } finally {
            globalThis.FontFace = MockFontFace as unknown as typeof FontFace;
        }
    });
});
