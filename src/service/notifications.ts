import type { RMNotification } from '../util/rmg-types';
import type { ChannelEventHandler } from '../util/types';
import channel from './channel';
import config from './config';

const NEW_NOTIFICATION = 'NEW_NOTIFICATION';

const sendNotification = (payload: Omit<RMNotification, 'id' | 'source'>) => {
    channel.postEvent(NEW_NOTIFICATION, { ...payload, id: crypto.randomUUID(), source: config.getComponent() });
};

const onNewNotification = (callback: ChannelEventHandler<RMNotification>) => {
    channel.onMessage(NEW_NOTIFICATION, callback);
};

export default { sendNotification, onNewNotification };
