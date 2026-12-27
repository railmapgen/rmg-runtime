import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import 'global-jsdom/register';
import { RmgEnv } from '../util/rmg-types.ts';
import config from './config.ts';
import eventLogger from './event-logger.ts';

describe('EventLogger', () => {
    beforeEach(() => {
        window.dataLayer = [];
    });

    afterEach(() => {
        mock.restoreAll();
    });

    it('Pushes native Arguments object to dataLayer in non-DEV environments', () => {
        mock.method(config, 'getEnvironment', () => RmgEnv.PRD);

        eventLogger.customEvent('TEST_EVENT', { foo: 'bar' });

        assert.equal(window.dataLayer.length, 1);
        assert.equal(Object.prototype.toString.call(window.dataLayer[0]), '[object Arguments]');
        assert.equal(Array.isArray(window.dataLayer[0]), false);
        assert.deepEqual(Array.from(window.dataLayer[0] as ArrayLike<unknown>), [
            'event',
            'TEST_EVENT',
            { foo: 'bar' },
        ]);
    });

    it('Does not push to dataLayer in DEV environment', () => {
        mock.method(config, 'getEnvironment', () => RmgEnv.DEV);

        eventLogger.customEvent('TEST_EVENT', { foo: 'bar' });

        assert.equal(window.dataLayer.length, 0);
    });
});
