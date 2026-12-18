import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import 'global-jsdom/register';
import config from './config.ts';
import eventLogger from './event-logger.ts';
import { RmgEnv } from '../util/rmg-types.ts';

describe('EventLogger', () => {
    beforeEach(() => {
        window.dataLayer = [];
    });

    afterEach(() => {
        mock.restoreAll();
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

        eventLogger.setUserId('hashed-user-1');
        eventLogger.setUserProperties({ account_state: 'free', subscription_tier: 'none' });

        assert.equal(window.dataLayer.length, 0);
    });
});
