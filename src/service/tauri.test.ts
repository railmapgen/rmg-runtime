import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import 'global-jsdom/register';
import { isTauri } from './tauri.ts';

type WindowWithTauri = Window & {
    __TAURI__?: {
        core?: {
            invoke?: (cmd: string, args?: unknown, options?: { headers?: Record<string, string> }) => Promise<unknown>;
        };
    };
};

describe('Tauri', () => {
    const originalParentDescriptor = Object.getOwnPropertyDescriptor(window, 'parent');

    afterEach(() => {
        delete (window as WindowWithTauri).__TAURI__;
        if (originalParentDescriptor) {
            Object.defineProperty(window, 'parent', originalParentDescriptor);
        }
    });

    it('Returns false outside Tauri', () => {
        assert.equal(isTauri(), false);
    });

    it('Returns false when __TAURI__ lacks a callable core.invoke', () => {
        (window as WindowWithTauri).__TAURI__ = {};
        assert.equal(isTauri(), false);

        (window as WindowWithTauri).__TAURI__ = { core: {} };
        assert.equal(isTauri(), false);
    });

    it('Returns true when window.__TAURI__.core.invoke is a function', () => {
        (window as WindowWithTauri).__TAURI__ = {
            core: {
                invoke: async () => undefined,
            },
        };

        assert.equal(isTauri(), true);
    });

    it('Returns true when window.parent.__TAURI__.core.invoke is a function', () => {
        const fakeParent = {
            __TAURI__: {
                core: {
                    invoke: async () => undefined,
                },
            },
        };
        Object.defineProperty(window, 'parent', { configurable: true, value: fakeParent });

        assert.equal(isTauri(), true);
    });

    it('Returns false without throwing when accessing window.parent throws', () => {
        Object.defineProperty(window, 'parent', {
            configurable: true,
            get() {
                throw new Error('SecurityError');
            },
        });

        assert.equal(isTauri(), false);
    });
});
