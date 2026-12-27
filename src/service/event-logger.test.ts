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

    it('Can set user ID and user properties in non-DEV environments', () => {
        mock.method(config, 'getEnvironment', () => RmgEnv.PRD);

        eventLogger.setUserId('hashed-user-1');
        eventLogger.setUserId(null);
        eventLogger.setUserProperties({
            account_state: 'subscriber',
            subscription_tier: 'ultimate',
        });

        assert.equal(window.dataLayer.length, 3);
        for (const entry of window.dataLayer) {
            assert.equal(Object.prototype.toString.call(entry), '[object Arguments]');
            assert.equal(Array.isArray(entry), false);
        }
        assert.deepEqual(Array.from(window.dataLayer[0] as ArrayLike<unknown>), ['set', { user_id: 'hashed-user-1' }]);
        assert.deepEqual(Array.from(window.dataLayer[1] as ArrayLike<unknown>), ['set', { user_id: null }]);
        assert.deepEqual(Array.from(window.dataLayer[2] as ArrayLike<unknown>), [
            'set',
            'user_properties',
            {
                account_state: 'subscriber',
                subscription_tier: 'ultimate',
            },
        ]);
    });

    it('Does not push to dataLayer in DEV environment', () => {
        mock.method(config, 'getEnvironment', () => RmgEnv.DEV);

        eventLogger.customEvent('TEST_EVENT', { foo: 'bar' });
        eventLogger.setUserId('hashed-user-1');
        eventLogger.setUserProperties({ account_state: 'free', subscription_tier: 'none' });

        assert.equal(window.dataLayer.length, 0);
    });
});
