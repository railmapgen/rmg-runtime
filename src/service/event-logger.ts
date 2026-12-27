import { RmgEnv } from '../util/rmg-types';
import config from './config';
import logger from './logger';

declare global {
    interface Window {
        dataLayer: unknown[];
    }
}
window.dataLayer = window.dataLayer || [];

const installGtag = () => {
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=G-2HP8Y4MRRQ';
    document.head.append(script);
};

function gtag(...args: unknown[]): void {
    if (config.getEnvironment() === RmgEnv.DEV) {
        logger.info('Not going to send event in DEV environment', args);
        return;
    }

    // biome-ignore lint/complexity/noArguments: gtag.js requires pushing the native Arguments object
    window.dataLayer.push(arguments);
}

export type UserPropertyValue = string | number | boolean | null;

const customEvent = (type: string, data: Record<string, unknown> = {}) => {
    gtag('event', type, data);
};

const setUserId = (userId: string | null) => {
    gtag('set', { user_id: userId });
};

const setUserProperties = (properties: Record<string, UserPropertyValue>) => {
    gtag('set', 'user_properties', properties);
};

const init = () => {
    installGtag();

    gtag('js', new Date());
    gtag('config', 'G-2HP8Y4MRRQ', {
        appName: config.getComponent(),
        version: config.getVersion(),
        environment: config.getEnvironment(),
        instance: config.getInstance(),
    });
};

export default { init, customEvent, setUserId, setUserProperties };
